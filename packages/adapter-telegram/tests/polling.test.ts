import { Context, Universal } from '@satorijs/core'
import { TelegramBot } from '../src/bot'
import { HttpPolling } from '../src/polling'
import * as Telegram from '../src/types'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

interface GetUpdatesRequest {
  allowed_updates?: unknown[]
  offset?: number
  timeout: number
}

function deferred<T>(): Deferred<T> {
  let resolve!: Deferred<T>['resolve']
  let reject!: Deferred<T>['reject']
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

async function flushMicrotasks() {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve()
  }
}

class FakeSession {
  event: Record<string, unknown> = {}
  update?: Telegram.Update

  setInternal(_platform: string, update: Telegram.Update) {
    this.update = update
  }
}

class FakeBot {
  config: HttpPolling.Options
  error?: unknown
  isActive = true
  status = Universal.Status.CONNECT
  selfId: string
  dispatched: number[] = []
  responses: Promise<Telegram.Update[]>[] = []

  logger = {
    debug: jest.fn(),
    warn: jest.fn(),
  }

  http = {
    isError: jest.fn(() => false),
  }

  internal = {
    getWebhookInfo: jest.fn(async () => ({ url: '' })),
    setWebhook: jest.fn(async () => true),
    getUpdates: jest.fn((_request: GetUpdatesRequest) => {
      const response = this.responses.shift()
      if (!response)
        throw new Error(`missing getUpdates response for ${this.selfId}`)
      return response
    }),
  }

  constructor(selfId: string, retryTimes = 6) {
    this.selfId = selfId
    this.config = {
      protocol: 'polling',
      pollingTimeout: 25_000,
      retryTimes,
      retryInterval: 5_000,
    }
  }

  initialize(callback: () => Promise<void>) {
    return callback()
  }

  online() {
    this.status = Universal.Status.ONLINE
    this.error = undefined
  }

  session() {
    return new FakeSession()
  }

  dispatch(session: FakeSession) {
    if (session.update) this.dispatched.push(session.update.update_id)
  }

  enqueue(updates: Telegram.Update[] | Promise<Telegram.Update[]>) {
    this.responses.push(Promise.resolve(updates))
  }
}

type PollingTelegramBot = TelegramBot<
  Context,
  TelegramBot.BaseConfig & HttpPolling.Options
>

function asTelegramBot(bot: FakeBot) {
  return bot as unknown as PollingTelegramBot
}

describe('HttpPolling per-bot state', () => {
  let adapter: HttpPolling

  beforeEach(() => {
    jest.useFakeTimers()
    adapter = new HttpPolling({} as Context)
  })

  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  test('keeps offsets and scheduled polls independent across reusable bots', async () => {
    const botA = new FakeBot('A')
    const botB = new FakeBot('B')
    const pollA = deferred<Telegram.Update[]>()
    const pollB = deferred<Telegram.Update[]>()
    const nextB = deferred<Telegram.Update[]>()
    botA.enqueue([{ update_id: 10 }])
    botA.enqueue(pollA.promise)
    botB.enqueue([{ update_id: 100 }])
    botB.enqueue(pollB.promise)
    botB.enqueue(nextB.promise)

    await adapter.connect(asTelegramBot(botA))
    await adapter.connect(asTelegramBot(botB))
    await flushMicrotasks()

    expect(botA.internal.getUpdates).toHaveBeenNthCalledWith(2, {
      offset: 11,
      timeout: 25,
    })
    expect(botB.internal.getUpdates).toHaveBeenNthCalledWith(2, {
      offset: 101,
      timeout: 25,
    })

    pollA.resolve([{ update_id: 12 }])
    pollB.resolve([{ update_id: 105 }])
    await flushMicrotasks()

    expect(botA.dispatched).toEqual([12])
    expect(botB.dispatched).toEqual([105])
    expect(jest.getTimerCount()).toBe(2)

    await adapter.disconnect(asTelegramBot(botA))
    expect(jest.getTimerCount()).toBe(1)

    jest.runOnlyPendingTimers()
    await flushMicrotasks()
    expect(botA.internal.getUpdates).toHaveBeenCalledTimes(2)
    expect(botB.internal.getUpdates).toHaveBeenNthCalledWith(3, {
      offset: 106,
      timeout: 25,
    })

    await adapter.disconnect(asTelegramBot(botB))
  })

  test('invalidates disconnected and reconnected in-flight generations', async () => {
    const bot = new FakeBot('A')
    const oldPoll = deferred<Telegram.Update[]>()
    const currentPoll = deferred<Telegram.Update[]>()
    bot.enqueue([{ update_id: 10 }])
    bot.enqueue(oldPoll.promise)
    bot.enqueue([{ update_id: 50 }])
    bot.enqueue(currentPoll.promise)

    await adapter.connect(asTelegramBot(bot))
    await flushMicrotasks()
    await adapter.disconnect(asTelegramBot(bot))
    await adapter.connect(asTelegramBot(bot))
    await flushMicrotasks()

    expect(bot.internal.getUpdates).toHaveBeenNthCalledWith(4, {
      offset: 51,
      timeout: 25,
    })

    oldPoll.resolve([{ update_id: 999 }])
    await flushMicrotasks()
    expect(bot.dispatched).toEqual([])
    expect(jest.getTimerCount()).toBe(0)

    currentPoll.resolve([{ update_id: 51 }])
    await flushMicrotasks()
    expect(bot.dispatched).toEqual([51])
    expect(jest.getTimerCount()).toBe(1)

    await adapter.disconnect(asTelegramBot(bot))
    await adapter.disconnect(asTelegramBot(bot))
    expect(jest.getTimerCount()).toBe(0)
  })

  test('keeps retry counters and statuses local to each bot', async () => {
    const botA = new FakeBot('A', 0)
    const botB = new FakeBot('B', 6)
    const firstA = deferred<Telegram.Update[]>()
    const retryA = deferred<Telegram.Update[]>()
    const firstB = deferred<Telegram.Update[]>()
    botA.enqueue([])
    botA.enqueue(firstA.promise)
    botA.enqueue(retryA.promise)
    botB.enqueue([])
    botB.enqueue(firstB.promise)

    await adapter.connect(asTelegramBot(botA))
    await adapter.connect(asTelegramBot(botB))
    await flushMicrotasks()

    firstA.reject(new Error('A first failure'))
    await flushMicrotasks()
    expect(botA.status).toBe(Universal.Status.RECONNECT)
    expect(botB.status).toBe(Universal.Status.CONNECT)
    expect(jest.getTimerCount()).toBe(1)

    jest.runOnlyPendingTimers()
    await flushMicrotasks()
    retryA.reject(new Error('A retry failure'))
    await flushMicrotasks()
    expect(botA.status).toBe(Universal.Status.OFFLINE)
    expect(botB.status).toBe(Universal.Status.CONNECT)
    expect(jest.getTimerCount()).toBe(0)

    firstB.reject(new Error('B first failure'))
    await flushMicrotasks()
    expect(botA.status).toBe(Universal.Status.OFFLINE)
    expect(botB.status).toBe(Universal.Status.RECONNECT)
    expect(jest.getTimerCount()).toBe(1)

    await adapter.disconnect(asTelegramBot(botA))
    await adapter.disconnect(asTelegramBot(botB))
  })
})
