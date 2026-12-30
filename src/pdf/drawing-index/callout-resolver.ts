/**
 * Callouts in two steps (Callouts):
 *
 * - **The raw pass** (`readCalloutCandidates`), a function of one page of a file alone: the lines
 *   of its text that may hold a callout, each with the words of the sheet-number shape it holds, the
 *   line read whole as a reference, a detail number stacked over or under it (a bubble) and what
 *   the box over some of its characters is made from. It names no sheet of the set, so a new member
 *   or revision leaves it current.
 * - **The resolver** (`resolveCallouts`), against `CalloutTargets`: the sheet numbers and page
 *   labels a callout can name (the document's own, its set's), built once per set of keys
 *   (`calloutTargets`, memoised by their basis). A page costs map lookups for its words, and for
 *   the few lines naming a key, the line read as the callouts pass read it before the split.
 *
 * What the resolver gives is what `readCallouts` gave over the same keys (the same ids, references,
 * targets and hotspots), for keys of the sheet-number shape: runs of letters and digits joined by
 * `-`, `.` or `_`, or by a space after a letter and before a digit, holding a digit and not digits
 * alone. A page label with no digit ("Cover") no longer names a callout. Pure.
 *
 * **Spec references** (`./spec-references.ts`): the raw pass keeps a line's section numbers too
 * (`CalloutLine.specs`, with where they are, so the hotspot is the number's own box, LK5). They
 * resolve only against spec keys (`CalloutKey.spec`, the register's spec sections), and spec keys
 * are never named by a drawing callout: the two are matched apart.
 */
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import { cleanText, linesBySizeWithRuns, runHeight, unionBox } from '../drawing/frame'
import { parseReference, stackedDetail } from '../drawing/references'
import { type SpanRun, type TextSpanBox, textSpanBox } from '../drawing/text-span-box'
import { foldSheetNumber, type SheetIndex } from '../drawing/title-block'
import type { DrawingView } from '../drawing/views'
import {
  parentSection,
  type SpecCandidate,
  specCandidates,
  specSectionKey,
} from './spec-references'
import {
  BARE_LABEL,
  boxText,
  type CalloutKey,
  type CalloutTarget,
  calloutKeysBasis,
  documentCalloutKeys,
  entryId,
  type IndexedCallout,
} from './passes'

// ── The raw pass ─────────────────────────────────────────────────────────────────────────────

/** A line of a page that may hold a callout, as the raw pass keeps it. */
export interface CalloutLine {
  /** The line's text as read: positions are in it. */
  line: string
  /** The line's text cleaned (`cleanText`), when not `line`. */
  text?: string
  boxMm: PdfBox
  /** Its words of the sheet-number shape, lower case, in order (the resolver looks them up). */
  words: string[]
  /** The line read whole as a reference (`parseReference`), where it lies in `line`. */
  reference?: { detail: string | null; sheet: string; start: number; end: number }
  /** The detail number stacked over or under the line (a bubble; `stackedDetail`). */
  bubble?: { detail: string; text: string; boxMm: PdfBox }
  /** The spec section numbers written in `line` (`specCandidates`; pass version 6 on). */
  specs?: SpecCandidate[]
  /** The line's characters by run (`PdfTextLine.spans`, `run` into `runs`), for hotspots. */
  spans: { run: number; start: number; end: number }[]
  runs: SpanRun[]
}

/**
 * The value of a page's `callouts` entry: its lines that may hold a callout (title block too: the
 * resolver leaves it out). Of the file's page alone.
 */
export interface CalloutCandidates {
  sourceIndex: number
  lines: CalloutLine[]
}

/** `callouts`: the page's raw candidates (pass version 5 on). */
export type CalloutsEntry = CalloutCandidates

const WORD = '[\\p{L}\\p{N}]'
const JOINER = '[-._]'
/** Not after a word character, nor after a joiner that follows one. */
const BEFORE = `(?<!${WORD})(?<!${WORD}${JOINER})`
/** Not before a word character, nor before a joiner that leads to one. */
const AFTER = `(?!${WORD})(?!${JOINER}${WORD})`
/** The detail of a callout written beside a sheet number (`5`, `12`, `A3`). */
const CALLOUT_DETAIL = `(${WORD}{1,6})`
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

const IS_WORD = /^[\p{L}\p{N}]$/u
const IS_LETTER = /^\p{L}$/u
const IS_DIGIT = /^\d$/
const isWord = (c: string | undefined) => c !== undefined && IS_WORD.test(c)
const isJoiner = (c: string | undefined) => c === '-' || c === '.' || c === '_'
/** Runs of letters and digits joined by single joiners, as found in a line (maximal). */
const CHAIN = /[\p{L}\p{N}]+(?:[-._][\p{L}\p{N}]+)*/gu
const HAS_DIGIT = /\d/

/** The first whole-word occurrence of `word` in `text` at or after `from`, ignoring case. */
function findWord(text: string, word: string, from = 0): { start: number; end: number } | null {
  const found = new RegExp(`${BEFORE}${escapeRegExp(word)}${AFTER}`, 'giu')
  found.lastIndex = from
  const hit = found.exec(text)
  return hit ? { start: hit.index, end: hit.index + hit[0].length } : null
}

