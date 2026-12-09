import type { BraidApi } from '../shared/types'

declare global {
  interface Window {
    braid: BraidApi
  }
}

export {}
