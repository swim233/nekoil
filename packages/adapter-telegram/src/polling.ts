import { Adapter, Context, Schema, Time, Universal } from '@satorijs/core'
import { TelegramBot } from './bot'
import { handleUpdate } from './utils'

interface PollState {
  offset: number
  timeout?: NodeJS.Timeout
}
interface TelegramError {
  error_code: number
  description: string
}

export class HttpPolling<C extends Context = Context> extends Adapter<
  C,
  TelegramBot<C>
> {
  static reusable = true

  private states = new Map<TelegramBot<C>, PollState>()

  private isCurrent(bot: TelegramBot<C>, state: PollState) {
    return this.states.get(bot) === state && bot.isActive
  }

  private clearState(bot: TelegramBot<C>) {
    const state = this.states.get(bot)
    if (!state) return
    this.states.delete(bot)
    clearTimeout(state.timeout)
  }

  private schedule(
    bot: TelegramBot<C>,
    state: PollState,
    callback: () => void,
    delay: number,
  ) {
    if (!this.isCurrent(bot, state)) return
    state.timeout = setTimeout(() => {
      if (this.isCurrent(bot, state)) callback()
    }, delay)
  }

  async connect(
    bot: TelegramBot<C, TelegramBot.BaseConfig & HttpPolling.Options>,
  ) {
    this.clearState(bot)
    const state: PollState = { offset: 0 }
    this.states.set(bot, state)
    bot.initialize(async () => {
      try {
        let _retryCount = 0
        let _initial = true
        const { retryTimes, retryInterval } = bot.config
        const { url } = await bot.internal.getWebhookInfo()
        if (!this.isCurrent(bot, state)) return
        if (url) {
          bot.logger.warn(
            'Bot currently has a webhook set up, trying to remove it...',
          )
          await bot.internal.setWebhook({ url: '' })
          if (!this.isCurrent(bot, state)) return
        }

        // Test connection / init offset with 0 timeout polling
        const previousUpdates = await bot.internal.getUpdates({
          allowed_updates: [],
          timeout: 0,
        })
        if (!this.isCurrent(bot, state)) return
        previousUpdates.forEach((e) => {
          state.offset = Math.max(state.offset, e.update_id)
        })

        const polling = async () => {
          if (!this.isCurrent(bot, state)) return
          try {
            const updates = await bot.internal.getUpdates({
              offset: state.offset + 1,
              timeout: Math.ceil(bot.config.pollingTimeout / 1000), // in seconds
            })
            if (!this.isCurrent(bot, state)) return
            bot.online()
            _retryCount = 0
            _initial = false

            for (const e of updates) {
              if (!this.isCurrent(bot, state)) return
              state.offset = Math.max(state.offset, e.update_id)
              handleUpdate(e, bot)
            }
            this.schedule(bot, state, polling, 0)
          } catch (e) {
            if (!this.isCurrent(bot, state)) return
            if (!bot.http.isError(e) || !e.response?.data) {
              // Other error
              bot.logger.warn('failed to get updates. reason: %s', e.message)
            } else {
              // Telegram error
              const { error_code, description } = e.response
                .data as TelegramError
              bot.logger.warn(
                'failed to get updates: %c %s',
                error_code,
                description,
              )
            }

            if (_initial && _retryCount > retryTimes) {
              bot.error = e
              return (bot.status = Universal.Status.OFFLINE)
            }
            _retryCount++
            bot.status = Universal.Status.RECONNECT
            this.schedule(bot, state, polling, retryInterval)
          }
        }
        polling()
        bot.logger.debug('listening updates %c', 'telegram: ' + bot.selfId)
      } catch (error) {
        if (this.isCurrent(bot, state)) throw error
      }
    })
  }

  async disconnect(bot: TelegramBot<C>) {
    this.clearState(bot)
  }
}

export namespace HttpPolling {
  export interface Options {
    protocol: 'polling'
    pollingTimeout?: number
    retryTimes?: number
    retryInterval?: number
  }

  export const Options: Schema<Options> = Schema.object({
    protocol: Schema.const('polling').required(
      process.env.KOISHI_ENV !== 'browser',
    ),
    pollingTimeout: Schema.natural()
      .role('ms')
      .default(Time.second * 25)
      .description('通过长轮询获取更新时请求的超时 (单位为毫秒)。'),
    retryTimes: Schema.natural()
      .description('初次连接时的最大重试次数。')
      .default(6),
    retryInterval: Schema.natural()
      .role('ms')
      .default(Time.second * 5)
      .description('长轮询断开后的重试时间间隔 (单位为毫秒)。'),
  })
}
