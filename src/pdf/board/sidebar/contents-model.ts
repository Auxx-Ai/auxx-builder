/**
 * The board sidebar's Contents: what is on the board, grouped by kind (Q3). **Clips** by source
 * PDF, then page (each a name, its sheet, Newer version, Pinned, Locked), **Strips**, **Frames**,
 * **Markups** by kind (text, clouds, shapes, lines, ink; a text row shows its first words) and a
 * count of **Connectors**. A view of the board only: nothing saved (BW13). The search filters the
 * rows by name and source (BW6). Pure.
 */
import type {
  BoardClip,
  BoardFrame,
  BoardItem,
  BoardMarkupItem,
  BoardMarkupKind,
  BoardStrip,
} from '../../../board/model'
import type { PdfDocument } from '../../model/document'
import { defaultMarkupSubject, markupText, type PdfMarkup } from '../../model/markup'
import { type ClipRegisterOf, clipVersionState } from '../clip-versions'

/** What Contents reads of a clip's PDF: its name, its pages and their versions. */
export type ContentsDocument = Pick<PdfDocument, 'name' | 'pages' | 'pageVersions'>

export type ContentsRowKind = 'clip' | 'strip' | 'frame' | 'markup'

export interface ContentsRow {
  /** The board item's id. */
  id: string
  kind: ContentsRowKind
  label: string
  /** A clip's sheet (its view's sheet, else its page's label); a markup's kind's word. */
  detail: string | null
  /** A clip's flags: a newer page version, its version pinned, locked (any item). */
  newer: boolean
  pinned: boolean
  locked: boolean
}

/** A part of a group: a clip's source PDF, a markup kind; one unnamed part for strips and frames. */
export interface ContentsPart {
  id: string
  /** Null: the group's rows straight under its header. */
  label: string | null
  rows: ContentsRow[]
}

export type ContentsGroupId = 'clips' | 'strips' | 'frames' | 'markups'

export interface ContentsGroup {
  id: ContentsGroupId
  label: string
  count: number
  parts: ContentsPart[]
}

export interface BoardContents {
  groups: ContentsGroup[]
  /** Connectors on the board (listed as a count only). */
  connectors: number
  /** Rows shown, across the groups. */
  rows: number
}

/** Markup kinds as Contents groups them (BW9). */
export const CONTENTS_MARKUP_GROUPS: readonly {
  id: string
  label: string
  kinds: readonly BoardMarkupKind[]
}[] = Object.freeze([
  { id: 'text', label: 'Text', kinds: ['text-box', 'callout'] },
  { id: 'clouds', label: 'Clouds', kinds: ['cloud'] },
  { id: 'shapes', label: 'Shapes', kinds: ['rectangle', 'ellipse', 'polygon'] },
  { id: 'lines', label: 'Lines', kinds: ['line', 'arrow', 'polyline'] },
  { id: 'ink', label: 'Ink', kinds: ['pen'] },
])

const MARKUP_WORDS: Readonly<Record<BoardMarkupKind, string>> = Object.freeze({
  'text-box': 'Text box',
  callout: 'Callout',
  cloud: 'Cloud',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
  line: 'Line',
  arrow: 'Arrow',
  polyline: 'Polyline',
  pen: 'Ink',
})

/** Words of a text row: its text's first words, up to this many characters. */
const FIRST_WORDS_CHARS = 40

