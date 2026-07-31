import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { h } from 'koishi'
import {
  createMediaElementWithoutOrigins,
  sanitizeMediaOrigins,
} from '../src/cp/media-origin'

const ORIGINAL_URL = 'https://private.example/media/original.png?token=secret'

const buildChildren = () => [
  h('nekoil:origins', {}, [h('nekoil:origin', { src: ORIGINAL_URL })]),
  h('nekoil:caption', { content: 'preserved' }),
  h('nekoil:origins', {}, [
    h('nekoil:origin', { src: `${ORIGINAL_URL}&copy=1` }),
  ]),
]

const directOriginCount = (element: h) =>
  element.children.filter((child) => child.type === 'nekoil:origins').length

void describe('media origin policy', () => {
  void it('allows a successful internal image to retain origin metadata', () => {
    const image = h('img', { src: 'nekoil:asset/1' }, buildChildren())

    assert.equal(directOriginCount(image), 2)
    assert.match(image.toString(), /private\.example/)
  })

  void it('constructs failed and oversized wrappers without origins', () => {
    const cases = [
      ['nekoil:failedimg', { reason: 'preserved' }],
      ['nekoil:oversizedimg', { title: 'safe-name.png' }],
    ] as const

    for (const [type, attrs] of cases) {
      const children = buildChildren()
      const wrapper = createMediaElementWithoutOrigins(type, attrs, children)

      assert.equal(wrapper.type, type)
      assert.deepEqual(wrapper.attrs, attrs)
      assert.equal(directOriginCount(wrapper), 0)
      assert.deepEqual(
        wrapper.children.map((child) => child.type),
        ['nekoil:caption'],
      )
      assert.equal(children.length, 3)
      assert.doesNotMatch(
        wrapper.toString(),
        /private\.example|nekoil:origins?/,
      )
    }
  })

  void it('sanitizes ordinary images and legacy failure wrappers for public output', () => {
    const content = [
      h('img', { src: 'nekoil:asset/1', alt: 'kept' }, buildChildren()),
      h('nekoil:failedimg', { reason: 'kept' }, buildChildren()),
      h('nekoil:oversizedimg', { title: 'safe-name.png' }, buildChildren()),
    ].join('')

    const sanitized = sanitizeMediaOrigins(content)
    const elements = h.parse(sanitized)

    assert.deepEqual(
      elements.map((element) => element.type),
      ['img', 'nekoil:failedimg', 'nekoil:oversizedimg'],
    )
    assert.equal(elements[0]!.attrs['src'], 'nekoil:asset/1')
    assert.equal(elements[0]!.attrs['alt'], 'kept')
    assert.equal(elements[1]!.attrs['reason'], 'kept')
    assert.equal(elements[2]!.attrs['title'], 'safe-name.png')
    for (const element of elements) {
      assert.equal(directOriginCount(element), 0)
      assert.deepEqual(
        element.children.map((child) => child.type),
        ['nekoil:caption'],
      )
    }
    assert.doesNotMatch(sanitized, /private\.example|nekoil:origins?/)
  })

  void it('leaves unrelated elements unchanged', () => {
    const content = h(
      'video',
      { src: 'nekoil:asset/video', title: 'kept' },
      buildChildren(),
    ).toString()

    assert.equal(sanitizeMediaOrigins(content), content)
  })
})
