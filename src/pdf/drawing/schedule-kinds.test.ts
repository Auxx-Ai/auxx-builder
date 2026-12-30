import { describe, expect, it } from 'vitest'
import { ELEMENT_KINDS } from '../../persistence/set-findings'
import { guessScheduleKind, readSchedule } from './schedule'
import {
  COUNT_NOT_OFFERED_USED_FOR,
  HEADER_ORDER,
  NO_KIND_USED_FOR,
  RECIPE_OFFERED,
  SCHEDULE_KIND_DEFS,
  SCHEDULE_KINDS,
  scheduleKindOfElement,
  scheduleKindOffered,
  scheduleKindUsedFor,
  type TakeoffRecipe,
  TITLE_ORDER,
} from './schedule-kinds'

/* The kind registry: kinds as data, roles, and the first build's kinds read as before. */

describe('the kind registry', () => {
  it('has one entry per kind, each with a role, tested by title and header in an order', () => {
    for (const kind of SCHEDULE_KINDS) {
      const def = SCHEDULE_KIND_DEFS[kind]
      expect(def.kind).toBe(kind)
      expect(['element', 'type', 'reference', 'meta']).toContain(def.role)
      if (kind === 'generic') continue
      expect(TITLE_ORDER).toContain(kind)
      expect(HEADER_ORDER).toContain(kind)
    }
  })

  it('names element kinds the saved format accepts (other with a name for the new ones)', () => {
    for (const kind of SCHEDULE_KINDS) {
      const element = SCHEDULE_KIND_DEFS[kind].element
      if (!element) {
        expect(['reference', 'meta']).toContain(SCHEDULE_KIND_DEFS[kind].role)
        continue
      }
      expect(ELEMENT_KINDS).toContain(element.kind)
      expect(!!element.otherKind).toBe(element.kind === 'other')
    }
    expect(scheduleKindOfElement('other', 'pile')?.kind).toBe('pile')
    expect(scheduleKindOfElement('footing')?.kind).toBe('footing')
    expect(scheduleKindOfElement('other', 'casework')).toBeNull()
  })
})

describe('kinds by title', () => {
  const ROWS = [['MARK', 'SIZE']]
  it('classifies schedule titles with high confidence', () => {
    const cases: readonly [string, string][] = [
      // The first build's kinds, unchanged.
      ['DOOR SCHEDULE', 'door'],
      ['DOOR HARDWARE SCHEDULE', 'hardware'],
      ['ROOM FINISH SCHEDULE', 'finish'],
      ['WINDOW SCHEDULE', 'window'],
      ['COLUMN FOOTING SCHEDULE', 'footing'],
      ['PILE CAP SCHEDULE', 'footing'],
      ['CONCRETE COLUMN SCHEDULE', 'column'],
      ['LINTEL SCHEDULE', 'beam'],
      ['ROOM SCHEDULE', 'room'],
      ['PLUMBING FIXTURE SCHEDULE', 'fixture'],
      ['EQUIPMENT SCHEDULE', 'equipment'],
      // DI-10's.
      ['SLAB SCHEDULE', 'slab'],
      ['SHEAR WALL VERTICAL REINFORCING SCHEDULE', 'wall'],
      ['WALL FOOTING SCHEDULE', 'footing'],
      ['GRADE BEAM SCHEDULE', 'grade-beam'],
      ['PILE SCHEDULE', 'pile'],
      ['DRILLED PIER SCHEDULE', 'pile'],
      ['CAISSON SCHEDULE', 'pile'],
      ['DRAWING LIST', 'drawing-list'],
      ['SHEET INDEX', 'drawing-list'],
      ['BAR BENDING SCHEDULE', 'bar-bending'],
      ['REBAR SCHEDULE', 'bar-bending'],
    ]
    for (const [title, kind] of cases) {
      expect(guessScheduleKind(title, ROWS), title).toEqual({ kind, confidence: 'high' })
    }
  })
})

