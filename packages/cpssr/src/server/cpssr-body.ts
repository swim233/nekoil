import { Buffer } from 'node:buffer'
import type { IncomingMessage } from 'node:http'

export const CPSSR_CONTENT_BODY_LIMIT_BYTES = 16 * 1024 * 1024

export type CpssrRequestErrorStatus = 400 | 405 | 413

export class CpssrRequestError extends Error {
  public readonly statusCode: CpssrRequestErrorStatus

  public constructor(statusCode: CpssrRequestErrorStatus, message: string) {
    super(message)
    this.name = 'CpssrRequestError'
    this.statusCode = statusCode
  }
}

const parseContentLength = (
  value: string | string[] | undefined,
): bigint | undefined => {
  if (value === undefined) return undefined
  if (Array.isArray(value) || !/^\d+$/.test(value)) {
    throw new CpssrRequestError(400, '400 bad request')
  }
  return BigInt(value)
}

export const readCpssrData = async <T>(req: IncomingMessage): Promise<T> => {
  if (req.method !== 'POST') {
    throw new CpssrRequestError(405, '405 method not allowed')
  }

  const declaredLength = parseContentLength(req.headers['content-length'])
  const maximumLength = BigInt(CPSSR_CONTENT_BODY_LIMIT_BYTES)
  if (declaredLength !== undefined && declaredLength > maximumLength) {
    req.resume()
    throw new CpssrRequestError(413, '413 payload too large')
  }
  const expectedBytes =
    declaredLength === undefined ? undefined : Number(declaredLength)

  return new Promise<T>((resolve, reject) => {
    const chunks: Buffer[] = []
    let receivedBytes = 0
    let settled = false

    const rejectRequest = (error: CpssrRequestError, discardBody = false) => {
      if (settled) return
      settled = true
      chunks.length = 0
      reject(error)
      if (discardBody) req.resume()
    }

    req.on('data', (chunk: Buffer | Uint8Array | string) => {
      if (settled) return
      const byteLength =
        typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength

      if (receivedBytes + byteLength > CPSSR_CONTENT_BODY_LIMIT_BYTES) {
        rejectRequest(new CpssrRequestError(413, '413 payload too large'), true)
        return
      }

      receivedBytes += byteLength
      if (typeof chunk === 'string') {
        chunks.push(Buffer.from(chunk))
      } else {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
    })

    req.on('end', () => {
      if (settled) return
      if (expectedBytes !== undefined && receivedBytes !== expectedBytes) {
        rejectRequest(new CpssrRequestError(400, '400 bad request'))
        return
      }

      try {
        const data = JSON.parse(
          Buffer.concat(chunks, receivedBytes).toString('utf8'),
        ) as T
        settled = true
        resolve(data)
      } catch {
        rejectRequest(new CpssrRequestError(400, '400 bad request'))
      }
    })

    req.on('aborted', () => {
      rejectRequest(new CpssrRequestError(400, '400 bad request'))
    })
    req.on('error', () => {
      rejectRequest(new CpssrRequestError(400, '400 bad request'))
    })
  })
}
