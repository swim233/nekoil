import type { FileResponse } from '@koishijs/plugin-http'
import type { LookupAddress, LookupOptions } from 'node:dns'
import { lookup as dnsLookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'

export const MAX_MEDIA_BYTES = 64 * 1024 * 1024
export const DEFAULT_MEDIA_TIMEOUT_MS = 10_000
export const DEFAULT_MEDIA_REDIRECTS = 5

export type ExternalMediaErrorCode =
  | 'invalid-url'
  | 'blocked-destination'
  | 'dns-resolution'
  | 'timeout'
  | 'redirect'
  | 'redirect-limit'
  | 'response-status'
  | 'response-error'
  | 'response-too-large'

export class ExternalMediaDownloadError extends Error {
  constructor(public readonly code: ExternalMediaErrorCode) {
    super('External media download rejected.')
    this.name = 'ExternalMediaDownloadError'
  }
}

export class ExternalMediaTooLargeError extends ExternalMediaDownloadError {
  constructor(public readonly filename: string) {
    super('response-too-large')
    this.name = 'ExternalMediaTooLargeError'
  }
}

export type MediaDnsLookup = (
  hostname: string,
) => Promise<readonly LookupAddress[]>

export type MediaRequestFactory = (
  url: URL,
  options: RequestOptions,
  callback: (response: IncomingMessage) => void,
) => ClientRequest

export interface ExternalMediaDownloadOptions {
  lookup?: MediaDnsLookup
  request?: MediaRequestFactory
  timeoutMs?: number
  maxRedirects?: number
  maxBytes?: number
}

interface PinnedDestination {
  address: string
  family: 4 | 6
}

interface RedirectResponse {
  location: string
}

const blockedIpv4Ranges: readonly (readonly [number, number])[] = (
  [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.31.196.0', 24],
    ['192.52.193.0', 24],
    ['192.88.99.0', 24],
    ['192.168.0.0', 16],
    ['192.175.48.0', 24],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 3],
  ] satisfies readonly (readonly [string, number])[]
).map(([address, prefix]) => [ipv4ToNumber(address), prefix] as const)

const blockedIpv6Ranges: readonly (readonly [Uint8Array, number])[] = (
  [
    ['::', 96],
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001::', 23],
    ['2001:db8::', 32],
    ['2002::', 16],
    ['2620:4f:8000::', 48],
    ['3ffe::', 16],
    ['3fff::', 20],
    ['5f00::', 16],
    ['fc00::', 7],
    ['fe80::', 10],
    ['fec0::', 10],
    ['ff00::', 8],
  ] satisfies readonly (readonly [string, number])[]
).map(([address, prefix]) => [ipv6ToBytes(address), prefix] as const)

const defaultLookup: MediaDnsLookup = async (hostname) =>
  await dnsLookup(hostname, { all: true, verbatim: true })

const defaultRequest: MediaRequestFactory = (url, options, callback) =>
  url.protocol === 'https:'
    ? httpsRequest(url, options, callback)
    : httpRequest(url, options, callback)

export async function downloadExternalMedia(
  source: string,
  options: ExternalMediaDownloadOptions = {},
): Promise<FileResponse> {
  const lookup = options.lookup ?? defaultLookup
  const request = options.request ?? defaultRequest
  const timeoutMs = positiveInteger(options.timeoutMs, DEFAULT_MEDIA_TIMEOUT_MS)
  const maxRedirects = nonNegativeInteger(
    options.maxRedirects,
    DEFAULT_MEDIA_REDIRECTS,
  )
  const maxBytes = positiveInteger(options.maxBytes, MAX_MEDIA_BYTES)

  let current = parseMediaUrl(source)

  for (let redirectCount = 0; ; redirectCount++) {
    const destination = await resolveDestination(current, lookup, timeoutMs)
    const response = await requestHop(
      current,
      destination,
      request,
      timeoutMs,
      maxBytes,
    )

    if (!('location' in response)) return response
    if (redirectCount >= maxRedirects)
      throw new ExternalMediaDownloadError('redirect-limit')

    try {
      current = parseMediaUrl(new URL(response.location, current).href)
    } catch (error) {
      if (error instanceof ExternalMediaDownloadError) throw error
      throw new ExternalMediaDownloadError('redirect')
    }
  }
}

export function isPublicIpAddress(address: string): boolean {
  if (address.includes('%')) return false

  const family = isIP(address)
  if (family === 4) return isPublicIpv4(address)
  if (family !== 6) return false

  const bytes = ipv6ToBytes(address)
  if (isIpv4Mapped(bytes)) {
    return isPublicIpv4(`${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`)
  }

  return !blockedIpv6Ranges.some(([network, prefix]) =>
    matchesPrefix(bytes, network, prefix),
  )
}

