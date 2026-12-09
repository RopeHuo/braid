import type { JSX } from 'react'

type MarkProps = {
  size?: number
  className?: string
}

export function Mark({ size = 26, className = '' }: MarkProps): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height={size}
      viewBox="0 0 32 32"
      width={size}
    >
      <path
        d="M3.5 10.5c6.8 0 6.8 11 13.6 11 4.2 0 5.8-3 9.4-5.5"
        stroke="currentColor"
        strokeLinecap="square"
        strokeWidth="1.8"
      />
      <path
        d="M3.5 21.5c6.8 0 6.8-11 13.6-11 4.2 0 5.8 3 9.4 5.5"
        stroke="currentColor"
        strokeLinecap="square"
        strokeWidth="1.8"
      />
      <path d="M19 16h9.5" stroke="currentColor" strokeWidth="1.8" />
      <rect fill="var(--color-ember)" height="4" width="4" x="26" y="14" />
    </svg>
  )
}
