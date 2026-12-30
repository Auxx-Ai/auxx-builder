/**
 * The detail board: a library document of kind `board` (`boardSchemaVersion` 6 since `FO-1`, the
 * oldest read; library records schema 11, `.auxx` format 7). Stored whole in its library entry, as
 * a set or a guide is (`src/persistence/library-store.ts`, `saveBoard`), opened in the PDF app as a
 * tab (`src/pdf/board/`).
 *
 *   { documentId, name, kind: 'board', boardSchemaVersion: 6, revisionId, parentRevisionId,
 *     modifiedAt?, type, subject?, settings, items: BoardItem[] }
 *
 * - `items` in drawing order (the first at the back); ids unique. A connector's anchors and a
 *   strip's clip name items of the board.
 * - No tray since version 4 (BA21): the References panel computes it live.
 * - No page bytes: a clip names a library PDF and a page (DB2). A board that names a PDF no longer
 *   in the library is valid; its clip says so.
 */
import { z } from 'zod'
import {
  type BoardItem,
  type BoardSettings,
  type BoardSubject,
  type BoardType,
  boardIdSchema,
  boardItemSchema,
  boardSettingsSchema,
  boardSubjectSchema,
  boardTypeSchema,
  DEFAULT_BOARD_SETTINGS,
  zodErrors,
} from './model'
import { createUpgradeChain, UpgradeRefusal } from '../upgrade-chain/chain'

/**
 * The version written. 1: `DB-1` to `DB-7`. 2: the `loops` region kind, a clip's `masks` and
 * `outlineEdited`. 3: the `level-stack` type, the `area` subject and a clip source's `area`. 4:
 * `markup` items replace `annotation` items; the tray and `settings.collectDepth` go away. 5: a
 * clip source's optional `sheetId` (a revision of a register sheet). 6: a markup's
 * `style.fillOpacity`.
 */
export const BOARD_SCHEMA_VERSION = 6

export interface BoardDocument {
  documentId: string
  name: string
  kind: 'board'
  boardSchemaVersion: typeof BOARD_SCHEMA_VERSION
  revisionId: string
  parentRevisionId: string | null
  /** ISO 8601; the library lists it. */
  modifiedAt?: string
  type: BoardType
  subject?: BoardSubject
  settings: BoardSettings
  items: BoardItem[]
}

/** The ids an item names of other items (anchors, a strip's clip). */
export function itemReferences(item: BoardItem): string[] {
  if (item.kind === 'connector') return [item.from.itemId, item.to.itemId]
  if (item.kind === 'strip') return [item.clipId]
  return []
}

export const boardDocumentSchema = z
  .strictObject({
    documentId: boardIdSchema,
    name: z.string().trim().min(1).max(500),
    kind: z.literal('board'),
    boardSchemaVersion: z.literal(BOARD_SCHEMA_VERSION),
    revisionId: boardIdSchema,
    parentRevisionId: boardIdSchema.nullable(),
    modifiedAt: z.string().optional(),
    type: boardTypeSchema,
    subject: boardSubjectSchema.optional(),
    settings: boardSettingsSchema,
    items: z.array(boardItemSchema).max(100_000),
  })
  .superRefine((board, context) => {
    const ids = new Set<string>()
    for (const item of board.items) {
      if (ids.has(item.id))
        context.addIssue({ code: 'custom', message: `The id “${item.id}” is used twice.` })
      ids.add(item.id)
    }
    const kinds = new Map(board.items.map((item) => [item.id, item.kind]))
    for (const item of board.items) {
      for (const id of itemReferences(item))
        if (!kinds.has(id) || id === item.id)
          context.addIssue({ code: 'custom', message: `Item “${item.id}” names a missing item.` })
      if (item.kind === 'strip' && kinds.get(item.clipId) !== 'clip')
        context.addIssue({ code: 'custom', message: `Strip “${item.id}” needs a clip.` })
      if (item.kind === 'connector') {
        const from = kinds.get(item.from.itemId)
        if (from !== undefined && from !== 'clip' && from !== 'strip')
          context.addIssue({
            code: 'custom',
            message: `Connector “${item.id}” starts on a clip or a strip.`,
          })
        if (kinds.get(item.to.itemId) === 'connector')
          context.addIssue({
            code: 'custom',
            message: `Connector “${item.id}” cannot end on a connector.`,
          })
      }
    }
  })

