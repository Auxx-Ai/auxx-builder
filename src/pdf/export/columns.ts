/**
 * Custom columns on export (PDF-4 plan): the document's `markupsList.customColumns` as the
 * catalog's `/BSIAnnotColumns` (Bluebeam's column dictionaries, with the keys an imported column
 * kept), and each markup's values as `/BSIColumnData` (texts in column order; a formula column
 * writes its computed value). Written whenever the document has custom columns or the source file
 * had them, also for untouched imported markups (a custom value edit does not mark a markup
 * edited), but an untouched annotation whose values are unchanged keeps its own array (formula
 * cells, which Bluebeam computes and formats itself, are not compared).
 */
import { PDFArray, PDFDict, type PDFDocument, PDFName, type PDFObject, PDFString } from 'pdf-lib'
import { isBluebeamFormula } from '../list/custom-columns'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfCustomColumn, PdfCustomColumnKind } from '../model/markups-list'
import { fileSheetQuery } from '../store/file-query'
import { parseImportedExtra, textValue } from './imported'

const N = (name: string) => PDFName.of(name)

/** Bluebeam's `/Subtype` of each column kind. */
const COLUMN_SUBTYPES: Readonly<Record<PdfCustomColumnKind, string>> = Object.freeze({
  text: 'Text',
  number: 'Number',
  choice: 'Choice',
  formula: 'Formula',
  // A rule column exports its values as text.
  rule: 'Text',
})

/**
 * Whether a column exports as a Bluebeam formula (Q6, `isBluebeamFormula`: plain arithmetic); a
 * formula with conditions, functions, unit literals or zone properties exports its values as a
 * Number column.
 */
const exportsAsFormula = (column: PdfCustomColumn, columns: readonly PdfCustomColumn[]) =>
  column.kind === 'formula' && column.expression !== undefined && isBluebeamFormula(column, columns)

/** One column's dictionary: its kept keys, then ours. */
export function customColumnDict(
  doc: PDFDocument,
  column: PdfCustomColumn,
  order: number,
  columns: readonly PdfCustomColumn[] = [column],
): PDFDict {
  const dict = (column.extra ? parseImportedExtra(doc, column.extra) : null) ?? doc.context.obj({})
  const formula = exportsAsFormula(column, columns)
  dict.set(
    N('Subtype'),
    N(column.kind === 'formula' && !formula ? 'Number' : COLUMN_SUBTYPES[column.kind]),
  )
  dict.set(N('Name'), PDFString.of(column.name))
  dict.set(N('DisplayOrder'), doc.context.obj(order))
  if (formula) dict.set(N('Expression'), PDFString.of(column.expression as string))
  else dict.delete(N('Expression'))
  if (column.decimals !== undefined) dict.set(N('Precision'), doc.context.obj(column.decimals))
  if (column.kind === 'choice')
    dict.set(N('Items'), doc.context.obj((column.choices ?? []).map((c) => PDFString.of(c))))
  return dict
}

/** Writes the custom columns of one export. */
export class ColumnsWriter {
  /** Whether `/BSIColumnData` is written (the document or the source has custom columns). */
  readonly managed: boolean
  private readonly columns: readonly PdfCustomColumn[]
  private readonly cells = new Map<string, string[]>()
  /** Per column: a Bluebeam formula, whose cells Bluebeam computes (not compared). */
  private readonly computed: readonly boolean[]

  constructor(
    readonly doc: PDFDocument,
    document: PdfDocument,
    sourceHadColumns: boolean,
  ) {
    this.columns = document.records.markupsList.customColumns
    this.managed = this.columns.length > 0 || sourceHadColumns
    this.computed = this.columns.map((column) => exportsAsFormula(column, this.columns))
    if (this.columns.length)
      for (const entry of fileSheetQuery(document).listEntries())
        this.cells.set(
          entry.markup.id,
          this.columns.map((column) => entry.custom[column.id]?.text ?? ''),
        )
  }

  /** Writes `/BSIAnnotColumns` into the catalog, or removes it when the document has none. */
  writeCatalog(): void {
    if (!this.managed) return
    if (!this.columns.length) {
      this.doc.catalog.delete(N('BSIAnnotColumns'))
      return
    }
    this.doc.catalog.set(
      N('BSIAnnotColumns'),
      this.doc.context.obj(
        this.columns.map((column, i) => customColumnDict(this.doc, column, i, this.columns)),
      ),
    )
  }

  /** The markup's `/BSIColumnData` texts, or null when every cell is blank. */
  cellsOf(markup: PdfMarkup): string[] | null {
    const cells = this.cells.get(markup.id)
    return cells?.some((cell) => cell !== '') ? cells : null
  }

  /** Writes the markup's values into its annotation (an untouched one keeps equal values). */
  write(dict: PDFDict, markup: PdfMarkup, untouched: boolean): void {
    if (!this.managed) return
    const cells = this.cellsOf(markup)
    const current = dict.lookup(N('BSIColumnData'))
    if (untouched && this.equal(current, cells)) return
    if (cells) dict.set(N('BSIColumnData'), this.doc.context.obj(cells.map((c) => PDFString.of(c))))
    else dict.delete(N('BSIColumnData'))
  }

  /** Whether an annotation's array holds `cells` (formula cells not compared). */
  private equal(current: PDFObject | undefined, cells: string[] | null): boolean {
    if (!(current instanceof PDFArray)) return cells === null
    const texts = current.asArray().map((_, i) => textValue(current.lookup(i)) ?? '')
    const want = cells ?? []
    const length = Math.max(texts.length, want.length, this.columns.length)
    for (let i = 0; i < length; i++) {
      if (this.computed[i]) continue
      if ((texts[i] ?? '') !== (want[i] ?? '')) return false
    }
    return true
  }
}

/** Whether the source file's catalog has custom columns. */
export const hasSourceColumns = (doc: PDFDocument): boolean =>
  doc.catalog.lookup(N('BSIAnnotColumns')) instanceof PDFArray
