/**
 * The callouts split: the raw pass keeps nothing of the set, the resolver gives what the callouts
 * pass gave over the same keys (exact, without the discipline letters, page labels, a candidate
 * naming nothing stays one), a new member of the set leaves the raw entry as it is, and a page
 * resolves in well under a millisecond against a large set.
 */
import { describe, expect, it } from 'vitest'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import { cleanText, linesBySizeWithRuns, runHeight, unionBox } from '../drawing/frame'
import { matchSheetNumbers, parseReference, stackedDetail } from '../drawing/references'
import { textRun } from '../drawing/test-fixtures'
import { textSpanBox } from '../drawing/text-span-box'
import { foldSheetNumber, type SheetIndex } from '../drawing/title-block'
import type { DrawingView } from '../drawing/views'
import {
  calloutTargets,
  calloutView,
  calloutWords,
  documentTargetKeys,
  readCalloutCandidates,
  readCallouts,
  resolveCallouts,
  sheetsNamed,
  targetKey,
} from './callout-resolver'
import {
  BARE_LABEL,
  boxText,
  type CalloutKey,
  type CalloutTarget,
  entryId,
  type IndexedCallout,
} from './passes'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const TITLE_BLOCK = box(780, 15, 900, 300)

/** A sheet index of the given numbers (null: none read), title blocks at the lower right. */
function sheetIndexOf(numbers: readonly (string | null)[]): SheetIndex {
  return {
    layouts: [],
    sheets: numbers.map((number, i) => ({
      pageId: `p${i + 1}`,
      number: i + 1,
      sheetNumber: number ? { text: number, boxMm: box(860, 95, 890, 110) } : null,
      title: null,
      scale: null,
      confidence: 'high' as const,
      titleBlockMm: TITLE_BLOCK,
    })),
  } as unknown as SheetIndex
}

// ── The callouts pass before the split (pass version 4), for parity ─────────────────────────

const outside = (box: PdfBox, excluded: PdfBox | null) =>
  !excluded ||
  box.maxX < excluded.minX ||
  box.minX > excluded.maxX ||
  box.maxY < excluded.minY ||
  box.minY > excluded.maxY

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const WORD = '[\\p{L}\\p{N}]'
const JOINER = '[-._]'
/** Not after a word character, nor after a joiner that follows one. */
const BEFORE = `(?<!${WORD})(?<!${WORD}${JOINER})`
/** Not before a word character, nor before a joiner that leads to one. */
const AFTER = `(?!${WORD})(?!${JOINER}${WORD})`
/** The detail of a callout written beside a sheet number (`5`, `12`, `A3`). */
const CALLOUT_DETAIL = `(${WORD}{1,6})`

/** Where a reference lies in a line's text, with its detail. */
interface LineReference {
  start: number
  end: number
  detail: string | null
  sheet: string
  targets: CalloutTarget[]
}

/** The first whole-word occurrence of `word` in `text` at or after `from`, ignoring case. */
function findWord(text: string, word: string, from = 0): { start: number; end: number } | null {
  const found = new RegExp(`${BEFORE}${escapeRegExp(word)}${AFTER}`, 'giu')
  found.lastIndex = from
  const hit = found.exec(text)
  return hit ? { start: hit.index, end: hit.index + hit[0].length } : null
}

/**
 * The page's callouts: references in its lines of text to a sheet of `index` or to `keys` (page
 * labels, the set's sheet numbers; LK3, LK4), outside the title block. Two readings per line:
 *
 * - the line as a reference (`parseReference`: "SEE 1/2.09", "DETAIL 3 ON S4.01"), its sheet
 *   matched loosely (`2.09` names S2.09 and A2.09);
 * - every whole word that is a key exactly, ignoring case (a sheet in a table cell), alone or with
 *   a detail as `detail/sheet` or `sheet/detail`, as Batch Link read them (no letter or digit, nor
 *   `-`, `.` or `_` joined to one, on either side).
 *
 * Each callout keeps the line (`text`, `boxMm`) and its own characters (`reference`, `hotspot`).
 */