/**
 * The words of `text` a key of the sheet-number shape can be, lower case: each whole run of
 * chains (`CHAIN`) parted by a space after a letter (and maybe a joiner) and before a digit
 * ("A 223", "A- 101"), taken whole and from any chain to any later one, with a digit and not
 * digits alone. A key as the callouts pass matched it (a whole word, a space allowed between its
 * letters and digits) is always one of them.
 */
export function calloutWords(text: string): string[] {
  const chains = [...text.matchAll(CHAIN)].map((hit) => ({
    start: hit.index,
    end: hit.index + hit[0].length,
  }))
  const out: string[] = []
  const before = (at: number) =>
    !isWord(text[at - 1]) && !(isJoiner(text[at - 1]) && isWord(text[at - 2]))
  const after = (at: number) => !isWord(text[at]) && !(isJoiner(text[at]) && isWord(text[at + 1]))
  // Groups: chains parted by "letter[joiner] digit".
  for (let i = 0; i < chains.length; ) {
    let j = i
    while (j + 1 < chains.length) {
      const gap = text.slice(chains[j].end, chains[j + 1].start)
      const parted =
        (gap === ' ' || (gap.length === 2 && isJoiner(gap[0]) && gap[1] === ' ')) &&
        IS_LETTER.test(text[chains[j].end - 1]) &&
        IS_DIGIT.test(text[chains[j + 1].start])
      if (!parted) break
      j++
    }
    for (let a = i; a <= j; a++)
      for (let b = a; b <= j; b++) {
        const start = chains[a].start
        const end = chains[b].end
        const word = text.slice(start, end)
        if (!HAS_DIGIT.test(word) || BARE_LABEL.test(word)) continue
        if (before(start) && after(end)) out.push(word.toLocaleLowerCase())
      }
    i = j + 1
  }
  return out
}

/**
 * The raw callouts pass of one page: its lines holding a word of the sheet-number shape or read
 * whole as a reference, with what the resolver needs to read them as the callouts pass did. Nothing
 * of the set or the document: the entry stays current when they change.
 */
export function readCalloutCandidates(
  runs: readonly PdfTextRun[],
  sourceIndex: number,
): CalloutCandidates {
  const out: CalloutLine[] = []
  const lines = linesBySizeWithRuns(runs.filter((run) => run.text.trim()))
    .map((item) => ({ ...item, text: cleanText(item.line.text), height: runHeight(item.line) }))
    .filter((item) => item.text)
  for (const item of lines) {
    const { line, runs: lineRuns, text } = item
    const words = calloutWords(line.text)
    let reference: CalloutLine['reference']
    const parsed = parseReference(text)
    const at = parsed ? findWord(line.text, parsed.sheet) : null
    if (parsed && at) {
      let start = at.start
      if (parsed.detail) {
        // The detail before the sheet ("5/", "3 ON "), else after it ("/5").
        let before: { start: number } | null = null
        for (let from = 0; ; ) {
          const hit = findWord(line.text, parsed.detail, from)
          if (!hit || hit.start >= at.start) break
          before = hit
          from = hit.end
        }
        if (before) start = before.start
      }
      reference = { detail: parsed.detail, sheet: parsed.sheet, start, end: at.end }
    }
    const specs = specCandidates(line.text)
    if (!words.length && !reference && !specs.length) continue
    const bubble = stackedDetail(item, lines)
    const used = new Map<number, number>()
    const spanRuns: SpanRun[] = []
    const spans = line.spans.map((span) => {
      let run = used.get(span.run)
      if (run === undefined) {
        const { text: runText, startMm, endMm, upMm } = lineRuns[span.run]
        run = spanRuns.length
        used.set(span.run, run)
        spanRuns.push({ text: runText.trimEnd(), startMm, endMm, upMm })
      }
      return { run, start: span.start, end: span.end }
    })
    out.push({
      line: line.text,
      ...(text !== line.text ? { text } : {}),
      boxMm: line.boxMm,
      words,
      ...(reference ? { reference } : {}),
      ...(bubble ? { bubble } : {}),
      ...(specs.length ? { specs } : {}),
      spans,
      runs: spanRuns,
    })
  }
  return { sourceIndex, lines: out }
}

// ── The targets ──────────────────────────────────────────────────────────────────────────────

/**
 * What callouts are resolved against: the sheet numbers and page labels they can name, and where
 * each is (`CalloutKey`). Built once per set of keys (`calloutTargets`).
 */
