import { describe, expect, it } from 'vitest'
import { testMarkup, testRectangle, testTextBox, testZone } from '../commands/test-fixtures'
import type { PdfMarkup } from '../model/markup'
import {
  addHiddenEntries,
  applyHideIsolate,
  categoryMode,
  conditionMode,
  conditionsHiddenText,
  dimmedTooltip,
  EMPTY_HIDE_ISOLATE,
  EMPTY_HIDE_ISOLATE_VIEW,
  hiddenEntryKey,
  hiddenMarkupsText,
  hideCategory,
  hideConditions,
  hideIsolateBlock,
  hideIsolateCommandLabel,
  hideIsolateSummary,
  hideIsolateTargets,
  hideIsolateView,
  isolateCategory,
  isolateHardens,
  type HiddenEntry,
  type HideIsolateCommand,
  type HideIsolateState,
  removeHiddenEntries,
  resolveMarkup,
  setCategoriesEye,
  setHiddenEntryMode,
  showAllConditions,
  showConditions,
} from './hide-isolate'

/** A takeoff area of condition `typeId` (a square at `x`). */
const area = (id: string, typeId: string, x = 10, pageId = 'page-1'): PdfMarkup =>
  ({
    ...testMarkup(
      'measure-area',
      {
        loops: [
          [
            { x, y: 10 },
            { x: x + 10, y: 10 },
            { x: x + 10, y: 20 },
            { x, y: 20 },
          ],
        ],
      } as never,
      id,
      pageId,
    ),
    typeId,
  }) as PdfMarkup

const slab1 = area('slab-1', 'slab', 10)
const slab2 = area('slab-2', 'slab', 30)
const wall1 = area('wall-1', 'wall', 50)
const cloud = testRectangle('cloud')
const text = testTextBox('text')
const markups = [slab1, slab2, wall1, cloud, text]
const conditionIds = ['slab', 'wall', 'roof']

const run = (state: HideIsolateState, command: HideIsolateCommand, selection: readonly string[]) =>
  applyHideIsolate(state, command, { markups, conditionIds, selection })

const visibility = (state: HideIsolateState, markup: PdfMarkup) =>
  resolveMarkup(state, markup).visibility

