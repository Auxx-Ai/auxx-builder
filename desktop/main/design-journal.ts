/**
 * A design's change journal: `<id>/design.changes.jsonl` beside its working copy
 * `<id>/design.json`. The renderer sends one entry per save that changed few records
 * (`DesignRecordChanges` as JSON); the main process appends it as one line and later compacts the
 * journal into `design.json` (`WorkingCopyStore`).
 *
 * A line is a small header, a tab and the entry: `{"base":…,"revision":…,"length":…,"hash":…}\t<entry>\n`.
 * `base` is the revision the entry applies to, `revision` the one it makes; `length` (UTF-8 bytes)
 * and `hash` (SHA-256 hex) are of the entry. A line that is not complete or does not match its
 * length and hash (a torn last write) ends the journal: it and anything after it are dropped.
 *
 * Replay applies the entries in order from `design.json`'s own revision: an entry whose `base` is
 * not the revision reached so far is skipped. So a journal already compacted into `design.json`
 * (a crash after `design.json` was replaced and before the journal was emptied), or one older than a
 * whole write of the design, applies nothing; entries never apply twice or onto another revision.
 * Pure apart from hashing; the files are the store's.
 */
import { createHash } from 'node:crypto'

/** Applies one entry (`DesignRecordChanges`) to a design's JSON value: `applyDesignRecordChanges`. */
export type ApplyDesignChanges = (
  document: Record<string, unknown>,
  changes: never,
) => Record<string, unknown>

export interface JournalEntry {
  base: string
  revision: string
  /** The entry's JSON (`DesignRecordChanges`). */
  json: string
}

const TAB = 0x09
const NEWLINE = 0x0a

const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** One journal line for `entry`, newline included. */
export function journalLine(entry: JournalEntry): Uint8Array {
  const body = new TextEncoder().encode(entry.json)
  const header = JSON.stringify({
    base: entry.base,
    revision: entry.revision,
    length: body.byteLength,
    hash: hashOf(body),
  })
  // JSON never holds a raw tab or newline, so the header ends at the first tab and the line at
  // the first newline.
  return Buffer.concat([Buffer.from(`${header}\t`), body, Buffer.from('\n')])
}

/**
 * The complete, intact entries of a journal, in order, and the byte length they take (the rest,
 * if any, is a torn or bad line and everything after it).
 */
export function readJournal(bytes: Uint8Array): {
  entries: JournalEntry[]
  validBytes: number
} {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const entries: JournalEntry[] = []
  let start = 0
  while (start < buffer.length) {
    const end = buffer.indexOf(NEWLINE, start)
    if (end < 0) break
    const tab = buffer.indexOf(TAB, start)
    if (tab < 0 || tab > end) break
    let header: {
      base?: unknown
      revision?: unknown
      length?: unknown
      hash?: unknown
    }
    try {
      header = JSON.parse(buffer.toString('utf8', start, tab)) as typeof header
    } catch {
      break
    }
    const body = buffer.subarray(tab + 1, end)
    if (
      typeof header?.base !== 'string' ||
      typeof header.revision !== 'string' ||
      header.length !== body.length ||
      header.hash !== hashOf(body)
    )
      break
    entries.push({
      base: header.base,
      revision: header.revision,
      json: body.toString('utf8'),
    })
    start = end + 1
  }
  return { entries, validBytes: start }
}

/**
 * `designJson` with the entries that follow its revision applied, or null when none applies (the
 * design is as written). Throws when `designJson` does not parse; stops at an entry that does not
 * parse or apply (the entries after it cannot follow).
 */
export function replayJournal(
  designJson: string,
  entries: readonly JournalEntry[],
  apply: ApplyDesignChanges,
): { json: string; revision: string } | null {
  if (!entries.length) return null
  let document = JSON.parse(designJson) as Record<string, unknown>
  let revision = typeof document?.revisionId === 'string' ? document.revisionId : null
  let applied = false
  for (const entry of entries) {
    if (entry.base !== revision) continue
    try {
      document = apply(document, JSON.parse(entry.json) as never)
    } catch {
      break
    }
    revision = entry.revision
    applied = true
  }
  return applied && revision !== null ? { json: JSON.stringify(document), revision } : null
}
