/**
 * The user's aspect list (Settings): the aspects a view of a level may show
 * (`../drawing-index/aspects.ts`) with the title words that name them, kept per user in
 * `localStorage` (`auxx-pdf-drawing-tags`) as the author name is, so every project reads titles the
 * same way. Settings › PDF › Drawing tags edits it (`./drawing-tags-page.tsx`); setting a view's
 * aspect by hand in the Drawing index adds its title's phrase (`addWord`). Nothing saved: the
 * built-in list (`BUILT_IN_ASPECTS`).
 *
 * A project may override the list (`effectiveAspectList`; `LG-2` saves the override with the
 * project's Levels and grids): `aspectListFor` is where the project's list is passed in.
 *
 * The store is plain state with subscribers; `useDrawingTags` reads it in a component.
 *
 * Since the preferences delivery the list is the registry's `pdfMarkup.drawingTags` (null: the
 * built-in list), validated in depth here (`readAspectList`) and followed live (Preferences,
 * another tab, another device); the old key is read once by the move and no longer written.
 */
import { preferenceStoreFor } from '../../shell/preference-store-for'
import { browserStorage } from '../../shell/preference-values'
import { createPreferenceStore, type PreferenceStore } from '../../shell/preferences'
import {
  ASPECT_LIST_LIMITS,
  type AspectDef,
  BUILT_IN_ASPECTS,
  effectiveAspectList,
  foldTitle,
  GENERAL_ASPECT,
  isBuiltInAspect,
  newAspectId,
  readAspectList,
  withAspectWord,
} from '../drawing-index/aspects'

export const DRAWING_TAGS_STORAGE_KEY = 'auxx-pdf-drawing-tags'

export interface DrawingTagsStore {
  /** The user's list (the built-in one when none is saved). */
  getSnapshot(): readonly AspectDef[]
  subscribe(listener: () => void): () => void
  /** Adds an aspect named `name` with no words; the refusal, or null. */
  addAspect(name: string): string | null
  renameAspect(id: string, name: string): string | null
  /** Removes an added aspect (a built-in one stays, LG13). */
  removeAspect(id: string): string | null
  /** Adds a title word or phrase to an aspect ("BOT. REINF."). */
  addWord(id: string, word: string): string | null
  removeWord(id: string, word: string): string | null
  /** Back to the built-in list. */
  reset(): void
  /** The list `next` in force (a settings draft's on OK): the built-in one is reset. */
  replace(next: readonly AspectDef[]): void
}

/** The list in the registry's value, or null (none, or not a list `readAspectList` takes). */
const drawingTagsOf = (value: readonly unknown[] | null): AspectDef[] | null =>
  value === null ? null : readAspectList(value)

/** The saved list, or null (none, or not a list `readAspectList` takes). */
export function readDrawingTags(storage: Pick<Storage, 'getItem'>): AspectDef[] | null {
  return drawingTagsOf(preferenceStoreFor(storage).get('pdfMarkup.drawingTags', 'pdf'))
}

const cleanName = (name: string) => name.trim().replace(/\s+/g, ' ')

export function createDrawingTagsStore(
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): DrawingTagsStore {
  return drawingTagsStoreOver(preferenceStoreFor(storage))
}

