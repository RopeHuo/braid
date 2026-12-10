import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown } from '../src/renderer/src/components/Markdown'

describe('Markdown', () => {
  it('renders a highlighted code block with a language label and copy control', () => {
    const html = renderToStaticMarkup(
      createElement(Markdown, null, '```ts\nconst answer = 42\n```'),
    )

    expect(html).toContain('code-block')
    expect(html).toContain('code-lang')
    expect(html).toContain('>ts<')
    expect(html).toContain('Copy code')
    expect(html).toContain('hljs-keyword')
    expect(html).toContain('hljs-number')
  })

  it('wraps tables so wide content can scroll', () => {
    const html = renderToStaticMarkup(
      createElement(Markdown, null, '| a | b |\n| - | - |\n| 1 | 2 |'),
    )

    expect(html).toContain('table-wrap')
  })
})
