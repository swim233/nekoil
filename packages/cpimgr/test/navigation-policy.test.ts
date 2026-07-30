import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseCpssrUrl,
  shouldAbortNavigationRequest,
} from '../src/navigation-policy'

const configurationError = 'NEKOIL_CPSSR_URL must be an absolute HTTP(S) URL'

void test('accepts absolute HTTP and HTTPS CPSsr URLs', () => {
  assert.equal(
    parseCpssrUrl('http://cpssr.example/render').href,
    'http://cpssr.example/render',
  )
  assert.equal(
    parseCpssrUrl('https://cpssr.example:8443/render?theme=dark').href,
    'https://cpssr.example:8443/render?theme=dark',
  )
})

void test('rejects missing CPSsr configuration', () => {
  assert.throws(() => parseCpssrUrl(undefined), {
    message: 'NEKOIL_CPSSR_URL is required',
  })
  assert.throws(() => parseCpssrUrl(''), {
    message: 'NEKOIL_CPSSR_URL is required',
  })
})

void test('rejects relative and non-HTTP(S) CPSsr URLs', () => {
  assert.throws(() => parseCpssrUrl('/render'), {
    message: configurationError,
  })
  assert.throws(() => parseCpssrUrl('not a URL'), {
    message: configurationError,
  })
  assert.throws(() => parseCpssrUrl('file:///etc/passwd'), {
    message: configurationError,
  })
})

void test('allows same-origin main-frame redirects', () => {
  const origin = parseCpssrUrl('https://cpssr.example/render').origin

  assert.equal(
    shouldAbortNavigationRequest(
      origin,
      'https://cpssr.example/redirected?step=2',
      true,
    ),
    false,
  )
  assert.equal(
    shouldAbortNavigationRequest(
      origin,
      'https://cpssr.example:443/redirected',
      true,
    ),
    false,
  )
})

void test('aborts cross-origin main-frame redirects', () => {
  const origin = parseCpssrUrl('https://cpssr.example/render').origin

  assert.equal(
    shouldAbortNavigationRequest(origin, 'https://attacker.example/', true),
    true,
  )
})

void test('treats scheme and port differences as cross-origin', () => {
  const origin = parseCpssrUrl('https://cpssr.example/render').origin

  assert.equal(
    shouldAbortNavigationRequest(
      origin,
      'http://cpssr.example/redirected',
      true,
    ),
    true,
  )
  assert.equal(
    shouldAbortNavigationRequest(
      origin,
      'https://cpssr.example:8443/redirected',
      true,
    ),
    true,
  )
})

void test('rejects hostname-prefix spoofing', () => {
  const origin = parseCpssrUrl('https://cpssr.example/render').origin

  assert.equal(
    shouldAbortNavigationRequest(
      origin,
      'https://cpssr.example.attacker.example/redirected',
      true,
    ),
    true,
  )
})

void test('does not apply the navigation policy to subresources', () => {
  const origin = parseCpssrUrl('https://cpssr.example/render').origin

  assert.equal(
    shouldAbortNavigationRequest(
      origin,
      'https://cdn.example/cpssr-styles.css',
      false,
    ),
    false,
  )
})
