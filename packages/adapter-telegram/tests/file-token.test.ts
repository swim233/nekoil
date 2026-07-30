import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  createTelegramFileToken,
  loadTelegramFileToken,
  verifyTelegramFileToken,
} from '../src/file-token'

const botToken = '123456789:fixture-secret'

function replaceLast(value: string) {
  const replacement = value.endsWith('A') ? 'B' : 'A'
  return value.slice(0, -1) + replacement
}

void describe('Telegram file tokens', () => {
  void it('round-trips absolute local paths with a stable URL-safe token', () => {
    const filePath =
      '/var/lib/telegram-bot-api/123456789/photos/profile image.jpg'
    const first = createTelegramFileToken(filePath, botToken)
    const second = createTelegramFileToken(filePath, botToken)

    assert.equal(first, second)
    assert.match(first, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/)
    assert.equal(verifyTelegramFileToken(first, botToken), filePath)
  })

  void it('round-trips remote Telegram paths exactly', () => {
    const filePath = 'documents/file_42-ü.pdf'
    const token = createTelegramFileToken(filePath, botToken)

    assert.equal(verifyTelegramFileToken(token, botToken), filePath)
  })

  void it('rejects tampered payloads and signatures', () => {
    const token = createTelegramFileToken('photos/file_1.jpg', botToken)
    const [version, payload, signature] = token.split('.')

    assert.equal(
      verifyTelegramFileToken(
        `${version}.${replaceLast(payload)}.${signature}`,
        botToken,
      ),
      undefined,
    )
    assert.equal(
      verifyTelegramFileToken(
        `${version}.${payload}.${replaceLast(signature)}`,
        botToken,
      ),
      undefined,
    )
  })

  void it('rejects malformed token shapes', () => {
    const malformed: unknown[] = [
      undefined,
      null,
      '',
      'v1',
      'v1.payload',
      'v1.payload.signature.extra',
      'v2.cGF0aA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'v1..AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'v1.cGF0aA.',
    ]

    for (const token of malformed) {
      assert.equal(verifyTelegramFileToken(token, botToken), undefined)
    }
  })

  void it('rejects noncanonical base64url encodings', () => {
    const token = createTelegramFileToken('a', botToken)
    const [version, payload, signature] = token.split('.')
    assert.equal(payload, 'YQ')

    assert.equal(
      verifyTelegramFileToken(`${version}.YR.${signature}`, botToken),
      undefined,
    )
    assert.equal(
      verifyTelegramFileToken(`${version}.${payload}=.${signature}`, botToken),
      undefined,
    )
    assert.equal(
      verifyTelegramFileToken(`${version}.${payload}.${signature}=`, botToken),
      undefined,
    )
  })

  void it('rejects unsigned traversal and absolute paths', () => {
    assert.equal(verifyTelegramFileToken('../../.env', botToken), undefined)
    assert.equal(verifyTelegramFileToken('/etc/passwd', botToken), undefined)
    assert.equal(
      verifyTelegramFileToken('C:\\Windows\\win.ini', botToken),
      undefined,
    )
  })

  void it('rejects tokens signed with another bot token', () => {
    const token = createTelegramFileToken('documents/file.dat', botToken)

    assert.equal(
      verifyTelegramFileToken(token, '123456789:different-secret'),
      undefined,
    )
  })

  void it('rejects empty paths', () => {
    assert.throws(
      () => createTelegramFileToken('', botToken),
      /must not be empty/,
    )
    assert.equal(
      verifyTelegramFileToken(
        'v1..AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        botToken,
      ),
      undefined,
    )
  })

  void it('rejects hex, padded base64, and wrong-length signatures', () => {
    const token = createTelegramFileToken('documents/file.dat', botToken)
    const [version, payload, signature] = token.split('.')
    const signatureBytes = Buffer.from(signature, 'base64url')

    assert.equal(
      verifyTelegramFileToken(
        `${version}.${payload}.${signatureBytes.toString('hex')}`,
        botToken,
      ),
      undefined,
    )
    assert.equal(
      verifyTelegramFileToken(
        `${version}.${payload}.${signatureBytes.toString('base64')}`,
        botToken,
      ),
      undefined,
    )
    assert.equal(
      verifyTelegramFileToken(
        `${version}.${payload}.${signature.slice(1)}`,
        botToken,
      ),
      undefined,
    )
  })

  void it('does not invoke the loader for invalid route tokens', async () => {
    let calls = 0
    const loader = async (_filePath: string) => {
      calls++
      return 'loaded'
    }

    const valid = createTelegramFileToken('documents/file.dat', botToken)
    const [version, payload, signature] = valid.split('.')
    const invalidTokens = [
      '../../.env',
      '/etc/passwd',
      'not-a-token',
      `${version}.${replaceLast(payload)}.${signature}`,
      `${version}.${payload}.${replaceLast(signature)}`,
    ]
    for (const token of invalidTokens) {
      assert.equal(
        await loadTelegramFileToken(token, botToken, loader),
        undefined,
      )
    }
    assert.equal(calls, 0)
  })

  void it('passes only the verified original path to the loader', async () => {
    const filePath = '/var/lib/telegram-bot-api/123456789/videos/video.mp4'
    const token = createTelegramFileToken(filePath, botToken)
    const seen: string[] = []

    const result = await loadTelegramFileToken(
      token,
      botToken,
      async (path) => {
        seen.push(path)
        return 'loaded'
      },
    )

    assert.equal(result, 'loaded')
    assert.deepEqual(seen, [filePath])
  })

  void it('preserves loader failures after successful verification', async () => {
    const token = createTelegramFileToken('documents/file.dat', botToken)
    const failure = new Error('download failed')

    await assert.rejects(
      loadTelegramFileToken(token, botToken, async () => {
        throw failure
      }),
      failure,
    )
  })
})
