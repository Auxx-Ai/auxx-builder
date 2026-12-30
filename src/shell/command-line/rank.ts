/**
 * One ranking for the command line at the cursor and the command search: an exact shortcut first
 * (`wl` → Draw wall), then names whose words start with the typed words (`dr w`), then other names
 * (chord aliases, the option aliases of CL11, the ribbon place's words), then a loose fuzzy match.
 * Both lists use it, so they agree. React-free.
 */
import { normalizeText } from '../../ui/lib/normalize-text'
import { bestMatch } from './entry-kinds'

/** What the ranking reads of a command. */
export interface RankedCommand {
  label: string
  /** Its two-letter chords (`chord` and `chordAliases`), lower case. */
  chords?: readonly string[]
  /** Short names (CL11), matched before the other words. */
  aliases?: readonly string[]
  /** Other words it is found by: its menu, its ribbon place (`View`, `Graphics`), search terms. */
  keywords?: readonly string[]
  /**
   * A command that takes a record as its argument (Section Box to Level, Orient to View): typed as
   * one of `names` then text naming `value` or one of its `aliases` (`sbl 2`, `section box level
   * 2`), matched as a choice's options are (CL11).
   */
  argument?: CommandArgument
}

/** The argument a command row stands for: the command's names and the record it picks. */
export interface CommandArgument {
  /** The command's names (its label, short names such as `sbl`). */
  names: readonly string[]
  /** The record's name. */
  value: string
  /** Other names of the record (its type and name, `Floor Plans Level 1`). */
  aliases?: readonly string[]
}

/**
 * The score tiers, highest first. Scores within a tier rise with how much of the name the text
 * covers; 0 is no match.
 */
export const RANK_TIERS = {
  chord: 1000,
  alias: 900,
  labelPrefix: 800,
  wordPrefix: 700,
  otherPrefix: 500,
  contains: 300,
  fuzzy: 100,
} as const

/** The best score `rankCommand` gives (an exact chord), for normalizing to cmdk's 0 to 1. */
export const RANK_MAX = RANK_TIERS.chord

/** Lower case, spaces collapsed; a missing word (a row without a name) reads as empty. */
const normalize = (text: string | undefined) => normalizeText(text ?? '')

const wordsOf = (name: string) => name.split(/[\s,/·()›:–—-]+/).filter(Boolean)

/** Every typed word starts a word of `name`, in order (`dr w` in "Draw wall"). */
const wordPrefixes = (text: string, name: string): boolean => {
  const words = wordsOf(name)
  let at = 0
  return text.split(' ').every((token) => {
    while (at < words.length && !words[at]!.startsWith(token)) at++
    if (at >= words.length) return false
    at++
    return true
  })
}

/** The letters of `text` appear in `name` in order (two letters at least). */
const subsequence = (text: string, name: string): boolean => {
  const letters = text.replace(/ /g, '')
  if (letters.length < 2) return false
  let i = 0
  for (const char of name) if (char === letters[i] && ++i === letters.length) return true
  return false
}

/** A bonus under 100 that grows with how much of `name` the text covers. */
const coverage = (text: string, name: string) =>
  Math.min(99, Math.round((99 * text.length) / Math.max(name.length, 1)))

/**
 * How well `text` names `command` (0: no match). Empty text matches everything with a score of 1,
 * so lists keep their own order before typing.
 */
export function rankCommand(text: string, command: RankedCommand): number {
  const typed = normalize(text)
  if (!typed) return 1
  const score = nameScore(typed, command)
  return command.argument ? Math.max(score, argumentScore(typed, command.argument)) : score
}

/**
 * How well `typed` names a command with an argument: a name (whole, or its words' starts) then
 * text the record's name matches (`bestMatch`: the name, its start, its words' starts, any part).
 * A name alone ranks every record as an other prefix; a named record within the word prefix tier,
 * the better its match the higher.
 */
function argumentScore(typed: string, argument: CommandArgument): number {
  const tokens = typed.split(' ')
  const names = argument.names.map(normalize).filter(Boolean)
  let best = 0
  for (let take = tokens.length; take >= 1; take--) {
    const head = tokens.slice(0, take).join(' ')
    const named = names.some(
      (name) => name === head || (head.length > 1 && wordPrefixes(head, name)),
    )
    if (!named) continue
    const rest = tokens.slice(take).join(' ')
    if (!rest) {
      best = Math.max(best, RANK_TIERS.otherPrefix + 50)
      continue
    }
    const match = bestMatch(argument.value, argument.aliases ?? [], rest)
    if (match !== null) best = Math.max(best, RANK_TIERS.wordPrefix + 95 - 20 * match)
  }
  return best
}

/** How well `typed` (normalized, not empty) names the command by its label and words. */
function nameScore(typed: string, command: RankedCommand): number {
  const name = normalize(command.label)
  if (command.chords?.some((chord) => chord.toLowerCase() === typed)) return RANK_TIERS.chord
  const aliases = (command.aliases ?? []).map(normalize)
  if (aliases.includes(typed)) return RANK_TIERS.alias
  if (name.startsWith(typed)) return RANK_TIERS.labelPrefix + coverage(typed, name)
  if (wordPrefixes(typed, name)) return RANK_TIERS.wordPrefix + coverage(typed, name)
  const others = [...aliases, ...(command.keywords ?? []).map(normalize)].filter(Boolean)
  const other = others.find((word) => word.startsWith(typed) || wordPrefixes(typed, word))
  if (other !== undefined) return RANK_TIERS.otherPrefix + coverage(typed, other)
  if (typed.length > 1 && name.includes(typed)) return RANK_TIERS.contains + coverage(typed, name)
  if (subsequence(typed, name)) return RANK_TIERS.fuzzy + coverage(typed, name)
  return 0
}

/**
 * The ranking as cmdk's `filter` (0 to 1; 0 hides the row). `lookup` gives the command a row's
 * value stands for; a row it does not know is ranked by its keywords, the first taken as its name
 * (every command search row lists its label first).
 */
export function commandFilter(
  lookup?: (value: string) => RankedCommand | undefined,
): (value: string, search: string, keywords?: string[]) => number {
  return (value, search, keywords) => {
    const command = lookup?.(value) ?? {
      label: keywords?.[0] ?? value,
      keywords: keywords?.slice(1) ?? [],
    }
    return rankCommand(search, command) / RANK_MAX
  }
}
