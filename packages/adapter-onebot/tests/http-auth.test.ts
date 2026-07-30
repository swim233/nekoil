import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createAuthorizationHeaders } from '../src/http-auth'

describe('createAuthorizationHeaders', () => {
  it('returns no headers when the token is undefined', () => {
    assert.equal(createAuthorizationHeaders(undefined), undefined)
  })

  it('returns no headers when the token is empty', () => {
    assert.equal(createAuthorizationHeaders(''), undefined)
  })

  it('uses the exact Bearer scheme and token value', () => {
    assert.deepEqual(createAuthorizationHeaders('abc.DEF-123_~'), {
      Authorization: 'Bearer abc.DEF-123_~',
    })
  })

  it('returns independent header objects for configured tokens', () => {
    const first = createAuthorizationHeaders('onebot-secret')!
    const second = createAuthorizationHeaders('onebot-secret')!

    assert.notStrictEqual(first, second)
    first.Authorization = 'changed'
    assert.equal(second.Authorization, 'Bearer onebot-secret')
  })
})
