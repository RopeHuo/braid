import type { JSX } from 'react'

export function TopBar({ title }: { title: string | null }): JSX.Element {
  return (
    <header className="drag-region flex h-[52px] shrink-0 items-center justify-center border-b border-line/60 px-7">
      {title ? (
        <span className="max-w-[70%] truncate text-[12.5px] font-medium text-paper">
          {title}
        </span>
      ) : null}
    </header>
  )
}
