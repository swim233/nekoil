import { createHmac, timingSafeEqual } from 'node:crypto'
import { TextDecoder } from 'node:util'

const VERSION = 'v1'
const KEY_DOMAIN = 'nekoil.telegram.file-proxy.key.v1'
const SIGNATURE_DOMAIN = 'nekoil.telegram.file-proxy.token.v1\0'
const BASE64URL = /^[A-Za-z0-9_-]+$/
const SIGNATURE_LENGTH = 32
const utf8Decoder = new TextDecoder('utf-8', { fatal: true })

function signPayload(payload: string, botToken: string) {
  const signingKey = createHmac('sha256', botToken).update(KEY_DOMAIN).digest()
  return createHmac('sha256', signingKey)
    .update(SIGNATURE_DOMAIN)
    .update(payload)
    .digest()
}

function decodeBase64Url(value: string) {
  if (!value || !BASE64URL.test(value)) return
  const decoded = Buffer.from(value, 'base64url')
  if (decoded.toString('base64url') !== value) return
  return decoded
}

export function createTelegramFileToken(filePath: string, botToken: string) {
  if (!filePath) throw new TypeError('Telegram file path must not be empty')
  const payloadBytes = Buffer.from(filePath, 'utf8')
  if (utf8Decoder.decode(payloadBytes) !== filePath) {
    throw new TypeError('Telegram file path must be valid UTF-8')
  }
  const payload = payloadBytes.toString('base64url')
  const signature = signPayload(payload, botToken).toString('base64url')
  return `${VERSION}.${payload}.${signature}`
}

export function verifyTelegramFileToken(token: unknown, botToken: string) {
  if (typeof token !== 'string') return
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== VERSION) return
  const payload = decodeBase64Url(parts[1])
  const signature = decodeBase64Url(parts[2])
  if (!payload?.length || signature?.length !== SIGNATURE_LENGTH) return

  const expected = signPayload(parts[1], botToken)
  if (!timingSafeEqual(signature, expected)) return

  try {
    const filePath = utf8Decoder.decode(payload)
    if (!filePath) return
    return filePath
  } catch {
    return
  }
}

export async function loadTelegramFileToken<T>(
  token: unknown,
  botToken: string,
  loader: (filePath: string) => Promise<T>,
) {
  const filePath = verifyTelegramFileToken(token, botToken)
  if (filePath === undefined) return
  return loader(filePath)
}
