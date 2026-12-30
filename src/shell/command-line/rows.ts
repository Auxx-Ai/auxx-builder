/**
 * The rows of the command line at the cursor: what the box lists for the typed text, in order: a
 * value for the running tool's badge (CL9), the action bar's entries (CL3), then actions (those of
 * the open contextual tab first, R9) and items to insert, ranked by the shared ranking (CL8).
 * Before typing: the bar's entries, else Repeat and the recent commands (CL7). React-free apart
 * from the icon type.
 */
import type { ComponentType } from 'react'
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import { normalizeText } from '../../ui/lib/normalize-text'
import type { ResolvedAction } from '../actions/registry'
import type { BarCommandEntry, BarCommandResult } from './contracts'
import { RANK_TIERS, type RankedCommand, rankCommand } from './rank'

/** At most this many rows; more matches show "n more", which lists them all in the box (CL4). */
export const COMMAND_LINE_ROWS = 5
/** How many recent commands follow Repeat before typing (CL7). */
export const COMMAND_LINE_RECENTS = 2

/** What a command entry starts: an action, an item to insert, or a view (the box skips views). */
export type CommandLineEntryKind = 'action' | 'insert' | 'view'

/** A command the box and the command search can list (`commandEntries` in the builder). */
export interface CommandLineEntry extends RankedCommand {
  /** Unique in its list (the command search row's value). */
  id: string
  kind: CommandLineEntryKind
  /** The registry action it runs, if any (recent commands, the contextual tab, de-duplication). */
  actionId?: string
  /** The shortcut shown on the right (a chord in upper case, ⌘Z). */
  shortcut?: string
  /** The command's colour icon id (CI6, CI9); an inserted item's or view's component meanwhile. */
  icon?: ColourIconId | ComponentType<{ className?: string }>
  /** Why it cannot run now; such an entry is not offered by the box (CL6). */
  disabledReason?: string
  disabled?: boolean
  liveDisabled?: ResolvedAction['liveDisabled']
  run: () => void
}

/** One row of the box. */
export type CommandLineRow =
  | {
      kind: 'value'
      id: string
      /** The typed value as sent to the badge. */
      text: string
    }
  | {
      kind: 'bar'
      id: string
      entry: BarCommandEntry
      /** The result Enter applies; absent before typing a value (Enter completes the name). */
      result?: BarCommandResult
      /** What the row shows after the label: the result's detail, or the current value. */
      detail?: string
    }
  | { kind: 'command'; id: string; entry: CommandLineEntry; repeat?: boolean; score: number }

export interface CommandLineInput {
  text: string
  /** The entries of the action bar on screen (`useBarEntries`). */
  bar: readonly BarCommandEntry[]
  /** Actions and items to insert; views and disabled entries are left out here. */
  commands: readonly CommandLineEntry[]
  /** Action ids run last, newest first (`recentCommands`). */
  recents: readonly string[]
  /** The running tool takes a typed value in its badge (CL9). */
  acceptsValue?: boolean
  /** Whether action `id` sits on the open contextual tab (R9). */
  contextual?: (actionId: string) => boolean
  /** Every matching row, not only the first `COMMAND_LINE_ROWS` ("n more" chosen, CL4). */
  all?: boolean
}

/** The rows and how many more matched beyond them. */
export interface CommandLineRows {
  rows: CommandLineRow[]
  more: number
}

