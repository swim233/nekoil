import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'
import { readRequestBody, RequestBodyTooLargeError } from '../src/request-body'

const requestFrom = (chunks: Uint8Array[], headers: IncomingHttpHeaders = {}) =>
  Object.assign(Readable.from(chunks), { headers }) as IncomingMessage

void test('reads a request body at the byte limit', async () => {
  const body = await readRequestBody(requestFrom([Buffer.from('1234')]), 4)

  assert.equal(body.toString('utf8'), '1234')
})

void test('rejects a declared content length above the limit', async () => {
  await assert.rejects(
    readRequestBody(requestFrom([], { 'content-length': '5' }), 4),
    RequestBodyTooLargeError,
  )
})

void test('rejects a streamed body once it crosses the limit', async () => {
  await assert.rejects(
    readRequestBody(requestFrom([Buffer.from('12'), Buffer.from('345')]), 4),
    RequestBodyTooLargeError,
  )
})
