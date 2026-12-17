#!/usr/bin/env node
/**
 * Probe any ACP agent before adding it to Braid.
 *
 *   pnpm probe --cwd . -- opencode acp
 *   pnpm probe --cwd . --prompt "Say hello" -- opencode acp
 *   pnpm probe --json -- opencode acp
 *
 * The probe speaks ACP directly, trying v2 first and falling back to v1 on a
 * fresh connection. It does not use Braid's UI or store.
 */
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import {
  client as clientV1,
  ndJsonStream as ndJsonStreamV1,
} from '@agentclientprotocol/sdk'
import {
  client as clientV2,
  methods as methodsV2,
  ndJsonStream as ndJsonStreamV2,
} from '@agentclientprotocol/sdk/experimental/v2'

const PATH_ADDITIONS = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  join(homedir(), '.local', 'bin'),
  join(homedir(), '.bun', 'bin'),
  join(homedir(), '.cargo', 'bin'),
]

const INITIALIZE_TIMEOUT_MS = 15_000

function usage() {
  console.error(`Usage:
  pnpm probe --cwd /path -- opencode acp
  pnpm probe --cwd /path --prompt "Say hello" -- opencode acp
  pnpm probe --json -- opencode acp

Options:
  --cwd <path>      Absolute workspace (default: current directory)
  --prompt <text>   Run one prompt turn after session/new
  --json            Print one JSON report instead of the table
  --verbose         Forward agent stderr
  --timeout <ms>    Kill the agent after this long (default: 120000)
`)
}

function parseArgs(argv) {
  const separator = argv.indexOf('--')
  if (separator < 0 || separator === argv.length - 1) {
    usage()
    process.exit(2)
  }

  const options = {
    cwd: process.cwd(),
    prompt: null,
    json: false,
    verbose: false,
    timeout: 120_000,
  }

  for (let index = 0; index < separator; index += 1) {
    const arg = argv[index]
    const next = argv[index + 1]
    if (arg === '--cwd' && next) {
      options.cwd = next
      index += 1
    } else if (arg === '--prompt' && next) {
      options.prompt = next
      index += 1
    } else if (arg === '--json') {
      options.json = true
    } else if (arg === '--verbose') {
      options.verbose = true
    } else if (arg === '--timeout' && next) {
      options.timeout = Number(next)
      index += 1
    } else {
      console.error(`Unknown option: ${arg}\n`)
      usage()
      process.exit(2)
    }
  }

  return {
    ...options,
    command: argv[separator + 1],
    args: argv.slice(separator + 2),
  }
}

function agentEnvironment() {
  return {
    ...process.env,
    PATH: [process.env.PATH, ...PATH_ADDITIONS].filter(Boolean).join(':'),
  }
}

