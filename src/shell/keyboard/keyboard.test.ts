import { afterEach, describe, expect, it } from 'vitest'
import { applyKeymap, effectiveBindings, type KeyBinding } from '../actions/keys'
import { createPreferenceStore } from '../preferences/store'
import { mergeKeyboardOverride, validateKeyboardBindings } from './bindings'
import {
  choosePreset,
  clearDeviceOverride,
  EMPTY_KEYBOARD_STATE,
  joinRow,
  type KeyboardState,
  keyboardRow,
  keyboardRows,
  keyboardState,
  overriddenKeyboardRowIds,
  recordBinding,
  removeBinding,
  reorderBindings,
  replaceClash,
  resetRow,
  setDeviceOverride,
  splitRow,
  writeKeyboardState,
} from './editing'
import {
  applyKeyboardPreference,
  currentNotApplied,
  EMPTY_LAYERS,
  resetKeyboardBindingsForTests,
  resolveScope,
} from './resolve'
import {
  registerKeyTable,
  resetKeyTablesForTests,
  type KeyRowDefinition,
  type KeyTables,
} from './tables'

const memoryStorage = () => {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  }
}

const builder: KeyRowDefinition[] = [
  { id: 'move', command: 'move', label: 'Move', bindings: [{ chord: 'mv' }] },
  { id: 'copy', command: 'copy', label: 'Copy', bindings: [{ chord: 'co' }, { chord: 'cc' }] },
  { id: 'detail-line', label: 'Detail line', bindings: [{ chord: 'dl' }] },
  { id: 'duplicate-item', label: 'Duplicate' },
  { id: 'undo', command: 'undo', label: 'Undo', bindings: [{ mod: true, key: 'z' }] },
  {
    id: 'settings.keyboard',
    command: 'settings.keyboard',
    label: 'Keys',
    bindings: [{ chord: 'ky' }],
  },
]
const pdf: KeyRowDefinition[] = [
  { id: 'modify-move', command: 'move', label: 'Move', bindings: [{ chord: 'mv' }] },
  { id: 'modify-copy', command: 'copy', label: 'Copy', bindings: [{ chord: 'co' }] },
  { id: 'pdf-line', label: 'Line', bindings: [{ key: 'l' }, { chord: 'ml' }] },
  { id: 'pdf-cloud', label: 'Cloud', bindings: [{ chord: 'du' }] },
  {
    id: 'settings.keyboard',
    command: 'settings.keyboard',
    label: 'Keys',
    bindings: [{ chord: 'ky' }],
  },
]
const estimator: KeyRowDefinition[] = [
  {
    id: 'settings.keyboard',
    command: 'settings.keyboard',
    label: 'Keys',
    bindings: [{ chord: 'ky' }],
  },
]
const tables: KeyTables = { builder, pdf, estimator }

const ok = (result: ReturnType<typeof recordBinding>): KeyboardState => {
  if (result.status !== 'ok') throw new Error(`not ok: ${JSON.stringify(result)}`)
  return result.state
}

const du: KeyBinding = { chord: 'du' }

afterEach(() => {
  resetKeyboardBindingsForTests()
  resetKeyTablesForTests()
})

describe('the saved shape (keyboard-shortcuts.md, "The user\'s bindings")', () => {
  it('keeps unknown row ids and drops what is not a binding', () => {
    expect(
      validateKeyboardBindings({
        preset: 'revit',
        rows: { 'builder:gone': [{ chord: 'zz' }, { chord: 'abc' }, 7], move: [] },
      }),
    ).toEqual({ preset: 'revit', rows: { 'builder:gone': [{ chord: 'zz' }], move: [] } })
    expect(validateKeyboardBindings({ preset: 'auxx', rows: {} })).toEqual({ rows: {} })
    expect(validateKeyboardBindings('x')).toBeUndefined()
  })

  it('merges the device override row by row (KB12)', () => {
    expect(
      mergeKeyboardOverride(
        { preset: 'revit', rows: { move: [{ chord: 'mo' }], copy: [] } },
        { rows: { move: [{ chord: 'mx' }] } },
      ),
    ).toEqual({ preset: 'revit', rows: { move: [{ chord: 'mx' }], copy: [] } })
  })

  it('resolves the override over the account rows in the store', () => {
    const store = createPreferenceStore({ storage: memoryStorage(), now: () => 1 })
    store.set('keyboard.bindings', { rows: { move: [{ chord: 'mo' }], copy: [{ chord: 'cy' }] } })
    store.setOverride('keyboard.bindings', { rows: { move: [{ chord: 'mx' }] } })
    expect(store.get('keyboard.bindings')).toEqual({
      rows: { move: [{ chord: 'mx' }], copy: [{ chord: 'cy' }] },
    })
    expect(store.state('keyboard.bindings').baseValue.rows.move).toEqual([{ chord: 'mo' }])
    expect(overriddenKeyboardRowIds(store)).toEqual(['move'])
  })
})

