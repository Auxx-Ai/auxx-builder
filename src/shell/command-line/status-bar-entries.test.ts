import { describe, expect, it, vi } from 'vitest'
import type { StatusField, StatusRow, ToolStatusRow } from '../ui/tool-status-bar'
import { createBarEntriesScope } from './bar-entries-scope'
import { barEntries, type BarCommandEntry } from './contracts'
import { nameMatch } from './entry-kinds'
import { statusBarEntries } from './status-bar-entries'
import { menuCommandEntries } from './menu-entries'
import type { CommandLineEntry } from './rows'
import { commandLineRows, readsAsValue, splitBarText } from './rows'

const entry = (entries: readonly BarCommandEntry[], id: string) => {
  const found = entries.find((item) => item.id === id)
  if (!found) throw new Error(`no entry ${id}`)
  return found
}

const SWITCH: StatusField = {
  kind: 'switch',
  field: 'chain',
  label: 'Chain',
  tooltip: '',
  on: false,
}
const CHOICE: StatusField = {
  kind: 'choice',
  field: 'location',
  label: 'Location line',
  as: 'buttons',
  value: 'center',
  options: [
    { value: 'exterior', label: 'Exterior face', tooltip: '' },
    { value: 'center', label: 'Center', tooltip: '' },
    { value: 'interior', label: 'Interior face', tooltip: '', aliases: ['int'] } as never,
  ],
}
const COUNT: StatusField = {
  kind: 'count',
  field: 'count',
  label: 'Count',
  name: 'Count',
  title: '',
  value: 3,
  min: 2,
  max: 10,
}
const SLIDER: StatusField = {
  kind: 'slider',
  field: 'smoothing',
  label: 'Smoothing',
  value: 50,
  min: 0,
  max: 100,
  unit: '%',
}
const LENGTH: StatusField = {
  kind: 'length',
  field: 'distance',
  label: 'Distance',
  name: 'Distance',
  valueMm: 300,
  units: 'metric',
  enter: { run: 'enter', focus: true },
}
const TEXT: StatusField = { kind: 'text', field: 'text', label: 'Text', name: 'Text', value: 'A' }

