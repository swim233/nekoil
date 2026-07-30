import type { CpimgrPayload } from 'nekoil-typedef'
import { Buffer } from 'node:buffer'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer } from 'node:http'
import { argv } from 'node:process'
import { launch } from 'puppeteer-core'
import type { Page } from 'puppeteer-core'
import find from 'puppeteer-finder'
import { readRequestBody, RequestBodyTooLargeError } from './request-body'

const dev = argv.slice(1).includes('--dev')

const browser = await launch({
  executablePath: find() as string,
  headless: !dev,
  args: ['--no-sandbox', '--disable-gpu'],
  defaultViewport: {
    deviceScaleFactor: 2.5,
    width: 432,
    height: dev ? 1000 : 50,
  },
})

const controller = async (req: IncomingMessage, res: ServerResponse) => {
  if (!req.url) {
    console.log('[ctrl] 400 bad request')
    res.writeHead(400)
    res.end('400 bad request')
    return
  }

  const url = new URL(req.url, 'http://dummy')

  if (req.method !== 'POST') {
    console.log('[ctrl] 405 method not allowed')
    res.writeHead(405)
    res.end('405 method not allowed')
    return
  }

  let payload: CpimgrPayload
  try {
    payload = JSON.parse(
      (await readRequestBody(req)).toString('utf8'),
    ) as CpimgrPayload
  } catch (error) {
    const bodyTooLarge = error instanceof RequestBodyTooLargeError
    const status = bodyTooLarge ? 413 : 400
    console.log(`[ctrl] ${status} invalid request body`)
    res.writeHead(status)
    res.end(`${status} ${bodyTooLarge ? 'payload too large' : 'bad request'}`)
    return
  }

  let page: Page
  try {
    page = await browser.newPage()
  } catch (error) {
    console.log('[ctrl] 503 browser unavailable')
    console.log(error)
    res.writeHead(503)
    res.end('503 service unavailable')
    return
  }

  try {
    await page.setExtraHTTPHeaders({
      'Nekoil-Cpssr-Data': Buffer.from(
        JSON.stringify(payload.cpwfData),
      ).toString('base64'),
      'Nekoil-Proxy-Token': payload.proxyToken,
      'Nekoil-Internal-Token': payload.internalToken,
      'Nekoil-SelfUrl-Internal': payload.selfUrlInternal,
      'Nekoil-ShowMoreTip': payload.showMoreTip ? 'true' : '',
    })
    if (!dev) await page.setJavaScriptEnabled(false)
    await page.goto(payload.cpssrUrl)
    await page.waitForNetworkIdle()

    switch (url.pathname) {
      case '/render': {
        const body = (await page.$('#cpimgr-capture'))!
        const clip = (await body.boundingBox())!
        const screenshot = (await page.screenshot({
          clip,
        })) as unknown as Buffer

        res.writeHead(200, {
          'content-type': 'image/png',
        })
        res.end(screenshot)

        break
      }

      case '/measure': {
        // const result: Record<string, BoundingBox> = {}
        // const elements = (await page.evaluate(
        //   "Array.from(document.querySelectorAll('[data-cpimgr-measure]')).map(x => x.getAttribute('data-cpimgr-measure'))",
        // )) as string[]

        // for (const elemId of elements) {
        //   const elem = (await page.$(`[data-cpimgr-measure="${elemId}"]`))!
        //   result[elemId] = (await elem.boundingBox())!
        // }

        const body = (await page.$('#cpimgr-capture'))!
        const clip = (await body.boundingBox())!

        res.writeHead(200, {
          'content-type': 'application/json',
        })
        res.end(
          JSON.stringify({
            height: clip.height,
          }),
        )

        break
      }

      default: {
        console.log('[ctrl] 404 not found')
        res.writeHead(404)
        res.end('404 not found')
        break
      }
    }
  } catch (e) {
    console.log('[puppeteer]')
    console.log(e)

    try {
      res.writeHead(500)
      res.end(Buffer.allocUnsafe(0))
    } catch {
      // Ignore
    }
  } finally {
    if (!dev) {
      try {
        await page.close()
      } catch {
        // Ignore page cleanup errors.
      }
    }
  }
}

createServer((req, res) => {
  void controller(req, res).catch((error: unknown) => {
    console.log('[ctrl] unexpected controller error')
    console.log(error)
    if (res.headersSent) {
      res.destroy()
      return
    }
    res.writeHead(500)
    res.end(Buffer.allocUnsafe(0))
  })
}).listen(5141, '0.0.0.0')
