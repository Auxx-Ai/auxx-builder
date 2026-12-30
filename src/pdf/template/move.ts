/**
 * The move of today's condition templates into the library. On the first library open after the
 * release, each `conditionTemplates` entry of the Tool Chest (`localStorage` `auxx-pdf-tool-chest`
 * v1) becomes a template document of the Conditions section only (same name, a new id), and the
 * template the `auxx-pdf-takeoff` preference names as `newPdfTemplateId` becomes the default for
 * new PDFs. Then the chest is written without `conditionTemplates` and the preference without the
 * id.
 *
 * Idempotent: once moved, the chest holds none. When the library write fails, the chest and the
 * preference are left untouched (tried again at the next open). Two tabs never both move: the
 * move runs under a writer lock and reads the chest inside it.
 */
import { isPlainObject } from '../../model/validation'
import type { LibraryStore } from '../../platform/platform'
import { conditionTemplateErrors, type PdfConditionTemplate } from '../model/takeoff-set'
import { PDF_TAKEOFF_PREFERENCE_KEY } from '../takeoff/preferences'
import { PDF_TOOL_CHEST_KEY, parseToolChest } from '../tool-chest/model'
import { templateFromConditionSet } from './model'

/** Where the chest and the preference are (`localStorage`; tests pass a map). */
export interface LegacyTemplateStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export type LegacyTemplateMove =
  /** Templates were added to the library and taken out of the chest. */
  | { status: 'moved'; count: number; defaultId: string | null }
  /** Nothing to move (or a chest this build cannot read: left as it is). */
  | { status: 'none' }
  /** The library refused the write; the chest and the preference are unchanged. */
  | { status: 'failed'; message: string }

const parse = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? 'null')
  } catch {
    return null
  }
}

/**
 * The condition templates a stored chest still holds; null when there are none or the chest is
 * not one this build reads (then it is left as it is).
 */
export function unmovedConditionTemplates(
  storage: Pick<LegacyTemplateStorage, 'getItem'>,
): PdfConditionTemplate[] | null {
  const value = parse(storage.getItem(PDF_TOOL_CHEST_KEY))
  if (!isPlainObject(value) || !Array.isArray(value.conditionTemplates)) return null
  if (!value.conditionTemplates.length || !parseToolChest(value)) return null
  // Only templates in the current shape move: none is upgraded.
  const templates = value.conditionTemplates as unknown[]
  if (templates.some((template) => conditionTemplateErrors(template).length)) return null
  return templates as PdfConditionTemplate[]
}

/** The template id the takeoff preference names for new PDFs, or null. */
export function legacyNewPdfTemplateId(
  storage: Pick<LegacyTemplateStorage, 'getItem'>,
): string | null {
  const value = parse(storage.getItem(PDF_TAKEOFF_PREFERENCE_KEY))
  return isPlainObject(value) &&
    typeof value.newPdfTemplateId === 'string' &&
    value.newPdfTemplateId
    ? value.newPdfTemplateId
    : null
}

/** Rewrites the JSON value under `key` without `field`; nothing when it has none. */
function dropField(storage: LegacyTemplateStorage, key: string, field: string): void {
  const value = parse(storage.getItem(key))
  if (!isPlainObject(value) || !(field in value)) return
  const { [field]: _dropped, ...rest } = value
  try {
    storage.setItem(key, JSON.stringify(rest))
  } catch {
    /* the field stays; the next open finds nothing new to move only after a write succeeds */
  }
}

/**
 * Moves the chest's condition templates into `library` (see the module comment). `locks`: the
 * browser's writer locks, so two tabs never both move; without them the move runs unguarded.
 */
export async function moveLegacyConditionTemplates(options: {
  library: Pick<LibraryStore, 'ready' | 'writable' | 'addTemplates'>
  storage: LegacyTemplateStorage | null
  locks?: { request<T>(name: string, callback: () => Promise<T>): Promise<T> } | null
  newId?: () => string
}): Promise<LegacyTemplateMove> {
  const { library, storage } = options
  if (!storage) return { status: 'none' }
  await library.ready
  if (!library.writable) return { status: 'none' }
  const run = async (): Promise<LegacyTemplateMove> => {
    const templates = unmovedConditionTemplates(storage)
    if (!templates) {
      // A chest without templates: a preference still naming one names nothing now.
      const chest = parse(storage.getItem(PDF_TOOL_CHEST_KEY))
      const held = isPlainObject(chest) && Array.isArray(chest.conditionTemplates)
      if (!held || !(chest.conditionTemplates as unknown[]).length)
        dropField(storage, PDF_TAKEOFF_PREFERENCE_KEY, 'newPdfTemplateId')
      return { status: 'none' }
    }
    const legacyDefault = legacyNewPdfTemplateId(storage)
    const documents = templates.map((template) =>
      templateFromConditionSet(template.name, template, {
        ...(options.newId && { documentId: options.newId() }),
      }),
    )
    const index = templates.findIndex((template) => template.id === legacyDefault)
    const defaultId = index >= 0 ? documents[index].documentId : null
    try {
      await library.addTemplates(documents, defaultId)
    } catch (error) {
      return {
        status: 'failed',
        message: error instanceof Error ? error.message : 'The templates could not be moved.',
      }
    }
    dropField(storage, PDF_TOOL_CHEST_KEY, 'conditionTemplates')
    dropField(storage, PDF_TAKEOFF_PREFERENCE_KEY, 'newPdfTemplateId')
    return { status: 'moved', count: documents.length, defaultId }
  }
  return options.locks ? options.locks.request('auxx-pdf-template-move', run) : run()
}
