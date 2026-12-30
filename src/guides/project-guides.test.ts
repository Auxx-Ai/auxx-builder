import { describe, expect, it } from 'vitest'
import {
  GUIDE_BASELINE_SCHEMA,
  GUIDE_CHAIN,
  GUIDE_SCHEMA_VERSION,
  GUIDE_STEPS,
  addProjectGuide,
  appliedCompanyGuide,
  CONCRETE_STARTER,
  createGuideDocument,
  type GuideDocument,
  type GuideEntry,
  type GuideProjectLayer,
  guideForTakeoff,
  mergedLibraryGuides,
  projectGuidesUsed,
  projectLayerFor,
  readGuideDocument,
  removeProjectGuide,
  resolveProjectGuides,
  reviseGuideDocument,
  setDefaultGuide,
  setEntryFields,
  takeoffGuides,
  takeoffGuideStateErrors,
  type TakeoffGuideState,
} from '.'

const now = new Date('2026-10-27T12:00:00.000Z')
const entry = (id: string, title = id): GuideEntry => ({
  id,
  kind: 'procedure',
  title,
  summary: 'S',
  body: 'B',
})
const guide = (
  name: string,
  discipline: string,
  changes: { modifiedAt?: string; added?: GuideEntry[]; starter?: boolean } = {},
): GuideDocument => ({
  ...createGuideDocument({
    name,
    discipline,
    added: changes.added ?? [entry(`${name.slice(0, 3).toUpperCase()}-1`)],
    ...(changes.starter && {
      starter: { id: CONCRETE_STARTER.id, version: CONCRETE_STARTER.version },
    }),
    now,
  }),
  ...(changes.modifiedAt && { modifiedAt: changes.modifiedAt }),
})
const projectErrors = (state: unknown) =>
  takeoffGuideStateErrors(state, 'The state', { project: true })

const highRise = guide('High-rise', 'concrete', { starter: true, modifiedAt: '2026-10-01' })
const tiltUp = guide('Tilt-up', 'concrete', { added: [entry('TIL-1')], modifiedAt: '2026-10-05' })
const rebar = guide('Rebar', 'rebar')
const library = [highRise, tiltUp, rebar]

describe('the project’s list of guides (project schema 31, PG9, PG10)', () => {
  it('saves a list with at most one guide per discipline, each layer naming a listed guide', () => {
    const used = [{ guideId: highRise.documentId, discipline: 'concrete', addedAt: 'x' }]
    const layer = {
      discipline: 'concrete',
      guideId: highRise.documentId,
      added: [entry('PRJ-1')],
      overrides: [],
    }
    expect(projectErrors({ used })).toEqual([])
    expect(projectErrors({ used: [] })).toEqual([])
    expect(projectErrors({ used, projectLayers: [layer] })).toEqual([])
    // PG9: two guides of one discipline, or one guide twice.
    expect(
      projectErrors({
        used: [...used, { guideId: tiltUp.documentId, discipline: 'concrete', addedAt: 'x' }],
      }),
    ).not.toEqual([])
    expect(projectErrors({ used: [...used, ...used] })).not.toEqual([])
    // A layer naming no guide, an unlisted guide, or a guide without a list.
    expect(projectErrors({ used, projectLayers: [{ ...layer, guideId: undefined }] })).not.toEqual(
      [],
    )
    expect(
      projectErrors({ used, projectLayers: [{ ...layer, guideId: tiltUp.documentId }] }),
    ).not.toEqual([])
    expect(projectErrors({ projectLayers: [layer] })).not.toEqual([])
    // Only a project holds a list.
    expect(takeoffGuideStateErrors({ used })).toEqual([
      'The guide state: only a project lists the guides it uses.',
    ])
  })

  it('adds, replaces (dropping the replaced guide’s changes) and removes guides', () => {
    let state = addProjectGuide(undefined, highRise, now)
    state = addProjectGuide(state, rebar, now)
    expect(state.used).toEqual([
      { guideId: highRise.documentId, discipline: 'concrete', addedAt: now.toISOString() },
      { guideId: rebar.documentId, discipline: 'rebar', addedAt: now.toISOString() },
    ])
    const layer = projectLayerFor(state, 'concrete')
    expect(layer.guideId).toBe(highRise.documentId)
    state = { ...state, projectLayers: [{ ...layer, added: [entry('PRJ-1')] }] }
    expect(projectErrors(state)).toEqual([])
    expect(addProjectGuide(state, highRise, now)).toEqual(state)
    const replaced = addProjectGuide(state, tiltUp, now)
    expect(replaced.used!.map((use) => use.guideId)).toEqual([tiltUp.documentId, rebar.documentId])
    expect(replaced.projectLayers).toBeUndefined()
    const removed = removeProjectGuide(state, highRise.documentId)
    expect(removed).toEqual({ used: [state.used![1]] })
    expect(removeProjectGuide(removed, rebar.documentId)).toEqual({ used: [] })
    expect(() =>
      addProjectGuide({ projectLayers: [{ ...layer, guideId: undefined }] }, rebar),
    ).toThrow()
  })

  it('lists each guide with its changes and whether the workspace guide changed since', () => {
    let state = addProjectGuide(addProjectGuide(undefined, tiltUp, now), rebar, now)
    const lower = guideForTakeoff({ discipline: 'concrete', company: tiltUp })!
    const layer = setEntryFields(projectLayerFor(state, 'concrete'), lower, 'TIL-1', {
      title: 'Project title',
    })
    state = { ...state, projectLayers: [{ ...layer, added: [entry('PRJ-1')] }] }
    expect(projectGuidesUsed(state, library)).toEqual([
      {
        guideId: tiltUp.documentId,
        discipline: 'concrete',
        addedAt: now.toISOString(),
        guide: { name: 'Tilt-up', version: 1 },
        changes: 2,
        seenVersion: 1,
        workspaceUpdated: false,
        staleEntries: 0,
      },
      {
        guideId: rebar.documentId,
        discipline: 'rebar',
        addedAt: now.toISOString(),
        guide: { name: 'Rebar', version: 1 },
        changes: 0,
        workspaceUpdated: false,
        staleEntries: 0,
      },
    ])
    const edited = reviseGuideDocument(tiltUp, (draft) => {
      draft.added[0]!.title = 'Workspace title'
    })
    const [row] = projectGuidesUsed(state, [edited, rebar])
    expect(row).toMatchObject({ workspaceUpdated: true, staleEntries: 1, guide: { version: 2 } })
    // A guide the library no longer has.
    expect(projectGuidesUsed(state, [rebar])[0]).not.toHaveProperty('guide')
  })
})