export interface CalloutTargets {
  /** `calloutKeysBasis` of the keys: equal targets for equal keys. */
  readonly basis: string
  readonly keys: readonly CalloutKey[]
  /** Whether there are any keys (reading `keys` may make the list, `documentCalloutTargets`). */
  readonly hasKeys: boolean
  /** The spec keys by their section number (`specSectionKey`); drawing keys never. */
  readonly specs: TargetLookup<readonly CalloutKey[]>
  /** Whether any key is a spec section's. */
  readonly hasSpecs: boolean
  /** By the key's text in lower case: the first key of each document (spec keys left out). */
  readonly byText: TargetLookup<readonly CalloutKey[]>
  /** By the text folded (`foldSheetNumber`): what a written "A 202" names. */
  readonly byFold: TargetLookup<readonly CalloutKey[]>
  /** Each key's text once, in order. */
  readonly numbers: readonly string[]
  /** The numbers by their folded text. */
  readonly numbersByFold: TargetLookup<readonly string[]>
  /** The numbers by their folded text with leading letters left out ("2.09" for S2.09, A2.09). */
  readonly numbersBySuffix: TargetLookup<readonly string[]>
  /** The lower-case texts (`byText` keys) a word can be, by `wordFold`; digits alone left out. */
  readonly words: TargetLookup<readonly string[]>
  /** `referenceResolves` over the numbers. */
  readonly nameResolves: (sheet: string, series: string | null) => boolean
  /** The views of a target sheet by `targetKey` (LK8), when given. */
  readonly views: ReadonlyMap<string, readonly DrawingView[]>
  /** The words pattern of a line by the keys it names (built as needed). */
  readonly patterns: Map<string, RegExp>
}

/** One question of a table of the targets: a `Map`, or worked out when asked (`documentCalloutTargets`). */
export interface TargetLookup<V> {
  get(key: string): V | undefined
}

/**
 * Keys of the register without the sheets of one document (`registerCalloutKeysBesides`): every
 * document of a project has its own, so they are described, not listed. Equal to `keys()`.
 */
export interface CalloutKeysBesides {
  readonly all: readonly CalloutKey[]
  /** The `sheetId`s left out of `all`. */
  readonly leaveOut: ReadonlySet<string>
  /** The list itself: made when asked and kept. */
  keys(): readonly CalloutKey[]
}

/** The sheets a document's callouts can name besides its own, as a list or described. */
export type SetCalloutKeys = readonly CalloutKey[] | CalloutKeysBesides

/** The key of a target sheet in `CalloutTargets.views`: its document and its text. */
export const targetKey = (target: CalloutKey) => `${target.documentId ?? ''}\u0000${target.sheet}`

/** A word as keys are looked up: lower case, a space between a letter and a digit left out. */
const wordFold = (text: string) =>
  text.includes(' ') ? text.replace(/(?<=\p{L}) (?=\d)/gu, '') : text

/**
 * Whether the written `word` (lower case) is the key `key` (lower case) as the pattern matches it:
 * the same characters, a space allowed where the key goes from a letter to a digit.
 */
function wordIsKey(word: string, key: string): boolean {
  let i = 0
  let j = 0
  while (i < word.length) {
    if (j < key.length && word[i] === key[j]) {
      i++
      j++
    } else if (
      word[i] === ' ' &&
      j > 0 &&
      j < key.length &&
      IS_LETTER.test(key[j - 1]) &&
      IS_DIGIT.test(key[j])
    )
      i++
    else return false
  }
  return j === key.length
}

function buildTargets(
  keys: readonly CalloutKey[],
  basis: string,
  views: ReadonlyMap<string, readonly DrawingView[]>,
): CalloutTargets {
  const byText = new Map<string, CalloutKey[]>()
  const specs = new Map<string, CalloutKey[]>()
  for (const key of keys) {
    if (key.spec) {
      const section = specSectionKey(key.sheet)
      const list = specs.get(section)
      if (!list) specs.set(section, [key])
      else if (!list.some((k) => k.documentId === key.documentId && k.sheetId === key.sheetId))
        list.push(key)
      continue
    }
    const folded = key.sheet.toLocaleLowerCase()
    const list = byText.get(folded)
    if (list) {
      if (!list.some((k) => k.documentId === key.documentId)) list.push(key)
    } else byText.set(folded, [key])
  }
  const byFold = new Map<string, CalloutKey[]>()
  for (const [text, list] of byText) {
    const folded = foldSheetNumber(text)
    byFold.set(folded, [...(byFold.get(folded) ?? []), ...list])
  }
  const words = new Map<string, string[]>()
  for (const text of byText.keys()) {
    if (BARE_LABEL.test(text)) continue
    const folded = wordFold(text)
    words.set(folded, [...(words.get(folded) ?? []), text])
  }
  const numbers = [...new Set(keys.filter((key) => !key.spec).map((key) => key.sheet))]
  const numbersByFold = new Map<string, string[]>()
  const numbersBySuffix = new Map<string, string[]>()
  for (const number of numbers) {
    const folded = foldSheetNumber(number)
    if (!folded) continue
    numbersByFold.set(folded, [...(numbersByFold.get(folded) ?? []), number])
    for (let k = 1; k < folded.length && /[A-Z]/.test(folded[k - 1]); k++) {
      const suffix = folded.slice(k)
      numbersBySuffix.set(suffix, [...(numbersBySuffix.get(suffix) ?? []), number])
    }
  }
  let folded: string[] | null = null
  return {
    basis,
    keys,
    hasKeys: keys.length > 0,
    specs,
    hasSpecs: specs.size > 0,
    byText,
    byFold,
    numbers,
    numbersByFold,
    numbersBySuffix,
    words,
    views,
    patterns: new Map(),
    nameResolves(sheet, series) {
      folded ??= numbers.map(foldSheetNumber)
      return referenceResolves(folded, sheet, series)
    },
  }
}

