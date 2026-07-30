import { Adapter, Context, HTTP, Schema } from 'koishi'
import {} from '@koishijs/plugin-server'
import { OneBotBot } from './bot'
import { dispatchSession } from './utils'
import { verifyOneBotSignature } from './signature'

export class HttpServer<C extends Context = Context> extends Adapter<
  C,
  OneBotBot<C>
> {
  static inject = ['server']

  declare bots: OneBotBot<C>[]

  async fork(ctx: C, bot: OneBotBot<C, OneBotBot.Config & HttpServer.Options>) {
    super.fork(ctx, bot)
    const config = bot.config
    const { endpoint, token } = config
    if (!endpoint) return

    const http = ctx.http.extend(config).extend({
      headers: {
        Authorization: `Token ${token}`,
      },
    })

    bot.internal._request = async (action, params) => {
      return http.post('/' + action, params)
    }

    return bot.initialize()
  }

  async connect(bot: OneBotBot<C, OneBotBot.Config & HttpServer.Options>) {
    const { secret, path = '/onebot' } = bot.config
    if (typeof secret !== 'string' || !secret.length) {
      throw new Error('OneBot HTTP callback mode requires a non-empty secret')
    }

    this.ctx.server.post(path, (ctx) => {
      const signature = ctx.headers['x-signature']
      const rawBody = ctx.request.body?.[Symbol.for('unparsedBody')]
      const verification = verifyOneBotSignature(secret, rawBody, signature)
      if (verification === 'missing') return (ctx.status = 401)
      if (verification === 'invalid') return (ctx.status = 403)

      const selfId = ctx.headers['x-self-id']
      if (typeof selfId !== 'string') return (ctx.status = 403)

      const bot = this.bots.find((bot) => bot.selfId === selfId)
      if (!bot) return (ctx.status = 403)

      bot.logger.debug('[receive] %o', ctx.request.body)
      dispatchSession(bot, ctx.request.body)
    })
  }
}

export namespace HttpServer {
  export interface Options extends HTTP.Config {
    protocol: 'http'
    path?: string
    secret: string
  }

  export const Options: Schema<Options> = Schema.intersect([
    Schema.object({
      protocol: Schema.const('http').required(),
      path: Schema.string()
        .description('服务器监听的路径。')
        .default('/onebot'),
      secret: Schema.string()
        .min(1)
        .description(
          '接收事件推送时用于验证的字段，应该与 OneBot 的 secret 配置保持一致。',
        )
        .role('secret')
        .required(),
    }).description('连接设置'),
    HTTP.createConfig(true),
  ])
}
