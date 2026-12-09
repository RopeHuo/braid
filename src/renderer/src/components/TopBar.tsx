import type { JSX } from 'react'

export function TopBar({
  platform,
  title,
}: {
  title: string | null
  platform: string
}): JSX.Element {
  return (
    <header className="drag-region relative flex h-[52px] shrink-0 items-center justify-center border-b border-line/60 px-7">
      {title ? (
        <span
          className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 truncate text-[12.5px] font-medium text-paper ${
            platform === 'win32'
              ? 'max-w-[calc(100%-300px)]'
              : 'max-w-[60%]'
          }`}
        >
          {title}
        </span>
      ) : null}
    </header>
  )
}
