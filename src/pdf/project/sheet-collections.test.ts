/**
 * Sheet collections: the pure edits and their refusals, the live count, and each edit as one undo
 * step of the project store that survives a save and reload and reaches another reader of the
 * project.
 */
import { describe, expect, it } from 'vitest'
import {
  type ProjectDocument,
  projectDocumentErrors,
  readProjectDocument,
  reviseProjectDocument,
} from '../../persistence/project-document'
import type { ProjectSheetCollection, ProjectSheet } from '../../persistence/project-register'
import { projectDocumentRegisterSource } from '../store/project-register-source'
import { projectFixture, SHEETS } from '../store/project-test-fixtures'
import { commitIssueEdit } from './issue-edit'
import {
  commitSheetCollections,
  createSheetCollection,
  deleteSheetCollection,
  liveSheetCount,
  renameSheetCollection,
  SHEET_COLLECTION_REFUSALS,
  sheetCollectionChoices,
  setSheetCollectionMembership,
  setSheetCollectionSheets,
  sheetCollectionNamed,
} from './sheet-collections'
import { registerPlaceOf } from './sheet-links'

const A: ProjectSheetCollection = { id: 'a', name: 'Area A basement', sheetIds: ['s1', 's2'] }
const B: ProjectSheetCollection = { id: 'b', name: 'Typical tower', sheetIds: [] }
const LIST = [A, B]

describe('a collection by name or id (SC22)', () => {
  it('takes its id, or its name in any case and with spaces around it', () => {
    expect(sheetCollectionNamed(LIST, 'a')).toBe(A)
    expect(sheetCollectionNamed(LIST, '  typical TOWER ')).toBe(B)
    expect(sheetCollectionNamed(LIST, 'nope')).toBeUndefined()
  })
})

describe('the pure edits', () => {
  it('creates with a trimmed name and each sheet once, after the others', () => {
    expect(createSheetCollection(LIST, '  Roof ', ['s1', 's1', 's3'], 'c')).toEqual([
      A,
      B,
      { id: 'c', name: 'Roof', sheetIds: ['s1', 's3'] },
    ])
    const made = createSheetCollection([], 'Roof', [])
    expect(typeof made === 'string' ? made : made[0]!.id).toMatch(/^collection-/)
  })

  it('refuses no name, a long name and another’s name, trimmed and case-insensitive', () => {
    expect(createSheetCollection(LIST, '   ', [])).toBe(SHEET_COLLECTION_REFUSALS.noName)
    expect(createSheetCollection(LIST, 'n'.repeat(201), [])).toBe(
      SHEET_COLLECTION_REFUSALS.longName,
    )
    expect(createSheetCollection(LIST, ' area a BASEMENT ', [])).toBe(
      SHEET_COLLECTION_REFUSALS.nameTaken(A.name),
    )
    expect(renameSheetCollection(LIST, 'b', 'AREA A BASEMENT')).toBe(
      SHEET_COLLECTION_REFUSALS.nameTaken(A.name),
    )
  })

  it('renames; its own name in another case is a change, the same name none', () => {
    expect(renameSheetCollection(LIST, 'a', ' Level 1 ')).toEqual([{ ...A, name: 'Level 1' }, B])
    expect(renameSheetCollection(LIST, 'a', 'AREA A BASEMENT')).toEqual([
      { ...A, name: 'AREA A BASEMENT' },
      B,
    ])
    expect(renameSheetCollection(LIST, 'a', ` ${A.name} `)).toBe(LIST)
    expect(renameSheetCollection(LIST, 'x', 'Level 1')).toBe(SHEET_COLLECTION_REFUSALS.noCollection)
  })

  it('deletes only the list', () => {
    expect(deleteSheetCollection(LIST, 'a')).toEqual([B])
    expect(deleteSheetCollection(LIST, 'x')).toBe(SHEET_COLLECTION_REFUSALS.noCollection)
  })

  it('sets a collection’s sheets; the same sheets in another order are no change (SC4)', () => {
    expect(setSheetCollectionSheets(LIST, 'b', ['s3', 's3', 's4'])).toEqual([
      A,
      { ...B, sheetIds: ['s3', 's4'] },
    ])
    expect(setSheetCollectionSheets(LIST, 'a', ['s2', 's1'])).toBe(LIST)
    expect(setSheetCollectionSheets(LIST, 'x', [])).toBe(SHEET_COLLECTION_REFUSALS.noCollection)
  })

  it('adds and removes sheets, leaving the others (SC9)', () => {
    expect(setSheetCollectionMembership(LIST, 'a', ['s2', 's3'], true)).toEqual([
      { ...A, sheetIds: ['s1', 's2', 's3'] },
      B,
    ])
    expect(setSheetCollectionMembership(LIST, 'a', ['s2', 's3'], false)).toEqual([
      { ...A, sheetIds: ['s1'] },
      B,
    ])
    expect(setSheetCollectionMembership(LIST, 'a', ['s1'], true)).toBe(LIST)
    expect(setSheetCollectionMembership(LIST, 'b', ['s1'], false)).toBe(LIST)
    expect(setSheetCollectionMembership(LIST, 'x', ['s1'], true)).toBe(
      SHEET_COLLECTION_REFUSALS.noCollection,
    )
  })
})