function drawingTagsStoreOver(preferences: PreferenceStore): DrawingTagsStore {
  let saved = preferences.get('pdfMarkup.drawingTags', 'pdf')
  let list: readonly AspectDef[] = drawingTagsOf(saved) ?? BUILT_IN_ASPECTS
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const set = (next: readonly AspectDef[]) => {
    list = next
    saved = next
    preferences.set('pdfMarkup.drawingTags', next, 'pdf')
    notify()
    return null
  }
  const reset = () => {
    list = BUILT_IN_ASPECTS
    saved = null
    preferences.reset('pdfMarkup.drawingTags')
    notify()
  }
  // A list changed in Preferences, another tab or another device.
  preferences.subscribe(() => {
    const value = preferences.get('pdfMarkup.drawingTags', 'pdf')
    if (value === saved) return
    saved = value
    list = drawingTagsOf(value) ?? BUILT_IN_ASPECTS
    notify()
  })
  const named = (id: string) => list.find((aspect) => aspect.id === id)
  const nameRefusal = (name: string, id?: string) => {
    if (!name) return 'Enter a name.'
    if (name.length > ASPECT_LIST_LIMITS.text) return 'The name is too long.'
    if (list.some((aspect) => aspect.id !== id && aspect.name.toLowerCase() === name.toLowerCase()))
      return `There is an aspect “${name}” already.`
    return null
  }
  return {
    getSnapshot: () => list,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    addAspect(raw) {
      const name = cleanName(raw)
      const refusal = nameRefusal(name)
      if (refusal) return refusal
      if (list.length >= ASPECT_LIST_LIMITS.aspects)
        return `The list holds at most ${ASPECT_LIST_LIMITS.aspects} aspects.`
      return set([...list, { id: newAspectId(list, name), name, words: [] }])
    },
    renameAspect(id, raw) {
      const name = cleanName(raw)
      if (!named(id)) return 'The aspect is gone.'
      const refusal = nameRefusal(name, id)
      if (refusal) return refusal
      return set(list.map((aspect) => (aspect.id === id ? { ...aspect, name } : aspect)))
    },
    removeAspect(id) {
      if (isBuiltInAspect(id)) return 'A built-in aspect cannot be removed; its words can.'
      if (!named(id)) return 'The aspect is gone.'
      return set(list.filter((aspect) => aspect.id !== id))
    },
    addWord(id, raw) {
      const word = cleanName(raw)
      const aspect = named(id)
      if (!aspect) return 'The aspect is gone.'
      if (id === GENERAL_ASPECT) return 'General is every view no other aspect names.'
      if (!foldTitle(word)) return 'Enter a word or phrase.'
      if (word.length > ASPECT_LIST_LIMITS.text) return 'The phrase is too long.'
      const key = foldTitle(word)
      const owner = list.find((each) => each.words.some((have) => foldTitle(have) === key))
      if (owner) return owner.id === id ? null : `“${word}” already tags ${owner.name}.`
      if (aspect.words.length >= ASPECT_LIST_LIMITS.words)
        return `An aspect holds at most ${ASPECT_LIST_LIMITS.words} words.`
      return set(withAspectWord(list, id, word))
    },
    removeWord(id, word) {
      if (!named(id)) return 'The aspect is gone.'
      return set(
        list.map((aspect) =>
          aspect.id === id ? { ...aspect, words: aspect.words.filter((w) => w !== word) } : aspect,
        ),
      )
    },
    reset,
    replace(next) {
      if (next === BUILT_IN_ASPECTS) reset()
      else set(next)
    },
  }
}

/**
 * A draft of `base` (the settings dialog's): the same store over a copy of its list kept in memory,
 * so the page edits it with the same refusals; `base.replace(draft.getSnapshot())` on OK, nothing
 * on Cancel.
 */
export function createDrawingTagsDraft(base: DrawingTagsStore): DrawingTagsStore {
  const held = new Map<string, string>()
  const preferences = createPreferenceStore({
    storage: {
      getItem: (key) => held.get(key) ?? null,
      setItem: (key, value) => void held.set(key, value),
    },
  })
  if (base.getSnapshot() !== BUILT_IN_ASPECTS)
    preferences.set('pdfMarkup.drawingTags', base.getSnapshot(), 'pdf')
  return drawingTagsStoreOver(preferences)
}

let shared: DrawingTagsStore | null = null

/** The PDF app's aspect list store (one per page). */
export function drawingTagsStore(): DrawingTagsStore {
  shared ??= createDrawingTagsStore()
  return shared
}

/**
 * The aspect list in force for a project (LG13): its own override where it has one (the hook
 * point `LG-2` fills), else the user's.
 */
export const aspectListFor = (
  user: readonly AspectDef[],
  project?: readonly AspectDef[] | null,
): readonly AspectDef[] => effectiveAspectList(user, project)
