import assert from 'node:assert/strict'
import test from 'node:test'
import type { CpimgrPayload } from 'nekoil-typedef'
import { getAdditionalRequestHeaders } from '../src/request-headers'

const payload = {
  cpssrUrl: 'https://renderer.example/render',
  cpwfData: { private: 'content pack' },
  proxyToken: 'proxy-secret',
  internalToken: 'internal-secret',
  selfUrlInternal: 'https://api.internal.example',
  showMoreTip: true,
} as unknown as CpimgrPayload

void test('sends render data without credentials to the CPSsr navigation', () => {
  const headers = getAdditionalRequestHeaders(
    payload,
    'https://renderer.example/render',
    true,
  )

  assert.equal(
    Buffer.from(headers['Nekoil-Cpssr-Data']!, 'base64').toString('utf8'),
    JSON.stringify(payload.cpwfData),
  )
  assert.equal(headers['Nekoil-SelfUrl-Internal'], payload.selfUrlInternal)
  assert.equal(headers['Nekoil-ShowMoreTip'], 'true')
  assert.equal(headers['Nekoil-Proxy-Token'], undefined)
  assert.equal(headers['Nekoil-Internal-Token'], undefined)
})

void test('sends credentials only to the configured internal API origin', () => {
  const headers = getAdditionalRequestHeaders(
    payload,
    'https://api.internal.example/nekoil/v0/proxy/image',
    false,
  )

  assert.deepEqual(headers, {
    'Nekoil-Proxy-Token': payload.proxyToken,
    'Nekoil-Internal-Token': payload.internalToken,
  })
})

void test('does not send any headers to third-party media origins', () => {
  const headers = getAdditionalRequestHeaders(
    payload,
    'https://attacker.example/media.mp3',
    false,
  )

  assert.deepEqual(headers, {})
})

void test('does not trust hostnames that merely contain the internal hostname', () => {
  const headers = getAdditionalRequestHeaders(
    payload,
    'https://api.internal.example.attacker.test/media.mp3',
    false,
  )

  assert.deepEqual(headers, {})
})