describe('reading a collection', () => {
  const sheets = [
    { id: 's1', revisions: [{}] },
    { id: 's2', revisions: [] },
    { id: 's4', revisions: [{}] },
  ] as never[]

  it('counts live sheets; an id the register lost stays in the list', () => {
    const held = { ...A, sheetIds: ['s1', 's2', 'gone'] }
    expect(liveSheetCount(held, sheets)).toBe(1)
    expect(sheetCollectionChoices({ sheets, sheetCollections: [held, B] })).toEqual([
      { id: 'a', name: A.name, sheetIds: ['s1', 's2', 'gone'], count: 1 },
      { id: 'b', name: B.name, sheetIds: [], count: 0 },
    ])
  })

  it('lists nothing without collections or a register', () => {
    expect(sheetCollectionChoices(null)).toEqual([])
    expect(sheetCollectionChoices({ sheets })).toEqual([])
  })
})

describe('an edit as one undo step of the project store (SC18)', () => {
  async function opened(start: (project: ProjectDocument) => ProjectDocument = (each) => each) {
    const fixture = await projectFixture()
    let project = start(fixture.project)
    const store = fixture.open({
      project: () => project,
      register: projectDocumentRegisterSource({
        project: () => project,
        async save(next: ProjectDocument) {
          project = next
          return 'saved'
        },
      }),
    })
    await store.ready
    return {
      store,
      project: () => project,
      setProject(next: ProjectDocument) {
        project = next
      },
    }
  }
  const create =
    (name: string, sheetIds: readonly string[]) => (list: readonly ProjectSheetCollection[]) =>
      createSheetCollection(list, name, sheetIds, `id-${name}`)
  const names = (state: { sheetCollections?: readonly { name: string }[] }) =>
    (state.sheetCollections ?? []).map((each) => each.name)

  it('creates, undoes and redoes as one step, and saves the result', async () => {
    const { store, project } = await opened()
    const sheets = store.registerState().sheets
    const before = store.canUndo
    expect(await commitSheetCollections(store, 'New collection', create('Roof', [SHEETS.a]))).toBe(
      null,
    )
    expect(store.canUndo).toBe(true)
    expect(before).toBe(false)
    expect(names(store.registerState())).toEqual(['Roof'])
    // The register's sheets are shared, not copied: pages do not move.
    expect(store.registerState().sheets).toBe(sheets)

    await store.flush()
    expect(project().sheetCollections).toEqual([
      { id: 'id-Roof', name: 'Roof', sheetIds: [SHEETS.a] },
    ])
    expect(projectDocumentErrors(project())).toEqual([])

    store.undo()
    expect(store.canUndo).toBe(false)
    expect(names(store.registerState())).toEqual([])
    await store.flush()
    expect(project()).not.toHaveProperty('sheetCollections')

    store.redo()
    expect(names(store.registerState())).toEqual(['Roof'])
    await store.flush()
    expect(readProjectDocument(JSON.parse(JSON.stringify(project())))).toMatchObject({
      status: 'read',
      document: { sheetCollections: [{ name: 'Roof' }] },
    })
  })

  it('makes no step of an edit that changes nothing, and tells a refusal', async () => {
    const { store } = await opened((project) => ({ ...project, sheetCollections: [A, B] }))
    expect(
      await commitSheetCollections(store, 'Edit', (list) =>
        setSheetCollectionMembership(list, 'a', ['s1'], true),
      ),
    ).toBe(null)
    expect(store.canUndo).toBe(false)
    expect(await commitSheetCollections(store, 'New', create('typical TOWER', []))).toBe(
      SHEET_COLLECTION_REFUSALS.nameTaken(B.name),
    )
    expect(store.canUndo).toBe(false)
  })

  it('deletes all of them, and Undo brings them back', async () => {
    const { store, project } = await opened((each) => ({ ...each, sheetCollections: [A] }))
    expect(
      await commitSheetCollections(store, 'Delete', (list) => deleteSheetCollection(list, 'a')),
    ).toBe(null)
    await store.flush()
    expect(project()).not.toHaveProperty('sheetCollections')
    store.undo()
    expect(store.registerState().sheetCollections).toEqual([A])
    await store.flush()
    expect(project().sheetCollections).toEqual([A])
  })

  it('a step of the issues keeps the collections, on both sides of its Undo', async () => {
    const { store, project } = await opened((each) => ({ ...each, sheetCollections: [A] }))
    const result = await commitIssueEdit(store, 'issue-1', { name: 'Bid set', date: '2026-09-02' })
    expect(result.status).toBe('committed')
    expect(store.registerState().sheetCollections).toEqual([A])
    await store.flush()
    expect(project().sheetCollections).toEqual([A])
    store.undo()
    expect(store.registerState().sheetCollections).toEqual([A])
  })

  it('takes another writer’s collections as they arrive, without an undo step', async () => {
    const { store, project, setProject } = await opened()
    setProject(
      reviseProjectDocument(project(), (draft) => {
        draft.sheetCollections = [{ ...A }]
      }),
    )
    expect(store.registerState().sheetCollections).toEqual([A])
    expect(store.canUndo).toBe(false)
    expect(store.viewOf()).toBeTruthy()
    expect(store.dirty().register).toBe(false)
  })
})

