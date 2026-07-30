import type { BinaryLike } from 'node:crypto'
import { createHmac, timingSafeEqual } from 'node:crypto'

/** Telegram WebApp init data is accepted for at most one hour after signing. */
export const TELEGRAM_INIT_DATA_MAX_AGE_SECONDS = 60 * 60

const SHA256_HEX_PATTERN = /^[0-9a-fA-F]{64}$/
const UNIX_SECONDS_PATTERN = /^\d+$/

export const deriveTelegramWebAppSecret = (botToken: BinaryLike): Buffer =>
  createHmac('sha256', 'WebAppData').update(botToken).digest()

export const validateTelegramInitData = (
  initData: URLSearchParams,
  secretKey: BinaryLike,
  nowUnixSeconds: number,
): boolean => {
  if (!Number.isSafeInteger(nowUnixSeconds) || nowUnixSeconds < 0) return false

  let hash: string | undefined
  let authDateRaw: string | undefined
  let hashCount = 0
  let authDateCount = 0
  const values: string[] = []

  initData.forEach((value, key) => {
    if (key === 'hash') {
      hash = value
      hashCount += 1
      return
    }

    if (key === 'auth_date') {
      authDateRaw = value
      authDateCount += 1
    }

    values.push(`${key}=${value}`)
  })

  if (
    hashCount !== 1 ||
    hash === undefined ||
    !SHA256_HEX_PATTERN.test(hash) ||
    authDateCount !== 1 ||
    authDateRaw === undefined ||
    !UNIX_SECONDS_PATTERN.test(authDateRaw)
  )
    return false

  const authDate = Number(authDateRaw)
  if (!Number.isSafeInteger(authDate) || authDate < 0) return false
  if (authDate > nowUnixSeconds) return false
  if (nowUnixSeconds - authDate > TELEGRAM_INIT_DATA_MAX_AGE_SECONDS)
    return false

  values.sort()

  const suppliedHash = Buffer.from(hash, 'hex')
  if (suppliedHash.length !== 32) return false

  const expectedHash = createHmac('sha256', secretKey)
    .update(values.join('\n'))
    .digest()

  return timingSafeEqual(suppliedHash, expectedHash)
}
