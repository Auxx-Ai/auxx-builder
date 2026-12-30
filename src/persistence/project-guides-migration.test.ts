import { describe, expect, it } from 'vitest'
import { CONCRETE_STARTER, createGuideDocument, type GuideDocument } from '../guides'
import { PROJECT_SCHEMA_VERSION, type ProjectDocument } from './project-document'
import { hasUnresolvedGuides, migrateProjectGuides } from './project-guides-migration'

const now = new Date('2026-10-27T12:00:00.000Z')
const project = (guides?: ProjectDocument['guides']): ProjectDocument => ({
  documentId: 'p-1',
  name: 'Tower',
  kind: 'project',
  projectSchemaVersion: PROJECT_SCHEMA_VERSION,
  revisionId: 'rev-1',
  members: [],
  ...(guides && { guides }),
})

const libraryOf = (guides: GuideDocument[]) => {
  const saved: GuideDocument[] = []
  return {
    saved,
    readGuides: async () => structuredClone(guides),
    saveGuide: async (document: unknown) => {
      saved.push(document as GuideDocument)
      return document as GuideDocument
    },
  }
}

describe('migrateProjectGuides (PG11, PG12)', () => {
  it('lists the library’s guides once, saving a starter the project changed as a guide', async () => {
    const rebar = createGuideDocument({ name: 'Rebar', discipline: 'rebar', now })
    const library = libraryOf([rebar])
    const before = project({
      projectLayers: [
        {
          discipline: 'concrete',
          added: [],
          overrides: [{ id: CONCRETE_STARTER.entries[0]!.id, off: true }],
        },
      ],
    })
    expect(hasUnresolvedGuides(before)).toBe(true)
    const after = await migrateProjectGuides(library, before, now)
    expect(library.saved).toHaveLength(1)
    const [created] = library.saved
    expect(after.revisionId).not.toBe(before.revisionId)
    expect(after.guides).toEqual({
      used: [
        { guideId: rebar.documentId, discipline: 'rebar', addedAt: now.toISOString() },
        { guideId: created!.documentId, discipline: 'concrete', addedAt: now.toISOString() },
      ],
      projectLayers: [{ ...before.guides!.projectLayers![0], guideId: created!.documentId }],
    })
    expect(hasUnresolvedGuides(after)).toBe(false)
    expect(await migrateProjectGuides(library, after, now)).toBe(after)
  })

  it('gives a project with no guides an empty list', async () => {
    const after = await migrateProjectGuides(libraryOf([]), project(), now)
    expect(after.guides).toEqual({ used: [] })
  })
})
