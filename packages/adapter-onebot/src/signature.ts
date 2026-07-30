import { Buffer } from 'node:buffer'
import { createHmac, timingSafeEqual } from 'node:crypto'

export type SignatureHeader = string | string[] | undefined
export type SignatureVerification = 'valid' | 'missing' | 'invalid'

const signaturePattern = /^sha1=([0-9a-fA-F]{40})$/

export function verifyOneBotSignature(
  secret: string,
  rawBody: string | Buffer | undefined,
  signature: SignatureHeader,
): SignatureVerification {
  if (signature === undefined) return 'missing'
  if (typeof signature !== 'string') return 'invalid'
  if (typeof rawBody !== 'string' && !Buffer.isBuffer(rawBody)) return 'invalid'

  const match = signaturePattern.exec(signature)
  if (!match) return 'invalid'
  const digest = match[1]
  if (!digest) return 'invalid'

  const actual = Buffer.from(digest, 'hex')
  const expected = createHmac('sha1', secret).update(rawBody).digest()
  return timingSafeEqual(actual, expected) ? 'valid' : 'invalid'
}
