import type { JSX, ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import { MarkdownPre } from './CodeBlock'

export function Markdown({
  children,
  streaming = false,
}: {
  children: string
  streaming?: boolean
}): JSX.Element {
  return (
    <div className={`markdown ${streaming ? 'is-streaming' : ''}`}>
      <ReactMarkdown
        components={{
          a: MarkdownLink,
          img: MarkdownImage,
          pre: MarkdownPre,
          table: MarkdownTable,
        }}
        rehypePlugins={[
          [rehypeHighlight, { detect: false, ignoreMissing: true }],
        ]}
        remarkPlugins={[remarkGfm]}
      >
        {children}
      </ReactMarkdown>
    </div>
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
        if (href && /^https?:\/\//i.test(href)) {
          void window.braid.openExternal(href).catch(() => undefined)
        }
      }}
    >
      {children}
    </a>
  )
}

function MarkdownTable({ children }: { children?: ReactNode }): JSX.Element {
  return (
    <div className="table-wrap" tabIndex={0}>
      <table>{children}</table>
    </div>
  )
}

function MarkdownImage({
  src,
  alt,
  title,
}: {
  src?: string
  alt?: string
  title?: string
}): JSX.Element {
  return (
    <img
      alt={alt ?? ''}
      decoding="async"
      loading="lazy"
      src={src}
      title={title}
    />
  )
}
