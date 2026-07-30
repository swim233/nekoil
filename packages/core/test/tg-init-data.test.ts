import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { describe, test } from 'node:test'
import {
  TELEGRAM_INIT_DATA_MAX_AGE_SECONDS,
  validateTelegramInitData,
} from '../src/services/tg-init-data'

const BOT_TOKEN = '123456:test-token'
const NOW_UNIX_SECONDS = 1_750_000_000
const SECRET_KEY = createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest()

const toInitData = (entries: readonly (readonly [string, string])[]) => {
  const initData = new URLSearchParams()
  for (const [key, value] of entries) initData.append(key, value)
  return initData
}

const signInitData = (entries: readonly (readonly [string, string])[]) => {
  const initData = toInitData(entries)
  const dataCheckString = entries
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n')
  const hash = createHmac('sha256', SECRET_KEY)
    .update(dataCheckString)
    .digest('hex')
  initData.append('hash', hash)
  return initData
}

const entriesAt = (authDate: number) =>
  [
    ['query_id', 'AAHdF6IQAAAAAN0XohDhrOrc'],
    ['user', '{"id":123456,"first_name":"Test"}'],
    ['auth_date', String(authDate)],
  ] as const

const validate = (initData: URLSearchParams) =>
  validateTelegramInitData(initData, SECRET_KEY, NOW_UNIX_SECONDS)

void describe('validateTelegramInitData', () => {
  void test('accepts fresh correctly signed init data', () => {
    assert.equal(validate(signInitData(entriesAt(NOW_UNIX_SECONDS))), true)
  })

  void test('accepts the exact one-hour maximum-age boundary', () => {
    const authDate = NOW_UNIX_SECONDS - TELEGRAM_INIT_DATA_MAX_AGE_SECONDS
    assert.equal(validate(signInitData(entriesAt(authDate))), true)
  })

  void test('rejects init data expired by one second', () => {
    const authDate = NOW_UNIX_SECONDS - TELEGRAM_INIT_DATA_MAX_AGE_SECONDS - 1
    assert.equal(validate(signInitData(entriesAt(authDate))), false)
  })

  void test('rejects a future auth_date with no clock-skew allowance', () => {
    assert.equal(validate(signInitData(entriesAt(NOW_UNIX_SECONDS + 1))), false)
  })

  void test('rejects missing auth_date without throwing', () => {
    const initData = signInitData([
      ['query_id', 'AAHdF6IQAAAAAN0XohDhrOrc'],
      ['user', '{"id":123456}'],
    ])
    assert.doesNotThrow(() => validate(initData))
    assert.equal(validate(initData), false)
  })

  void test('rejects malformed, negative, unsafe, and non-finite auth_date values', () => {
    const invalidAuthDates = [
      '',
      '123abc',
      '1.5',
      '-1',
      '9007199254740992',
      'Infinity',
      'NaN',
    ]

    for (const authDate of invalidAuthDates) {
      const initData = signInitData([
        ['query_id', 'AAHdF6IQAAAAAN0XohDhrOrc'],
        ['auth_date', authDate],
      ])
      assert.doesNotThrow(() => validate(initData), authDate)
      assert.equal(validate(initData), false, authDate)
    }
  })

  void test('rejects missing hash without throwing', () => {
    const initData = toInitData(entriesAt(NOW_UNIX_SECONDS))
    assert.doesNotThrow(() => validate(initData))
    assert.equal(validate(initData), false)
  })

  void test('rejects malformed, wrong-length, and non-hex hashes', () => {
    const invalidHashes = ['not-a-hash', 'a'.repeat(63), 'g'.repeat(64)]

    for (const hash of invalidHashes) {
      const initData = signInitData(entriesAt(NOW_UNIX_SECONDS))
      initData.set('hash', hash)
      assert.doesNotThrow(() => validate(initData), hash)
      assert.equal(validate(initData), false, hash)
    }
  })

  void test('rejects a correctly shaped but wrong signature', () => {
    const initData = signInitData(entriesAt(NOW_UNIX_SECONDS))
    initData.set('hash', '0'.repeat(64))
    assert.equal(validate(initData), false)
  })

  void test('is invariant to init-data entry ordering', () => {
    const entries = entriesAt(NOW_UNIX_SECONDS)
    const forward = signInitData(entries)
    const reverse = signInitData([...entries].reverse())

    assert.equal(forward.get('hash'), reverse.get('hash'))
    assert.equal(validate(forward), true)
    assert.equal(validate(reverse), true)
  })
})