/** The errors of a board at the current schema; empty when valid. */
export function boardDocumentErrors(value: unknown): string[] {
  const read = boardDocumentSchema.safeParse(value)
  return read.success ? [] : zodErrors(read.error, 'The board')
}

export const isBoardDocument = (value: unknown): value is BoardDocument =>
  boardDocumentSchema.safeParse(value).success

/** What `readBoardDocument` gives: the board at the current version, or why it is refused. */
export type BoardDocumentRead =
  | { status: 'read'; document: BoardDocument }
  | { status: 'refused'; code: 'invalid' | 'unsupported'; errors: string[] }

/**
 * The board's upgrade chain: its current version is its oldest, so a board of an older version is
 * refused as one of a newer version is. A new step is appended to `steps`.
 */
export const BOARD_CHAIN = createUpgradeChain({
  versionKey: 'boardSchemaVersion',
  baseline: BOARD_SCHEMA_VERSION,
  steps: [],
  noun: 'board',
})

/**
 * A stored or imported board at `BOARD_SCHEMA_VERSION` (`BOARD_CHAIN`), validated as a whole: a
 * board of an older or newer version is `unsupported`, anything invalid `invalid`. A new object;
 * the input is not changed.
 */
export function readBoardDocument(value: unknown): BoardDocumentRead {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return refused('invalid', ['A board must be an object.'])
  const version = (value as Record<string, unknown>).boardSchemaVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return refused('invalid', ['A board needs a board schema version.'])
  if (version > BOARD_SCHEMA_VERSION)
    return refused('unsupported', [
      'This board was saved by a newer version. Update the app to open it.',
    ])
  let upgraded: unknown
  try {
    upgraded = BOARD_CHAIN.upgrade(value)
  } catch (error) {
    if (error instanceof UpgradeRefusal) return refused('unsupported', [error.message])
    throw error
  }
  const document = structuredClone(upgraded) as Record<string, unknown>
  const errors = boardDocumentErrors(document)
  return errors.length
    ? refused('invalid', errors)
    : { status: 'read', document: document as unknown as BoardDocument }
}
const refused = (code: 'invalid' | 'unsupported', errors: string[]): BoardDocumentRead => ({
  status: 'refused',
  code,
  errors,
})

/** A new board at a new id and revision: empty, of `type` (Free by default). */
export function createBoardDocument(options: {
  name: string
  type?: BoardType
  subject?: BoardSubject
  items?: readonly BoardItem[]
  /** The board's settings (a project's board defaults, BA11); absent: `DEFAULT_BOARD_SETTINGS`. */
  settings?: BoardSettings
  documentId?: string
  now?: Date
}): BoardDocument {
  return {
    documentId: options.documentId ?? crypto.randomUUID(),
    name: options.name.trim(),
    kind: 'board',
    boardSchemaVersion: BOARD_SCHEMA_VERSION,
    revisionId: crypto.randomUUID(),
    parentRevisionId: null,
    modifiedAt: (options.now ?? new Date()).toISOString(),
    type: options.type ?? 'free',
    ...(options.subject && { subject: structuredClone(options.subject) }),
    settings: structuredClone(options.settings ?? DEFAULT_BOARD_SETTINGS),
    items: structuredClone([...(options.items ?? [])]),
  }
}

/**
 * `document` after `change` as one new revision: a new `revisionId` and `modifiedAt`, the parent
 * the old revision. `change` edits a copy. Not validated here: the
 * library refuses an invalid board when it saves.
 */
export function reviseBoardDocument(
  document: BoardDocument,
  change: (draft: BoardDocument) => void,
  now = new Date(),
): BoardDocument {
  const draft = structuredClone(document)
  change(draft)
  draft.parentRevisionId = document.revisionId
  draft.revisionId = crypto.randomUUID()
  draft.modifiedAt = now.toISOString()
  return draft
}

/** The JSON of a board as the library and `board.json` in an `.auxx` hold it. */
export function serializeBoardDocument(document: BoardDocument): string {
  return JSON.stringify(document)
}

/** The library PDFs a board's clips name (a Set's members are offered first, DB1). */
export function boardSourceDocumentIds(document: Pick<BoardDocument, 'items'>): string[] {
  const ids = new Set<string>()
  for (const item of document.items) if (item.kind === 'clip') ids.add(item.source.documentId)
  return [...ids]
}