describe('reading a project’s guides (PG9, PG12: no starter fallback)', () => {
  it('reads only the listed guides, their layers by guide id, and no starter', () => {
    const none: TakeoffGuideState = { used: [] }
    expect(takeoffGuides({ company: library, state: none })).toEqual([])
    expect(mergedLibraryGuides([], none)).toEqual([])
    const state: TakeoffGuideState = {
      used: [{ guideId: highRise.documentId, discipline: 'concrete', addedAt: 'x' }],
      projectLayers: [
        {
          discipline: 'concrete',
          guideId: highRise.documentId,
          added: [entry('PRJ-1')],
          overrides: [],
        },
      ],
    }
    const read = takeoffGuides({ company: library, state })
    expect(read.map((merged) => merged.company?.documentId)).toEqual([highRise.documentId])
    expect(read[0]!.project).toBe(true)
    expect(read[0]!.entries.at(-1)!.entry.id).toBe('PRJ-1')
    expect(takeoffGuides({ company: library, state, discipline: 'rebar' })).toEqual([])
    // A listed guide the library no longer has is skipped, with no starter in its place.
    expect(takeoffGuides({ company: [rebar], state })).toEqual([])
    expect(guideForTakeoff({ discipline: 'concrete', state })).toBeUndefined()
  })

  it('outside a list reads the default, else the newest guide, and the starters', () => {
    expect(appliedCompanyGuide(library, 'concrete')).toBe(tiltUp)
    const flagged = { ...highRise, default: true as const }
    expect(appliedCompanyGuide([flagged, tiltUp], 'concrete')).toBe(flagged)
    const loose = takeoffGuides({ company: [flagged, tiltUp, rebar] })
    expect(loose.map((merged) => merged.name)).toEqual(['High-rise', 'Rebar'])
    expect(takeoffGuides({ company: [rebar] }).map((merged) => merged.name)).toEqual([
      'Rebar',
      CONCRETE_STARTER.name,
    ])
  })
})

