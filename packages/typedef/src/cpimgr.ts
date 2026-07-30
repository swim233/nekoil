import type { ContentPackWithFull } from './cp'

export interface CpimgrPayload {
  cpwfData: ContentPackWithFull
  proxyToken: string
  internalToken: string
  selfUrlInternal: string
  showMoreTip: boolean
}