describe('resolution (default → preset → rows → device override)', () => {
  it('takes the top layer per action, the app row before the command row', () => {
    const resolved = resolveScope('builder', builder, {
      override: { 'builder:move': [{ chord: 'm1' }] },
      value: { move: [{ chord: 'm2' }], 'builder:copy': [{ chord: 'c2' }] },
      preset: { copy: [{ chord: 'c3' }], 'builder:detail-line': [{ chord: 'dx' }] },
    })
    expect(resolved.keymap).toEqual({
      move: [{ chord: 'm1' }],
      copy: [{ chord: 'c2' }],
      'detail-line': [{ chord: 'dx' }],
    })
  })

  it('ignores stale ids and lets a default keep a key that a row now clashes with', () => {
    const resolved = resolveScope('builder', builder, {
      ...EMPTY_LAYERS,
      value: { 'builder:gone': [{ chord: 'zz' }], 'builder:duplicate-item': [{ chord: 'mv' }] },
    })
    // Duplicate has no default, so it is left with none: nothing to set.
    expect(resolved.keymap).toEqual({})
    expect(resolved.notApplied).toEqual([
      {
        rowId: 'builder:duplicate-item',
        scope: 'builder',
        actionId: 'duplicate-item',
        binding: { chord: 'mv' },
        reason: 'clash',
        owner: 'move',
      },
    ])
  })

  it('does not apply a reserved key and falls back to the free defaults', () => {
    const resolved = resolveScope('builder', builder, {
      ...EMPTY_LAYERS,
      value: { 'builder:detail-line': [{ mod: true, key: 'k' }] },
    })
    expect(resolved.bindings.get('detail-line')).toEqual([{ chord: 'dl' }])
    expect(resolved.notApplied[0]).toMatchObject({
      reason: 'reserved',
      reservedFor: 'command search',
    })
  })

  it('sets the keymap from the store for every registered table', () => {
    const store = createPreferenceStore({ storage: memoryStorage(), now: () => 1 })
    registerKeyTable('builder', builder)
    registerKeyTable('pdf', pdf)
    store.set('keyboard.bindings', { rows: { 'builder:duplicate-item': [du] } })
    applyKeyboardPreference(store)
    expect(effectiveBindings('builder', builder[3]!)).toEqual([du])
    expect(applyKeymap(builder, 'builder')[3]?.bindings).toEqual([du])
    // The PDF scope keeps its own `DU` (Cloud): scopes may repeat a key.
    expect(effectiveBindings('pdf', pdf[3]!)).toEqual([du])
    expect(currentNotApplied()).toEqual([])
  })
})