describe('the hidden set (HI-1)', () => {
  it('shows everything while empty, with one shared empty view', () => {
    for (const markup of markups) expect(visibility(EMPTY_HIDE_ISOLATE, markup)).toBe('shown')
    expect(hideIsolateView(EMPTY_HIDE_ISOLATE, markups)).toBe(EMPTY_HIDE_ISOLATE_VIEW)
  })

  it('Hide element hides the selected markups and drops them from the selection', () => {
    const result = run(EMPTY_HIDE_ISOLATE, 'hide-element', ['slab-1', 'cloud'])!
    expect(visibility(result.state, slab1)).toBe('hidden')
    expect(visibility(result.state, cloud)).toBe('hidden')
    expect(visibility(result.state, slab2)).toBe('shown')
    expect(result.selection).toEqual([])
    expect(result.message).toBe('2 markups hidden')
  })

  it('Isolate element dims every other markup and keeps the selection; again hides them (HI10)', () => {
    const first = run(EMPTY_HIDE_ISOLATE, 'isolate-element', ['slab-1'])!
    expect(visibility(first.state, slab1)).toBe('shown')
    for (const other of [slab2, wall1, cloud, text])
      expect(visibility(first.state, other)).toBe('dimmed')
    expect(first.selection).toEqual(['slab-1'])
    const targets = hideIsolateTargets(markups, ['slab-1'])
    expect(isolateHardens(first.state, 'isolate-element', targets)).toBe(true)
    expect(hideIsolateCommandLabel('isolate-element', true)).toBe('Isolate element (hide the rest)')
    // Another selection isolates anew rather than hardening.
    expect(
      isolateHardens(first.state, 'isolate-element', hideIsolateTargets(markups, ['text'])),
    ).toBe(false)
    const second = run(first.state, 'isolate-element', ['slab-1'])!
    for (const other of [slab2, wall1, cloud, text])
      expect(visibility(second.state, other)).toBe('hidden')
    expect(second.state.isolate).toBeNull()
    expect(second.selection).toEqual(['slab-1'])
  })

  it('Hide condition hides the conditions of the selected takeoff objects only (HI11)', () => {
    expect(hideIsolateBlock('hide-condition', hideIsolateTargets(markups, ['cloud']))).toBe(
      'Select takeoff objects first',
    )
    expect(run(EMPTY_HIDE_ISOLATE, 'hide-condition', ['cloud'])).toBeNull()
    const result = run(EMPTY_HIDE_ISOLATE, 'hide-condition', ['slab-1', 'cloud'])!
    expect(visibility(result.state, slab1)).toBe('hidden')
    expect(visibility(result.state, slab2)).toBe('hidden')
    expect(visibility(result.state, wall1)).toBe('shown')
    expect(visibility(result.state, cloud)).toBe('shown')
    expect(result.selection).toEqual(['cloud'])
  })

  it('Isolate condition dims the other conditions, leaves non-takeoff markups shown, and hardens', () => {
    const first = run(EMPTY_HIDE_ISOLATE, 'isolate-condition', ['slab-2'])!
    expect(visibility(first.state, slab1)).toBe('shown')
    expect(visibility(first.state, wall1)).toBe('dimmed')
    expect(visibility(first.state, cloud)).toBe('shown')
    expect(visibility(first.state, text)).toBe('shown')
    expect(conditionMode(first.state, 'roof')).toBe('dim')
    expect(first.message).toBe('2 other conditions dimmed')
    const second = run(first.state, 'isolate-condition', ['slab-1'])!
    expect(visibility(second.state, wall1)).toBe('hidden')
    expect(conditionMode(second.state, 'roof')).toBe('hide')
  })

  it('adds up: a dimmed entry hidden stays hidden when dimmed again', () => {
    const hidden = run(EMPTY_HIDE_ISOLATE, 'hide-element', ['wall-1'])!.state
    const isolated = run(hidden, 'isolate-element', ['slab-1'])!.state
    expect(visibility(isolated, wall1)).toBe('hidden')
    expect(visibility(isolated, slab2)).toBe('dimmed')
    expect(addHiddenEntries(hidden, [{ kind: 'markup', markupId: 'wall-1', mode: 'dim' }])).toBe(
      hidden,
    )
  })

  it('a markup entry and a condition entry: the stronger wins', () => {
    const state = addHiddenEntries(EMPTY_HIDE_ISOLATE, [
      { kind: 'condition', conditionId: 'slab', mode: 'dim' },
      { kind: 'markup', markupId: 'slab-1', mode: 'hide' },
    ])
    expect(visibility(state, slab1)).toBe('hidden')
    expect(visibility(state, slab2)).toBe('dimmed')
    expect(resolveMarkup(state, slab2).reason).toMatchObject({ kind: 'condition' })
  })

  it('switches entries between Dim and Hide and removes them with Show', () => {
    const state = hideConditions(EMPTY_HIDE_ISOLATE, ['slab', 'wall'])
    const key = hiddenEntryKey({ kind: 'condition', conditionId: 'slab', mode: 'hide' })
    const dimmed = setHiddenEntryMode(state, key, 'dim')
    expect(visibility(dimmed, slab1)).toBe('dimmed')
    expect(visibility(dimmed, wall1)).toBe('hidden')
    expect(visibility(setHiddenEntryMode(dimmed, null, 'dim'), wall1)).toBe('dimmed')
    expect(visibility(showConditions(dimmed, ['slab']), slab1)).toBe('shown')
    expect(removeHiddenEntries(state, [key, `condition:wall`])).toBe(EMPTY_HIDE_ISOLATE)
    const mixed = run(state, 'hide-element', ['cloud'])!.state
    expect(showAllConditions(mixed).entries).toEqual([
      { kind: 'markup', markupId: 'cloud', mode: 'hide' },
    ])
  })

  it('drops the isolate once none of its entries is dimmed', () => {
    const first = run(EMPTY_HIDE_ISOLATE, 'isolate-condition', ['slab-1'])!.state
    expect(first.isolate).not.toBeNull()
    expect(setHiddenEntryMode(first, null, 'hide').isolate).toBeNull()
  })

  it('caches the view per state and markup list', () => {
    const state = hideConditions(EMPTY_HIDE_ISOLATE, ['slab'])
    const view = hideIsolateView(state, markups)
    expect(hideIsolateView(state, markups)).toBe(view)
    expect([...view.hiddenIds]).toEqual(['slab-1', 'slab-2'])
    expect([...view.concealedIds]).toEqual(['slab-1', 'slab-2'])
  })

  it('counts what the set hides or dims, the markup entries and the conditions', () => {
    const state = run(hideConditions(EMPTY_HIDE_ISOLATE, ['wall']), 'hide-element', [
      'cloud',
    ])!.state
    expect(hideIsolateSummary(state, markups)).toEqual({
      count: 2,
      markupEntries: 1,
      conditions: [{ conditionId: 'wall', mode: 'hide' }],
    })
    expect(hiddenMarkupsText(1)).toBe('1 hidden markup')
    expect(hiddenMarkupsText(0)).toBeNull()
    expect(conditionsHiddenText(3)).toBe('3 conditions hidden')
  })
})