describe('resolving a project saved before its list (PG11, PG12)', () => {
  it('lists the guide that applied per discipline and gives each layer its id', () => {
    const state: TakeoffGuideState = {
      projectLayers: [{ discipline: 'concrete', added: [entry('PRJ-1')], overrides: [] }],
    }
    const before = takeoffGuides({ company: library, state })
    const resolved = resolveProjectGuides(state, library, { now })!
    expect(resolved.created).toEqual([])
    expect(resolved.state).toEqual({
      used: [
        { guideId: tiltUp.documentId, discipline: 'concrete', addedAt: now.toISOString() },
        { guideId: rebar.documentId, discipline: 'rebar', addedAt: now.toISOString() },
      ],
      projectLayers: [{ ...state.projectLayers![0], guideId: tiltUp.documentId }],
    })
    expect(projectErrors(resolved.state)).toEqual([])
    // The agent reads the same company guides (the starter of no-one's discipline aside).
    expect(takeoffGuides({ company: library, state: resolved.state })).toEqual(before)
    expect(resolveProjectGuides(resolved.state, library)).toBeNull()
  })

  it('turns a starter a layer changed into a workspace guide; an unchanged starter is not listed', () => {
    expect(resolveProjectGuides(undefined, [], { now })).toEqual({
      state: { used: [] },
      created: [],
    })
    const lower = guideForTakeoff({ discipline: 'concrete' })!
    const first = CONCRETE_STARTER.entries[0]!
    const layer = setEntryFields<GuideProjectLayer>(
      { discipline: 'concrete', added: [], overrides: [] },
      lower,
      first.id,
      { title: 'Our title' },
    )
    expect(layer.overrides[0]!.seenVersion).toBe(CONCRETE_STARTER.version)
    const state: TakeoffGuideState = { projectLayers: [layer] }
    const before = takeoffGuides({ company: [rebar], state }).find(
      (merged) => merged.discipline === 'concrete',
    )!
    const resolved = resolveProjectGuides(state, [rebar], { now })!
    expect(resolved.created).toHaveLength(1)
    const [created] = resolved.created
    expect(created).toMatchObject({
      name: CONCRETE_STARTER.name,
      discipline: 'concrete',
      starter: { id: CONCRETE_STARTER.id, version: CONCRETE_STARTER.version },
      added: [],
      overrides: [],
    })
    expect(resolved.state.used!.map((use) => use.guideId)).toEqual([
      rebar.documentId,
      created!.documentId,
    ])
    expect(resolved.state.projectLayers![0]).toMatchObject({
      guideId: created!.documentId,
      overrides: [{ id: first.id, seenVersion: 1 }],
    })
    expect(projectErrors(resolved.state)).toEqual([])
    const after = takeoffGuides({ company: [rebar, created!], state: resolved.state }).find(
      (merged) => merged.discipline === 'concrete',
    )!
    expect(after.entries.map((merged) => merged.entry)).toEqual(
      before.entries.map((merged) => merged.entry),
    )
    expect(projectGuidesUsed(resolved.state, [rebar, created!])[1]).toMatchObject({
      changes: 1,
      workspaceUpdated: false,
    })
  })
})

describe('the default guide per discipline (guide schema 2, PG8)', () => {
  it('reads its chain: the current version, older and newer refused unchanged (SU13)', () => {
    expect(GUIDE_CHAIN.current).toBe(GUIDE_BASELINE_SCHEMA + GUIDE_STEPS.length)
    expect(GUIDE_CHAIN.current).toBe(GUIDE_SCHEMA_VERSION)
    expect(readGuideDocument(structuredClone(highRise))).toEqual({
      status: 'read',
      document: highRise,
    })
    for (const guideSchemaVersion of [GUIDE_BASELINE_SCHEMA - 1, GUIDE_SCHEMA_VERSION + 1]) {
      const value = { ...highRise, guideSchemaVersion }
      const before = structuredClone(value)
      expect(readGuideDocument(value)).toMatchObject({ status: 'refused', code: 'unsupported' })
      expect(value).toEqual(before)
    }
  })

  it('keeps the default', () => {
    expect(readGuideDocument({ ...highRise, default: true })).toMatchObject({ status: 'read' })
    expect(readGuideDocument({ ...highRise, default: false })).toMatchObject({ code: 'invalid' })
  })

  it('sets one default per discipline and clears the others, keeping versions', () => {
    const [set] = setDefaultGuide(library, highRise, true, now)
    expect(setDefaultGuide(library, highRise, true, now)).toHaveLength(1)
    expect(set).toMatchObject({
      documentId: highRise.documentId,
      default: true,
      version: highRise.version,
      parentRevisionId: highRise.revisionId,
    })
    const flagged = [set!, tiltUp, rebar]
    const moved = setDefaultGuide(flagged, tiltUp, true, now)
    expect(moved.map((item) => [item.documentId, item.default])).toEqual([
      [highRise.documentId, undefined],
      [tiltUp.documentId, true],
    ])
    expect(setDefaultGuide(flagged, highRise, false, now)).toEqual([
      expect.not.objectContaining({ default: true }),
    ])
    expect(setDefaultGuide(library, highRise, false, now)).toEqual([])
  })
})