const TARGETS_KEPT = 8
const targetsMemo = new Map<string, CalloutTargets>()

/**
 * The targets of `keys` (in order: the first key of a text and document wins), memoised by their
 * basis: a set's register read again gives the same targets until it changes. With `views`, the
 * views of target sheets (by `targetKey`) for `calloutView`; not memoised then.
 */
export function calloutTargets(
  keys: readonly CalloutKey[],
  views?: ReadonlyMap<string, readonly DrawingView[]>,
): CalloutTargets {
  const basis = calloutKeysBasis(keys)
  if (views) return buildTargets(keys, basis, views)
  const held = targetsMemo.get(basis)
  if (held) {
    targetsMemo.delete(basis)
    targetsMemo.set(basis, held)
    return held
  }
  const built = buildTargets(keys, basis, new Map())
  targetsMemo.set(basis, built)
  for (const old of [...targetsMemo.keys()].slice(0, Math.max(0, targetsMemo.size - TARGETS_KEPT)))
    targetsMemo.delete(old)
  return built
}

/** Keys by what the questions of `CalloutTargets` ask (`documentCalloutTargets`), in their order. */
interface KeysByQuestion {
  /** By `foldSheetNumber` of the sheet and of its lower-case text; spec keys never. */
  byFold: Map<string, CalloutKey[]>
  /** By the folded number with leading letters left out; spec keys never. */
  bySuffix: Map<string, CalloutKey[]>
  /** The spec keys by their section. */
  bySection: Map<string, CalloutKey[]>
  /** The drawing keys with their folded numbers. */
  drawings: { key: CalloutKey; number: string }[]
}

function keysByQuestion(keys: readonly CalloutKey[]): KeysByQuestion {
  const byFold = new Map<string, CalloutKey[]>()
  const bySuffix = new Map<string, CalloutKey[]>()
  const bySection = new Map<string, CalloutKey[]>()
  const drawings: KeysByQuestion['drawings'] = []
  const add = (map: Map<string, CalloutKey[]>, at: string, key: CalloutKey) => {
    const list = map.get(at)
    if (list) list.push(key)
    else map.set(at, [key])
  }
  for (const key of keys) {
    if (key.spec) {
      add(bySection, specSectionKey(key.sheet), key)
      continue
    }
    const number = foldSheetNumber(key.sheet)
    const lower = foldSheetNumber(key.sheet.toLocaleLowerCase())
    drawings.push({ key, number })
    add(byFold, number, key)
    if (lower !== number) add(byFold, lower, key)
    for (let k = 1; k < number.length && /[A-Z]/.test(number[k - 1]); k++)
      add(bySuffix, number.slice(k), key)
  }
  return { byFold, bySuffix, bySection, drawings }
}

const NO_VIEWS: ReadonlyMap<string, readonly DrawingView[]> = new Map()
const NO_TARGETS = buildTargets([], '', NO_VIEWS)
/** The register's keys by question: one per list of keys, whichever document asks. */
const sharedKeys = new WeakMap<readonly CalloutKey[], KeysByQuestion>()

/**
 * `calloutTargets([...own, ...set.keys()])` without going over the set's keys for each document:
 * each question takes the keys that can answer it, from `own` and the register's table shared by
 * every document (those left out skipped, in the same order), and `buildTargets` answers it over
 * them, so a question has the same answer. Answers are kept, per document.
 */