function parseMediaUrl(source: string): URL {
  let url: URL
  try {
    url = new URL(source)
  } catch {
    throw new ExternalMediaDownloadError('invalid-url')
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new ExternalMediaDownloadError('invalid-url')
  if (url.username || url.password)
    throw new ExternalMediaDownloadError('invalid-url')
  if (url.port === '0') throw new ExternalMediaDownloadError('invalid-url')

  const hostname = unbracketHostname(url.hostname)
  if (!hostname) throw new ExternalMediaDownloadError('invalid-url')

  const family = isIP(hostname)
  if (family) {
    if (!isPublicIpAddress(hostname))
      throw new ExternalMediaDownloadError('blocked-destination')
  } else {
    const dnsName = hostname.endsWith('.') ? hostname.slice(0, -1) : hostname
    const normalizedName = dnsName.toLowerCase()
    if (!isValidDnsHostname(dnsName))
      throw new ExternalMediaDownloadError('invalid-url')
    if (normalizedName === 'localhost' || normalizedName.endsWith('.localhost'))
      throw new ExternalMediaDownloadError('blocked-destination')
  }

  return url
}

async function resolveDestination(
  url: URL,
  lookup: MediaDnsLookup,
  timeoutMs: number,
): Promise<PinnedDestination> {
  const hostname = unbracketHostname(url.hostname)
  const literalFamily = isIP(hostname)
  if (literalFamily) {
    return { address: hostname, family: literalFamily as 4 | 6 }
  }

  let answers: readonly LookupAddress[]
  try {
    answers = await withTimeout(lookup(hostname), timeoutMs)
  } catch {
    throw new ExternalMediaDownloadError('dns-resolution')
  }

  if (!answers.length) throw new ExternalMediaDownloadError('dns-resolution')

  const validated = answers.map((answer) => {
    const family = isIP(answer.address)
    if (
      (family !== 4 && family !== 6) ||
      family !== answer.family ||
      !isPublicIpAddress(answer.address)
    )
      throw new ExternalMediaDownloadError('blocked-destination')

    return { address: answer.address, family } as PinnedDestination
  })

  return validated[0]!
}

function requestHop(
  url: URL,
  destination: PinnedDestination,
  requestFactory: MediaRequestFactory,
  timeoutMs: number,
  maxBytes: number,
): Promise<FileResponse | RedirectResponse> {
  return new Promise((resolve, reject) => {
    let settled = false
    let responseTimer: NodeJS.Timeout | undefined
    let request: ClientRequest | undefined

    const settleReject = (error: ExternalMediaDownloadError) => {
      if (settled) return
      settled = true
      clearTimeout(responseTimer)
      request?.destroy()
      reject(error)
    }

    const pinnedLookup = (
      _hostname: string,
      lookupOptions: LookupOptions,
      callback: (
        error: NodeJS.ErrnoException | null,
        address: string | LookupAddress[],
        family?: number,
      ) => void,
    ) => {
      if (lookupOptions.all) {
        callback(null, [destination])
      } else {
        callback(null, destination.address, destination.family)
      }
    }

    const requestOptions: RequestOptions = {
      method: 'GET',
      agent: false,
      family: destination.family,
      lookup: pinnedLookup,
      headers: {
        accept: 'image/*,*/*;q=0.8',
      },
    }

    try {
      const createdRequest = requestFactory(url, requestOptions, (response) => {
        if (settled) {
          response.destroy()
          return
        }
        clearTimeout(responseTimer)

        const status = response.statusCode
        if (status && status >= 300 && status < 400) {
          const location = response.headers.location
          response.destroy()
          if (typeof location !== 'string') {
            settleReject(new ExternalMediaDownloadError('redirect'))
            return
          }
          settled = true
          resolve({ location })
          return
        }

        if (!status || status < 200 || status >= 300) {
          response.destroy()
          settleReject(new ExternalMediaDownloadError('response-status'))
          return
        }

        const filename = responseFilename(response.headers, url)
        const contentLength = response.headers['content-length']
        if (
          typeof contentLength !== 'undefined' &&
          !validContentLength(contentLength, maxBytes)
        ) {
          response.destroy()
          settleReject(new ExternalMediaTooLargeError(filename))
          return
        }

        const chunks: Buffer[] = []
        let total = 0
        responseTimer = setTimeout(() => {
          response.destroy()
          settleReject(new ExternalMediaDownloadError('timeout'))
        }, timeoutMs)

        response.on('data', (chunk: Buffer | Uint8Array | string) => {
          if (settled) return
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          total += buffer.byteLength
          if (total > maxBytes) {
            response.destroy()
            settleReject(new ExternalMediaTooLargeError(filename))
            return
          }
          chunks.push(buffer)
        })
        response.once('end', () => {
          if (settled) return
          settled = true
          clearTimeout(responseTimer)

          const data = new ArrayBuffer(total)
          const output = new Uint8Array(data)
          let offset = 0
          for (const chunk of chunks) {
            output.set(chunk, offset)
            offset += chunk.byteLength
          }

          resolve({
            data,
            filename,
            type: responseContentType(response.headers['content-type']),
          })
        })
        response.once('aborted', () => {
          settleReject(new ExternalMediaDownloadError('response-error'))
        })
        response.once('error', () => {
          settleReject(new ExternalMediaDownloadError('response-error'))
        })
      })
      request = createdRequest
      createdRequest.once('error', () => {
        settleReject(new ExternalMediaDownloadError('response-error'))
      })
      responseTimer = setTimeout(() => {
        settleReject(new ExternalMediaDownloadError('timeout'))
      }, timeoutMs)
      createdRequest.end()
    } catch {
      settleReject(new ExternalMediaDownloadError('response-error'))
    }
  })
}

function validContentLength(
  value: string | string[],
  maxBytes: number,
): boolean {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return false
  try {
    return BigInt(value) <= BigInt(maxBytes)
  } catch {
    return false
  }
}

function responseFilename(
  headers: IncomingMessage['headers'],
  url: URL,
): string {
  const disposition = headers['content-disposition']
  if (typeof disposition === 'string') {
    const extended = /(?:^|;)\s*filename\*\s*=\s*([^']*)'[^']*'([^;]*)/i.exec(
      disposition,
    )
    if (extended && (!extended[1] || /^utf-8$/i.test(extended[1]))) {
      try {
        return sanitizeFilename(decodeURIComponent(extended[2]!.trim()))
      } catch {
        // Fall through to the ordinary filename or URL path.
      }
    }

    const quoted = /(?:^|;)\s*filename(?!\*)\s*=\s*"((?:\\.|[^"])*)"/i.exec(
      disposition,
    )
    if (quoted) return sanitizeFilename(quoted[1]!.replace(/\\(.)/g, '$1'))

    const plain = /(?:^|;)\s*filename(?!\*)\s*=\s*([^;]*)/i.exec(disposition)
    if (plain) return sanitizeFilename(plain[1]!.trim())
  }

  const pathPart = url.pathname.split('/').pop() || 'download'
  try {
    return sanitizeFilename(decodeURIComponent(pathPart))
  } catch {
    return sanitizeFilename(pathPart)
  }
}

