/**
 * Sheet collections: the pure edits of a project's `sheetCollections`, what the dropdowns list, and
 * the register step that commits an edit as one undo step of the project store. UI-free.
 *
 * - **Saved** in `ProjectDocument.sheetCollections`, carried in the store's register
 *   (`ProjectRegisterState`), so an edit commits, undoes and saves as Move of an issue does, and
 *   reaches other tabs and teammates as the project document does.
 * - **Edits** answer the new list, the same list when nothing changes, or a refusal in words. Names
 *   are trimmed; a name another collection has (case-insensitive) is refused.
 * - **Live count:** ids the register no longer holds stay in the list and are ignored when read, so
 *   undoing an issue's delete brings the membership back. A sheet without a revision is not listed
 *   anywhere and is not counted.
 */
import {
  PROJECT_SHEET_COLLECTION_LIMITS,
  type ProjectSheet,
  type ProjectSheetCollection,
  sheetCollectionNameKey,
} from '../../persistence/project-register'
import type { ProjectSheetStore } from '../store/project-store'

/** A list of collections as the edits read and answer it. */
type Collections = readonly ProjectSheetCollection[]

export const SHEET_COLLECTION_REFUSALS = Object.freeze({
  noCollection: 'This collection is no longer in the project.',
  noName: 'Name the collection.',
  longName: `A collection name is at most ${PROJECT_SHEET_COLLECTION_LIMITS.name} characters.`,
  nameTaken: (name: string) => `Another collection is named “${name}”: give this one another name.`,
  tooMany: `A project holds at most ${PROJECT_SHEET_COLLECTION_LIMITS.collections} collections.`,
  tooManySheets: `A collection holds at most ${PROJECT_SHEET_COLLECTION_LIMITS.sheetIds} sheets.`,
  noStore: 'Open the project’s sheets to change its collections.',
  notAllowed: 'You cannot change this project’s collections.',
})

/** The undo step names (SC18). */
export const SHEET_COLLECTION_STEP_LABELS = Object.freeze({
  create: 'New collection',
  rename: 'Rename collection',
  edit: 'Edit collection',
  delete: 'Delete collection',
})

/** Why `name` cannot name a collection beside the others (`exceptId`: the one being renamed). */
function nameRefusal(list: Collections, name: string, exceptId?: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return SHEET_COLLECTION_REFUSALS.noName
  if (trimmed.length > PROJECT_SHEET_COLLECTION_LIMITS.name)
    return SHEET_COLLECTION_REFUSALS.longName
  const key = sheetCollectionNameKey(trimmed)
  const other = list.find(
    (each) => each.id !== exceptId && sheetCollectionNameKey(each.name) === key,
  )
  return other ? SHEET_COLLECTION_REFUSALS.nameTaken(other.name) : null
}

/** An id for a new collection. */
export const newSheetCollectionId = (): string => `collection-${crypto.randomUUID()}`

/** `list` with a new collection appended, holding `sheetIds` each once, or a refusal. */
export function createSheetCollection(
  list: Collections,
  name: string,
  sheetIds: readonly string[],
  id: string = newSheetCollectionId(),
): Collections | string {
  if (list.length >= PROJECT_SHEET_COLLECTION_LIMITS.collections)
    return SHEET_COLLECTION_REFUSALS.tooMany
  const refusal = nameRefusal(list, name)
  if (refusal) return refusal
  const unique = [...new Set(sheetIds)]
  if (unique.length > PROJECT_SHEET_COLLECTION_LIMITS.sheetIds)
    return SHEET_COLLECTION_REFUSALS.tooManySheets
  return [...list, { id, name: name.trim(), sheetIds: unique }]
}

/** `list` with collection `id` named `name`, or a refusal. Another case of its own name is a name. */
export function renameSheetCollection(
  list: Collections,
  id: string,
  name: string,
): Collections | string {
  const held = list.find((each) => each.id === id)
  if (!held) return SHEET_COLLECTION_REFUSALS.noCollection
  const refusal = nameRefusal(list, name, id)
  if (refusal) return refusal
  const trimmed = name.trim()
  if (trimmed === held.name) return list
  return list.map((each) => (each.id === id ? { ...each, name: trimmed } : each))
}

/** `list` without collection `id` (only the list goes, SC18), or a refusal. */
export function deleteSheetCollection(list: Collections, id: string): Collections | string {
  if (!list.some((each) => each.id === id)) return SHEET_COLLECTION_REFUSALS.noCollection
  return list.filter((each) => each.id !== id)
}

