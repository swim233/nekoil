import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  assertWebhookSecret,
  buildWebhookPath,
  buildWebhookUrl,
  createTelegramWebhookHandler,
  createWebhookSecretVerifier,
  TELEGRAM_WEBHOOK_SECRET_HEADER,
} from '../src/webhook'
import type { TelegramWebhookContext } from '../src/webhook'

describe('Telegram webhook URL construction', () => {
  test('uses only an encoded selfId path segment', () => {
    const token = '123456:bot-token-must-not-leak'
    const selfId = 'bot/id +?'
    const path = buildWebhookPath('/telegram', selfId)
    const url = buildWebhookUrl('https://example.com', '/telegram', selfId)

    assert.equal(path, '/telegram/bot%2Fid%20%2B%3F')
    assert.equal(url, 'https://example.com/telegram/bot%2Fid%20%2B%3F')
    assert.equal(url.includes(token), false)
    assert.equal(url.includes('?'), false)
  })
})

describe('Telegram webhook secret validation', () => {
  test('accepts the documented length boundaries and charset', () => {
    assert.doesNotThrow(() => {
      assertWebhookSecret('A')
    })
    assert.doesNotThrow(() => {
      assertWebhookSecret('a0_-'.repeat(64))
    })
  })

  test('rejects values outside the documented contract', () => {
    for (const secret of [
      '',
      'a'.repeat(257),
      'contains space',
      'contains.dot',
      'ümlaut',
      undefined,
      ['secret'],
    ]) {
      assert.throws(() => {
        assertWebhookSecret(secret)
      })
    }
  })
})

describe('Telegram webhook callbacks', () => {
  const secretToken = 'Valid_secret-123'

  test('dispatches a valid callback and keeps the OK response', async () => {
    const bot = { selfId: '123456' }
    const payload = { update_id: 1 }
    const calls: unknown[][] = []
    const handler = createTelegramWebhookHandler(
      bot,
      secretToken,
      async (...args) => {
        calls.push(args)
      },
    )
    const ctx: TelegramWebhookContext<typeof payload> = {
      request: {
        body: payload,
        headers: { [TELEGRAM_WEBHOOK_SECRET_HEADER]: secretToken },
      },
    }

    await handler(ctx)

    assert.equal(ctx.body, 'OK')
    assert.equal(ctx.status, undefined)
    assert.deepEqual(calls, [[payload, bot]])
  })

  test('rejects missing, array, wrong-length, wrong-value, and malformed headers before dispatch', async () => {
    const rejectedHeaders = [
      undefined,
      [secretToken],
      'short',
      'Valid_secret-124',
      'Invalid,secret',
    ]

    for (const header of rejectedHeaders) {
      let dispatchCount = 0
      const handler = createTelegramWebhookHandler(
        { selfId: '123456' },
        secretToken,
        async () => {
          dispatchCount++
        },
      )
      const ctx: TelegramWebhookContext<{ update_id: number }> = {
        request: {
          body: { update_id: 1 },
          headers: { [TELEGRAM_WEBHOOK_SECRET_HEADER]: header },
        },
      }

      await handler(ctx)

      assert.equal(ctx.status, 403)
      assert.equal(ctx.body, undefined)
      assert.equal(dispatchCount, 0)
    }
  })

  test('isolates routes and secrets for separate bots', async () => {
    const botA = { selfId: 'bot/a' }
    const botB = { selfId: 'bot b' }
    const secretA = 'A'.repeat(32)
    const secretB = 'B'.repeat(32)
    const dispatched: string[] = []
    const handlerA = createTelegramWebhookHandler(
      botA,
      secretA,
      async (_, bot) => {
        dispatched.push(bot.selfId)
      },
    )
    const handlerB = createTelegramWebhookHandler(
      botB,
      secretB,
      async (_, bot) => {
        dispatched.push(bot.selfId)
      },
    )

    assert.notEqual(
      buildWebhookPath('/telegram', botA.selfId),
      buildWebhookPath('/telegram', botB.selfId),
    )
    assert.equal(createWebhookSecretVerifier(secretA)(secretB), false)

    const wrongSecretContext: TelegramWebhookContext<{ update_id: number }> = {
      request: {
        body: { update_id: 2 },
        headers: { [TELEGRAM_WEBHOOK_SECRET_HEADER]: secretA },
      },
    }
    await handlerB(wrongSecretContext)
    assert.equal(wrongSecretContext.status, 403)
    assert.deepEqual(dispatched, [])

    await handlerA({
      request: {
        body: { update_id: 3 },
        headers: { [TELEGRAM_WEBHOOK_SECRET_HEADER]: secretA },
      },
    })
    await handlerB({
      request: {
        body: { update_id: 4 },
        headers: { [TELEGRAM_WEBHOOK_SECRET_HEADER]: secretB },
      },
    })
    assert.deepEqual(dispatched, ['bot/a', 'bot b'])
  })
})
