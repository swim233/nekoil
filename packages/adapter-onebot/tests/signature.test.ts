import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHmac } from 'node:crypto'
import { describe, it } from 'node:test'
import { verifyOneBotSignature } from '../src/signature'

const secret = 'onebot-test-secret'
const body = Buffer.from('{"post_type":"message","self_id":10001}')

function sign(key: string, content: string | Buffer = body) {
  return `sha1=${createHmac('sha1', key).update(content).digest('hex')}`
}

describe('verifyOneBotSignature', () => {
  it('accepts the signature for the exact raw body', () => {
    assert.equal(verifyOneBotSignature(secret, body, sign(secret)), 'valid')
  })

  it('classifies a missing header separately', () => {
    assert.equal(verifyOneBotSignature(secret, body, undefined), 'missing')
  })

  it('rejects malformed signatures without throwing', () => {
    const digest = sign(secret).slice('sha1='.length)
    const malformed = [
      `SHA1=${digest}`,
      `sha256=${digest}`,
      `sha1=${digest.slice(0, -1)}g`,
      `sha1=${digest.slice(0, -1)}`,
      `sha1=${digest}0`,
      [sign(secret)],
    ]

    for (const signature of malformed) {
      assert.equal(verifyOneBotSignature(secret, body, signature), 'invalid')
    }
  })

  it('rejects signatures made for another body or secret', () => {
    assert.equal(
      verifyOneBotSignature(secret, body, sign(secret, 'different body')),
      'invalid',
    )
    assert.equal(
      verifyOneBotSignature(secret, body, sign('different secret')),
      'invalid',
    )
  })

  it('accepts either hexadecimal digit casing while keeping the sha1 prefix exact', () => {
    const signature = sign(secret)
    const uppercaseDigest = `sha1=${signature.slice('sha1='.length).toUpperCase()}`
    assert.equal(verifyOneBotSignature(secret, body, uppercaseDigest), 'valid')
  })
})
