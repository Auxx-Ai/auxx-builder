/**
 * New sizes…: many conditions of one family at once, from a pasted list ("B1 24×30, B2 18×36") or
 * rows typed in a small grid. Each size becomes a condition in the family's folder, priced by
 * inheritance (the reconcile step writes the family's values), in a color of its own
 * (`addConditionMutation`'s swatch rule for families); one undo step.
 *
 * A size's sides are what its kind needs: a Linear a band's width and height (Thickness and Height,
 * as Take off beams makes them), a Count a footprint's width and length (one side: a round one of
 * that diameter), an Area its Thickness, a Perimeter its Height.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { parseLength } from '../../units/length'
import { parseSize, sideMm } from '../drawing/schedule'
import type { PdfDocument } from '../model/document'
import type { PdfTakeoffKind } from '../model/takeoff'
import type { MarkupCommandOptions } from './markups'
import type { PdfMeasurementValuesPatch } from './measurement-types'
import { addConditionMutation } from './takeoff'

/** One size: a name and its sides in mm (as many as its kind takes; fewer allowed). */
export interface FamilySize {
  name: string
  sides: number[]
}

/** The sides a size of `kind` takes, by name (the grid's columns). */
export function familySizeSides(kind: PdfTakeoffKind): readonly string[] {
  switch (kind) {
    case 'measure-polylength':
      return ['Width', 'Height']
    case 'measure-count':
      return ['Width', 'Length']
    case 'measure-area':
      return ['Thickness']
    case 'measure-perimeter':
      return ['Height']
  }
}

const tenth = (mm: number) => Math.round(mm * 10) / 10

/** The values a size gives its condition (see the file comment). */
export function familySizeValues(kind: PdfTakeoffKind, sides: readonly number[]) {
  const [a, b] = sides.filter((side) => Number.isFinite(side) && side > 0).map(tenth)
  const values: PdfMeasurementValuesPatch = {}
  switch (kind) {
    case 'measure-polylength':
      if (a === undefined) return values
      return {
        drawAs: 'band',
        justification: 'center',
        thicknessMm: a,
        ...(b !== undefined ? { quantities: { heightMm: b } } : {}),
      } satisfies PdfMeasurementValuesPatch
    case 'measure-count':
      if (a === undefined) return values
      return b === undefined
        ? ({ countShape: 'round', countDiameterMm: a } satisfies PdfMeasurementValuesPatch)
        : ({
            countShape: 'rectangular',
            countWidthMm: a,
            countLengthMm: b,
          } satisfies PdfMeasurementValuesPatch)
    case 'measure-area':
      return a === undefined ? values : { quantities: { depthMm: a } }
    case 'measure-perimeter':
      return a === undefined ? values : { quantities: { heightMm: a } }
  }
}

/**
 * Bare numbers' unit: millimetres with metric display units; null (imperial) reads them as the
 * schedules write them, inches below 100 and millimetres from 100 (`24 x 30`, `600 x 900`).
 */
export type SizeUnit = 'mm' | null

const thousandth = (mm: number) => Math.round(mm * 1000) / 1000

/**
 * One length with a fraction of an inch (`4'-4 1/2"`, `4 1/2"`, `4 1/2`), in mm: its space does not
 * part two sides. Bare numbers need the two tokens: `24 30 1/2` is no length.
 */