function targetsBesides(
  own: readonly CalloutKey[],
  set: CalloutKeysBesides,
  basis: string,
): CalloutTargets {
  let shared = sharedKeys.get(set.all)
  if (!shared) {
    shared = keysByQuestion(set.all)
    sharedKeys.set(set.all, shared)
  }
  const { byFold, bySuffix, bySection, drawings } = shared
  const mine = keysByQuestion(own)
  const kept = (key: CalloutKey) => key.sheetId === undefined || !set.leaveOut.has(key.sheetId)
  const answers = new Map<string, CalloutTargets>()
  const answer = (
    question: string,
    at: string,
    ownKeys: readonly CalloutKey[] | undefined,
    setKeys: readonly CalloutKey[] | undefined,
  ) => {
    const id = `${question}\u0000${at}`
    let held = answers.get(id)
    if (!held) {
      const keys = [...(ownKeys ?? []), ...(setKeys ?? []).filter(kept)]
      held = keys.length ? buildTargets(keys, '', NO_VIEWS) : NO_TARGETS
      answers.set(id, held)
    }
    return held
  }
  const onFold = (fold: string) => answer('fold', fold, mine.byFold.get(fold), byFold.get(fold))
  const onSuffix = (suffix: string) =>
    answer('suffix', suffix, mine.bySuffix.get(suffix), bySuffix.get(suffix))
  let keys: readonly CalloutKey[] | null = null
  const allKeys = () => {
    keys ??= [...own, ...set.keys()]
    return keys
  }
  let numbers: readonly string[] | null = null
  const allNumbers = () => {
    numbers ??= [
      ...new Set(
        allKeys()
          .filter((key) => !key.spec)
          .map((key) => key.sheet),
      ),
    ]
    return numbers
  }
  const numbersByFold = { get: (fold: string) => onFold(fold).numbersByFold.get(fold) }
  const numbersBySuffix = { get: (suffix: string) => onSuffix(suffix).numbersBySuffix.get(suffix) }
  return {
    basis,
    get keys() {
      return allKeys()
    },
    hasKeys: own.length > 0 || set.all.some(kept),
    specs: {
      get: (section) =>
        answer('section', section, mine.bySection.get(section), bySection.get(section)).specs.get(
          section,
        ),
    },
    hasSpecs: mine.bySection.size > 0 || [...bySection.values()].some((list) => list.some(kept)),
    byText: { get: (text) => onFold(foldSheetNumber(text)).byText.get(text) },
    byFold: { get: (fold) => onFold(fold).byFold.get(fold) },
    get numbers() {
      return allNumbers()
    },
    numbersByFold,
    numbersBySuffix,
    words: { get: (word) => onFold(foldSheetNumber(word)).words.get(word) },
    views: NO_VIEWS,
    patterns: new Map(),
    nameResolves(sheet, series) {
      if (series)
        return (
          mine.drawings.some(({ number }) => number.startsWith(series)) ||
          drawings.some(({ key, number }) => number.startsWith(series) && kept(key))
        )
      const wanted = foldSheetNumber(sheet)
      // No text: every number of letters alone would do, which the tables do not hold.
      if (!wanted) return referenceResolves(allNumbers().map(foldSheetNumber), sheet, series)
      return !!(numbersByFold.get(wanted)?.length || numbersBySuffix.get(wanted)?.length)
    },
  }
}

const besidesTargets = new WeakMap<CalloutKeysBesides, { own: string; targets: CalloutTargets }>()

/**
 * The targets of a document's callouts: `documentTargetKeys(index, labels, set)` read by
 * `calloutTargets`. With the register's keys described (`CalloutKeysBesides`), as many a project's
 * sheets read one after another, each costs what its callouts ask, not the whole register: the
 * same answers, kept per document until its own keys change.
 */
export function documentCalloutTargets(
  index: SheetIndex | null,
  labels: readonly string[],
  set: SetCalloutKeys,
): CalloutTargets {
  if (!('leaveOut' in set)) return calloutTargets(documentTargetKeys(index, labels, set))
  const own = documentTargetKeys(index, labels)
  const ownBasis = calloutKeysBasis(own)
  const held = besidesTargets.get(set)
  if (held?.own === ownBasis) return held.targets
  const targets = targetsBesides(own, set, `${ownBasis}|${set.all.length}`)
  besidesTargets.set(set, { own: ownBasis, targets })
  return targets
}

/**
 * The keys a document's callouts are resolved against (LK3, LK4): its own read sheet numbers, the
 * labels of its pages whose number was not read (`labels` in page order, digits alone left out),
 * then `setKeys` (the other PDF members of its set, `setCalloutKeys`).
 */
export function documentTargetKeys(
  index: SheetIndex | null,
  labels: readonly string[],
  setKeys: readonly CalloutKey[] = [],
): CalloutKey[] {
  return [
    ...(index?.sheets ?? []).flatMap((sheet) =>
      sheet.sheetNumber?.text.trim() ? [{ sheet: sheet.sheetNumber.text.trim() }] : [],
    ),
    ...documentCalloutKeys(index, labels),
    ...setKeys,
  ]
}

/**
 * The numbers of `targets` that `sheet` names (`matchSheetNumbers` over them, in order): the same
 * number (case, spaces, dots and dashes aside), else those ending with it after letters only.
 */
export function sheetsNamed(targets: CalloutTargets, sheet: string): readonly string[] {
  const wanted = foldSheetNumber(sheet)
  if (!wanted) return []
  const exact = targets.numbersByFold.get(wanted)
  if (exact?.length) return exact
  return targets.numbersBySuffix.get(wanted) ?? []
}

/** Where each of `sheets` (as written) resolves: every key it names, once per document. */
function targetsOf(targets: CalloutTargets, sheets: readonly string[]): CalloutTarget[] {
  const out: CalloutTarget[] = []
  for (const sheet of sheets)
    for (const found of targets.byText.get(sheet.toLocaleLowerCase()) ??
      targets.byFold.get(foldSheetNumber(sheet)) ??
      [])
      if (!out.some((t) => t.documentId === found.documentId && t.sheet === found.sheet))
        out.push({ ...found })
  return out
}

