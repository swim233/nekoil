import type { IncomingMessage } from 'node:http'
import { Readable } from 'node:stream'

import {
  CPSSR_CONTENT_BODY_LIMIT_BYTES,
  readCpssrData,
} from '../src/server/cpssr-body'

const createRequest = (
  chunks: readonly Buffer[],
  method = 'POST',
  contentLength?: string,
): IncomingMessage => {
  const request = Readable.from(chunks) as Readable & Partial<IncomingMessage>
  request.method = method
  request.headers =
    contentLength === undefined ? {} : { 'content-length': contentLength }
  return request as IncomingMessage
}

describe('readCpssrData', () => {
  test('accepts valid JSON whose encoded body is exactly the limit', async () => {
    const body = Buffer.from(
      `{"value":"${'x'.repeat(CPSSR_CONTENT_BODY_LIMIT_BYTES - 12)}"}`,
    )
    expect(body.byteLength).toBe(CPSSR_CONTENT_BODY_LIMIT_BYTES)

    await expect(
      readCpssrData<{ value: string }>(
        createRequest([body], 'POST', String(body.byteLength)),
      ),
    ).resolves.toEqual({
      value: 'x'.repeat(CPSSR_CONTENT_BODY_LIMIT_BYTES - 12),
    })
  })

  test('rejects a declared content length over the limit', async () => {
    await expect(
      readCpssrData(
        createRequest([], 'POST', String(CPSSR_CONTENT_BODY_LIMIT_BYTES + 1)),
      ),
    ).rejects.toMatchObject({ statusCode: 413 })
  })

  test('rejects a streamed body as soon as it exceeds the limit', async () => {
    await expect(
      readCpssrData(
        createRequest([
          Buffer.alloc(CPSSR_CONTENT_BODY_LIMIT_BYTES),
          Buffer.from('x'),
        ]),
      ),
    ).rejects.toMatchObject({ statusCode: 413 })
  })

  test('classifies malformed JSON as a bad request', async () => {
    const body = Buffer.from('{not-json')

    await expect(
      readCpssrData(createRequest([body], 'POST', String(body.byteLength))),
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  test('rejects methods other than POST without reading a body', async () => {
    await expect(
      readCpssrData(createRequest([Buffer.from('{}')], 'GET')),
    ).rejects.toMatchObject({ statusCode: 405 })
  })
})