describe('statusBarEntries', () => {
  it('flattens groups in bar order and leaves disabled fields out (+8 cases)', () => {
    // flattens groups in bar order and leaves disabled fields out
    {
      const row: StatusRow = {
        fields: [
          SWITCH,
          { kind: 'group', label: 'G', fields: [COUNT, { ...SLIDER, disabled: true }, TEXT] },
          { ...CHOICE, as: 'select', disabled: true },
        ],
      }
      expect(statusBarEntries(row, vi.fn()).map((item) => item.id)).toEqual([
        'chain',
        'count',
        'text',
      ])
    }
    // toggles a switch, sets on and off, refuses other words
    {
      const emit = vi.fn()
      const chain = entry(statusBarEntries({ fields: [SWITCH] }, emit), 'chain')
      expect(chain.current).toBe('off')
      chain.resolve('')[0]!.apply()
      expect(emit).toHaveBeenLastCalledWith(SWITCH, true)
      chain.resolve('off')[0]!.apply()
      expect(emit).toHaveBeenLastCalledWith(SWITCH, false)
      expect(chain.resolve('maybe')[0]!.invalid).toBeTruthy()
    }
    // lists the current option first, then matches labels, word starts and aliases
    {
      const emit = vi.fn()
      const location = entry(statusBarEntries({ fields: [CHOICE] }, emit), 'location')
      expect(location.current).toBe('Center')
      expect(location.resolve('').map((row) => row.id)).toEqual(['center', 'exterior', 'interior'])
      expect(location.resolve('ext')[0]!.id).toBe('exterior')
      expect(location.resolve('int f')[0]!.id).toBe('interior')
      expect(location.resolve('int')[0]!.id).toBe('interior')
      location.resolve('ext')[0]!.apply()
      expect(emit).toHaveBeenLastCalledWith(CHOICE, 'exterior')
      const none = location.resolve('zzz')
      expect(none).toHaveLength(1)
      expect(none[0]!.invalid).toBeTruthy()
    }
    // reads a mixed choice as Mixed
    {
      const location = entry(
        statusBarEntries({ fields: [{ ...CHOICE, mixed: true }] }, vi.fn()),
        'location',
      )
      expect(location.current).toBe('Mixed')
    }
    // keeps counts and sliders within their limits
    {
      const emit = vi.fn()
      const entries = statusBarEntries({ fields: [COUNT, SLIDER] }, emit)
      const count = entry(entries, 'count')
      expect(count.resolve('12')[0]!.invalid).toMatch(/2 to 10/)
      expect(count.resolve('2.5')[0]!.invalid).toBeTruthy()
      expect(count.resolve('')[0]!.invalid).toBeTruthy()
      count.resolve('5')[0]!.apply()
      expect(emit).toHaveBeenLastCalledWith(COUNT, 5)
      const slider = entry(entries, 'smoothing')
      expect(slider.current).toBe('50 %')
      slider.resolve('40%')[0]!.apply()
      expect(emit).toHaveBeenLastCalledWith(SLIDER, 40)
      expect(slider.resolve('-1')[0]!.invalid).toBeTruthy()
    }
    // parses lengths in the field units, refuses bad text, applies then runs Enter
    {
      const emit = vi.fn()
      const run = vi.fn()
      const distance = entry(statusBarEntries({ fields: [LENGTH] }, emit, { run }), 'distance')
      expect(distance.current).toBeTruthy()
      const rows = distance.resolve('600')
      expect(rows[0]!.invalid).toBeUndefined()
      rows[0]!.apply()
      expect(emit).toHaveBeenLastCalledWith(LENGTH, 600)
      expect(run).toHaveBeenLastCalledWith({ run: 'enter', focus: true }, 600)
      expect(distance.resolve('abc')[0]!.invalid).toBeTruthy()
      expect(distance.resolve('0')[0]!.invalid).toBeTruthy()
      const imperial = entry(
        statusBarEntries({ fields: [{ ...LENGTH, units: 'imperial' }] }, emit),
        'distance',
      )
      imperial.resolve(`2'-6"`)[0]!.apply()
      expect(emit.mock.lastCall![1]).toBeCloseTo(762)
    }
    // sets text without its quotes and refuses blank
    {
      const emit = vi.fn()
      const text = entry(statusBarEntries({ fields: [TEXT] }, emit), 'text')
      text.resolve('"Kitchen"')[0]!.apply()
      expect(emit).toHaveBeenLastCalledWith(TEXT, 'Kitchen')
      expect(text.resolve('  ')[0]!.invalid).toBeTruthy()
    }
    // adds Cancel and Accept of a tool bar, pressed through run
    {
      const run = vi.fn()
      const row: ToolStatusRow = {
        label: 'Move',
        className: '',
        slot: 'stack',
        title: 'Move',
        prompt: '',
        row: { fields: [SWITCH] },
        cancel: { label: 'Cancel move', command: { run: 'reset-draft' } },
        accept: {
          label: 'Finish sketch',
          text: 'Finish',
          command: { run: 'finish' },
          disabledReason: 'Open loop',
        },
      }
      const entries = statusBarEntries(row, vi.fn(), { run })
      expect(entries.map((item) => item.id)).toEqual(['chain', 'cancel', 'accept'])
      const cancel = entry(entries, 'cancel')
      expect(cancel.label).toBe('Cancel')
      expect(cancel.aliases).toEqual(['Cancel move'])
      cancel.resolve('')[0]!.apply()
      expect(run).toHaveBeenLastCalledWith({ run: 'reset-draft' })
      const accept = entry(entries, 'accept')
      expect(accept.label).toBe('Finish')
      expect(accept.resolve('')[0]!.invalid).toBe('Open loop')
    }
    // translates the app kinds and skips those without a translation
    {
      type Own = { kind: 'own'; field: string } | { kind: 'skip'; field: string }
      const emit = vi.fn()
      const entries = statusBarEntries<Own>(
        {
          fields: [
            { kind: 'own', field: 'o' },
            { kind: 'skip', field: 's' },
          ],
        },
        emit,
        {
          translate: (field, send) =>
            field.kind === 'own'
              ? { id: 'o', label: 'Own', kind: 'button', resolve: () => [] }
              : (send(field, 1), null),
        },
      )
      expect(entries.map((item) => item.id)).toEqual(['o'])
    }
  })
})

describe('nameMatch', () => {
  it('ranks the name, its start, word starts, then any part', () => {
    expect(nameMatch('Center', 'center')).toBe(0)
    expect(nameMatch('Center', 'cen')).toBe(1)
    expect(nameMatch('Exterior face', 'ex f')).toBe(2)
    expect(nameMatch('Exterior face', 'face')).toBe(2)
    expect(nameMatch('Exterior face', 'rior')).toBe(3)
    expect(nameMatch('Exterior face', 'f ex')).toBeNull()
  })
})

