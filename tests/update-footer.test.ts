import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { UpdateFooter } from '../src/renderer/src/components/UpdateFooter'

const noop = (): void => undefined

function render(state: Parameters<typeof UpdateFooter>[0]['status']): string {
  return renderToStaticMarkup(
    createElement(UpdateFooter, {
      status: state,
      onCheck: noop,
      onInstall: noop,
    }),
  )
}

describe('UpdateFooter', () => {
  it('offers a restart when an update is ready', () => {
    const html = render({ state: 'downloaded', version: '0.3.1' })

    expect(html).toContain('Restart to update 0.3.1')
    expect(html).toContain('bg-ember')
  })

  it('shows download progress', () => {
    const html = render({
      state: 'downloading',
      version: '0.3.1',
      percent: 42,
      phase: 'download',
    })

    expect(html).toContain('Downloading 0.3.1')
    expect(html).toContain('42%')
    expect(html).toContain('width:42%')
  })

  it('offers a retry after a failed check', () => {
    const html = render({ state: 'error', message: 'offline' })

    expect(html).toContain('Update failed · Retry')
    expect(html).toContain('title="offline"')
  })
})