/**
 * `list` with collection `id` holding exactly `sheetIds` (each once), or a refusal. The same list
 * when it holds those sheets already: their order means nothing (SC4), so that is no undo step.
 */
export function setSheetCollectionSheets(
  list: Collections,
  id: string,
  sheetIds: readonly string[],
): Collections | string {
  const held = list.find((each) => each.id === id)
  if (!held) return SHEET_COLLECTION_REFUSALS.noCollection
  const unique = new Set(sheetIds)
  if (unique.size > PROJECT_SHEET_COLLECTION_LIMITS.sheetIds)
    return SHEET_COLLECTION_REFUSALS.tooManySheets
  const before = new Set(held.sheetIds)
  if (before.size === unique.size && [...unique].every((sheetId) => before.has(sheetId)))
    return list
  return list.map((each) => (each.id === id ? { ...each, sheetIds: [...unique] } : each))
}

/**
 * `list` with `sheetIds` added to collection `id` (`member`) or taken out of it (SC8, SC9), its
 * other sheets kept, or a refusal.
 */
export function setSheetCollectionMembership(
  list: Collections,
  id: string,
  sheetIds: readonly string[],
  member: boolean,
): Collections | string {
  const held = list.find((each) => each.id === id)
  if (!held) return SHEET_COLLECTION_REFUSALS.noCollection
  const named = new Set(sheetIds)
  const next = member
    ? [...held.sheetIds, ...sheetIds]
    : held.sheetIds.filter((sheetId) => !named.has(sheetId))
  return setSheetCollectionSheets(list, id, next)
}

/** The ids of the sheets the register lists (those with a revision). */
const liveIds = (sheets: readonly Pick<ProjectSheet, 'id' | 'revisions'>[]) =>
  new Set(sheets.filter((sheet) => sheet.revisions.length).map((sheet) => sheet.id))

/** How many of a collection's sheets the register lists now (see the file comment). */
export function liveSheetCount(
  collection: Pick<ProjectSheetCollection, 'sheetIds'>,
  sheets: readonly Pick<ProjectSheet, 'id' | 'revisions'>[],
): number {
  const live = liveIds(sheets)
  return collection.sheetIds.filter((sheetId) => live.has(sheetId)).length
}

/** A collection as a dropdown lists it. */
export interface SheetCollectionChoice {
  id: string
  name: string
  /** The list as saved: what a filter or a picker takes. Ids no longer in the register are ignored. */
  sheetIds: readonly string[]
  /** The sheets the register lists now (`liveSheetCount`): the dropdown's number. */
  count: number
}

/** Anything that holds a project's register: a project document, `registerState()`, a `SheetRegister`. */
export interface SheetCollectionsRegister {
  readonly sheets?: readonly Pick<ProjectSheet, 'id' | 'revisions'>[]
  readonly sheetCollections?: Collections
}

const NO_CHOICES: readonly SheetCollectionChoice[] = Object.freeze([])

/** The project's collections with their live counts, in the saved order. */
export function sheetCollectionChoices(
  register: SheetCollectionsRegister | null | undefined,
): readonly SheetCollectionChoice[] {
  const list = register?.sheetCollections
  if (!list?.length) return NO_CHOICES
  const live = liveIds(register?.sheets ?? [])
  return list.map(({ id, name, sheetIds }) => ({
    id,
    name,
    sheetIds,
    count: sheetIds.filter((sheetId) => live.has(sheetId)).length,
  }))
}

/** The collection named `text`: its id, else its name in any case (SC22). */
export function sheetCollectionNamed<T extends Pick<ProjectSheetCollection, 'id' | 'name'>>(
  list: readonly T[],
  text: string,
): T | undefined {
  const wanted = sheetCollectionNameKey(text)
  return (
    list.find((each) => each.id === text) ??
    list.find((each) => sheetCollectionNameKey(each.name) === wanted)
  )
}

/**
 * Commits `edit` of the collections as one undo step (SC18): null when done or when it changes
 * nothing, else why not. The register edited is the store's, unsaved steps included.
 */
export async function commitSheetCollections(
  store: Pick<ProjectSheetStore, 'registerState' | 'commitRegisterStep'>,
  label: string,
  edit: (list: Collections) => Collections | string,
): Promise<string | null> {
  const base = store.registerState()
  const list = base.sheetCollections ?? []
  const next = edit(list)
  if (typeof next === 'string') return next
  if (next === list) return null
  const result = await store.commitRegisterStep({
    label,
    base,
    register: { sheets: base.sheets, issues: base.issues, sheetCollections: next },
  })
  return result.status === 'refused' ? result.message : null
}
