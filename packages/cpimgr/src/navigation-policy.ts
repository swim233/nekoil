export const parseCpssrUrl = (value: string | undefined) => {
  if (!value) throw new Error('NEKOIL_CPSSR_URL is required')

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('NEKOIL_CPSSR_URL must be an absolute HTTP(S) URL')
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('NEKOIL_CPSSR_URL must be an absolute HTTP(S) URL')
  return url
}

export const shouldAbortNavigationRequest = (
  configuredOrigin: string,
  requestUrl: string,
  isMainFrameNavigation: boolean,
) => isMainFrameNavigation && new URL(requestUrl).origin !== configuredOrigin