/** The view numbered `detail` among `views` (case, spaces, dots and dashes aside), or null. */
export function viewWithDetail(views: readonly DrawingView[], detail: string): DrawingView | null {
  const wanted = foldSheetNumber(detail)
  return (
    views.find((view) => view.number !== null && foldSheetNumber(view.number) === wanted) ?? null
  )
}

/** The view a callout's `detail` names on `target` (LK8), when its views were given; else null. */
export function calloutView(
  targets: CalloutTargets,
  target: CalloutTarget,
  detail: string | null,
): DrawingView | null {
  const views = detail ? targets.views.get(targetKey(target)) : undefined
  return views ? viewWithDetail(views, detail!) : null
}

/** The words pattern over `texts` (the keys a line names), as the callouts pass built it. */
function wordsPattern(targets: CalloutTargets, texts: readonly string[]): RegExp {
  const id = texts.join('\u0000')
  let pattern = targets.patterns.get(id)
  if (!pattern) {
    // Longest first, so `A-1011` is tried before `A-101`; a space may part letters from digits.
    const key = `(${[...texts]
      .sort((a, b) => b.length - a.length || a.localeCompare(b))
      .map((text) => escapeRegExp(text).replace(/(?<=\p{L})(?=\d)/gu, ' ?'))
      .join('|')})`
    const separator = '\\s*/\\s*'
    // Groups: 1, 2 detail/sheet; 3, 4 sheet/detail; 5 sheet. Callouts first: they win at a position.
    pattern = new RegExp(
      `${BEFORE}(?:${CALLOUT_DETAIL}${separator}${key}|${key}${separator}${CALLOUT_DETAIL}|${key})${AFTER}`,
      'giu',
    )
    if (targets.patterns.size > 512) targets.patterns.clear()
    targets.patterns.set(id, pattern)
  }
  pattern.lastIndex = 0
  return pattern
}

// ── The resolver ─────────────────────────────────────────────────────────────────────────────

const outside = (box: PdfBox, excluded: PdfBox | null) =>
  !excluded ||
  box.maxX < excluded.minX ||
  box.minX > excluded.maxX ||
  box.maxY < excluded.minY ||
  box.minY > excluded.maxY

/** Where a reference lies in a line's text, with its detail. */
interface LineReference {
  start: number
  end: number
  detail: string | null
  sheet: string
  targets: CalloutTarget[]
  /** A spec section number. */
  spec?: true
}

/**
 * The spec sections `candidate` names: the register's sections with its number, else, for a level
 * two number ("092116.13") the register lacks, the section it is part of ("092116").
 */
export function specTargetsOf(targets: CalloutTargets, candidate: SpecCandidate): CalloutTarget[] {
  const exact = targets.specs.get(candidate.section)
  const parent = parentSection(candidate.section)
  const found = exact?.length ? exact : parent ? (targets.specs.get(parent) ?? []) : []
  return found.map((key) => ({ ...key }))
}

const resolved = new WeakMap<
  CalloutCandidates,
  { targets: CalloutTargets; titleBlock: string; callouts: IndexedCallout[] }
>()

/**
 * The callouts of a page's `candidates` against `targets`, outside `titleBlockMm` (the page's
 * title block): per line the reference it is read as whole (its sheet matched loosely, "2.09" names
 * S2.09 and A2.09), and every whole word naming a key exactly, alone or as `detail/sheet` or
 * `sheet/detail` (Q1); a sheet number alone with a detail stacked over or under it is one callout
 * (a bubble). A candidate naming no target is no callout (it stays in the entry, read again when
 * the targets change). Memoised per entry and targets.
 */
export function resolveCallouts(
  candidates: CalloutCandidates,
  targets: CalloutTargets,
  titleBlockMm: PdfBox | null = null,
): IndexedCallout[] {
  const titleBlock = boxText(titleBlockMm)
  const held = resolved.get(candidates)
  if (held && held.targets === targets && held.titleBlock === titleBlock) return held.callouts
  const callouts = resolveLines(candidates, targets, titleBlockMm)
  resolved.set(candidates, { targets, titleBlock, callouts })
  return callouts
}