function fractionLengthMm(text: string, unit: SizeUnit): number | null {
  if (!/\d\/\d/.test(text)) return null
  if (!/['"′″]|ft|in/.test(text) && text.split(/\s+/).length !== 2) return null
  const length = parseLength(text, unit === 'mm' ? 'mm' : 'in')
  return length.ok ? length.millimeters : null
}

/**
 * A size as written ("24×30", "24 x 30", "24 30", `2'-0"`, `4'-4 1/2"`, "600"), in mm; null when no
 * size.
 */
export function parseSizeText(text: string, unit: SizeUnit): number[] | null {
  const t = text.trim()
  if (!t) return []
  const length = fractionLengthMm(t, unit)
  if (length !== null) return [thousandth(length)]
  const sized = parseSize(t, unit)
  if (sized) return sized.map(thousandth)
  const parts = t.split(/\s+/)
  const sides = parts.map((part) => sideMm(part, unit))
  return sides.every((side): side is number => side !== null) ? sides.map(thousandth) : null
}

/** A length with its marks: `4'-0"`, `1'-10.5"`, `2'`, `18"`, `10 1/2"`. */
const MARKED_SIDE = String.raw`\d+(?:\.\d+)?\s*'(?:\s*-?\s*\d+(?:\.\d+)?(?:\s+\d+\/\d+)?\s*"?)?|\d+(?:\.\d+)?(?:\s+\d+\/\d+)?\s*"`
const ANY_SIDE = String.raw`(?:${MARKED_SIDE}|\d+(?:\.\d+)?)`
/** Not in the middle of a mark (`B14`), a number or a longer size (`6x6x18`). */
const STARTS = String.raw`(?<![\w.'"/×-])(?<![xX×]\s*)`
const ENDS = String.raw`(?![\w'"]|\.\d)`
const TWO_SIDES = new RegExp(
  String.raw`${STARTS}(${ANY_SIDE})\s*[xX×]\s*(${ANY_SIDE})${ENDS}(?!\s*[xX×]\s*\d)`,
  'g',
)
const ONE_SIDE = new RegExp(String.raw`${STARTS}(${MARKED_SIDE})${ENDS}(?!\s*[xX×])`, 'g')

/** What a condition's name says of its size (WB80). */
export interface NameSize {
  /** As written. */
  text: string
  /** In mm, in the order written. */
  sides: number[]
}

/**
 * The size written in a condition's name (WB80): `Beam B14 12×24`, `Beam B41 4'-0"×1'-10.5"`,
 * `18"x48"`. Two sides, a bare number in inches; one side only with its marks (`8" PT Deck`), since
 * a bare number in a name is usually a mark or a level. A name that says two different sizes, or
 * three sides, reads as none: this is a suggestion, and it must not guess.
 */
export function sizeInName(name: string): NameSize | null {
  const text = name.replace(/[′’]/g, "'").replace(/[″”]/g, '"')
  const read = (regex: RegExp) =>
    [...text.matchAll(regex)].flatMap((match) => {
      const sides = match
        .slice(1)
        .map((side) => sideMm(side.trim(), 'in'))
        .map((side) => (side === null ? null : thousandth(side)))
      return sides.every((side): side is number => side !== null) ? [{ text: match[0], sides }] : []
    })
  const found = read(TWO_SIDES)
  const list = found.length ? found : read(ONE_SIDE)
  const [first] = list
  if (!first) return null
  return list.every((size) => size.sides.join() === first.sides.join()) ? first : null
}

/**
 * A pasted list as sizes: one per line, or per comma on a line without tabs ("B1 24×30, B2
 * 18×36"); a line with tabs (cells copied from a spreadsheet) reads name, then sides. Otherwise the
 * name is what comes before the longest size at the end ("Beam B1 24 x 30": "Beam B1"). Entries
 * whose size cannot be read are returned in `errors`.
 */
export function parseSizeList(
  text: string,
  unit: SizeUnit,
): { sizes: FamilySize[]; errors: string[] } {
  const sizes: FamilySize[] = []
  const errors: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (line.includes('\t')) {
      const [name, ...cells] = line.split('\t').map((cell) => cell.trim())
      if (!name && cells.every((cell) => !cell)) continue
      const sides = cells.filter(Boolean).map((cell) => parseSizeText(cell, unit))
      if (!name || sides.some((side) => side === null)) errors.push(line.trim())
      else sizes.push({ name, sides: (sides as number[][]).flat() })
      continue
    }
    for (const entry of line.split(/[,;]/)) {
      const tokens = entry.trim().split(/\s+/).filter(Boolean)
      if (!tokens.length) continue
      let found: FamilySize | null = null
      // The longest size at the end that reads, after a name of at least one word.
      for (let at = 1; at < tokens.length && !found; at++) {
        const sides = parseSizeText(tokens.slice(at).join(' '), unit)
        if (sides?.length) found = { name: tokens.slice(0, at).join(' '), sides }
      }
      if (found) sizes.push(found)
      else if (tokens.length === 1) sizes.push({ name: tokens[0], sides: [] })
      else errors.push(entry.trim())
    }
  }
  return { sizes, errors }
}

/**
 * Adds `sizes` as conditions of `kind` in folder `folderId` (one undo step; names made unique as
 * any new condition's). `onAdded` gets each new condition's id in turn.
 */
export function addFamilySizesMutation(
  folderId: string,
  kind: PdfTakeoffKind,
  sizes: readonly FamilySize[],
  options?: MarkupCommandOptions & { onAdded?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!sizes.length) throw new Error('Give at least one size.')
    for (const size of sizes) {
      const name = size.name.trim()
      if (!name) throw new Error('Every size needs a name.')
      const values = familySizeValues(kind, size.sides)
      addConditionMutation(
        { kind, name, folderId, ...(Object.keys(values).length ? { values } : {}) },
        options,
      )(candidate, base)
    }
  }
}