describe('the stage 2 inputs', () => {
  it('Focus while active dims the other conditions without an entry (HI-5)', () => {
    const inputs = { focusConditionId: 'slab' }
    expect(resolveMarkup(EMPTY_HIDE_ISOLATE, wall1, inputs)).toMatchObject({
      visibility: 'dimmed',
      reason: { kind: 'focus' },
    })
    expect(resolveMarkup(EMPTY_HIDE_ISOLATE, slab1, inputs).visibility).toBe('shown')
    expect(resolveMarkup(EMPTY_HIDE_ISOLATE, cloud, inputs).visibility).toBe('shown')
    expect(dimmedTooltip({ kind: 'focus', conditionId: 'slab' })).toBe(
      'Dimmed by Focus · RH to reveal',
    )
    // Not counted.
    expect(hideIsolateSummary(EMPTY_HIDE_ISOLATE, markups).count).toBe(0)
  })

  it('Reveal Hidden resolves hidden and dimmed markups revealed (HI-2)', () => {
    const state = run(EMPTY_HIDE_ISOLATE, 'isolate-condition', ['slab-1'])!.state
    expect(resolveMarkup(state, wall1, { reveal: true })).toMatchObject({
      visibility: 'revealed',
      mode: 'dim',
    })
    expect(hideIsolateView(state, markups, { reveal: true }).revealedIds.has('wall-1')).toBe(true)
  })

  it('a place dims what lies outside it (HI-3)', () => {
    const state = addHiddenEntries(EMPTY_HIDE_ISOLATE, [
      {
        kind: 'place',
        placeId: 'window-1',
        pageId: 'page-1',
        ring: [
          { x: 0, y: 0 },
          { x: 45, y: 0 },
          { x: 45, y: 40 },
          { x: 0, y: 40 },
        ],
        source: { kind: 'window' },
        mode: 'dim',
      },
    ])
    expect(visibility(state, slab1)).toBe('shown')
    expect(visibility(state, slab2)).toBe('shown')
    expect(visibility(state, wall1)).toBe('dimmed')
    expect(visibility(state, area('far', 'slab', 10, 'page-2'))).toBe('dimmed')
    expect(dimmedTooltip(resolveMarkup(state, wall1).reason)).toBe(
      'Dimmed by Isolate window · RH to reveal',
    )
  })

  it('a category value acts on takeoff objects through markupValuesOf (HI-4)', () => {
    const state = addHiddenEntries(EMPTY_HIDE_ISOLATE, [
      { kind: 'category', setId: 'levels', value: 'Podium', mode: 'hide' },
    ])
    const markupValuesOf = (markup: PdfMarkup) => (markup.id === 'slab-1' ? ['Podium'] : [null])
    expect(resolveMarkup(state, slab1, { markupValuesOf }).visibility).toBe('hidden')
    expect(resolveMarkup(state, slab2, { markupValuesOf }).visibility).toBe('shown')
    // Without the input the entry acts on nothing.
    expect(visibility(state, slab1)).toBe('shown')
  })

  it('says why a markup is dimmed', () => {
    const state = run(EMPTY_HIDE_ISOLATE, 'isolate-condition', ['slab-1'])!.state
    expect(dimmedTooltip(resolveMarkup(state, wall1).reason)).toBe(
      'Dimmed by Isolate condition · RH to reveal',
    )
    const element = run(EMPTY_HIDE_ISOLATE, 'isolate-element', ['slab-1'])!.state
    expect(dimmedTooltip(resolveMarkup(element, cloud).reason)).toBe(
      'Dimmed by Isolate element · RH to reveal',
    )
  })
})