// eslint-disable-next-line no-control-regex
const unsafeFilenameCharacters = /[<>:"/\\|?*\u0000-\u001f\u007f]/g

function sanitizeFilename(value: string): string {
  const sanitized = value
    .normalize('NFKC')
    .replace(unsafeFilenameCharacters, '_')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .trim()
  if (!sanitized) return 'download'
  return Array.from(sanitized).slice(0, 255).join('')
}

function responseContentType(value: string | string[] | undefined): string {
  if (typeof value !== 'string') return 'application/octet-stream'
  const type = value.split(';', 1)[0]!.trim().toLowerCase()
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(type)
    ? type
    : 'application/octet-stream'
}

function isValidDnsHostname(hostname: string): boolean {
  if (!hostname || hostname.length > 253) return false
  return hostname
    .split('.')
    .every(
      (label) =>
        label.length > 0 &&
        label.length <= 63 &&
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label),
    )
}

function unbracketHostname(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname
}

function isPublicIpv4(address: string): boolean {
  const numeric = ipv4ToNumber(address)
  return !blockedIpv4Ranges.some(([network, prefix]) => {
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
    return (numeric & mask) === (network & mask)
  })
}

function ipv4ToNumber(address: string): number {
  return address
    .split('.')
    .reduce((value, part) => (value * 256 + Number(part)) >>> 0, 0)
}

function ipv6ToBytes(address: string): Uint8Array {
  let normalized = address.toLowerCase()
  if (normalized.includes('.')) {
    const lastColon = normalized.lastIndexOf(':')
    const ipv4 = normalized
      .slice(lastColon + 1)
      .split('.')
      .map(Number)
    normalized = `${normalized.slice(0, lastColon)}:${(
      ipv4[0]! * 256 +
      ipv4[1]!
    ).toString(16)}:${(ipv4[2]! * 256 + ipv4[3]!).toString(16)}`
  }

  const halves = normalized.split('::')
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  const groups =
    halves.length === 2
      ? [...left, ...Array.from({ length: missing }, () => '0'), ...right]
      : left

  const bytes = new Uint8Array(16)
  groups.forEach((group, index) => {
    const value = Number.parseInt(group, 16)
    bytes[index * 2] = value >>> 8
    bytes[index * 2 + 1] = value & 0xff
  })
  return bytes
}

function isIpv4Mapped(bytes: Uint8Array): boolean {
  for (let index = 0; index < 10; index++) {
    if (bytes[index] !== 0) return false
  }
  return bytes[10] === 0xff && bytes[11] === 0xff
}

function matchesPrefix(
  address: Uint8Array,
  network: Uint8Array,
  prefix: number,
): boolean {
  const wholeBytes = Math.floor(prefix / 8)
  for (let index = 0; index < wholeBytes; index++) {
    if (address[index] !== network[index]) return false
  }

  const remainingBits = prefix % 8
  if (!remainingBits) return true
  const mask = 0xff << (8 - remainingBits)
  return (address[wholeBytes]! & mask) === (network[wholeBytes]! & mask)
}

function withTimeout<T>(source: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error())
    }, timeoutMs)
    source.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error())
      },
    )
  })
}

function positiveInteger(value: number | undefined, fallback: number): number {
  return Number.isSafeInteger(value) && value! > 0 ? value! : fallback
}

function nonNegativeInteger(
  value: number | undefined,
  fallback: number,
): number {
  return Number.isSafeInteger(value) && value! >= 0 ? value! : fallback
}