describe('kinds by headers', () => {
  it('suggests schedule kinds from header columns with medium confidence', () => {
    const cases: readonly [string[], string][] = [
      [['MARK', 'SLAB THICKNESS', 'TOP BARS'], 'slab'],
      [['MARK', 'WALL THICKNESS', 'VERTICAL', 'HORIZONTAL'], 'wall'],
      [['MARK', 'PILE TYPE', 'DIAMETER', 'LENGTH'], 'pile'],
      [['SHEET NUMBER', 'SHEET NAME'], 'drawing-list'],
      [['BAR MARK', 'SIZE', 'NO.', 'LENGTH', 'SHAPE CODE'], 'bar-bending'],
      [['MARK', 'GRADE BEAM SIZE', 'TOP', 'BOTTOM'], 'beam'],
    ]
    for (const [header, kind] of cases) {
      expect(guessScheduleKind(null, [header, header.map(() => '1')]), header.join(',')).toEqual({
        kind,
        confidence: 'medium',
      })
    }
  })
})

describe('new kinds read their rows', () => {
  it('a pile schedule: diameter and length', () => {
    const reading = readSchedule('DRILLED PIER SCHEDULE', [
      ['MARK', 'DIAMETER', 'LENGTH', 'QTY'],
      ['P1', '24"', `30'-0"`, '4'],
    ])
    expect(reading.rows[0]).toMatchObject({
      mark: 'P1',
      diameterMm: 609.6,
      lengthMm: 9144,
      quantity: 4,
    })
  })

  it('a slab schedule: thickness by type', () => {
    const reading = readSchedule('SLAB SCHEDULE', [
      ['MARK', 'THICKNESS', 'BOTTOM BARS'],
      ['S1', '8"', '#5 @ 12" E.W.'],
    ])
    expect(reading.rows[0]).toMatchObject({ mark: 'S1', thicknessMm: 203.2 })
  })
})

/* Takeoff recipes (TFI8, TFI15): one per kind, with its Used for words. */

describe('takeoff recipes', () => {
  const kindsOf = (recipe: TakeoffRecipe) =>
    SCHEDULE_KINDS.filter((kind) => SCHEDULE_KIND_DEFS[kind].takeoff.recipe === recipe)

  it('gives every kind a recipe of the plan’s table and Used for words', () => {
    const recipes: TakeoffRecipe[] = ['linear', 'count', 'conditions', 'none', 'check']
    expect(recipes.flatMap(kindsOf).sort()).toEqual([...SCHEDULE_KINDS].sort())
    expect(kindsOf('linear')).toContain('beam')
    expect(kindsOf('count')).toContain('door')
    expect(kindsOf('conditions')).toContain('slab')
    expect(kindsOf('check')).toContain('drawing-list')
    for (const kind of SCHEDULE_KINDS) {
      expect(SCHEDULE_KIND_DEFS[kind].takeoff.usedFor.trim()).not.toBe('')
      expect(scheduleKindUsedFor(kind).trim()).not.toBe('')
    }
  })

  it('reads a table with no kind, and a kind it does not know as generic', () => {
    expect(scheduleKindUsedFor(null)).toBe(NO_KIND_USED_FOR)
    expect(scheduleKindUsedFor('')).toBe(NO_KIND_USED_FOR)
    expect(scheduleKindUsedFor('casework')).toBe(SCHEDULE_KIND_DEFS.generic.takeoff.usedFor)
    expect(scheduleKindOffered(null)).toBe(false)
  })

  it('offers a recipe apart from the recipe: turning on count changes the counted kinds’ words', () => {
    const off = { ...RECIPE_OFFERED, count: false }
    const on = { ...RECIPE_OFFERED, count: true }
    expect(scheduleKindUsedFor('door', off)).toBe(COUNT_NOT_OFFERED_USED_FOR)
    expect(scheduleKindUsedFor('door', on)).toBe(SCHEDULE_KIND_DEFS.door.takeoff.usedFor)
    expect(scheduleKindOffered('door', off)).toBe(false)
    expect(scheduleKindOffered('door', on)).toBe(true)
    expect(scheduleKindUsedFor('beam', off)).toBe(scheduleKindUsedFor('beam', on))
    expect(RECIPE_OFFERED.linear).toBe(true)
    for (const recipe of ['conditions', 'none', 'check'] as const)
      expect(RECIPE_OFFERED[recipe]).toBe(false)
  })
})