describe('Isolate category', () => {
  const values = ['Podium', 'Tower', null]

  it('replaces the earlier isolate of its set: the new value shows, every other dims', () => {
    const state = isolateCategory(
      isolateCategory(EMPTY_HIDE_ISOLATE, 'levels', 'Podium', values),
      'levels',
      'Tower',
      values,
    )
    expect(categoryMode(state, 'levels', 'Tower')).toBeNull()
    expect(categoryMode(state, 'levels', 'Podium')).toBe('dim')
    expect(categoryMode(state, 'levels', null)).toBe('dim')
    expect(state.entries).toHaveLength(2)
  })

  it('shows a value that was hidden, and dims one hidden before', () => {
    const hidden = hideCategory(
      hideCategory(EMPTY_HIDE_ISOLATE, 'levels', 'Podium'),
      'levels',
      null,
    )
    const state = isolateCategory(hidden, 'levels', 'Podium', values)
    expect(categoryMode(state, 'levels', 'Podium')).toBeNull()
    expect(categoryMode(state, 'levels', 'Tower')).toBe('dim')
    expect(categoryMode(state, 'levels', null)).toBe('dim')
  })

  it('leaves other sets, conditions, markups, places and the element isolate alone', () => {
    const place: HiddenEntry = {
      kind: 'place',
      placeId: 'p',
      pageId: 'page-1',
      ring: [],
      source: { kind: 'window' },
      mode: 'dim',
    }
    const isolated = run(EMPTY_HIDE_ISOLATE, 'isolate-element', ['slab-1'])!.state
    const before = addHiddenEntries(isolated, [
      { kind: 'category', setId: 'phases', value: 'East', mode: 'hide' },
      { kind: 'category', setId: 'levels', value: 'Tower', mode: 'hide' },
      { kind: 'condition', conditionId: 'wall', mode: 'hide' },
      place,
    ])
    const state = isolateCategory(before, 'levels', 'Tower', values)
    expect(state.isolate).toEqual(before.isolate)
    expect(categoryMode(state, 'phases', 'East')).toBe('hide')
    expect(conditionMode(state, 'wall')).toBe('hide')
    expect(state.entries).toContainEqual(place)
    expect(state.entries.filter((entry) => entry.kind === 'markup')).toEqual(
      before.entries.filter((entry) => entry.kind === 'markup'),
    )
  })

  it('a set with no other value leaves an empty set as it is', () => {
    expect(isolateCategory(EMPTY_HIDE_ISOLATE, 'levels', null, [null])).toBe(EMPTY_HIDE_ISOLATE)
  })
})