function resolveLines(
  { sourceIndex, lines }: CalloutCandidates,
  targets: CalloutTargets,
  titleBlockMm: PdfBox | null,
): IndexedCallout[] {
  const callouts: IndexedCallout[] = []
  if (!targets.hasKeys) return callouts
  for (const item of lines) {
    if (!outside(item.boxMm, titleBlockMm)) continue
    // The keys the line's words are.
    const named = new Set<string>()
    for (const word of item.words)
      for (const text of targets.words.get(wordFold(word)) ?? [])
        if (wordIsKey(word, text)) named.add(text)
    const referenceTargets = item.reference
      ? targetsOf(targets, sheetsNamed(targets, item.reference.sheet))
      : []
    // The section numbers naming a spec section of the register.
    const specs = targets.hasSpecs
      ? (item.specs ?? []).flatMap((candidate) => {
          const found = specTargetsOf(targets, candidate)
          return found.length ? [{ candidate, found }] : []
        })
      : []
    if (!named.size && !referenceTargets.length && !specs.length) continue
    const text = item.text ?? item.line
    const found: LineReference[] = []
    // The line as one reference.
    if (item.reference && referenceTargets.length) {
      const { start, end, detail, sheet } = item.reference
      found.push({ start, end, detail, sheet, targets: referenceTargets })
    }
    // Every word naming a key exactly (Q1).
    if (named.size)
      for (const hit of item.line.matchAll(wordsPattern(targets, [...named]))) {
        const start = hit.index
        const end = start + hit[0].length
        if (found.some((other) => other.start < end && start < other.end)) continue
        const sheet = hit[2] ?? hit[3] ?? hit[5]
        const detail = hit[2] !== undefined ? hit[1] : hit[3] !== undefined ? hit[4] : null
        if (!sheet) continue
        found.push({ start, end, detail, sheet, targets: targetsOf(targets, [sheet]) })
      }
    // Spec section numbers, where no drawing reference is.
    for (const { candidate, found: named } of specs) {
      const { start, end } = candidate
      if (found.some((other) => other.start < end && start < other.end)) continue
      found.push({
        start,
        end,
        detail: null,
        sheet: item.line.slice(start, end),
        targets: named,
        spec: true,
      })
    }
    found.sort((a, b) => a.start - b.start)
    // A bubble: a sheet number alone with the detail number stacked over or under it ("3" over
    // "A-501"); the callout takes the detail and its hotspot covers both lines.
    const bubble =
      found.length === 1 && found[0].detail === null && !found[0].spec ? item.bubble : undefined
    if (bubble) {
      const only = found[0]
      const box = unionBox([item.boxMm, bubble.boxMm])!
      callouts.push({
        id: entryId('callout', sourceIndex, `${boxText(item.boxMm)}|${text}`),
        text,
        detail: bubble.detail,
        sheet: only.sheet,
        boxMm: item.boxMm,
        reference: `${bubble.text}/${item.line.slice(only.start, only.end)}`,
        hotspot: {
          center: { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 },
          widthMm: box.maxX - box.minX,
          heightMm: box.maxY - box.minY,
          rotationDeg: 0,
        },
        targets: only.targets,
      })
      continue
    }
    // Drawing references count in order (the first of a line keeps the id it had before); a spec
    // reference's id names its place, so a new spec reference moves no drawing callout's id.
    let n = 0
    for (const reference of found) {
      const hotspot: TextSpanBox = textSpanBox(item.runs, item, reference.start, reference.end) ?? {
        center: {
          x: (item.boxMm.minX + item.boxMm.maxX) / 2,
          y: (item.boxMm.minY + item.boxMm.maxY) / 2,
        },
        widthMm: item.boxMm.maxX - item.boxMm.minX,
        heightMm: item.boxMm.maxY - item.boxMm.minY,
        rotationDeg: 0,
      }
      callouts.push({
        // The first of a line keeps the id it had before (one callout per line).
        id: entryId(
          'callout',
          sourceIndex,
          reference.spec
            ? `${boxText(item.boxMm)}|${text}|spec:${reference.start}`
            : `${boxText(item.boxMm)}|${text}${n++ ? `|${reference.start}` : ''}`,
        ),
        text,
        detail: reference.detail,
        sheet: reference.sheet,
        boxMm: item.boxMm,
        reference: item.line.slice(reference.start, reference.end),
        hotspot,
        targets: reference.targets,
      })
    }
  }
  return callouts
}

// ── References naming no sheet (RY20) ────────────────────────────────────────────────────────

/**
 * A reference of a page naming no sheet of its targets (RY20): "SEE S300", "3/S501", "REFER TO S300
 * SHEET SERIES". `series`: the line names a series ("S300 SERIES"), folded to its prefix ("S3"):
 * missing only when no sheet starts with it.
 */
export interface UnresolvedReference {
  id: string
  /** The line as read. */
  text: string
  /** The sheet number as written. */
  sheet: string
  series: string | null
  boxMm: PdfBox
}

/** A line that refers to another sheet: SEE, SHEET, SHT, DWG, REFER, REF, SERIES. */
const REFERRING = /\b(?:SEE|SHEETS?|SHTS?|DWGS?|REFER|REF|SERIES)\b/i
/**
 * A word written like a sheet number of a reference: one to three letters and two digits or more,
 * or a digit with a dotted part ("S2.09"); not a mark ("C1"), a member ("W16X36") or a level
 * ("L3").
 */
const SHEET_WORD = /^[a-z]{1,3}[-. ]?(?:\d{2,}[a-z]?|\d+(?:[.-]\d+)+[a-z]?)(?:[.-]\d+)*$/i

/** A series' prefix: the number folded, its trailing zeros left out ("S300" → "S3"). */
export const seriesPrefix = (sheet: string) => foldSheetNumber(sheet).replace(/0+$/, '')

/**
 * Whether a sheet number `sheet` names one of `numbers` (folded, `foldSheetNumber`): the same, or
 * one ending with it after letters only (as `sheetsNamed`); a series, any starting with its prefix.
 */
