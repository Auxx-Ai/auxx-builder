import { describe, expect, it } from 'vitest'
import { deferred, flushAsync, flushMacrotasks, flushMicrotasks } from './async'
import { isDisabled, markup, nameOf, roleOf, textOf } from './markup'
import { expectOrder } from './order'
import { DEFAULT_PROPERTY_SEEDS, propertySeedCount, propertySeeds } from './property-seeds'

describe('async helpers', () => {
  it('flushMicrotasks runs queued promise callbacks, not timers', async () => {
    const seen: string[] = []
    setTimeout(() => seen.push('timer'), 0)
    void Promise.resolve().then(() => seen.push('micro'))
    await flushMicrotasks()
    expect(seen).toEqual(['micro'])
    await flushMacrotasks()
    expect(seen).toEqual(['micro', 'timer'])
  })

  it('flushAsync settles a chain of timers and promises', async () => {
    let done = false
    setTimeout(() => void Promise.resolve().then(() => setTimeout(() => (done = true), 0)), 0)
    await flushAsync()
    expect(done).toBe(true)
  })

  it('deferred resolves and rejects when the test says', async () => {
    const gate = deferred<number>()
    let value: number | undefined
    void gate.promise.then((v) => (value = v))
    await flushMicrotasks()
    expect(value).toBeUndefined()
    gate.resolve(3)
    await flushMicrotasks()
    expect(value).toBe(3)
    const failing = deferred()
    failing.reject(new Error('no'))
    await expect(failing.promise).rejects.toThrow('no')
  })
})

describe('propertySeeds', () => {
  it('defaults to 4 consecutive seeds and reads a positive integer count', () => {
    expect(DEFAULT_PROPERTY_SEEDS).toBe(4)
    expect(propertySeedCount(undefined)).toBe(DEFAULT_PROPERTY_SEEDS)
    expect(propertySeedCount('')).toBe(DEFAULT_PROPERTY_SEEDS)
    expect(propertySeedCount('0')).toBe(DEFAULT_PROPERTY_SEEDS)
    expect(propertySeedCount('2.5')).toBe(DEFAULT_PROPERTY_SEEDS)
    expect(propertySeedCount('abc', 7)).toBe(7)
    expect(propertySeedCount('50')).toBe(50)
    const seeds = propertySeeds()
    expect(seeds[0]).toBe(1)
    expect(seeds).toEqual(seeds.map((_, i) => i + 1))
  })
})

describe('expectOrder', () => {
  it('passes on the given order and fails on a swap or a missing item', () => {
    const list = ['fill', 'stroke', 'label', 'grip']
    expectOrder(list, [
      ['fill', 'label'],
      ['stroke', 'grip'],
    ])
    expect(() => expectOrder(list, [['label', 'fill']])).toThrow()
    expect(() => expectOrder(list, [['fill', 'shadow']])).toThrow()
  })
})

describe('markup', () => {
  const html =
    '<section class="p-2" aria-label="Wall"><h2 id="t">Walls &amp; floors</h2>' +
    '<fieldset disabled=""><button type="button" aria-label="Delete wall">×</button>' +
    '<input type="checkbox" checked=""/><input value="3&quot;"/></fieldset>' +
    '<button type="button">Keep</button><a href="#x" aria-labelledby="t">go</a>' +
    '<!-- note --><style>.a>b{}</style><svg><path d="M0 0"></path></svg><br/>' +
    '<span role="status" aria-disabled="true">Saved</span></section>'
  const page = markup(html)

  it('finds by role, name, text and attributes', () => {
    expect(page.all({ role: 'button' })).toHaveLength(2)
    expect(page.get({ role: 'button', name: 'Delete wall' }).attrs.type).toBe('button')
    expect(nameOf(page.get({ role: 'link' }))).toBe('Walls & floors')
    expect(textOf(page.get({ role: 'heading' }))).toBe('Walls & floors')
    expect(page.get({ role: 'region' }).attrs['aria-label']).toBe('Wall')
    expect(page.get({ tag: 'input', attrs: { value: '3"' } })).toBeDefined()
    expect(page.all({ attrs: { checked: true } })).toHaveLength(1)
    expect(page.find({ role: 'button', name: /^Kee/ })).toBeDefined()
    expect(page.find({ role: 'dialog' })).toBeUndefined()
    expect(roleOf(page.get({ text: 'Saved' }))).toBe('status')
    expect(textOf(page.get({ tag: 'style' }))).toBe('.a>b{}')
    expect(page.get({ tag: 'path' }).attrs.d).toBe('M0 0')
  })

  it('reads disabled state, including a disabled fieldset around a control', () => {
    expect(isDisabled(page.get({ name: 'Delete wall' }))).toBe(true)
    expect(isDisabled(page.get({ role: 'checkbox' }))).toBe(true)
    expect(isDisabled(page.get({ role: 'button', name: 'Keep' }))).toBe(false)
    expect(isDisabled(page.get({ role: 'status' }))).toBe(true)
  })

  it('searches inside an element and says how many matched when get finds not one', () => {
    const fieldset = page.get({ role: 'group' })
    expect(markup(fieldset).all({ role: 'button' })).toHaveLength(1)
    expect(() => page.get({ role: 'button' })).toThrow(/2 elements match/)
  })
})