describe('an object spanning values', () => {
  const spanning = (...levels: (string | null)[]) => ({
    markupValuesOf: (_: PdfMarkup, setId: string) => (setId === 'levels' ? levels : [null]),
  })
  const hide = (...values: (string | null)[]) =>
    values.reduce((state, value) => hideCategory(state, 'levels', value), EMPTY_HIDE_ISOLATE)
  const resolved = (state: HideIsolateState, ...levels: (string | null)[]) =>
    resolveMarkup(state, slab1, spanning(...levels))
  const values = ['Podium', 'Tower', 'Roof', null]

  it('stays shown with one of its values hidden', () => {
    expect(resolved(hide('Podium'), 'Podium', 'Tower').visibility).toBe('shown')
  })

  it('is hidden with all of them hidden', () => {
    expect(resolved(hide('Podium', 'Tower'), 'Podium', 'Tower').visibility).toBe('hidden')
  })

  it('is dimmed with one hidden and one dimmed, whichever came first', () => {
    const state = hideCategory(hide('Podium'), 'levels', 'Tower', 'dim')
    const dimmed = resolved(state, 'Podium', 'Tower')
    expect(dimmed).toMatchObject({ visibility: 'dimmed', mode: 'dim' })
    expect(dimmed.reason).toMatchObject({ kind: 'category', value: 'Tower', mode: 'dim' })
    expect(resolved(state, 'Tower', 'Podium').visibility).toBe('dimmed')
    expect(dimmedTooltip(dimmed.reason)).toBe('Dimmed by Isolate category · RH to reveal')
  })

  it('Isolate keeps it at full strength with a part in the value', () => {
    const state = isolateCategory(EMPTY_HIDE_ISOLATE, 'levels', 'Podium', values)
    expect(resolved(state, 'Podium', 'Tower').visibility).toBe('shown')
    expect(resolved(state, 'Tower', 'Podium', null).visibility).toBe('shown')
    expect(resolved(state, 'Tower', 'Roof').visibility).toBe('dimmed')
  })

  it('counts a part without a value as (No value)', () => {
    expect(resolved(hide('Podium'), 'Podium', null).visibility).toBe('shown')
    expect(resolved(hide('Podium', null), 'Podium', null).visibility).toBe('hidden')
    expect(resolved(hide(null), null).visibility).toBe('hidden')
  })

  it('several sets combine as the strongest, each by its own values', () => {
    const inputs = {
      markupValuesOf: (_: PdfMarkup, setId: string) =>
        setId === 'levels' ? ['Podium', 'Tower'] : ['East'],
    }
    const dimmedLevels = hideCategory(hide('Podium'), 'levels', 'Tower', 'dim')
    const hiddenPhase = hideCategory(dimmedLevels, 'phases', 'East')
    expect(resolveMarkup(hiddenPhase, slab1, inputs)).toMatchObject({
      visibility: 'hidden',
      reason: { setId: 'phases' },
    })
    const dimmedPhase = hideCategory(hide('Podium'), 'phases', 'East', 'dim')
    expect(resolveMarkup(dimmedPhase, slab1, inputs)).toMatchObject({
      visibility: 'dimmed',
      reason: { setId: 'phases' },
    })
    expect(
      resolveMarkup(hideCategory(hide('Podium'), 'phases', 'West'), slab1, inputs).visibility,
    ).toBe('shown')
  })

  it('asks each set once per object, and nothing with no category entry', () => {
    let reads = 0
    const markupValuesOf = () => {
      reads++
      return ['Podium']
    }
    const state = hideConditions(EMPTY_HIDE_ISOLATE, ['wall'])
    resolveMarkup(state, slab1, { markupValuesOf })
    expect(reads).toBe(0)
    const levels = isolateCategory(EMPTY_HIDE_ISOLATE, 'levels', 'Tower', values)
    resolveMarkup(levels, slab1, { markupValuesOf })
    expect(reads).toBe(1)
  })
})