describe('editing (recording, clashes, linked and split rows)', () => {
  it('records a free chord and saves only the changed row', () => {
    const state = ok(
      recordBinding(tables, EMPTY_KEYBOARD_STATE, 'builder:duplicate-item', 'append', du),
    )
    expect(state.value.rows).toEqual({ 'builder:duplicate-item': [du] })
    const row = keyboardRow(tables, state, 'builder:duplicate-item')
    expect(row).toMatchObject({ changed: true, linked: false, apps: ['builder'], bindings: [du] })
  })

  it('refuses three letters, Shift with a letter, tool keys and reserved keys (KB5, KB6)', () => {
    const at = (binding: KeyBinding) =>
      recordBinding(tables, EMPTY_KEYBOARD_STATE, 'builder:duplicate-item', 'append', binding)
    expect(at({ chord: 'dup' })).toEqual({ status: 'invalid', reason: 'three-letters' })
    expect(at({ shift: true, key: 'D' })).toEqual({ status: 'invalid', reason: 'shift-letter' })
    expect(at({ key: 'Enter' })).toEqual({ status: 'invalid', reason: 'tool-key' })
    expect(at({ mod: true, key: 's' })).toEqual({ status: 'reserved', reservedFor: 'Save' })
    expect(at({ key: '/' })).toEqual({ status: 'reserved', reservedFor: 'the command line' })
    expect(
      recordBinding(tables, EMPTY_KEYBOARD_STATE, 'undo', 'append', { chord: 'uu' }),
    ).toMatchObject({ status: 'reserved' })
  })

  it('names the owner of a clash and Replace moves the key in one state (KB4)', () => {
    expect(
      recordBinding(tables, EMPTY_KEYBOARD_STATE, 'builder:duplicate-item', 'append', {
        chord: 'dl',
      }),
    ).toEqual({
      status: 'clash',
      owner: 'builder:detail-line',
      ownerLabel: 'Detail line',
      scope: 'builder',
    })
    const state = ok(
      replaceClash(tables, EMPTY_KEYBOARD_STATE, 'builder:duplicate-item', 'append', {
        chord: 'dl',
      }),
    )
    expect(state.value.rows).toEqual({
      'builder:detail-line': [],
      'builder:duplicate-item': [{ chord: 'dl' }],
    })
  })

  it('checks a linked row in both scopes and a global key everywhere', () => {
    // `DU` is free in the builder but Cloud's in the PDF app.
    expect(recordBinding(tables, EMPTY_KEYBOARD_STATE, 'move', 'append', du)).toMatchObject({
      status: 'clash',
      owner: 'pdf:pdf-cloud',
      scope: 'pdf',
    })
    // `KY` is the global Keyboard settings' in every scope.
    expect(
      recordBinding(tables, EMPTY_KEYBOARD_STATE, 'pdf:pdf-line', 'append', { chord: 'ky' }),
    ).toMatchObject({ status: 'clash', owner: 'settings.keyboard' })
    // A global row's new key is checked against the PDF app too.
    expect(
      recordBinding(tables, EMPTY_KEYBOARD_STATE, 'settings.keyboard', 0, { chord: 'ml' }),
    ).toMatchObject({ status: 'clash', owner: 'pdf:pdf-line' })
  })

  it('removes, reorders and resets chips', () => {
    let state = removeBinding(tables, EMPTY_KEYBOARD_STATE, 'copy', 1)
    expect(state.value.rows).toEqual({ copy: [{ chord: 'co' }] })
    state = reorderBindings(tables, EMPTY_KEYBOARD_STATE, 'builder:pdf-line', 0, 1)
    expect(state).toEqual(EMPTY_KEYBOARD_STATE)
    state = reorderBindings(tables, EMPTY_KEYBOARD_STATE, 'pdf:pdf-line', 0, 1)
    expect(state.value.rows).toEqual({ 'pdf:pdf-line': [{ chord: 'ml' }, { key: 'l' }] })
    expect(resetRow(tables, state, 'pdf:pdf-line')).toEqual(EMPTY_KEYBOARD_STATE)
    // Back to the defaults by hand: the row is dropped, not saved.
    expect(reorderBindings(tables, state, 'pdf:pdf-line', 0, 1)).toEqual(EMPTY_KEYBOARD_STATE)
  })

  it('splits a linked row per app and joins it with the builder keys (KB2)', () => {
    const rows = keyboardRows(tables, EMPTY_KEYBOARD_STATE)
    expect(rows.find((row) => row.id === 'move')).toMatchObject({
      linked: true,
      apps: ['builder', 'pdf'],
    })
    let state = splitRow(tables, EMPTY_KEYBOARD_STATE, 'move')
    expect(state.value.rows).toEqual({
      'builder:move': [{ chord: 'mv' }],
      'pdf:modify-move': [{ chord: 'mv' }],
    })
    expect(keyboardRows(tables, state).map((row) => row.id)).toContain('pdf:modify-move')
    expect(keyboardRow(tables, state, 'pdf:modify-move')).toMatchObject({
      split: true,
      linked: false,
    })
    state = ok(recordBinding(tables, state, 'pdf:modify-move', 0, { chord: 'mo' }))
    expect(state.value.rows['pdf:modify-move']).toEqual([{ chord: 'mo' }])
    state = joinRow(tables, state, 'move')
    expect(state.value.rows).toEqual({})
    expect(keyboardRow(tables, state, 'move')).toMatchObject({ linked: true })
  })

  it('uses different keys on this device for one row only (KB12)', () => {
    let state = setDeviceOverride(tables, EMPTY_KEYBOARD_STATE, 'builder:detail-line')
    state = ok(recordBinding(tables, state, 'builder:detail-line', 0, { chord: 'dn' }))
    expect(state.override).toEqual({ 'builder:detail-line': [{ chord: 'dn' }] })
    expect(state.value.rows).toEqual({})
    expect(keyboardRow(tables, state, 'builder:detail-line')).toMatchObject({
      overridden: true,
      bindings: [{ chord: 'dn' }],
    })
    expect(clearDeviceOverride(state, 'builder:detail-line')).toEqual(EMPTY_KEYBOARD_STATE)
  })

  it('writes the state to the store in one go and reads it back', () => {
    const store = createPreferenceStore({ storage: memoryStorage(), now: () => 1 })
    const state: KeyboardState = {
      value: { preset: 'revit', rows: { 'builder:duplicate-item': [du] } },
      override: { move: [{ chord: 'mx' }] },
    }
    writeKeyboardState(store, state)
    expect(keyboardState(store)).toEqual(state)
    writeKeyboardState(store, EMPTY_KEYBOARD_STATE)
    expect(store.state('keyboard.bindings').source).toBe('default')
  })

  it('chooses a preset, clearing the rows with a count to confirm (KB8)', () => {
    const state = ok(
      recordBinding(tables, EMPTY_KEYBOARD_STATE, 'builder:duplicate-item', 'append', du),
    )
    expect(choosePreset(state, 'bluebeam')).toEqual({
      state: { value: { preset: 'bluebeam', rows: {} }, override: {} },
      replaced: 1,
    })
    expect(choosePreset(state, 'auxx').state.value).toEqual({ rows: {} })
  })
})