function errorMessage(error) {
  if (error instanceof Error) return error.message
  return typeof error === 'string' ? error : JSON.stringify(error)
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    timer.unref()
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function capabilitiesV1(agentCapabilities = {}) {
  const prompt = agentCapabilities.promptCapabilities ?? {}
  const mcp = agentCapabilities.mcpCapabilities ?? {}
  const session = agentCapabilities.sessionCapabilities ?? {}
  return {
    loadSession: Boolean(agentCapabilities.loadSession),
    prompt: {
      text: true,
      resourceLink: true,
      image: Boolean(prompt.image),
      audio: Boolean(prompt.audio),
      embeddedContext: Boolean(prompt.embeddedContext),
    },
    mcp: {
      http: Boolean(mcp.http),
      sse: Boolean(mcp.sse),
    },
    session: Object.keys(session).sort(),
    auth: Object.keys(agentCapabilities.auth ?? {}).sort(),
  }
}

function capabilitiesV2(capabilities = {}) {
  const session = capabilities.session ?? {}
  const prompt = session.prompt ?? {}
  const mcp = session.mcp ?? {}
  return {
    loadSession: false,
    resumeSession: session !== null && typeof session === 'object',
    prompt: {
      text: true,
      resourceLink: true,
      image: Boolean(prompt.image),
      audio: Boolean(prompt.audio),
      embeddedContext: Boolean(prompt.embeddedContext),
    },
    mcp: {
      http: Boolean(mcp.http),
      sse: false,
    },
    session: Object.keys(session).sort(),
    auth: Object.keys(capabilities.auth ?? {}).sort(),
  }
}

function printCapabilities(report) {
  const caps = report.agent.capabilities
  const row = (label, value) => console.log(`  ${label.padEnd(24)} ${value}`)
  console.log('\ncapabilities')
  row('loadSession', caps.loadSession ? 'yes' : 'no')
  row('prompt.image', caps.prompt.image ? 'yes' : 'no')
  row('prompt.audio', caps.prompt.audio ? 'yes' : 'no')
  row('prompt.embeddedContext', caps.prompt.embeddedContext ? 'yes' : 'no')
  row('mcp.http', caps.mcp.http ? 'yes' : 'no')
  row('mcp.sse', caps.mcp.sse ? 'yes' : 'no')
  row('session.*', caps.session.length ? caps.session.join(', ') : 'baseline only')
  row('auth.*', caps.auth.length ? caps.auth.join(', ') : 'none')

  if (report.authMethods.length > 0) {
    console.log('\nauth methods')
    for (const method of report.authMethods) {
      console.log(`  ${method.id} (${method.type ?? 'agent'}) — ${method.name}`)
      if (method.description) console.log(`    ${method.description}`)
    }
  }

  if (report.session) {
    console.log('\nsession')
    console.log(`  ${report.session.sessionId}`)
    if (report.session.model) console.log(`  model: ${report.session.model}`)
    if (report.session.modes?.length) {
      console.log(`  modes: ${report.session.modes.join(', ')}`)
    }
  }

  if (report.prompt) {
    console.log('\nprompt')
    console.log(`  stopReason: ${report.prompt.stopReason}`)
    console.log(`  updates: ${JSON.stringify(report.prompt.updates)}`)
    console.log(`  text: ${JSON.stringify(report.prompt.text.slice(0, 300))}`)
  }
}

function readSessionSummary(response) {
  const configOptions = response.configOptions ?? []
  const model = configOptions.find(
    (option) => option.id === 'model' || option.configId === 'model' || option.category === 'model',
  )
  return {
    sessionId: response.sessionId,
    model: model?.currentValue ?? null,
    modes: response.modes?.availableModes?.map((mode) => mode.id) ?? [],
  }
}

async function probeOnce(options, version) {
  const child = spawn(options.command, options.args, {
    cwd: options.cwd,
    env: agentEnvironment(),
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  await new Promise((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', (error) => {
      reject(new Error(`Could not start "${options.command}": ${error.message}`))
    })
  })

  const stderrTail = []
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => {
    for (const line of chunk.split('\n')) {
      if (!line.trim()) continue
      stderrTail.push(line)
      if (stderrTail.length > 40) stderrTail.shift()
      if (options.verbose) process.stderr.write(`[agent] ${line}\n`)
    }
  })

  const timer = setTimeout(() => {
    console.error(`Probe timed out after ${options.timeout}ms.`)
    child.kill('SIGTERM')
    process.exit(1)
  }, options.timeout)
  timer.unref()

  const report = {
    probe: 'braid',
    date: new Date().toISOString(),
    command: [options.command, ...options.args].join(' '),
    cwd: options.cwd,
    protocolVersion: null,
    agent: { name: null, title: null, version: null, capabilities: null },
    authMethods: [],
    session: null,
    prompt: null,
  }

  const updateCounts = {}
  let chunkText = ''
  const upsertTextById = new Map()
  let idleResolve = null
  const idlePromise = new Promise((resolve) => {
    idleResolve = resolve
  })

  const onUpdate = ({ params }) => {
    const kind = params.update.sessionUpdate
    updateCounts[kind] = (updateCounts[kind] ?? 0) + 1
    if (kind === 'agent_message_chunk' && params.update.content?.type === 'text') {
      chunkText += params.update.content.text
    }
    if (kind === 'agent_message' && Array.isArray(params.update.content)) {
      const text = params.update.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('')
      if (params.update.messageId) upsertTextById.set(params.update.messageId, text)
    }
    if (kind === 'state_update' && params.update.state === 'idle') {
      idleResolve?.(params.update.stopReason ?? 'end_turn')
    }
  }
  const onPermission = () => ({ outcome: { outcome: 'cancelled' } })

  const stream =
    version === 2
      ? ndJsonStreamV2(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))
      : ndJsonStreamV1(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))
  const connection =
    version === 2
      ? clientV2({ name: 'braid-probe' })
          .onNotification(methodsV2.client.session.update, onUpdate)
          .onRequest(methodsV2.client.session.requestPermission, onPermission)
          .connect(stream)
      : clientV1({ name: 'braid-probe' })
          .onNotification('session/update', onUpdate)
          .onRequest('session/request_permission', onPermission)
          .connect(stream)

  try {
    const initialized = await withTimeout(
      connection.agent.request(
        'initialize',
        version === 2
          ? {
              protocolVersion: 2,
              capabilities: {},
              info: { name: 'braid-probe', title: 'Braid Probe', version: '0.0.1' },
            }
          : {
              protocolVersion: 1,
              clientCapabilities: {
                fs: { readTextFile: false, writeTextFile: false },
                terminal: false,
              },
              clientInfo: { name: 'braid-probe', title: 'Braid Probe', version: '0.0.1' },
            },
      ),
      INITIALIZE_TIMEOUT_MS,
      `ACP v${version} initialize timed out.`,
    )

    report.protocolVersion = initialized.protocolVersion
    if (version === 2) {
      report.agent = {
        name: initialized.info?.name ?? null,
        title: initialized.info?.title ?? null,
        version: initialized.info?.version ?? null,
        capabilities: capabilitiesV2(initialized.capabilities),
      }
    } else {
      report.agent = {
        name: initialized.agentInfo?.name ?? null,
        title: initialized.agentInfo?.title ?? null,
        version: initialized.agentInfo?.version ?? null,
        capabilities: capabilitiesV1(initialized.agentCapabilities),
      }
      if (initialized.protocolVersion !== 1) {
        throw new Error(
          `Agent speaks ACP v${initialized.protocolVersion}; probe speaks v1 on this attempt.`,
        )
      }
    }
    report.authMethods = (initialized.authMethods ?? []).map((method) => ({
      id: method.id,
      name: method.name,
      type: method.type ?? 'agent',
      description: method.description ?? null,
    }))

    const session = await connection.agent.request('session/new', {
      cwd: options.cwd,
      mcpServers: [],
    })
    report.session = readSessionSummary(session)

    if (options.prompt) {
      const response = await connection.agent.request('session/prompt', {
        sessionId: session.sessionId,
        prompt: [{ type: 'text', text: options.prompt }],
      })
      const stopReason =
        version === 2
          ? await withTimeout(
              idlePromise,
              options.timeout,
              'Timed out waiting for the idle state_update.',
            )
          : response.stopReason
      report.prompt = {
        stopReason,
        updates: updateCounts,
        text: chunkText || [...upsertTextById.values()].join(''),
      }
    }

    const canClose =
      version === 2
        ? initialized.capabilities?.session != null
        : initialized.agentCapabilities?.sessionCapabilities?.close
    if (canClose) {
      await connection.agent
        .request('session/close', { sessionId: session.sessionId })
        .catch(() => undefined)
    }
  } catch (error) {
    const logs = stderrTail.slice(-6).join('\n')
    const wrapped = new Error(logs ? `${errorMessage(error)}\n\n${logs}` : errorMessage(error))
    wrapped.stderrTail = stderrTail
    throw wrapped
  } finally {
    clearTimeout(timer)
    try {
      connection.close()
    } catch {}
    child.kill('SIGTERM')
    setTimeout(() => child.kill('SIGKILL'), 1500).unref()
  }

  return report
}

async function main() {
  const options = parseArgs(process.argv.slice(2))

  if (!isAbsolute(options.cwd)) {
    throw new Error(`--cwd must be absolute: ${options.cwd}`)
  }

  const failures = []
  let report = null
  for (const version of [2, 1]) {
    try {
      report = await probeOnce(options, version)
      break
    } catch (error) {
      if (errorMessage(error).startsWith('Could not start')) throw error
      failures.push(`ACP v${version}: ${errorMessage(error)}`)
    }
  }
  if (!report) {
    throw new Error(failures.join('\n'))
  }

  if (options.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log('Braid agent probe')
    console.log(`  command    ${report.command}`)
    console.log(`  cwd        ${report.cwd}`)
    console.log(`  protocol   ACP v${report.protocolVersion}`)
    console.log(
      `  agent      ${report.agent.title ?? report.agent.name ?? 'unknown'} ${report.agent.version ?? ''}`.trimEnd(),
    )
    printCapabilities(report)
  }
}

main().catch((error) => {
  console.error(`Probe failed: ${errorMessage(error)}`)
  process.exitCode = 1
})
