import { describe, expect, it } from 'vitest'
import {
  EMPTY_KEYBOARD_STATE,
  type KeyboardState,
  keyboardRows,
  recordBinding,
} from '../../../keyboard/editing'
import type { KeyRowDefinition, KeyTables } from '../../../keyboard/tables'
import { rowOfAction } from './customize-shortcut-body'
import {
  basedOnText,
  clashText,
  filterKeyboardRows,
  groupKeyboardRows,
  notAppliedText,
  refusalText,
  rowCaption,
  titleOfId,
} from './model'
import { createShortcutRecorder, pressedBinding, type Schedule } from './recorder'

/*
 * The Keyboard page's pure parts: recording (chord window, refused keys reach the editing API),
 * filters, search by name and key, grouping by ribbon tab and group, captions and the words of
 * refusals, clashes and keys not applied. The editing itself is tested in
 * `src/shell/keyboard/keyboard.test.ts`.
 */

/** A schedule run by hand. */
function manualSchedule() {
  let pending: (() => void) | null = null
  const schedule: Schedule = (run) => {
    pending = run
    return () => {
      if (pending === run) pending = null
    }
  }
  return {
    schedule,
    fire: () => {
      const run = pending
      pending = null
      run?.()
    },
    waiting: () => pending !== null,
  }
}

const press = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  code: /^[a-z]$/i.test(key)
    ? `Key${key.toUpperCase()}`
    : /^[0-9]$/.test(key)
      ? `Digit${key}`
      : key,
  ...extra,
})

describe('the recorder', () => {
  it('makes a chord of two letters within the window, a key of one alone', () => {
    const timer = manualSchedule()
    const recorded: unknown[] = []
    const recorder = createShortcutRecorder({
      windowMs: 900,
      onCommit: (binding) => recorded.push(binding),
      schedule: timer.schedule,
    })
    expect(recorder.press(press('d'))).toBe('pending')
    expect(recorder.pending()).toBe('D')
    expect(recorder.press(press('u'))).toBe('pending')
    expect(recorder.pending()).toBe('DU')
    timer.fire()
    expect(recorded).toEqual([{ chord: 'du' }])
    recorder.press(press('v'))
    timer.fire()
    expect(recorded.at(-1)).toEqual({ key: 'v' })
  })

  it('hands a third letter on as a three-letter chord (refused by the editing API)', () => {
    const timer = manualSchedule()
    const recorded: unknown[] = []
    const recorder = createShortcutRecorder({
      windowMs: 900,
      onCommit: (binding) => recorded.push(binding),
      schedule: timer.schedule,
    })
    recorder.press(press('e'))
    recorder.press(press('o'))
    expect(recorder.press(press('d'))).toBe('committed')
    expect(recorded).toEqual([{ chord: 'eod' }])
    expect(timer.waiting()).toBe(false)
  })

  it('commits combinations at once; Escape cancels, Backspace clears, modifiers alone wait', () => {
    const timer = manualSchedule()
    const recorded: unknown[] = []
    const recorder = createShortcutRecorder({
      windowMs: 900,
      onCommit: (binding) => recorded.push(binding),
      schedule: timer.schedule,
    })
    expect(recorder.press({ key: 'Meta', metaKey: true })).toBe('ignored')
    expect(recorder.press(press('d', { metaKey: true, shiftKey: true }))).toBe('committed')
    expect(recorded).toEqual([{ mod: true, shift: true, key: 'd' }])
    recorder.press(press('m'))
    expect(recorder.press({ key: 'Backspace' })).toBe('clear')
    expect(recorder.pending()).toBe('')
    expect(timer.waiting()).toBe(false)
    expect(recorder.press({ key: 'Escape' })).toBe('cancel')
    expect(recorder.press(press('a', { shiftKey: true }))).toBe('committed')
    expect(recorded.at(-1)).toEqual({ shift: true, key: 'a' })
  })

  it('reads ⌥ letters by their code and keeps the code', () => {
    expect(pressedBinding({ key: 'å', code: 'KeyA', altKey: true })).toEqual({
      alt: true,
      key: 'a',
      code: 'KeyA',
    })
    expect(pressedBinding({ key: 'F5', code: 'F5' })).toEqual({ key: 'F5' })
  })
})

