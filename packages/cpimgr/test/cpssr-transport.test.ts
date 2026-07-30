import type { ContentPackWithFull } from 'nekoil-typedef'

import { createCpssrPostOverride } from '../src/cpssr-transport'

const contentPack = {
  full: {
    messages: [{ content: 'unchanged content' }],
  },
  summary: {
    count: 1,
    summary: ['one message'],
    title: 'Example',
  },
} as unknown as ContentPackWithFull

describe('createCpssrPostOverride', () => {
  test('constructs a JSON POST override without the legacy content header', () => {
    const requestHeaders = {
      accept: 'text/html',
      'content-length': '999',
      'Content-Type': 'text/plain',
      'Nekoil-Cpssr-Data': 'legacy-base64-content',
      'nekoil-selfurl-internal': 'http://internal.example',
    }

    const override = createCpssrPostOverride(requestHeaders, contentPack)

    expect(override).toEqual({
      headers: {
        accept: 'text/html',
        'content-type': 'application/json',
        'nekoil-selfurl-internal': 'http://internal.example',
      },
      method: 'POST',
      postData: JSON.stringify(contentPack),
    })
    expect(requestHeaders).toHaveProperty(
      'Nekoil-Cpssr-Data',
      'legacy-base64-content',
    )
  })
})
