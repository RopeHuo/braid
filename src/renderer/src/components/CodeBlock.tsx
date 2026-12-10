import {
  isValidElement,
  useEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react'

type CodeMeta = {
  language: string
  text: string
}

export function MarkdownPre({
  children,
}: {
  children?: ReactNode
}): JSX.Element {
  const code = findCode(children)

  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{code?.language || 'code'}</span>
        <CopyButton text={code?.text ?? ''} />
      </div>
      <pre tabIndex={0}>{children}</pre>
    </div>
  )
}

function CopyButton({ text }: { text: string }): JSX.Element {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  function copy(): void {
    if (!text) return
    void copyText(text).then((ok) => {
      if (!ok) return
      setCopied(true)
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <button
      aria-label={copied ? 'Copied' : 'Copy code'}
      className={`code-copy ${copied ? 'is-copied' : ''}`}
      disabled={!text}
      onClick={copy}
      type="button"
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.left = '-9999px'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}

function findCode(children: ReactNode): CodeMeta | null {
  for (const child of Array.isArray(children) ? children : [children]) {
    if (!isValidElement(child) || child.type !== 'code') continue
    const props = child.props as { className?: string; children?: ReactNode }
    return {
      language: languageFromClassName(props.className),
      text: textFromNode(props.children),
    }
  }
  return null
}

function languageFromClassName(className?: string): string {
  const match = /language-([\w-]+)/.exec(className ?? '')
  return match?.[1] ?? ''
}

function textFromNode(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textFromNode).join('')
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode }
    return textFromNode(props.children)
  }
  return ''
}
