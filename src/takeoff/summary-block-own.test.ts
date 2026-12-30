/** A person's own summary block over the tab's default. */
import { describe, expect, it } from 'vitest'
import {
  blockShowsItem,
  hasOwnBlock,
  NO_OWN_BLOCK,
  parseOwnBlock,
  withItemShown,
  withSet,
} from './summary-block-own'

const every = {}
const onlyForms = { workItems: [{ id: 'm-forms', name: 'Forms' }] }

describe('blockShowsItem', () => {
  it('follows the default until the person says otherwise', () => {
    expect(blockShowsItem(onlyForms, NO_OWN_BLOCK, 'm-forms')).toBe(true)
    expect(blockShowsItem(onlyForms, NO_OWN_BLOCK, 'm-concrete')).toBe(false)
    expect(blockShowsItem(onlyForms, { in: ['m-concrete'] }, 'm-concrete')).toBe(true)
    expect(blockShowsItem(every, { out: ['m-forms'] }, 'm-forms')).toBe(false)
  })

  it('shows a line of no member: nothing can leave it out', () => {
    expect(blockShowsItem(onlyForms, { out: ['m-forms'] }, undefined)).toBe(true)
  })
})

describe('withItemShown', () => {
  it('keeps only what differs from the default', () => {
    const out = withItemShown(every, NO_OWN_BLOCK, 'm-forms', false)
    expect(out).toEqual({ out: ['m-forms'] })
    expect(withItemShown(every, out, 'm-forms', true)).toEqual({})
    expect(withItemShown(onlyForms, NO_OWN_BLOCK, 'm-concrete', true)).toEqual({
      in: ['m-concrete'],
    })
  })
})

describe('the stored block', () => {
  it('reads back what was stored, and nothing else', () => {
    expect(parseOwnBlock({ set: 'Level', out: ['a', 3], in: 'b' })).toEqual({
      set: 'Level',
      out: ['a'],
    })
    expect(parseOwnBlock(null)).toBe(NO_OWN_BLOCK)
  })

  it('says whether it differs from the default', () => {
    expect(hasOwnBlock(NO_OWN_BLOCK)).toBe(false)
    expect(hasOwnBlock(withSet(NO_OWN_BLOCK, 'Zone'))).toBe(true)
    expect(hasOwnBlock(withSet({ set: 'Zone' }, null))).toBe(false)
  })
})
