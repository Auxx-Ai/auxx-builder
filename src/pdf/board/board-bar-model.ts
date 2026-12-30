/**
 * The board's selection bar resolved: which commands the selected clips, connectors, annotations
 * and strips offer, each with why it cannot run now, and the state of the switches (on, off or
 * Mixed over several items). Pure: the bar (`board-selection-bar.tsx`) and the right-click menu
 * (`board-context-menu.tsx`) draw the same model, and the pane runs each command
 * (`useBoardCommands`' `bar.run`) as one undo step.
 *
 * - One kind selected: that kind's commands. Several clips get only what applies to several (Show
 *   markups, Pin, Align to edge, Lock, Update, Keep, Delete); Edit sketch, References (n) (the
 *   References panel, BA20, replacing Collect references), Arrange references, Rename, Open source
 *   and Compare need one clip.
 * - Mixed kinds: the common commands only, Lock when every selected item has a lock (clips and
 *   annotations; connectors and strips save none) and Delete.
 * - A locked item is not moved, turned, zoomed, edited or deleted: the commands that would change
 *   it say so, Lock shows pressed (a click unlocks).
 */
import type { BoardDocument } from '../../board/document'
import {
  type BoardClip,
  type BoardItem,
  boardItemLocked,
  type BoardMarkupItem,
} from '../../board/model'
import { annotationHasText } from './annotations'
import { BOARD_KIND_NAMES } from './board-status'
import { lockableItem } from './edits'

export type BoardBarCommand =
  | 'edit-sketch'
  | 'show-markups'
  | 'pin'
  | 'references'
  | 'arrange'
  | 'align-edge'
  | 'rename'
  | 'lock'
  | 'open-source'
  | 'update'
  | 'keep'
  | 'compare'
  | 'reset-bends'
  | 'use-board-style'
  | 'set-board-style'
  | 'edit-text'
  | 'delete'

/** A switch's state over the selection. */
export type BoardBarToggle = 'on' | 'off' | 'mixed'

export interface BoardBarEntry {
  id: BoardBarCommand
  /** Why it cannot run now, or null. */
  disabledReason: string | null
  /** A switch's state (Show markups, Pin, Lock); absent for a plain command. */
  toggle?: BoardBarToggle
}

/** The kinds the bar knows; frames are not drawn or selected yet. */
export type BoardBarKind = 'clip' | 'connector' | 'annotation' | 'strip'

export interface BoardSelectionBarModel {
  /** "Clip", "3 clips", "2 items". */
  title: string
  /** The bar's accessible name ("Clip selection", "Connector selection", "Board selection"). */
  label: string
  /** The one kind selected, or null for mixed kinds. */
  kind: BoardBarKind | null
  /** The selected items of the bar's kinds, in board order. */
  items: readonly BoardItem[]
  commands: readonly BoardBarEntry[]
}

/** What the bar reads beside the board and the selection. */
export interface BoardBarContext {
  /** Edit sketch on a clip is wired (`DB-9b` registers it); false: the command is not offered. */
  sketch: boolean
  /**
   * The single selected clip's references not placed (BA20: the References (n) button), null while
   * they are read.
   */
  references: number | null
  /** Selected clips Align to edge can place (`edgeAlignableClips`). */
  alignable: number
  /** Clips offered a newer page version (DB12), by id. */
  newer: ReadonlySet<string>
  /** Clips whose page version can be compared (newer or kept), by id. */
  comparable: ReadonlySet<string>
  /** Clips being updated now. */
  pending: ReadonlySet<string>
  readOnly?: boolean
}

export const BOARD_BAR_REASONS = {
  readOnly: 'This board is read only',
  locked: 'The clip is locked',
  allLocked: 'The selected items are locked',
  noReferences: 'Every reference of this clip is placed',
  readingReferences: 'Reading the clip’s references…',
  noEdge: 'Select a clip an edge connector ends on (Alt-drag with the Connector tool)',
  noBends: 'No bends to reset',
  boardStyle: 'These connectors use the board style',
  ownStyle: 'Select one connector with its own style',
  lockedText: 'The annotation is locked',
  updating: 'Updating…',
} as const

/** A bar kind's names ("Clip", "clips"): the board item kind's, `annotation` a markup item's. */
const kindNames = (kind: BoardBarKind) => BOARD_KIND_NAMES[kind === 'annotation' ? 'markup' : kind]

const toggleOf = (values: readonly boolean[]): BoardBarToggle =>
  values.every(Boolean) ? 'on' : values.some(Boolean) ? 'mixed' : 'off'

const entry = (
  id: BoardBarCommand,
  disabledReason: string | null,
  toggle?: BoardBarToggle,
): BoardBarEntry => (toggle ? { id, disabledReason, toggle } : { id, disabledReason })

