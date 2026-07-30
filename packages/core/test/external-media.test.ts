import assert from 'node:assert/strict'
import type { LookupAddress, LookupOptions } from 'node:dns'
import { EventEmitter } from 'node:events'
import type {
  ClientRequest,
  IncomingHttpHeaders,
  IncomingMessage,
  RequestOptions,
} from 'node:http'
import { describe, it } from 'node:test'
import {
  downloadExternalMedia,
  ExternalMediaDownloadError,
  ExternalMediaTooLargeError,
  isPublicIpAddress,
} from '../src/niassets/external-media'
import type {
  ExternalMediaDownloadOptions,
  MediaDnsLookup,
  MediaRequestFactory,
} from '../src/niassets/external-media'

interface Route {
  status?: number
  headers?: IncomingHttpHeaders
  chunks?: readonly (string | Uint8Array)[]
  hang?: boolean
}

interface ObservedRequest {
  url: URL
  options: RequestOptions
}

class FakeResponse extends EventEmitter {
  readonly statusCode: number
  readonly headers: IncomingHttpHeaders
  destroyed = false

  constructor(route: Route) {
    super()
    this.statusCode = route.status ?? 200
    this.headers = route.headers ?? {}
  }

  destroy() {
    this.destroyed = true
    return this
  }
}

class FakeRequest extends EventEmitter {
  destroyed = false

  constructor(private readonly onEnd: () => void) {
    super()
  }

  end() {
    this.onEnd()
    return this
  }

  destroy() {
    this.destroyed = true
    return this
  }
}

const publicLookup: MediaDnsLookup = async () => [
  { address: '93.184.216.34', family: 4 },
]

function fakeTransport(
  routes: Readonly<Record<string, Route>>,
  observed: ObservedRequest[] = [],
): MediaRequestFactory {
  return (url, options, callback) => {
    const request = new FakeRequest(() => {
      const route = routes[url.href]
      if (!route) throw new Error(`Unexpected fake request: ${url.href}`)
      if (route.hang) return

      const response = new FakeResponse(route)
      callback(response as unknown as IncomingMessage)
      queueMicrotask(() => {
        for (const chunk of route.chunks ?? []) {
          if (response.destroyed) return
          response.emit('data', chunk)
        }
        if (!response.destroyed) response.emit('end')
      })
    })
    observed.push({ url: new URL(url), options })
    return request as unknown as ClientRequest
  }
}

function optionsFor(
  routes: Readonly<Record<string, Route>>,
  overrides: ExternalMediaDownloadOptions = {},
  observed: ObservedRequest[] = [],
): ExternalMediaDownloadOptions {
  return {
    lookup: publicLookup,
    request: fakeTransport(routes, observed),
    ...overrides,
  }
}

async function rejectsWithCode(
  source: string,
  code: ExternalMediaDownloadError['code'],
  options: ExternalMediaDownloadOptions,
) {
  await assert.rejects(
    downloadExternalMedia(source, options),
    (error: unknown) =>
      error instanceof ExternalMediaDownloadError && error.code === code,
  )
}

void describe('external media URL and address policy', () => {
  void it('rejects unsupported protocols, credentials, and invalid ports', async () => {
    const options = optionsFor({})
    await rejectsWithCode('file:///etc/passwd', 'invalid-url', options)
    await rejectsWithCode(
      'https://user:secret@images.example/a.png',
      'invalid-url',
      options,
    )
    await rejectsWithCode(
      'https://images.example:0/a.png',
      'invalid-url',
      options,
    )
    await rejectsWithCode(
      'https://images.example:65536/a.png',
      'invalid-url',
      options,
    )
    await rejectsWithCode(
      'http://localhost/a.png',
      'blocked-destination',
      options,
    )
  })

  void it('rejects private, local, special, and mapped addresses', () => {
    for (const address of [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '192.168.0.1',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      'fc00::1',
      'fe80::1',
      'ff02::1',
      '2001:db8::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
    ]) {
      assert.equal(isPublicIpAddress(address), false, address)
    }
  })

  void it('accepts ordinary public IPv4 and IPv6 addresses', () => {
    for (const address of [
      '8.8.8.8',
      '93.184.216.34',
      '2001:4860:4860::8888',
      '2606:4700:4700::1111',
    ]) {
      assert.equal(isPublicIpAddress(address), true, address)
    }
  })

  void it('rejects unusual numeric literals after URL normalization', async () => {
    const options = optionsFor({})
    for (const source of [
      'http://2130706433/a.png',
      'http://0x7f000001/a.png',
      'http://0177.0.0.1/a.png',
    ]) {
      await rejectsWithCode(source, 'blocked-destination', options)
    }
  })

  void it('rejects empty and mixed-public DNS results before requesting', async () => {
    const observed: ObservedRequest[] = []
    const request = fakeTransport({}, observed)
    await rejectsWithCode('https://empty.example/a.png', 'dns-resolution', {
      lookup: async () => [],
      request,
    })
    await rejectsWithCode(
      'https://mixed.example/a.png',
      'blocked-destination',
      {
        lookup: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '127.0.0.1', family: 4 },
        ],
        request,
      },
    )
    assert.equal(observed.length, 0)
  })
})

