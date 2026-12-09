import type { JSX, ReactNode } from 'react'
import type { ToolCallContent } from '@agentclientprotocol/sdk'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Entry } from '../../../shared/transcript'
import type { TurnView } from '../state/conversation'
import { Mark } from './Mark'

type TranscriptProps = {
  agentName: string
  turns: TurnView[]
  running: boolean
  onSuggest: (text: string) => void
}

const SUGGESTIONS = [
  'Explain what this project does.',
  'Find one thing worth improving and show me the change.',
  'Run the test suite and summarize what fails.',
]

export function Transcript({
  agentName,
  turns,
  running,
  onSuggest,
}: TranscriptProps): JSX.Element {
  if (turns.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-start justify-center py-16">
        <Mark className="mb-7 text-line-strong" size={34} />
        <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-dim">
          Conversation ready
        </p>
        <h2 className="mb-3 text-[24px] font-semibold tracking-[-0.025em] text-paper">
          Ask {agentName} to do something.
        </h2>
        <p className="mb-9 max-w-[48ch] text-[14px] leading-6 text-muted">
          It works inside the workspace you chose. Switch agents between turns;
          the transcript stays in one history.
        </p>
        <div className="flex w-full flex-col items-start gap-2.5">
          {SUGGESTIONS.map((suggestion) => (
            <button
              className="group flex items-center gap-3 border-b border-line pb-2 text-left font-mono text-[11.5px] text-muted transition-colors hover:border-line-strong hover:text-paper"
              key={suggestion}
              onClick={() => onSuggest(suggestion)}
              type="button"
            >
              <span
                aria-hidden="true"
                className="text-dim transition-colors group-hover:text-ember"
              >
                +
              </span>
              {suggestion}
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="py-10">
      {turns.map((turn, index) => (
        <TurnBlock
          isLast={index === turns.length - 1}
          key={turn.id}
          running={running && index === turns.length - 1}
          turn={turn}
        />
      ))}
    </div>
  )
}

function TurnBlock({
  turn,
  running,
  isLast,
}: {
  turn: TurnView
  running: boolean
  isLast: boolean
}): JSX.Element {
  return (
    <article className="mb-2">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <Label>You</Label>
        <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-dim/70">
          turn {turn.index} · {turn.agentTitle}
        </span>
      </div>
      <p className="whitespace-pre-wrap text-[15px] leading-7 text-paper">
        {turn.prompt}
      </p>

      {turn.handoff ? (
        <details className="mt-4 border-l border-line pl-4">
          <summary className="cursor-pointer font-mono text-[9.5px] uppercase tracking-[0.16em] text-dim transition-colors hover:text-muted">
            Handoff · {turn.agentTitle}
          </summary>
          <pre className="mt-2 max-h-72 overflow-auto border border-line/70 bg-panel/50 p-3 font-mono text-[10.5px] leading-5 whitespace-pre-wrap text-muted">
            {turn.handoff}
          </pre>
        </details>
      ) : null}

      <div className="mt-7">
        {turn.entries.map((entry) => (
          <EntryView agentName={turn.agentTitle} entry={entry} key={entry.id} />
        ))}
        {running && turn.entries.length === 0 ? (
          <p className="mb-7 font-mono text-[10px] uppercase tracking-[0.14em] text-dim">
            Waiting for {turn.agentTitle}…
          </p>
        ) : null}
      </div>

      {turn.error ? (
        <article className="mb-8 border-l border-danger pl-4">
          <Label>Error</Label>
          <p className="whitespace-pre-wrap font-mono text-[11.5px] leading-5 text-danger">
            {turn.error}
          </p>
        </article>
      ) : null}

      {!isLast ? <hr className="my-9 border-line/60" /> : null}
    </article>
  )
}

function EntryView({
  entry,
  agentName,
}: {
  entry: Entry
  agentName: string
}): JSX.Element {
  switch (entry.kind) {
    case 'assistant':
      return (
        <article className="mb-9">
          <Label>{agentName}</Label>
          <div className={`markdown ${entry.streaming ? 'is-streaming' : ''}`}>
            <ReactMarkdown
              components={{ a: MarkdownLink }}
              remarkPlugins={[remarkGfm]}
            >
              {entry.text}
            </ReactMarkdown>
          </div>
        </article>
      )

    case 'thought':
      return <Thought entry={entry} />

    case 'tool':
      return <Tool entry={entry} />

    case 'plan':
      return (
        <article className="mb-8 border-l border-line pl-4">
          <Label>Plan</Label>
          <ol className="space-y-1.5">
            {entry.entries.map((item) => (
              <li
                className="flex items-baseline gap-2.5 font-mono text-[11.5px] leading-5"
                key={`${item.status}-${item.content}`}
              >
                <span
                  aria-hidden="true"
                  className={
                    item.status === 'completed'
                      ? 'text-success'
                      : item.status === 'in_progress'
                        ? 'text-muted'
                        : 'text-dim'
                  }
                >
                  {item.status === 'completed'
                    ? '✓'
                    : item.status === 'in_progress'
                      ? '◐'
                      : '○'}
                </span>
                <span
                  className={
                    item.status === 'completed'
                      ? 'text-dim'
                      : item.status === 'in_progress'
                        ? 'text-paper'
                        : 'text-muted'
                  }
                >
                  {item.content}
                </span>
              </li>
            ))}
          </ol>
        </article>
      )

    case 'notice':
      return (
        <article className="mb-8 border-l border-warning pl-4">
          <Label>Notice</Label>
          <p className="text-[13px] leading-6 text-paper/90">{entry.title}</p>
          {entry.description ? (
            <p className="mt-1 text-[12.5px] leading-6 text-muted">
              {entry.description}
            </p>
          ) : null}
        </article>
      )
  }
}

function Label({ children }: { children: ReactNode }): JSX.Element {
  return (
    <p className="mb-2 font-mono text-[9.5px] uppercase tracking-[0.2em] text-dim">
      {children}
    </p>
  )
}

function MarkdownLink({
  href,
  children,
}: {
  href?: string
  children?: ReactNode
}): JSX.Element {
  return (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault()
        if (href) void window.braid.openExternal(href)
      }}
    >
      {children}
    </a>
  )
}

function Thought({
  entry,
}: {
  entry: Extract<Entry, { kind: 'thought' }>
}): JSX.Element {
  return (
    <details className="group mb-7">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-mono text-[9.5px] uppercase tracking-[0.2em] text-dim transition-colors hover:text-muted [&::-webkit-details-marker]:hidden">
        <span className="inline-block transition-transform group-open:rotate-90">
          ›
        </span>
        Thinking
        <span className="text-dim/60">
          · {entry.text.length.toLocaleString()} chars
        </span>
      </summary>
      <div className="mt-3 max-h-72 overflow-y-auto border-l border-line pl-4 font-mono text-[11.5px] leading-6 whitespace-pre-wrap text-dim">
        {entry.text}
      </div>
    </details>
  )
}

function Tool({
  entry,
}: {
  entry: Extract<Entry, { kind: 'tool' }>
}): JSX.Element {
  const output = toolOutput(entry.content)
  const location = entry.locations?.[0]?.path
  const status = entry.status ?? 'pending'
  const glyph =
    status === 'completed'
      ? '●'
      : status === 'failed'
        ? '×'
        : status === 'in_progress'
          ? '◐'
          : '○'
  const tone =
    status === 'completed'
      ? 'text-success'
      : status === 'failed'
        ? 'text-danger'
        : status === 'in_progress'
          ? 'text-muted'
          : 'text-dim'

  return (
    <article className="mb-5 border-l border-line pl-4">
      <div className="flex items-baseline gap-3">
        <span aria-hidden="true" className={`font-mono text-[11px] ${tone}`}>
          {glyph}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[12px] leading-5 text-paper/90">
            {entry.title}
          </p>
          <p className="mt-0.5 truncate font-mono text-[9.5px] uppercase tracking-[0.14em] text-dim">
            {entry.toolKind ?? 'tool'}
            {location ? (
              <span className="normal-case tracking-normal"> · {location}</span>
            ) : null}
          </p>
        </div>
      </div>
      {output ? (
        <details className="mt-2">
          <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-[0.12em] text-dim transition-colors hover:text-muted">
            Output
          </summary>
          <pre className="mt-2 max-h-64 overflow-auto border border-line/70 bg-panel/60 p-3 font-mono text-[11px] leading-5 whitespace-pre-wrap text-muted">
            {output}
          </pre>
        </details>
      ) : null}
    </article>
  )
}

function toolOutput(content: ToolCallContent[] | null): string {
  if (!content?.length) return ''
  const parts: string[] = []
  for (const item of content) {
    if (item.type === 'content' && item.content.type === 'text') {
      parts.push(item.content.text)
    } else if (item.type === 'diff') {
      parts.push(`${item.path}\n${item.newText}`)
    }
  }
  return parts.join('\n\n').trim()
}