/** The bar of the selection `ids` on `board`, or null when nothing the bar knows is selected. */
export function resolveBoardSelectionBar(
  board: Pick<BoardDocument, 'items'>,
  ids: readonly string[],
  context: BoardBarContext,
): BoardSelectionBarModel | null {
  const selected = new Set(ids)
  const items = board.items.filter(
    (item) =>
      selected.has(item.id) &&
      (item.kind === 'clip' ||
        item.kind === 'connector' ||
        item.kind === 'markup' ||
        item.kind === 'strip'),
  )
  if (!items.length) return null
  // A markup item (BA1) is the bar's `annotation` kind.
  const kinds = new Set(
    items.map((item) => (item.kind === 'markup' ? 'annotation' : item.kind) as BoardBarKind),
  )
  const kind = kinds.size === 1 ? [...kinds][0] : null
  const readOnly = context.readOnly ? BOARD_BAR_REASONS.readOnly : null
  const locks = items.every(lockableItem) ? items.map(boardItemLocked) : null
  const unlocked = items.filter((item) => !boardItemLocked(item))
  const lock = locks ? entry('lock', readOnly, toggleOf(locks)) : null
  const remove = entry('delete', readOnly ?? (unlocked.length ? null : BOARD_BAR_REASONS.allLocked))
  const title = kind
    ? items.length === 1
      ? kindNames(kind)[0]
      : `${items.length} ${kindNames(kind)[1]}`
    : `${items.length} items`
  const label = `${kind ? kindNames(kind)[0] : 'Board'} selection`
  const commands: BoardBarEntry[] = []
  if (kind === 'clip') {
    const clips = items as BoardClip[]
    const single = clips.length === 1 ? clips[0] : null
    const singleLocked = single?.locked ? BOARD_BAR_REASONS.locked : null
    if (single && context.sketch) commands.push(entry('edit-sketch', readOnly ?? singleLocked))
    commands.push(
      entry('show-markups', readOnly, toggleOf(clips.map((clip) => clip.showMarkups))),
      entry('pin', readOnly, toggleOf(clips.map((clip) => !!clip.version?.pinned))),
    )
    if (single)
      commands.push(
        entry('references', null),
        entry(
          'arrange',
          readOnly ??
            (context.references === null
              ? BOARD_BAR_REASONS.readingReferences
              : context.references > 0
                ? null
                : BOARD_BAR_REASONS.noReferences),
        ),
      )
    commands.push(
      entry('align-edge', readOnly ?? (context.alignable ? null : BOARD_BAR_REASONS.noEdge)),
    )
    if (single) commands.push(entry('rename', readOnly ?? singleLocked))
    if (lock) commands.push(lock)
    if (single) commands.push(entry('open-source', null))
    const newer = clips.filter((clip) => context.newer.has(clip.id))
    if (newer.length) {
      const busy = newer.every((clip) => context.pending.has(clip.id))
        ? BOARD_BAR_REASONS.updating
        : null
      commands.push(entry('update', readOnly ?? busy), entry('keep', readOnly ?? busy))
    }
    if (single && context.comparable.has(single.id)) commands.push(entry('compare', null))
    commands.push(remove)
  } else if (kind === 'connector') {
    const connectors = items.filter((item) => item.kind === 'connector')
    commands.push(
      entry(
        'reset-bends',
        readOnly ??
          (connectors.some((item) => item.bends.length) ? null : BOARD_BAR_REASONS.noBends),
      ),
      entry(
        'use-board-style',
        readOnly ?? (connectors.some((item) => item.style) ? null : BOARD_BAR_REASONS.boardStyle),
      ),
      entry(
        'set-board-style',
        readOnly ??
          (connectors.length === 1 && connectors[0].style ? null : BOARD_BAR_REASONS.ownStyle),
      ),
      remove,
    )
  } else if (kind === 'annotation') {
    const annotations = items as BoardMarkupItem[]
    if (annotations.length === 1 && annotationHasText(annotations[0]))
      commands.push(
        entry(
          'edit-text',
          readOnly ?? (annotations[0].markup.locked ? BOARD_BAR_REASONS.lockedText : null),
        ),
      )
    if (lock) commands.push(lock)
    commands.push(remove)
  } else if (kind === 'strip') commands.push(remove)
  else {
    if (lock) commands.push(lock)
    commands.push(remove)
  }
  return { title, label, kind, items, commands }
}

/**
 * The labels of the bar's and the menu's commands. A switch keeps its label and shows its state
 * (pressed, or Mixed over several items): Show markups, Pin version, Lock. `references`: the
 * selected clip's references not placed (References (n)).
 */
export function boardBarCommandLabel(
  entry: BoardBarEntry,
  count = 1,
  references: number | null = null,
): string {
  const several = count > 1
  switch (entry.id) {
    case 'edit-sketch':
      return 'Edit sketch'
    case 'show-markups':
      return 'Show markups'
    case 'pin':
      return 'Pin version'
    case 'references':
      return references ? `References (${references})` : 'References'
    case 'arrange':
      return 'Arrange references'
    case 'align-edge':
      return 'Align to edge'
    case 'rename':
      return 'Rename'
    case 'lock':
      return 'Lock'
    case 'open-source':
      return 'Open source'
    case 'update':
      return several ? 'Update clips' : 'Update'
    case 'keep':
      return 'Keep this version'
    case 'compare':
      return 'Compare'
    case 'reset-bends':
      return 'Reset bends'
    case 'use-board-style':
      return 'Use board style'
    case 'set-board-style':
      return 'Set as board style'
    case 'edit-text':
      return 'Edit text'
    case 'delete':
      return 'Delete'
  }
}

/** The board chords the bar shows beside its commands (`src/pdf/app/board-actions.ts`). */
export const BOARD_BAR_KEYS: Partial<Record<BoardBarCommand, string>> = {
  'edit-sketch': 'ED',
  references: 'BR',
  arrange: 'BA',
}