describe('categories on zones', () => {
  const podium = testZone({ id: 'zone-podium', setId: 'levels', name: ' PODIUM ' })
  const tower = testZone({ id: 'zone-tower', setId: 'levels', name: 'Tower' })
  const other = testZone({ id: 'zone-other', setId: 'phases', name: 'Podium' })
  const zones = [podium, tower, other]
  const visibility = (state: HideIsolateState, markup: PdfMarkup) =>
    resolveMarkup(state, markup, { markupValuesOf: () => [null] }).visibility

  it('Hide category hides the zones of its set with that name, by categoryKey', () => {
    const state = hideCategory(EMPTY_HIDE_ISOLATE, 'levels', 'Podium')
    expect(visibility(state, podium)).toBe('hidden')
    expect(visibility(state, tower)).toBe('shown')
    // Without a reader as with one: a zone's name is its value.
    expect(resolveMarkup(state, podium).visibility).toBe('hidden')
  })

  it('leaves the zones of another set', () => {
    const state = hideCategory(EMPTY_HIDE_ISOLATE, 'levels', 'Podium')
    expect(visibility(state, other)).toBe('shown')
  })

  it('(No value) never touches a zone', () => {
    const state = hideCategory(EMPTY_HIDE_ISOLATE, 'levels', null)
    for (const zone of zones) expect(visibility(state, zone)).toBe('shown')
    const isolated = isolateCategory(EMPTY_HIDE_ISOLATE, 'levels', 'Podium', ['Podium', null])
    expect(visibility(isolated, tower)).toBe('shown')
  })

  it('Isolate category dims the other values’ zones', () => {
    const state = isolateCategory(EMPTY_HIDE_ISOLATE, 'levels', 'Podium', ['Podium', 'Tower', null])
    expect(visibility(state, podium)).toBe('shown')
    expect(visibility(state, tower)).toBe('dimmed')
    expect(visibility(state, other)).toBe('shown')
    expect(resolveMarkup(state, tower).reason).toMatchObject({ kind: 'category', value: 'Tower' })
  })

  it('a set’s eye acts on its zones, and Reveal Hidden reveals them', () => {
    const state = setCategoriesEye(
      EMPTY_HIDE_ISOLATE,
      'levels',
      ['Podium', 'Tower', null],
      'hidden',
    )
    const view = hideIsolateView(state, zones)
    expect([...view.hiddenIds].sort()).toEqual(['zone-podium', 'zone-tower'])
    expect(hideIsolateSummary(state, zones).count).toBe(2)
    const revealed = hideIsolateView(state, zones, { reveal: true })
    expect(revealed.hiddenIds.size).toBe(0)
    expect([...revealed.revealedIds].sort()).toEqual(['zone-podium', 'zone-tower'])
  })

  it('takeoff objects still read their value from the reader, not their name', () => {
    const state = hideCategory(EMPTY_HIDE_ISOLATE, 'levels', null)
    expect(visibility(state, slab1)).toBe('hidden')
  })
})

describe('Hide/Isolate with a drawing entry in the set (HS-3)', () => {
  const drawing = {
    kind: 'drawing',
    pageId: 'page-1',
    groupId: 'g',
    label: '3 lines',
    paths: [0, 1, 2],
    texts: [],
    ordinals: [0, 1, 2],
    opCount: 10,
    mode: 'hide',
  } as const

  it('keeps the markup rule: commands, counts and Reset as ever', () => {
    const markups = [area('a1', 'c1'), testRectangle('r1')]
    const state = addHiddenEntries(EMPTY_HIDE_ISOLATE, [drawing])
    expect(hideIsolateSummary(state, markups)).toEqual({
      count: 0,
      markupEntries: 0,
      conditions: [],
    })
    const hidden = applyHideIsolate(state, 'hide-element', {
      markups,
      conditionIds: [],
      selection: ['r1'],
    })!
    expect(hidden.state.entries.map((entry) => entry.kind)).toEqual(['drawing', 'markup'])
    expect(hideIsolateSummary(hidden.state, markups).count).toBe(1)
  })
})
