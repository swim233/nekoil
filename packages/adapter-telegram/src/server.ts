import { Adapter, Context, sanitize, Schema, trimSlash } from '@satorijs/core'
import {} from '@cordisjs/plugin-server'
import { TelegramBot } from './bot'
import { handleUpdate } from './utils'
import { buildWebhookPath, buildWebhookUrl, createTelegramWebhookHandler } from './webhook'
import * as Telegram from './types'

export { Telegram }

export class HttpServer<C extends Context = Context> extends Adapter<C, TelegramBot<C>> {
  static inject = ['server']

  async connect(bot: TelegramBot<C, TelegramBot.BaseConfig & HttpServer.Options>) {
    let { path, selfUrl } = bot.config
    path = sanitize(path || '/telegram')
    if (selfUrl) {
      selfUrl = trimSlash(selfUrl)
    } else {
      selfUrl = this.ctx.server.config.selfUrl
    }

    const route = buildWebhookPath(path, bot.selfId)
    const webhook = createTelegramWebhookHandler(bot, bot.config.secretToken, handleUpdate)
    this.ctx.server.post(route, webhook)

    bot.initialize(async (bot) => {
      const info = await bot.internal.setWebhook({
        url: buildWebhookUrl(selfUrl, path, bot.selfId),
        secret_token: bot.config.secretToken,
        drop_pending_updates: true,
      })
      if (!info) throw new Error('Set webhook failed')
      bot.logger.debug('listening updates %c', 'telegram: ' + bot.selfId)
    })
  }
}

export namespace HttpServer {
  export interface Options {
    protocol: 'server'
    path?: string
    selfUrl?: string
    secretToken: string
  }

  export const Options: Schema<Options> = Schema.object({
    protocol: Schema.const('server').required(),
    path: Schema.string().description('服务器监听的路径。').default('/telegram'),
    selfUrl: Schema.string().role('link').description('服务器暴露在公网的地址。缺省时将使用全局配置。'),
    secretToken: Schema.string().min(1).max(256).pattern(/^[A-Za-z0-9_-]+$/).role('secret').description('Telegram webhook 请求的验证令牌。').required(),
  })
}
