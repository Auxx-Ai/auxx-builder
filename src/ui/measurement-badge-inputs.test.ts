import { describe, expect, it, vi } from 'vitest'
import type { CanvasMeasurement } from '../editor/measurement-types'
import {
  badgeDraft,
  badgeDocks,
  awaitsLength,
  badgePassesPointer,
  badgeReadsRelative,
  badgeText,
  commitBadge,
  relativeResultRefusal,
  typedMeasurement,
} from './measurement-badge-inputs'

const units = { preferences: { displayUnits: 'metric' as const } }

const badge = (over: Partial<CanvasMeasurement> = {}): CanvasMeasurement => ({
  id: 'wall-1:length',
  label: 'Length',
  kind: 'length',
  value: 3000,
  anchor: [0, 0, 0],
  ...over,
})

/** Commits `text` typed in badge `m` as `BadgeEditor` does on Enter. */
function commit(m: CanvasMeasurement, text: string, creation = false) {
  const relative = badgeReadsRelative(m, { creation })
  const baseText = badgeText(m, units)
  const draft = badgeDraft(m, 'r1', baseText, units, relative)
  draft.setText(text)
  const apply = vi.fn((..._args: unknown[]) => null)
  const error = commitBadge({
    measurement: m,
    text,
    baseText,
    draft,
    baseRevision: 'r1',
    revision: 'r1',
    units,
    relative,
    creation,
    touched: true,
    reason: 'enter',
    apply,
  })
  return { error, apply }
}

describe('commitBadge (relative-badge-typing.md)', () => {
  it("applies a selected element's `+`/`−` entry as the shown value plus the change (RBT1)", () => {
    const m = badge()
    for (const [text, value] of [
      ['+300', 3300],
      ['-300', 2700],
      ['− 500', 2500],
      ['=300', 300],
      ['300', 300],
    ] as const) {
      const { error, apply } = commit(m, text)
      expect(error, text).toBeNull()
      expect(apply, text).toHaveBeenCalledWith(m, value, 'r1', 'enter')
    }
  })

  it('applies `=-300` on a signed badge as the absolute value', () => {
    const m = badge({ id: 'wall-1:offset', value: 500, minimum: -Infinity })
    const { error, apply } = commit(m, '=-300')
    expect(error).toBeNull()
    expect(apply).toHaveBeenCalledWith(m, -300, 'r1', 'enter')
  })

  it("refuses a relative result below the badge's minimum and names the result (RBT5)", () => {
    const zero = badge()
    const below = commit(zero, '-3500')
    expect(below.apply).not.toHaveBeenCalled()
    expect(below.error).toBe(relativeResultRefusal(badgeText({ ...zero, value: -500 }, units)))
    const floor = badge({ minimum: 100 })
    const under = commit(floor, '-2950')
    expect(under.apply).not.toHaveBeenCalled()
    expect(under.error).toBe(
      relativeResultRefusal(
        badgeText({ ...floor, value: 50 }, units),
        badgeText({ ...floor, value: 100 }, units),
      ),
    )
  })

  it("reads `+300` on a running tool's badge as the absolute 300 (RBT2)", () => {
    const m = badge({ id: 'creation:length' })
    const { error, apply } = commit(m, '+300', true)
    expect(error).toBeNull()
    expect(apply).toHaveBeenCalledWith(m, 300, 'r1', 'enter')
  })

  it('selects rotate:typed for direct typing and commits positive and negative degrees in creation mode (TWQ-B6)', () => {
    const m = badge({ id: 'rotate:typed', label: 'Rotate angle', kind: 'angle', value: 0 })
    expect(typedMeasurement([m], true)).toBe(m)
    for (const [text, expected] of [
      ['90', 90],
      ['-90', -90],
    ] as const) {
      const { error, apply } = commit(m, text, true)
      expect(error, text).toBeNull()
      expect(apply, text).toHaveBeenCalledWith(m, expected, 'r1', 'enter')
    }
  })

  it("lets a click through the trailing angle badge of an item being placed, not a selected one's", () => {
    const m = badge({
      id: 'pending:car:angle',
      label: 'Angle',
      kind: 'angle',
      value: 90,
      locked: true,
    })
    const idle = { editing: null, touch: false, modifier: false }
    expect(badgePassesPointer(m, idle)).toBe(true)
    expect(badgePassesPointer({ ...m, id: 'car:angle' }, idle)).toBe(false)
    expect(badgePassesPointer(m, { ...idle, editing: m.id })).toBe(false)
    expect(badgePassesPointer(m, { ...idle, touch: true })).toBe(false)
  })

  it("lets a click through a running tool's badges, and keeps a selected item's clickable", () => {
    const idle = { editing: null, touch: false, modifier: false }
    for (const locked of [false, true]) {
      const m = badge({ id: 'sketch:length', kind: 'length', value: 90, locked })
      expect(badgePassesPointer(m, { ...idle, creation: true }), `${locked}`).toBe(true)
      expect(badgePassesPointer(m, idle), `${locked}`).toBe(false)
      expect(badgePassesPointer(m, { ...idle, creation: true, editing: m.id })).toBe(false)
      expect(badgePassesPointer(m, { ...idle, creation: true, touch: true })).toBe(false)
      // Move's badge stands off the pointer: a click opens it.
      expect(badgePassesPointer({ ...m, id: 'move:length' }, { ...idle, creation: true })).toBe(
        false,
      )
    }
  })
})

describe('awaitsLength', () => {
  it('holds a guessed angle until the length is typed; a typed length places', () => {
    const length = badge({ id: 'creation:length', guessed: true })
    const angle = badge({ id: 'creation:angle', kind: 'angle', guessed: true })
    expect(awaitsLength(angle, [length, angle])).toBe(true)
    expect(awaitsLength(angle, [{ ...length, locked: true }, angle])).toBe(false)
    expect(awaitsLength(length, [length, angle])).toBe(false)
  })
})

describe('badgeDocks', () => {
  it("keeps a running tool's badges off the drawing for a finger, never a selection's or a mouse's", () => {
    const draft = badge({ id: 'creation:length' })
    expect(badgeDocks(draft, { touch: true, creation: true })).toBe(true)
    expect(badgeDocks(badge({ id: 'move:length' }), { touch: true })).toBe(true)
    expect(badgeDocks(draft, { touch: false, creation: true })).toBe(false)
    expect(badgeDocks(badge(), { touch: true })).toBe(false)
    expect(badgeDocks({ ...draft, readOnly: true }, { touch: true, creation: true })).toBe(false)
  })
})