export function referenceResolves(
  numbers: readonly string[],
  sheet: string,
  series: string | null,
): boolean {
  if (series) return numbers.some((number) => number.startsWith(series))
  const wanted = foldSheetNumber(sheet)
  return numbers.some(
    (number) =>
      number === wanted ||
      (number.endsWith(wanted) && /^[A-Z]+$/.test(number.slice(0, number.length - wanted.length))),
  )
}

const unresolvedKept = new WeakMap<
  CalloutCandidates,
  { targets: CalloutTargets; titleBlock: string; references: UnresolvedReference[] }
>()

/**
 * The references of a page's `candidates` naming no target (RY20), outside `titleBlockMm`: a line
 * read whole as a detail and a sheet ("3/S501") whose sheet names none, and in a line that refers
 * (`REFERRING`) each word written like a sheet number (`SHEET_WORD`) naming none. A series ("S300
 * SHEET SERIES") counts as named when any target starts with its prefix. Memoised per entry and
 * targets; nothing without targets.
 */
export function unresolvedReferences(
  candidates: CalloutCandidates,
  targets: CalloutTargets,
  titleBlockMm: PdfBox | null = null,
): UnresolvedReference[] {
  const titleBlock = boxText(titleBlockMm)
  const held = unresolvedKept.get(candidates)
  if (held && held.targets === targets && held.titleBlock === titleBlock) return held.references
  const out: UnresolvedReference[] = []
  if (targets.hasKeys) {
    for (const item of candidates.lines) {
      if (!outside(item.boxMm, titleBlockMm)) continue
      const text = item.text ?? item.line
      const series = /\bSERIES\b/i.test(text)
      const seen = new Set<string>()
      const add = (sheet: string) => {
        const prefix = series ? seriesPrefix(sheet) : null
        const key = prefix ?? foldSheetNumber(sheet)
        if (seen.has(key) || targets.nameResolves(sheet, prefix)) return
        seen.add(key)
        out.push({
          id: entryId('reference', candidates.sourceIndex, `${boxText(item.boxMm)}|${text}|${key}`),
          text,
          sheet: sheet.toUpperCase(),
          series: prefix,
          boxMm: item.boxMm,
        })
      }
      const slashed = item.reference?.detail && /[/]|\bON\b/i.test(text)
      if (
        item.reference &&
        SHEET_WORD.test(item.reference.sheet) &&
        (slashed || REFERRING.test(text))
      )
        add(item.reference.sheet)
      if (!REFERRING.test(text)) continue
      for (const word of item.words) {
        if (!SHEET_WORD.test(word)) continue
        // A word inside a longer one taken already ("S3" of "S3.01") is the same reference.
        if (
          item.words.some(
            (other) => other !== word && other.includes(word) && SHEET_WORD.test(other),
          )
        )
          continue
        add(word)
      }
    }
  }
  unresolvedKept.set(candidates, { targets, titleBlock, references: out })
  return out
}

/**
 * The page's callouts read and resolved at once (the callouts pass as it was before the split, for
 * tests and scripts): against `index`'s sheet numbers and `keys` (page labels, the set's sheets).
 */
export function readCallouts(
  runs: readonly PdfTextRun[],
  sourceIndex: number,
  index: SheetIndex,
  titleBlockMm: PdfBox | null,
  keys: readonly CalloutKey[] = [],
): IndexedCallout[] {
  return resolveCallouts(
    readCalloutCandidates(runs, sourceIndex),
    calloutTargets(documentTargetKeys(index, [], keys)),
    titleBlockMm,
  )
}

// ── The set's keys as last read ──────────────────────────────────────────────────────────────

const knownSetKeys = new Map<string, SetCalloutKeys>()
/** None (one array, so a reader sees the same keys as the same). */
const NO_KEYS: readonly CalloutKey[] = Object.freeze([])

/**
 * Keeps `keys` as the set's sheets `documentId`'s callouts are resolved against
 * (`setCalloutKeys`, read when a run starts or Batch Link reads), for the readers that cannot read
 * the set themselves: the index view and the findings.
 */
export function rememberSetCalloutKeys(documentId: string, keys: SetCalloutKeys): void {
  const any =
    'leaveOut' in keys
      ? keys.all.some((key) => key.sheetId === undefined || !keys.leaveOut.has(key.sheetId))
      : keys.length > 0
  if (any) knownSetKeys.set(documentId, keys)
  else knownSetKeys.delete(documentId)
}

/** The set's keys of `documentId` as remembered: the same object until they change. */
export const knownSetCalloutSource = (documentId: string): SetCalloutKeys =>
  knownSetKeys.get(documentId) ?? NO_KEYS

/** The set's keys of `documentId` as last read (`rememberSetCalloutKeys`), else none. */
export function knownSetCalloutKeys(documentId: string): readonly CalloutKey[] {
  const keys = knownSetCalloutSource(documentId)
  return 'leaveOut' in keys ? keys.keys() : keys
}