void describe('external media transport', () => {
  void it('pins the chosen validated address without changing the URL hostname', async () => {
    const observed: ObservedRequest[] = []
    const request: MediaRequestFactory = (url, requestOptions, callback) => {
      const lookup = requestOptions.lookup
      assert.ok(lookup)
      let pinned: string | LookupAddress[] | undefined
      let family: number | undefined
      lookup(
        url.hostname,
        { all: false } as LookupOptions,
        (_error, address, addressFamily) => {
          pinned = address
          family = addressFamily
        },
      )
      assert.equal(pinned, '93.184.216.34')
      assert.equal(family, 4)
      assert.equal(url.hostname, 'images.example')
      assert.equal(requestOptions.agent, false)
      assert.deepEqual(requestOptions.headers, {
        accept: 'image/*,*/*;q=0.8',
      })
      return fakeTransport(
        {
          'https://images.example/a.png': {
            headers: { 'content-type': 'image/png' },
            chunks: ['ok'],
          },
        },
        observed,
      )(url, requestOptions, callback)
    }

    const file = await downloadExternalMedia('https://images.example/a.png', {
      lookup: publicLookup,
      request,
    })
    assert.equal(Buffer.from(file.data).toString(), 'ok')
    assert.equal(observed.length, 1)
  })

  void it('re-resolves and pins each public redirect hop', async () => {
    const hostnames: string[] = []
    const observed: ObservedRequest[] = []
    const lookup: MediaDnsLookup = async (hostname) => {
      hostnames.push(hostname)
      return hostname === 'images.example'
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '2606:4700:4700::1111', family: 6 }]
    }
    const routes = {
      'https://images.example/start': {
        status: 302,
        headers: { location: 'https://cdn.example/final.png' },
      },
      'https://cdn.example/final.png': {
        headers: { 'content-type': 'image/png' },
        chunks: ['redirected'],
      },
    }

    const file = await downloadExternalMedia('https://images.example/start', {
      lookup,
      request: fakeTransport(routes, observed),
    })
    assert.deepEqual(hostnames, ['images.example', 'cdn.example'])
    assert.deepEqual(
      observed.map(({ url }) => url.href),
      ['https://images.example/start', 'https://cdn.example/final.png'],
    )
    assert.equal(Buffer.from(file.data).toString(), 'redirected')
  })

  void it('resolves relative redirects against the current public URL', async () => {
    const observed: ObservedRequest[] = []
    const routes = {
      'https://images.example/dir/start': {
        status: 301,
        headers: { location: '../final.jpg' },
      },
      'https://images.example/final.jpg': {
        headers: { 'content-type': 'image/jpeg' },
        chunks: ['jpg'],
      },
    }

    const file = await downloadExternalMedia(
      'https://images.example/dir/start',
      optionsFor(routes, {}, observed),
    )
    assert.equal(observed[1]!.url.href, 'https://images.example/final.jpg')
    assert.equal(file.filename, 'final.jpg')
  })

  void it('rejects redirects to private destinations before a second request', async () => {
    const observed: ObservedRequest[] = []
    await rejectsWithCode(
      'https://images.example/start',
      'blocked-destination',
      optionsFor(
        {
          'https://images.example/start': {
            status: 302,
            headers: { location: 'http://127.0.0.1/admin' },
          },
        },
        {},
        observed,
      ),
    )
    assert.equal(observed.length, 1)
  })

  void it('stops redirect loops at the configured limit', async () => {
    const observed: ObservedRequest[] = []
    await rejectsWithCode(
      'https://images.example/a',
      'redirect-limit',
      optionsFor(
        {
          'https://images.example/a': {
            status: 302,
            headers: { location: '/b' },
          },
          'https://images.example/b': {
            status: 302,
            headers: { location: '/a' },
          },
        },
        { maxRedirects: 1 },
        observed,
      ),
    )
    assert.equal(observed.length, 2)
  })

  void it('times out a request that never produces response headers', async () => {
    await rejectsWithCode(
      'https://images.example/slow',
      'timeout',
      optionsFor(
        { 'https://images.example/slow': { hang: true } },
        { timeoutMs: 5 },
      ),
    )
  })

  void it('rejects declared and streaming bodies over the byte ceiling', async () => {
    await assert.rejects(
      downloadExternalMedia(
        'https://images.example/declared.png',
        optionsFor(
          {
            'https://images.example/declared.png': {
              headers: {
                'content-length': '5',
                'content-disposition': 'attachment; filename="large.png"',
              },
            },
          },
          { maxBytes: 4 },
        ),
      ),
      (error: unknown) =>
        error instanceof ExternalMediaTooLargeError &&
        error.filename === 'large.png',
    )

    await assert.rejects(
      downloadExternalMedia(
        'https://images.example/chunked.png',
        optionsFor(
          {
            'https://images.example/chunked.png': {
              chunks: ['123', '45'],
            },
          },
          { maxBytes: 4 },
        ),
      ),
      ExternalMediaTooLargeError,
    )
  })

  void it('returns sanitized file metadata and the complete successful body', async () => {
    const file = await downloadExternalMedia(
      'https://images.example/fallback.bin',
      optionsFor({
        'https://images.example/fallback.bin': {
          headers: {
            'content-type': 'image/png; charset=binary',
            'content-disposition':
              "attachment; filename*=UTF-8''..%2Fcat%20pic.png",
          },
          chunks: [Buffer.from([1, 2]), new Uint8Array([3, 4])],
        },
      }),
    )

    assert.equal(file.filename, '_cat pic.png')
    assert.equal(file.type, 'image/png')
    assert.deepEqual([...new Uint8Array(file.data)], [1, 2, 3, 4])
  })
})
