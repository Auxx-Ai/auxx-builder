/**
 * WE23: an Extra follows the family marked so (`family.extra`), at the condition's own folder or
 * above, not the top folder and no longer a pricing.
 */
import { describe, expect, it } from 'vitest'
import { isExtraCondition } from './condition-family'
import type { PdfTakeoffFolder } from './takeoff'

const folder = (
  id: string,
  parentId: string | null,
  family?: PdfTakeoffFolder['family'],
): PdfTakeoffFolder =>
  ({ id, name: id, parentId, order: 0, ...(family ? { family } : {}) }) as never

const folders = [
  folder('walls', null),
  folder('cip', 'walls', {} as never),
  folder('extras', 'cip', { extra: true } as never),
  folder('screeds', 'extras', {} as never),
  folder('plain', null, { fieldDefaults: {} }),
  folder('sized', 'plain', {} as never),
  folder('decks', null, {} as never),
  folder('pt', 'decks', { extra: true } as never),
]
/** The same tree without a mark. */
const unmarked = folders.map(({ family, ...rest }) =>
  family ? { ...rest, family: { ...family, extra: undefined } } : rest,
) as PdfTakeoffFolder[]

const extra = (folderId?: string) => isExtraCondition(folders, { folderId })

describe('isExtraCondition, by the mark', () => {
  it('holds in the marked family and below it, under a group', () => {
    expect(extra('extras')).toBe(true)
    expect(extra('screeds')).toBe(true)
  })

  it('is no extra in a family with no mark at it or above, whatever is above', () => {
    expect(extra('cip')).toBe(false)
    expect(extra('sized')).toBe(false)
    expect(extra('walls')).toBe(false)
    expect(extra(undefined)).toBe(false)
  })

  it('is an extra under a marked family below a top family', () => {
    expect(extra('decks')).toBe(false)
    expect(extra('pt')).toBe(true)
  })

  it('is no extra without the mark', () => {
    expect(isExtraCondition(unmarked, { folderId: 'pt' })).toBe(false)
    expect(isExtraCondition(unmarked, { folderId: 'screeds' })).toBe(false)
  })

  it('makes a condition that belongs to another an extra wherever it is filed (WB51)', () => {
    expect(isExtraCondition(folders, { folderId: 'cip', hostConditionId: 'wall' })).toBe(true)
    expect(isExtraCondition([], { hostConditionId: 'wall' })).toBe(true)
  })
})