describe('sheet-links-register', () => {
  const sheets: ProjectSheet[] = [
    {
      id: 'sheet-1',
      number: 'S2.09',
      title: 'Framing plan',
      revisions: [
        { documentId: 'sf-old', pageId: 'sf-old-p0', issueId: 'issue-1' },
        { documentId: 'sf-new', pageId: 'sf-new-p0', issueId: 'issue-2' },
      ],
    },
  ]

  describe('registerPlaceOf', () => {
    it('names the sheet of a register page and whether a newer revision is current', () => {
      expect(registerPlaceOf({ documentId: 'sf-old', pageId: 'sf-old-p0' }, sheets)).toEqual({
        sheetId: 'sheet-1',
        sheet: 'S2.09',
        title: 'Framing plan',
        revised: true,
        current: { documentId: 'sf-new', pageId: 'sf-new-p0' },
      })
      expect(registerPlaceOf({ documentId: 'sf-new', pageId: 'sf-new-p0' }, sheets)).toMatchObject({
        revised: false,
        current: { documentId: 'sf-new', pageId: 'sf-new-p0' },
      })
    })

    it('leaves a page outside the register alone', () => {
      expect(registerPlaceOf({ documentId: 'pdf-1', pageId: 'p1' }, sheets)).toBeNull()
      expect(registerPlaceOf({ documentId: 'pdf-1', pageId: 'p1' }, undefined)).toBeNull()
    })
  })
})
