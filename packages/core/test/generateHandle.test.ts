import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { generateHandle } from '../src/utils/index'

const humanAlphabet = /^[2-9A-HJ-NP-Za-km-z]*$/
const machineAlphabet = /^[1-9A-Za-z]*$/

void describe('generateHandle', () => {
  void it('returns the exact requested length, including zero', () => {
    for (const length of [0, 1, 16, 64]) {
      assert.equal(generateHandle(length, true).length, length)
      assert.equal(generateHandle(length, false).length, length)
    }
  })

  void it('uses only the human-readable alphabet', () => {
    assert.match(generateHandle(2048, true), humanAlphabet)
  })

  void it('uses only the machine alphabet', () => {
    assert.match(generateHandle(2048, false), machineAlphabet)
  })

  void it('does not depend on Math.random', () => {
    const randomDescriptor = Object.getOwnPropertyDescriptor(Math, 'random')
    assert.ok(randomDescriptor)

    try {
      Object.defineProperty(Math, 'random', {
        ...randomDescriptor,
        value: () => {
          throw new Error('Math.random must not be used')
        },
      })

      assert.equal(generateHandle(16, true).length, 16)
      assert.equal(generateHandle(16, false).length, 16)
    } finally {
      Object.defineProperty(Math, 'random', randomDescriptor)
    }
  })

  void it('does not repeat handles across a practical batch', () => {
    const handles = Array.from({ length: 256 }, () => generateHandle(16, true))

    assert.equal(new Set(handles).size, handles.length)
  })
})
