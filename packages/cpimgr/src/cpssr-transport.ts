import type { ContentPackWithFull } from 'nekoil-typedef'

export interface CpssrPostOverride {
  headers: Record<string, string>
  method: 'POST'
  postData: string
}

export const createCpssrPostOverride = (
  requestHeaders: Readonly<Record<string, string>>,
  data: ContentPackWithFull,
): CpssrPostOverride => {
  const headers: Record<string, string> = {}

  for (const [name, value] of Object.entries(requestHeaders)) {
    const normalizedName = name.toLowerCase()
    if (
      normalizedName !== 'content-length' &&
      normalizedName !== 'content-type' &&
      normalizedName !== 'nekoil-cpssr-data'
    ) {
      headers[name] = value
    }
  }

  headers['content-type'] = 'application/json'
  const postData = JSON.stringify(data)

  return {
    headers,
    method: 'POST',
    postData,
  }
}