describe('createBarEntriesScope', () => {
  const named = (id: string): BarCommandEntry => ({
    id,
    label: id,
    kind: 'button',
    resolve: () => [],
  })

  it('publishes its rows then its tail under one owner while mounted', () => {
    const scope = createBarEntriesScope('test-bar')
    scope.set('a', [named('a')])
    expect(barEntries().some((item) => item.id === 'a')).toBe(false)
    const unmount = scope.mount()
    scope.setTail([named('cancel')])
    scope.set('b', [named('b')])
    expect(barEntries().map((item) => item.id)).toEqual(['a', 'b', 'cancel'])
    scope.set('a', null)
    expect(barEntries().map((item) => item.id)).toEqual(['b', 'cancel'])
    unmount()
    expect(barEntries().some((item) => item.id === 'b')).toBe(false)
  })
})

describe('statusBarEntries: CL-3 kinds', () => {
  it('presses a button through its command, else emits true; a disabled one is refused', () => {
    const emit = vi.fn()
    const run = vi.fn()
    const fields: StatusField[] = [
      {
        kind: 'button',
        field: 'step-back',
        label: 'Remove last point',
        command: { run: 'step-back' },
      },
      { kind: 'button', field: 'close', label: 'Close loop', disabledReason: 'Needs 3 points' },
      { kind: 'button', field: 'flip', label: 'Flip' },
    ]
    const entries = statusBarEntries({ fields }, emit, { run })
    entry(entries, 'step-back').resolve('')[0]!.apply()
    expect(run).toHaveBeenCalledWith({ run: 'step-back' })
    expect(entry(entries, 'close').resolve('')[0]!.invalid).toBe('Needs 3 points')
    entry(entries, 'flip').resolve('')[0]!.apply()
    expect(emit).toHaveBeenCalledWith(fields[2], true)
  })

  it('a blank length has no current value to show', () => {
    const blank: StatusField = { ...LENGTH, valueMm: 0, blank: true } as StatusField
    const shown = entry(statusBarEntries({ fields: [blank] }, vi.fn()), 'distance')
    expect(shown.current).toBe('')
    expect(entry(statusBarEntries({ fields: [LENGTH] }, vi.fn()), 'distance').current).toBe(
      '300 mm',
    )
  })

  it('takes zero and negative lengths when signed', () => {
    const emit = vi.fn()
    const field: StatusField = {
      kind: 'length',
      field: 'offset',
      label: 'Offset',
      name: 'Offset',
      valueMm: 0,
      units: 'metric',
      signed: true,
    }
    const [result] = entry(statusBarEntries({ fields: [field] }, emit), 'offset').resolve('-150')
    expect(result!.invalid).toBeUndefined()
    result!.apply()
    expect(emit).toHaveBeenCalledWith(field, -150)
    const unsigned = statusBarEntries({ fields: [{ ...field, signed: undefined }] as never }, emit)
    expect(entry(unsigned, 'offset').resolve('-150')[0]!.invalid).toBeTruthy()
  })

  it('refuses every value of a disabled switch or length with its reason', () => {
    const emit = vi.fn()
    const entries = statusBarEntries(
      { fields: [{ ...SWITCH, disabledReason: 'Not with a selection' }] },
      emit,
    )
    const [result] = entry(entries, 'chain').resolve('on')
    expect(result!.invalid).toBe('Not with a selection')
    result!.apply()
    expect(emit).not.toHaveBeenCalled()
  })

  it('commits text a commit field parses and skips readouts', () => {
    const emit = vi.fn()
    const commit: StatusField = {
      kind: 'commit',
      field: 'slope',
      label: 'Slope',
      name: 'Slope',
      value: '2%',
      numericKind: 'slope',
      parse: (text) => (/^\d+%$/.test(text) ? text : null),
    }
    const readout: StatusField = { kind: 'readout', field: 'r', label: 'Rise', value: '1' }
    const entries = statusBarEntries({ fields: [commit, readout] }, emit)
    expect(entries.map((item) => item.id)).toEqual(['slope'])
    expect(entry(entries, 'slope').resolve('abc')[0]!.invalid).toBeTruthy()
    entry(entries, 'slope').resolve('5%')[0]!.apply()
    expect(emit).toHaveBeenCalledWith(commit, '5%')
  })
})

