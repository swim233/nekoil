import type { Middleware } from '@koa/router'
import type { User } from '@tma.js/types'
import type { Context } from 'koishi'
import { Service } from 'koishi'
import type { TelegramBot } from 'koishi-plugin-nekoil-adapter-telegram'
import type { Config } from '../config'
import {
  deriveTelegramWebAppSecret,
  validateTelegramInitData,
} from './tg-init-data'

declare module 'koishi' {
  interface Context {
    nekoilTg: NekoilTgService
  }
}

declare module 'koa' {
  interface BaseContext {
    tgUser: User
  }
}

export class NekoilTgService extends Service {
  constructor(
    ctx: Context,
    private nekoilConfig: Config,
  ) {
    super(ctx, 'nekoilTg')
  }

  #secretKey = undefined as unknown as Buffer

  protected override start = async (): Promise<void> => {
    const tgBot = this.ctx.bots.find(
      (x) => x.platform === 'telegram',
    )! as unknown as TelegramBot

    this.#secretKey = deriveTelegramWebAppSecret(tgBot.config.token)
  }

  public validateInitData = (initData: URLSearchParams) =>
    validateTelegramInitData(
      initData,
      this.#secretKey,
      Math.floor(Date.now() / 1000),
    )

  public middlewareInitData = () =>
    ((c, next) => {
      const nekoilInternalToken = c.request.header['nekoil-internal-token']
      if (
        nekoilInternalToken &&
        !Array.isArray(nekoilInternalToken) &&
        nekoilInternalToken.length &&
        nekoilInternalToken === this.nekoilConfig.internalToken
      )
        return next()

      const initDataRaw = c.request.header['nekoil-init-data']
      if (!initDataRaw || Array.isArray(initDataRaw) || !initDataRaw.length) {
        c.body = {
          code: 2004,
          msg: 'EXXXXX FORBIDDEN',
        }
        return
      }

      const initData = new URLSearchParams(initDataRaw)

      if (!this.validateInitData(initData)) {
        c.body = {
          code: 2004,
          msg: 'EXXXXX FORBIDDEN',
        }
        return
      }

      c.tgUser = JSON.parse(initData.get('user')!) as User

      return next()
    }) satisfies Middleware
}
