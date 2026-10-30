import type { WorkbuddyApi } from './index'

declare global {
  interface Window {
    api: WorkbuddyApi
  }
}

export {}