/** Text that reads as a value for a badge: a number, a length or an angle (`600`, `2'-6"`, `45°`). */
export const readsAsValue = (text: string): boolean =>
  /^[-+]?(\d|\.\d)[\d\s.,/'"°a-z-]*$/i.test(text.trim())

/** Whether `head` names the bar entry (its label's start, a word's start, or an alias). */
export function namesBarEntry(entry: BarCommandEntry, head: string): boolean {
  const label = normalizeText(entry.label)
  if (!head) return false
  if (label.startsWith(head)) return true
  const words = label.split(/[\s,/·()-]+/).filter(Boolean)
  if (head.length > 1 && words.some((word) => word.startsWith(head))) return true
  if (head.includes(' ') && rankCommand(head, { label: entry.label }) >= RANK_TIERS.wordPrefix)
    return true
  return (entry.aliases ?? []).some((alias) => {
    const name = normalizeText(alias)
    return name === head || name.startsWith(head)
  })
}

/**
 * Splits typed text into the entry's name (its first one or two words) and the rest, which the
 * entry resolves; null when the text does not name it.
 */
export function splitBarText(entry: BarCommandEntry, text: string): string | null {
  // The rest keeps its case (a text field's "Kitchen"); the name is matched in lower case.
  const original = text.trim().replace(/\s+/g, ' ')
  const typed = original.toLowerCase()
  // The whole name (or an alias) first: Enter on a named entry completes "Constrain to gridlines ".
  for (const name of [entry.label, ...(entry.aliases ?? [])].map(normalizeText))
    if (name && (typed === name || typed.startsWith(`${name} `)))
      return original.slice(name.length).trim()
  const tokens = original.split(' ').filter(Boolean)
  for (const take of [2, 1]) {
    if (tokens.length < take) continue
    if (namesBarEntry(entry, tokens.slice(0, take).join(' ').toLowerCase()))
      return tokens.slice(take).join(' ')
  }
  return null
}

/** The bar rows for typed text: each entry named by the text, with its results for the rest. */
function barRows(bar: readonly BarCommandEntry[], text: string): CommandLineRow[] {
  // Entries whose name or a short name starts with the text come first (`off` finds Offset before
  // Base offset), then the others in bar order.
  const head = normalizeText(text).split(' ')[0] ?? ''
  const starts = (entry: BarCommandEntry) =>
    [entry.label, ...(entry.aliases ?? [])].some((name) => normalizeText(name).startsWith(head))
  const ordered = [...bar.filter(starts), ...bar.filter((entry) => !starts(entry))]
  return ordered.flatMap((entry) => {
    const rest = splitBarText(entry, text)
    if (rest === null) return []
    const results = entry.resolve(rest)
    // Only the name of a field that takes a value ("distance"): its current value, and Enter
    // completes the name for the value instead of refusing the empty one.
    const named =
      !rest.trim() && results.length === 1 && results[0]!.id === 'current' && !!results[0]!.invalid
    if (!results.length || named)
      return [
        {
          kind: 'bar' as const,
          id: `bar-${entry.id}`,
          entry,
          detail: entry.current ?? results[0]?.detail,
        },
      ]
    return results.map((result) => ({
      kind: 'bar' as const,
      id: `bar-${entry.id}-${result.id}`,
      entry,
      result,
      detail: result.detail,
    }))
  })
}

/** The bar's entries before typing (CL7): one row each with its current value. */
function currentBarRows(bar: readonly BarCommandEntry[]): CommandLineRow[] {
  return bar.map((entry) => {
    // A switch or a button acts at once; the others complete their name for a value.
    const direct =
      entry.kind === 'switch' || entry.kind === 'button' ? entry.resolve('')[0] : undefined
    return {
      kind: 'bar' as const,
      id: `bar-${entry.id}`,
      entry,
      ...(direct ? { result: direct } : {}),
      detail: entry.current ?? direct?.detail,
    }
  })
}

/** Commands the box offers: no views, nothing disabled, one entry per action (CL6). */
export function offeredCommands(commands: readonly CommandLineEntry[]): CommandLineEntry[] {
  const actions = new Set<string>()
  const chords = new Set<string>()
  for (const entry of commands)
    if (entry.kind === 'action' && !entry.disabled) {
      if (entry.actionId) actions.add(entry.actionId)
      for (const chord of entry.chords ?? []) chords.add(chord)
    }
  return commands.filter((entry) => {
    if (entry.kind === 'view' || entry.disabled) return false
    if (entry.kind !== 'insert') return true
    // An item to insert that an action already starts (Wall and Draw wall) is listed once.
    if (entry.actionId && actions.has(entry.actionId)) return false
    return !(entry.chords ?? []).some((chord) => chords.has(chord))
  })
}

/** Ranks the commands for `text`: contextual actions lifted (R9), items to insert after actions. */
function rankedCommands(
  commands: readonly CommandLineEntry[],
  text: string,
  contextual?: (actionId: string) => boolean,
): CommandLineRow[] {
  return commands
    .flatMap((entry, index) => {
      const score = rankCommand(text, entry)
      if (score <= 0) return []
      const lift = entry.actionId && contextual?.(entry.actionId) ? 150 : 0
      const kind = entry.kind === 'insert' ? -5 : 0
      return [{ entry, index, sort: score + lift + kind, score }]
    })
    .sort((a, b) => b.sort - a.sort || a.index - b.index)
    .map(({ entry, score }) => ({ kind: 'command' as const, id: `cmd-${entry.id}`, entry, score }))
}

/** The rows of the box for `input` (CL6 to CL9), at most `COMMAND_LINE_ROWS` unless `all`. */
export function commandLineRows(input: CommandLineInput): CommandLineRows {
  const text = normalizeText(input.text)
  const commands = offeredCommands(input.commands)
  let rows: CommandLineRow[]
  if (!text) {
    if (input.bar.length) {
      // With a tool or a selection: the bar's fields, then the contextual tab's commands.
      rows = [
        ...currentBarRows(input.bar),
        ...commands
          .filter((entry) => entry.actionId && input.contextual?.(entry.actionId))
          .map((entry) => ({ kind: 'command' as const, id: `cmd-${entry.id}`, entry, score: 1 })),
      ]
    } else {
      // Nothing running: Repeat the last command, then the ones before it.
      // An action's own entry wins over an item to insert that starts it.
      const byAction = new Map<string, CommandLineEntry>()
      for (const entry of commands)
        if (entry.actionId && (entry.kind === 'action' || !byAction.has(entry.actionId)))
          byAction.set(entry.actionId, entry)
      rows = input.recents
        .flatMap((id) => {
          const entry = byAction.get(id)
          return entry ? [entry] : []
        })
        .slice(0, 1 + COMMAND_LINE_RECENTS)
        .map((entry, index) => ({
          kind: 'command' as const,
          id: `recent-${entry.id}`,
          entry,
          score: 1,
          ...(index === 0 ? { repeat: true } : {}),
        }))
      return { rows, more: 0 }
    }
  } else {
    rows = [
      ...(input.acceptsValue && readsAsValue(text)
        ? [{ kind: 'value' as const, id: 'value', text: input.text.trim() }]
        : []),
      ...barRows(input.bar, input.text),
      ...rankedCommands(commands, text, input.contextual),
    ]
  }
  if (input.all) return { rows, more: 0 }
  return {
    rows: rows.slice(0, COMMAND_LINE_ROWS),
    more: Math.max(0, rows.length - COMMAND_LINE_ROWS),
  }
}
