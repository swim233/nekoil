import type { IncomingMessage } from 'node:http'
import { Buffer } from 'node:buffer'

export const MAX_REQUEST_BODY_BYTES = 16 * 1024 * 1024

export class RequestBodyTooLargeError extends Error {
  constructor(public readonly limit: number) {
    super(`request body exceeds ${limit} bytes`)
    this.name = 'RequestBodyTooLargeError'
  }
}

export const readRequestBody = (
  req: IncomingMessage,
  limit = MAX_REQUEST_BODY_BYTES,
) => {
  const contentLength = Number(req.headers['content-length'])
  if (Number.isFinite(contentLength) && contentLength > limit) {
    req.resume()
    return Promise.reject(new RequestBodyTooLargeError(limit))
  }

  const chunks: Uint8Array[] = []
  let size = 0

  return new Promise<Buffer>((resolve, reject) => {
    const cleanup = () => {
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onError)
      req.off('aborted', onAborted)
    }

    const onData = (chunk: Uint8Array) => {
      size += chunk.byteLength
      if (size > limit) {
        cleanup()
        req.resume()
        reject(new RequestBodyTooLargeError(limit))
        return
      }
      chunks.push(chunk)
    }

    const onEnd = () => {
      cleanup()
      resolve(Buffer.concat(chunks, size))
    }

    const onError = (error: Error) => {
      cleanup()
      reject(error)
    }

    const onAborted = () => {
      cleanup()
      reject(new Error('request aborted'))
    }

    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
  })
}