/** A text's first words: whitespace folded, cut at a word under `max` characters with an ellipsis. */
export function firstWords(text: string, max = FIRST_WORDS_CHARS): string {
  const folded = text.replace(/\s+/g, ' ').trim()
  if (folded.length <= max) return folded
  const cut = folded.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** A clip's name in Contents: its own, its view's title or number, else its page's label. */
export function contentsClipName(clip: BoardClip, document: ContentsDocument | null): string {
  const page = document?.pages.find((candidate) => candidate.id === clip.source.pageId)
  return (
    clip.name ||
    clip.source.viewRef?.title ||
    clip.source.viewRef?.detail ||
    (page ? `Page ${page.label}` : 'Clip')
  )
}

const clipRow = (
  clip: BoardClip,
  document: ContentsDocument | null,
  registerOf?: ClipRegisterOf,
): ContentsRow => {
  const page = document?.pages.find((candidate) => candidate.id === clip.source.pageId)
  const state = clipVersionState(clip, document, registerOf?.(clip.source.documentId))
  return {
    id: clip.id,
    kind: 'clip',
    label: contentsClipName(clip, document),
    detail: clip.source.viewRef?.sheet || page?.label || null,
    newer: state.kind === 'newer',
    pinned: !!clip.version?.pinned,
    locked: !!clip.locked,
  }
}

const stripRow = (strip: BoardStrip, index: number): ContentsRow => ({
  id: strip.id,
  kind: 'strip',
  label: strip.name || `Strip ${index + 1}`,
  detail: null,
  newer: false,
  pinned: false,
  locked: false,
})

const frameRow = (frame: BoardFrame, index: number): ContentsRow => ({
  id: frame.id,
  kind: 'frame',
  label: frame.name || `Frame ${index + 1}`,
  detail: null,
  newer: false,
  pinned: false,
  locked: false,
})

const markupRow = (item: BoardMarkupItem): ContentsRow => {
  const word = MARKUP_WORDS[item.markup.kind]
  const text =
    item.markup.kind === 'text-box' || item.markup.kind === 'callout'
      ? firstWords(markupText(item.markup as unknown as PdfMarkup))
      : ''
  // A subject of its own (not the kind's default) names a markup with no text.
  const own = typeof item.markup.subject === 'string' ? item.markup.subject.trim() : ''
  const subject = own && own !== defaultMarkupSubject(item.markup.kind) ? own : ''
  return {
    id: item.id,
    kind: 'markup',
    label: text || subject || word,
    detail: text || subject ? word : null,
    newer: false,
    pinned: false,
    locked: item.markup.locked,
  }
}

/** Whether `row` (of a part labelled `part`) matches the search `query` (lower case, trimmed). */
const matches = (row: ContentsRow, part: string | null, query: string): boolean =>
  !query ||
  [row.label, row.detail, part].some((text) => !!text && text.toLowerCase().includes(query))

/**
 * The board's Contents (BW9): the groups with rows, filtered by `query` (a row's name, its sheet or
 * kind, its source PDF's name). Empty groups are left out; connectors are a count. `documentOf`
 * gives a clip's PDF as read now (null while it is read: its rows wait under "PDF"); `registerOf`
 * the register it belongs to (a sheet's clip is newer against its revisions).
 */
export function boardContents(
  items: readonly BoardItem[],
  documentOf: (documentId: string) => ContentsDocument | null,
  query = '',
  registerOf?: ClipRegisterOf,
): BoardContents {
  const q = query.trim().toLowerCase()
  const groups: ContentsGroup[] = []
  const filtered = (parts: ContentsPart[]): ContentsPart[] =>
    parts
      .map((part) => ({ ...part, rows: part.rows.filter((row) => matches(row, part.label, q)) }))
      .filter((part) => part.rows.length > 0)
  const push = (id: ContentsGroupId, label: string, parts: ContentsPart[]) => {
    const shown = filtered(parts)
    const count = shown.reduce((sum, part) => sum + part.rows.length, 0)
    if (count) groups.push({ id, label, count, parts: shown })
  }

  // Clips by source PDF (by name), then page (in the PDF's order), then name.
  const clips = items.filter((item): item is BoardClip => item.kind === 'clip')
  const byDocument = new Map<string, BoardClip[]>()
  for (const clip of clips) {
    const list = byDocument.get(clip.source.documentId) ?? []
    list.push(clip)
    byDocument.set(clip.source.documentId, list)
  }
  const clipParts = [...byDocument.entries()].map(([documentId, list]) => {
    const document = documentOf(documentId)
    const pageIndex = (clip: BoardClip) => {
      const index = document?.pages.findIndex((page) => page.id === clip.source.pageId) ?? -1
      return index < 0 ? Number.MAX_SAFE_INTEGER : index
    }
    const rows = list
      .map((clip) => ({ clip, index: pageIndex(clip), row: clipRow(clip, document, registerOf) }))
      .sort((a, b) => a.index - b.index || a.row.label.localeCompare(b.row.label))
      .map((entry) => entry.row)
    return { id: `pdf:${documentId}`, label: document?.name ?? 'PDF', rows }
  })
  clipParts.sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''))
  push('clips', 'Clips', clipParts)

  const strips = items.filter((item): item is BoardStrip => item.kind === 'strip')
  push('strips', 'Strips', [{ id: 'strips', label: null, rows: strips.map(stripRow) }])
  const frames = items.filter((item): item is BoardFrame => item.kind === 'frame')
  push('frames', 'Frames', [{ id: 'frames', label: null, rows: frames.map(frameRow) }])

  const markups = items.filter((item): item is BoardMarkupItem => item.kind === 'markup')
  push(
    'markups',
    'Markups',
    CONTENTS_MARKUP_GROUPS.map((group) => ({
      id: `markups:${group.id}`,
      label: group.label,
      rows: markups.filter((item) => group.kinds.includes(item.markup.kind)).map(markupRow),
    })),
  )

  return {
    groups,
    connectors: items.filter((item) => item.kind === 'connector').length,
    rows: groups.reduce((sum, group) => sum + group.count, 0),
  }
}

/**
 * The ids of the rows from `anchor` to `id` in the order shown (a Shift-click's range), both
 * included; `[id]` when either is not shown.
 */
export function contentsRange(contents: BoardContents, anchor: string, id: string): string[] {
  const order = contents.groups.flatMap((group) =>
    group.parts.flatMap((part) => part.rows.map((row) => row.id)),
  )
  const from = order.indexOf(anchor)
  const to = order.indexOf(id)
  if (from < 0 || to < 0) return [id]
  return order.slice(Math.min(from, to), Math.max(from, to) + 1)
}