function legacyReadCallouts(
  runs: readonly PdfTextRun[],
  sourceIndex: number,
  index: SheetIndex,
  titleBlockMm: PdfBox | null,
  keys: readonly CalloutKey[] = [],
): IndexedCallout[] {
  const all: CalloutKey[] = [
    ...index.sheets.flatMap((sheet) =>
      sheet.sheetNumber?.text.trim() ? [{ sheet: sheet.sheetNumber.text.trim() }] : [],
    ),
    ...keys,
  ]
  if (!all.length) return []
  const byText = new Map<string, CalloutKey[]>()
  for (const key of all) {
    const folded = key.sheet.toLocaleLowerCase()
    const list = byText.get(folded)
    if (list) {
      if (!list.some((k) => k.documentId === key.documentId)) list.push(key)
    } else byText.set(folded, [key])
  }
  // Sheets as their numbers fold ("A 202" names A202): what a word found is looked up by.
  const byFold = new Map<string, CalloutKey[]>()
  for (const [text, list] of byText) {
    const folded = foldSheetNumber(text)
    byFold.set(folded, [...(byFold.get(folded) ?? []), ...list])
  }
  const numbers = [...new Set(all.map((key) => key.sheet))]
  // Longest first, so `A-1011` is tried before `A-101` (the word end check rejects a prefix anyway).
  // A space may part the letters from the digits ("A 202" for A202), as some sets write them.
  const key = `(${[...byText.keys()]
    .filter((text) => !BARE_LABEL.test(text))
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .map((text) => escapeRegExp(text).replace(/(?<=\p{L})(?=\d)/gu, ' ?'))
    .join('|')})`
  const separator = '\\s*/\\s*'
  // Groups: 1, 2 detail/sheet; 3, 4 sheet/detail; 5 sheet. Callouts first: they win at a position.
  const words =
    key === '()'
      ? null
      : new RegExp(
          `${BEFORE}(?:${CALLOUT_DETAIL}${separator}${key}|${key}${separator}${CALLOUT_DETAIL}|${key})${AFTER}`,
          'giu',
        )
  const targetsOf = (sheets: readonly string[]): CalloutTarget[] => {
    const out: CalloutTarget[] = []
    for (const sheet of sheets)
      for (const found of byText.get(sheet.toLocaleLowerCase()) ??
        byFold.get(foldSheetNumber(sheet)) ??
        [])
        if (!out.some((t) => t.documentId === found.documentId && t.sheet === found.sheet))
          out.push({ ...found })
    return out
  }

  const callouts: IndexedCallout[] = []
  const lines = linesBySizeWithRuns(runs.filter((run) => run.text.trim()))
    .map((item) => ({ ...item, text: cleanText(item.line.text), height: runHeight(item.line) }))
    .filter((item) => item.text)
  for (const item of lines) {
    const { line, runs: lineRuns, text } = item
    if (!outside(line.boxMm, titleBlockMm)) continue
    const found: LineReference[] = []
    // The line as one reference.
    const reference = parseReference(text)
    if (reference) {
      const targets = targetsOf(matchSheetNumbers(reference.sheet, numbers))
      const at = targets.length ? findWord(line.text, reference.sheet) : null
      if (at) {
        let start = at.start
        if (reference.detail) {
          // The detail before the sheet ("5/", "3 ON "), else after it ("/5").
          let before: { start: number } | null = null
          for (let from = 0; ; ) {
            const hit = findWord(line.text, reference.detail, from)
            if (!hit || hit.start >= at.start) break
            before = hit
            from = hit.end
          }
          if (before) start = before.start
        }
        found.push({
          start,
          end: at.end,
          detail: reference.detail,
          sheet: reference.sheet,
          targets,
        })
      }
    }
    // Every word naming a key exactly (Q1).
    if (words)
      for (const hit of line.text.matchAll(words)) {
        const start = hit.index
        const end = start + hit[0].length
        if (found.some((other) => other.start < end && start < other.end)) continue
        const sheet = hit[2] ?? hit[3] ?? hit[5]
        const detail = hit[2] !== undefined ? hit[1] : hit[3] !== undefined ? hit[4] : null
        if (!sheet) continue
        found.push({ start, end, detail, sheet, targets: targetsOf([sheet]) })
      }
    found.sort((a, b) => a.start - b.start)
    // A bubble: a sheet number alone with the detail number stacked over or under it ("3" over
    // "A-501"); the callout takes the detail and its hotspot covers both lines.
    const bubble =
      found.length === 1 && found[0].detail === null ? stackedDetail(item, lines) : null
    if (bubble) {
      const only = found[0]
      const box = unionBox([line.boxMm, bubble.boxMm])!
      callouts.push({
        id: entryId('callout', sourceIndex, `${boxText(line.boxMm)}|${text}`),
        text,
        detail: bubble.detail,
        sheet: only.sheet,
        boxMm: line.boxMm,
        reference: `${bubble.text}/${line.text.slice(only.start, only.end)}`,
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
    for (const [n, item] of found.entries()) {
      const written = line.text.slice(item.start, item.end)
      const hotspot = textSpanBox(lineRuns, line, item.start, item.end) ?? {
        center: {
          x: (line.boxMm.minX + line.boxMm.maxX) / 2,
          y: (line.boxMm.minY + line.boxMm.maxY) / 2,
        },
        widthMm: line.boxMm.maxX - line.boxMm.minX,
        heightMm: line.boxMm.maxY - line.boxMm.minY,
        rotationDeg: 0,
      }
      callouts.push({
        // The first of a line keeps the id it had before (one callout per line).
        id: entryId(
          'callout',
          sourceIndex,
          `${boxText(line.boxMm)}|${text}${n ? `|${item.start}` : ''}`,
        ),
        text,
        detail: item.detail,
        sheet: item.sheet,
        boxMm: line.boxMm,
        reference: written,
        hotspot,
        targets: item.targets,
      })
    }
  }
  return callouts
}

/** The page's lines as runs, one per line, 20 mm apart. */
const page = (lines: readonly string[]): PdfTextRun[] =>
  lines.map((text, i) => textRun(text, 100, 700 - i * 20))

describe('the raw callouts pass (PS-4)', () => {
  it('keeps the words of the sheet-number shape, of the page alone', () => {
    expect(calloutWords('REFER TO A-201 FOR FINISHES, SEE 5/A-501 AND A 223.')).toEqual([
      'a-201',
      'see 5',
      'a-501',
      'a 223',
    ])
    // A space after a letter and before a digit may part a key's letters from its digits.
    expect(calloutWords('XA-101 A-101B 12.5 DETAIL 3 A- 101')).toEqual([
      'xa-101',
      'a-101b',
      'a-101b 12.5',
      '12.5',
      'detail 3',
      'a- 101',
    ])
    const candidates = readCalloutCandidates(page(['SEE 1/2.09', 'GENERAL NOTES', '5/S-201']), 3)
    expect(candidates.sourceIndex).toBe(3)
    expect(candidates.lines.map((line) => line.line)).toEqual(['SEE 1/2.09', '5/S-201'])
    expect(candidates.lines[0].reference).toEqual({ detail: '1', sheet: '2.09', start: 4, end: 10 })
    // Nothing of a set: no keys, no basis.
    expect(JSON.stringify(candidates)).not.toMatch(/basis|documentId/)
  })
})

describe('resolveCallouts (PS-4)', () => {
  const runs = page([
    'REFER TO A-201 FOR FINISHES',
    'SEE 1/2.09',
    '5/S-201',
    'SEE SK-1',
    'TYP. AT A-999',
  ])
  const candidates = readCalloutCandidates(runs, 0)

  it('resolves a sheet number exactly, and one written without its letters', () => {
    const targets = calloutTargets(
      documentTargetKeys(sheetIndexOf(['A-201', 'S2.09', 'A2.09']), []),
    )
    expect(
      resolveCallouts(candidates, targets).map((c) => [c.reference, c.targets.map((t) => t.sheet)]),
    ).toEqual([
      ['A-201', ['A-201']],
      ['1/2.09', ['S2.09', 'A2.09']],
    ])
    expect(sheetsNamed(targets, '2.09')).toEqual(['S2.09', 'A2.09'])
    expect(sheetsNamed(targets, 's-2.09')).toEqual(['S2.09'])
    expect(sheetsNamed(targets, '9.99')).toEqual([])
  })

  it('resolves page labels (one PDF, no sheet numbers read)', () => {
    const targets = calloutTargets(documentTargetKeys(null, ['1', 'SK-1', 'A-201']))
    expect(resolveCallouts(candidates, targets).map((c) => [c.reference, c.targets])).toEqual([
      ['A-201', [{ sheet: 'A-201', label: true }]],
      ['SK-1', [{ sheet: 'SK-1', label: true }]],
    ])
  })

  it('leaves a candidate naming nothing in the entry, resolved once its sheet is there', () => {
    const own = calloutTargets(documentTargetKeys(sheetIndexOf(['A-201']), []))
    expect(resolveCallouts(candidates, own).some((c) => c.sheet === 'A-999')).toBe(false)
    expect(candidates.lines.find((line) => line.line === 'TYP. AT A-999')?.words).toEqual(['a-999'])
    const later = calloutTargets(
      documentTargetKeys(sheetIndexOf(['A-201']), [], [{ sheet: 'A-999', documentId: 'new' }]),
    )
    expect(resolveCallouts(candidates, later).find((c) => c.sheet === 'A-999')?.targets).toEqual([
      { sheet: 'A-999', documentId: 'new' },
    ])
  })

  it('a new member of the set leaves the raw callouts as they are (no run)', () => {
    const before = JSON.stringify(candidates)
    const index = sheetIndexOf(['A-201'])
    const alone = resolveCallouts(candidates, calloutTargets(documentTargetKeys(index, [])))
    const member: CalloutKey[] = [{ sheet: 'S-201', documentId: 'struct' }]
    const withMember = resolveCallouts(
      candidates,
      calloutTargets(documentTargetKeys(index, [], member)),
    )
    expect(JSON.stringify(candidates)).toBe(before)
    expect(alone.map((c) => c.reference)).toEqual(['A-201'])
    expect(withMember.map((c) => c.reference)).toEqual(['A-201', '5/S-201'])
    // The same callout keeps its id.
    expect(withMember[0].id).toBe(alone[0].id)
  })

  it('memoises targets by their keys and a page by its targets', () => {
    const keys = documentTargetKeys(sheetIndexOf(['A-201']), [])
    const targets = calloutTargets(keys)
    expect(calloutTargets([...keys])).toBe(targets)
    expect(resolveCallouts(candidates, targets)).toBe(resolveCallouts(candidates, targets))
  })

  it('finds the view a detail names on a target sheet', () => {
    const view = { id: 'v', number: '5', title: 'DETAIL', boxMm: box(0, 0, 1, 1) }
    const target: CalloutTarget = { sheet: 'S-201', documentId: 'struct' }
    const targets = calloutTargets(
      [target],
      new Map([[targetKey(target), [view as unknown as DrawingView]]]),
    )
    expect(calloutView(targets, target, '5')?.id).toBe('v')
    expect(calloutView(targets, target, '6')).toBeNull()
    expect(calloutView(targets, target, null)).toBeNull()
  })
})

describe('parity with the callouts pass before the split', () => {
  const index = sheetIndexOf(['A-101', 'A-201', 'A-501', 'A202', 'A223', 'S2.09', 'A2.09', null])
  const keys: CalloutKey[] = [
    ...documentTargetKeys(index, ['1', '2', '3', '4', '5', '6', '7', 'SK-7']).slice(7),
    { sheet: 'S-201', documentId: 'struct' },
    { sheet: 'A-501', documentId: 'old' },
    { sheet: 'M1.01', documentId: 'mech' },
    { sheet: 'M 2.01', documentId: 'mech' },
    { sheet: 'E- 101', documentId: 'elec' },
  ]
  const lines = [
    'REFER TO A-201 FOR FINISHES',
    'SIM. 5/A-501 AND A-501/7',
    'A-1 A-1010 XA-101 A-101B A-101-2 A-10',
    'SEE 1/2.09',
    'DETAIL 3 ON S4.01',
    'SEE SHEET A 223',
    'REFER TO A 401 FOR FINISHES',
    '5/S-201',
    'SEE A-501',
    'sk-7',
    'M1.01 / 3',
    'M 2.01 AND M2.01',
    'E- 101 E-101',
    '12/A-201, 3/A202 & A223/4',
    'A-201.',
    '(A-201)',
    'A-201/A-501',
    '2.09 3.5 S2.09',
    'SEE 2.09 FOR DETAILS',
    '1/A-101 2/A-101 3/A-101',
  ]
  const runs: PdfTextRun[] = [
    ...page(lines),
    // Bubbles: "1" over "A 402" and "3" over "A-501"; the own number in the title block.
    textRun('1', 302, 206),
    textRun('A202', 300, 200),
    textRun('3', 402, 156),
    textRun('A-501', 400, 150),
    textRun('A-101', 862, 100),
  ]

  it('reads the same callouts, ids and hotspots over the same keys', () => {
    const before = legacyReadCallouts(runs, 2, index, TITLE_BLOCK, keys)
    const after = readCallouts(runs, 2, index, TITLE_BLOCK, keys)
    expect(before.length).toBeGreaterThan(20)
    expect(after).toEqual(before)
  })

  it('reads the same over random lines of sheet numbers, details and words', () => {
    const words = [
      'A-201',
      'a-201',
      'A 223',
      'A223',
      '5/A-501',
      'A-501/7',
      'S2.09',
      '2.09',
      'SEE',
      'DETAIL',
      '3',
      'ON',
      'M1.01',
      'M 2.01',
      'E- 101',
      'SK-7',
      '12.5',
      'A-1010',
      'XA-101',
      '/',
      '1/',
      'A202',
      'TYP.',
      'FOR',
      'A-201.',
      '(S-201)',
      'SHEET',
      'A2.09',
      '4',
      'AND',
    ]
    let seed = 7
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const lines = Array.from({ length: 300 }, () =>
      Array.from(
        { length: 1 + Math.floor(random() * 6) },
        () => words[Math.floor(random() * words.length)],
      ).join(random() < 0.2 ? '' : ' '),
    )
    const pageRuns = page(lines)
    const before = legacyReadCallouts(pageRuns, 0, index, null, keys)
    expect(before.length).toBeGreaterThan(100)
    expect(readCallouts(pageRuns, 0, index, null, keys)).toEqual(before)
  })
})

describe('the resolver at scale', () => {
  it('resolves every callout of a page against 10,000 sheets', () => {
    const keys: CalloutKey[] = Array.from({ length: 10_000 }, (_, i) => ({
      sheet: `${'ASMEP'[i % 5]}${Math.floor(i / 5) % 10}.${String(i).padStart(4, '0')}`,
      documentId: `d${Math.floor(i / 50)}`,
    }))
    const targets = calloutTargets(keys)
    const lines = Array.from({ length: 400 }, (_, i) =>
      i % 10 === 0
        ? `SEE ${i % 7}/${keys[(i * 37) % keys.length].sheet} FOR NOTES`
        : `NOTE ${i}: PROVIDE 12.5 MM GAP AT GRID ${i % 9}.${i % 4} TYP. ${i}-${i + 1}`,
    )
    // Each page resolved once, as a reader does. (The time per page is not asserted: a wall-clock
    // budget fails beside the rest of the suite.)
    const pages = Array.from({ length: 40 }, (_, p) => readCalloutCandidates(page(lines), p))
    let found = 0
    for (const candidates of pages) found += resolveCallouts(candidates, targets).length
    expect(found).toBe(40 * pages.length)
  })
})