describe('menu-entries', () => {
  describe('live menu command entries', () => {
    it('reads availability on opening and guards invocation if the page changes', () => {
      let reason: string | null = 'First sheet'
      const run = vi.fn()
      const action = {
        id: 'previous',
        label: 'Previous sheet',
        menu: 'Project',
        run,
        disabled: true,
        disabledReason: 'First sheet',
        liveDisabled: { subscribe: () => () => {}, read: () => reason },
      }
      expect(menuCommandEntries([action], () => [])[0]).toMatchObject({
        disabled: true,
        disabledReason: 'First sheet',
        liveDisabled: action.liveDisabled,
      })
      reason = null
      const [entry] = menuCommandEntries([action], () => [])
      expect(entry.disabled).toBeUndefined()
      entry.run?.()
      expect(run).toHaveBeenCalledTimes(1)
      reason = 'First sheet'
      entry.run?.()
      expect(run).toHaveBeenCalledTimes(1)
    })
  })
})

describe('rows', () => {
  const command = (
    id: string,
    label: string,
    chord?: string,
    extra: Partial<CommandLineEntry> = {},
  ): CommandLineEntry => ({
    id,
    kind: 'action',
    actionId: id,
    label,
    ...(chord ? { chords: [chord] } : {}),
    run: vi.fn(),
    ...extra,
  })

  const COMMANDS = [
    command('draw-wall', 'Draw wall', 'wl'),
    command('move', 'Move', 'mv'),
    command('edit-wall-profile', 'Edit profile', 'wp'),
    command('properties', 'Properties'),
    command('view-plan', 'Floor plan', undefined, { kind: 'view' }),
    command('wall', 'Wall', 'wl', { kind: 'insert', actionId: undefined }),
    command('door', 'Door', 'dr', { kind: 'insert', actionId: undefined }),
    command('copy', 'Copy', 'co', { disabled: true }),
  ]

  const offsetEntry = (apply = vi.fn()): BarCommandEntry => ({
    id: 'offset',
    label: 'Offset',
    aliases: ['off'],
    kind: 'length',
    current: 'off',
    resolve: (rest) =>
      rest
        ? [{ id: 'set', detail: `on, ${rest} mm`, apply }]
        : [{ id: 'toggle', detail: 'on', apply }],
  })

  const location: BarCommandEntry = {
    id: 'location',
    label: 'Location line',
    kind: 'choice',
    current: 'Exterior face',
    resolve: (rest) =>
      ['Exterior face', 'Center', 'Interior face']
        .filter((option) => !rest || option.toLowerCase().includes(rest))
        .map((option) => ({ id: option, detail: option, apply: vi.fn() })),
  }

  const input = (text: string, extra = {}) => ({
    text,
    bar: [],
    commands: COMMANDS,
    recents: [],
    ...extra,
  })

  describe('commandLineRows', () => {
    it('lists an exact chord first and skips views, disabled commands and duplicate items (+7 cases)', () => {
      // lists an exact chord first and skips views, disabled commands and duplicate items
      {
        const { rows } = commandLineRows(input('wl'))
        expect(rows[0]).toMatchObject({ kind: 'command', entry: { id: 'draw-wall' } })
        expect(rows.some((row) => row.kind === 'command' && row.entry.id === 'wall')).toBe(false)
        expect(commandLineRows(input('floor')).rows).toEqual([])
        expect(commandLineRows(input('co')).rows.some((row) => row.id === 'cmd-copy')).toBe(false)
      }
      // lifts the contextual tab’s actions (R9)
      {
        const plain = commandLineRows(input('pro')).rows.map((row) => row.id)
        expect(plain[0]).toBe('cmd-properties')
        const lifted = commandLineRows(
          input('pro', { contextual: (id: string) => id === 'edit-wall-profile' }),
        ).rows.map((row) => row.id)
        expect(lifted[0]).toBe('cmd-edit-wall-profile')
      }
      // matches bar entries by label or alias and resolves the rest
      {
        const apply = vi.fn()
        const { rows } = commandLineRows(input('off 600', { bar: [offsetEntry(apply)] }))
        expect(rows[0]).toMatchObject({ kind: 'bar', detail: 'on, 600 mm' })
        if (rows[0]?.kind === 'bar') rows[0].result?.apply()
        expect(apply).toHaveBeenCalled()
        const two = commandLineRows(input('loc line int', { bar: [location] })).rows
        expect(two[0]).toMatchObject({ kind: 'bar', detail: 'Interior face' })
        expect(splitBarText(location, 'loc ext')).toBe('ext')
        expect(splitBarText(location, 'move')).toBeNull()
      }
      // offers a value row first when the tool takes a typed value (CL9)
      {
        const { rows } = commandLineRows(input('2\'-6"', { acceptsValue: true }))
        expect(rows[0]).toMatchObject({ kind: 'value', text: '2\'-6"' })
        expect(commandLineRows(input('600')).rows[0]?.kind).not.toBe('value')
        expect(readsAsValue('45°')).toBe(true)
        expect(readsAsValue('-150')).toBe(true)
        expect(readsAsValue('wl')).toBe(false)
      }
      // shows Repeat and two recent commands before typing, with nothing running (CL7)
      {
        const { rows } = commandLineRows(
          input('', { recents: ['move', 'copy', 'draw-wall', 'properties', 'edit-wall-profile'] }),
        )
        // Copy is disabled now: skipped.
        expect(rows.map((row) => row.id)).toEqual([
          'recent-move',
          'recent-draw-wall',
          'recent-properties',
        ])
        expect(rows[0]).toMatchObject({ repeat: true })
      }
      // shows the bar entries with their current values before typing
      {
        const { rows } = commandLineRows(
          input('', {
            bar: [offsetEntry(), location],
            recents: ['move'],
            contextual: (id: string) => id === 'edit-wall-profile',
          }),
        )
        expect(rows.map((row) => row.id)).toEqual([
          'bar-offset',
          'bar-location',
          'cmd-edit-wall-profile',
        ])
        expect(rows[1]).toMatchObject({ detail: 'Exterior face' })
        expect(rows[1]?.kind === 'bar' && rows[1].result).toBeFalsy()
      }
      // lets the name alone of a value field complete it rather than refuse the empty value
      {
        const distance: BarCommandEntry = {
          id: 'distance',
          label: 'Distance',
          kind: 'length',
          current: '0 mm',
          resolve: (rest) =>
            rest
              ? [{ id: rest, detail: `${rest} mm`, apply: vi.fn() }]
              : [{ id: 'current', detail: '0 mm', invalid: 'Type a distance', apply: () => {} }],
        }
        const named = commandLineRows(input('dist', { bar: [distance] })).rows[0]
        expect(named).toMatchObject({ kind: 'bar', id: 'bar-distance', detail: '0 mm' })
        expect(named?.kind === 'bar' && named.result).toBeFalsy()
        const typed = commandLineRows(input('dist 600', { bar: [distance] })).rows[0]
        expect(typed).toMatchObject({ kind: 'bar', detail: '600 mm' })
      }
      // caps the list and counts the rest
      {
        const many = Array.from({ length: 9 }, (_, index) => command(`m${index}`, `Mark ${index}`))
        const { rows, more } = commandLineRows(input('mark', { commands: many }))
        expect(rows).toHaveLength(5)
        expect(more).toBe(4)
        const expanded = commandLineRows(input('mark', { commands: many, all: true }))
        expect(expanded.rows).toHaveLength(9)
        expect(expanded.more).toBe(0)
      }
    })
  })

  describe('splitBarText', () => {
    const entry = (label: string): BarCommandEntry => ({
      id: label,
      label,
      kind: 'text',
      resolve: () => [],
    })
    it('takes a whole name of three words and keeps the case of the rest', () => {
      expect(splitBarText(entry('Constrain to gridlines'), 'Constrain to gridlines on')).toBe('on')
      expect(splitBarText(entry('Text'), 'text "Kitchen"')).toBe('"Kitchen"')
    })
  })

  describe('bar rows order', () => {
    it('lists an entry whose name starts with the text before one with a later word', () => {
      const entry = (id: string, label: string): BarCommandEntry => ({
        id,
        label,
        kind: 'length',
        resolve: (rest) => [{ id: rest, detail: rest, apply: vi.fn() }],
      })
      const { rows } = commandLineRows({
        text: 'off 600',
        bar: [entry('base', 'Base offset'), entry('offset', 'Offset')],
        commands: [],
        recents: [],
      })
      expect(rows.map((row) => row.id)).toEqual(['bar-offset-600', 'bar-base-600'])
    })
  })
})
