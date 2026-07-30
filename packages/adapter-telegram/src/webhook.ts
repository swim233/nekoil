import { timingSafeEqual } from 'node:crypto'

export const TELEGRAM_WEBHOOK_SECRET_HEADER = 'x-telegram-bot-api-secret-token'
export const TELEGRAM_WEBHOOK_SECRET_PATTERN = /^[A-Za-z0-9_-]{1,256}$/

export type TelegramWebhookSecretHeader = string | string[] | undefined

export interface TelegramWebhookContext<T> {
  request: {
    body: T
    headers: Record<string, TelegramWebhookSecretHeader>
  }
  status?: number
  body?: unknown
}

export function assertWebhookSecret(
  secretToken: unknown,
): asserts secretToken is string {
  if (
    typeof secretToken !== 'string' ||
    !TELEGRAM_WEBHOOK_SECRET_PATTERN.test(secretToken)
  ) {
    throw new Error(
      'Telegram webhook secretToken must contain 1-256 characters from A-Z, a-z, 0-9, _ or -',
    )
  }
}

export function buildWebhookPath(basePath: string, selfId: string) {
  return `${basePath}/${encodeURIComponent(selfId)}`
}

export function buildWebhookUrl(
  selfUrl: string,
  basePath: string,
  selfId: string,
) {
  return selfUrl + buildWebhookPath(basePath, selfId)
}

export function createWebhookSecretVerifier(secretToken: unknown) {
  assertWebhookSecret(secretToken)
  const expected = Buffer.from(secretToken)

  return (header: TelegramWebhookSecretHeader) => {
    if (
      typeof header !== 'string' ||
      !TELEGRAM_WEBHOOK_SECRET_PATTERN.test(header)
    )
      return false
    if (header.length !== secretToken.length) return false
    const actual = Buffer.from(header)
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    )
  }
}

export function createTelegramWebhookHandler<TBot, TUpdate>(
  bot: TBot,
  secretToken: unknown,
  handleUpdate: (payload: TUpdate, bot: TBot) => Promise<unknown>,
) {
  const verifySecret = createWebhookSecretVerifier(secretToken)

  return async (ctx: TelegramWebhookContext<TUpdate>) => {
    const header = ctx.request.headers[TELEGRAM_WEBHOOK_SECRET_HEADER]
    if (!verifySecret(header)) {
      ctx.status = 403
      return
    }

    ctx.body = 'OK'
    await handleUpdate(ctx.request.body, bot)
  }
}
