import type { CpimgrPayload } from 'nekoil-typedef'
import { Buffer } from 'node:buffer'

export const getAdditionalRequestHeaders = (
  payload: CpimgrPayload,
  requestUrl: string,
  includeRenderPayload: boolean,
) => {
  const requestOrigin = new URL(requestUrl).origin
  const headers: Record<string, string> = {}

  if (
    includeRenderPayload &&
    requestOrigin === new URL(payload.cpssrUrl).origin
  ) {
    headers['Nekoil-Cpssr-Data'] = Buffer.from(
      JSON.stringify(payload.cpwfData),
    ).toString('base64')
    headers['Nekoil-SelfUrl-Internal'] = payload.selfUrlInternal
    headers['Nekoil-ShowMoreTip'] = payload.showMoreTip ? 'true' : ''
  }

  if (requestOrigin === new URL(payload.selfUrlInternal).origin) {
    headers['Nekoil-Proxy-Token'] = payload.proxyToken
    headers['Nekoil-Internal-Token'] = payload.internalToken
  }

  return headers
}