const builder: KeyRowDefinition[] = [
  {
    id: 'move',
    command: 'move',
    label: 'Move',
    bindings: [{ chord: 'mv' }],
    toolbar: { tab: 'modify', group: 'modify' },
  },
  { id: 'detail-line', label: 'Detail line', bindings: [{ chord: 'dl' }], menu: 'Insert' },
  {
    id: 'duplicate-item',
    label: 'Duplicate',
    toolbar: { tab: 'modify', group: 'clipboard' },
  },
  { id: 'undo', command: 'undo', label: 'Undo', bindings: [{ mod: true, key: 'z' }] },
]
const pdf: KeyRowDefinition[] = [
  { id: 'modify-move', command: 'move', label: 'Move', bindings: [{ chord: 'mv' }] },
  { id: 'pdf-cloud', label: 'Cloud', bindings: [{ chord: 'cl' }] },
]
const tables: KeyTables = { builder, pdf }

describe('the page model', () => {
  const rows = keyboardRows(tables, EMPTY_KEYBOARD_STATE)

  it('filters by app and changed rows, searches by name and by key', () => {
    expect(filterKeyboardRows(rows, { filter: 'pdf' }).map((row) => row.id)).toEqual([
      'move',
      'pdf:pdf-cloud',
    ])
    expect(filterKeyboardRows(rows, { filter: 'all', query: 'det li' })).toHaveLength(1)
    expect(
      filterKeyboardRows(rows, { filter: 'all', key: { chord: 'mv' } }).map((row) => row.id),
    ).toEqual(['move'])
    expect(filterKeyboardRows(rows, { filter: 'changed' })).toEqual([])
    const result = recordBinding(tables, EMPTY_KEYBOARD_STATE, 'builder:duplicate-item', 'append', {
      chord: 'du',
    })
    if (result.status !== 'ok') throw new Error(result.status)
    const changed = filterKeyboardRows(keyboardRows(tables, result.state), { filter: 'changed' })
    expect(changed.map((row) => row.id)).toEqual(['builder:duplicate-item'])
  })

  it('groups rows by ribbon tab and group, else by menu, else Other', () => {
    expect(
      groupKeyboardRows(rows, tables).map((group) => [group.title, group.rows.length]),
    ).toEqual([
      ['Modify › Modify', 1],
      ['Insert', 1],
      ['Modify › Clipboard', 1],
      ['Other', 2],
    ])
    expect(titleOfId('modify-selection')).toBe('Modify selection')
  })

  it('captions linked, one-app and split rows', () => {
    const move = rows.find((row) => row.id === 'move')!
    expect(rowCaption(move)).toBe('Builder & PDF')
    expect(rowCaption(rows.find((row) => row.id === 'pdf:pdf-cloud')!)).toBe('PDF')
  })

  it('words refusals, clashes, keys not applied and the base line', () => {
    expect(
      refusalText({ status: 'invalid', reason: 'three-letters' }, { chord: 'eod' }, 'other'),
    ).toBe('Use one key or two letters.')
    expect(
      refusalText({ status: 'reserved', reservedFor: 'Save' }, { mod: true, key: 's' }, 'mac'),
    ).toBe('⌘S is kept for Save.')
    expect(clashText({ chord: 'dl' }, 'Detail line', 'other')).toBe('DL is Detail line’s')
    expect(
      notAppliedText(
        {
          rowId: 'builder:duplicate-item',
          scope: 'builder',
          actionId: 'duplicate-item',
          binding: { chord: 'mv' },
          reason: 'clash',
          owner: 'move',
        },
        tables,
        'other',
      ),
    ).toBe('MV is now Move’s')
    expect(basedOnText('revit', 2)).toBe('Based on Revit · 2 changed')
    expect(basedOnText('auxx', 0)).toBe('Based on Auxx')
  })

  it('finds the row of a ribbon action in the shown app first', () => {
    const state: KeyboardState = EMPTY_KEYBOARD_STATE
    const all = keyboardRows(tables, state)
    expect(rowOfAction(all, 'modify-move', 'pdf')?.id).toBe('move')
    expect(rowOfAction(all, 'pdf-cloud', 'builder')?.id).toBe('pdf:pdf-cloud')
    expect(rowOfAction(all, 'nothing', 'builder')).toBeUndefined()
  })
})
