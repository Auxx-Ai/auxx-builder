/**
 * The document scans of the Markups List (`entries.ts`) behind the file store's
 * `SheetQuery.listEntries` and `SheetQuery.facets`: imported only by the sheet store
 * (`src/pdf/store/**`), the other scan modules and tests (`.dependency-cruiser.cjs`,
 * `document-scans-store-only`); features ask the store's query.
 */
import { LEVELS_FIELD_ID } from '../../project-records/fixed-fields'
import { copiesOf } from '../takeoff/repeat'
import { countItemPieces, countItemPieceShare, hasCountItemPieces } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import { markupNoteText, markupText, type PdfMarkup } from '../model/markup'
import { measurementTypeOf } from '../model/measurement-type'
import { isTakeoffKind } from '../model/takeoff'
import type {
  PdfCustomColumn,
  PdfMarkupsListColumnId,
  PdfMarkupsListFilter,
} from '../model/markups-list'
import { isMeasurementMarkup, wholeMeasureValue } from '../measure/scale'
import { MARKUP_KIND_NAMES, type MarkupsListQuantityColumn } from './columns'
import {
  customColumnCells,
  customFormulaErrors,
  formatCustomNumber,
  formulaFieldsOf,
} from './custom-columns'
import { markupsListNote } from './note-cells'
import {
  EMPTY_MEASUREMENT_COLUMNS,
  formatListTime,
  formulaContext,
  listRepeat,
  MARKUPS_LIST_FILTER_FACETS,
  type MarkupsListEntry,
  type MarkupsListFacetOption,
  type MarkupsListFilterFacet,
  markupFactorPieces,
  quantitiesOverLevels,
  markupParts,
  markupsListPartsFieldIds,
  measurementColumns,
  measurementValueColumns,
  partsRuleCell,
  piecesMarkupParts,
  summedCustomCells,
  summedListRepeat,
  wasteNumbers,
} from './entries'

/**
 * The document scan behind `SheetQuery.listEntries` (`PS-1` step 2): imported only by the sheet
 * store (`src/pdf/store/**`) and tests; features ask the store's query, so a partial view cannot
 * give a partial list. Every markup of the document as a list entry, in record (creation) order, with the cells of
 * `customColumns` (default: the document's). `customValues` reads a markup's custom values keyed
 * by those columns' ids (default: its own `customValues`; the set-wide list maps another
 * document's columns by name).
 */
export function markupsListEntriesInDocument(
  document: PdfDocument,
  customColumns: readonly PdfCustomColumn[] = document.records.markupsList.customColumns,
  customValues: (markup: PdfMarkup) => Readonly<Record<string, string | number>> = (markup) =>
    markup.customValues ?? {},
): MarkupsListEntry[] {
  const formulaErrors = customFormulaErrors(customColumns, formulaFieldsOf(document.records))
  const partsFieldIds = markupsListPartsFieldIds(document)
  const pageIndex = new Map(document.pages.map((page, index) => [page.id, index]))
  const pages = new Map(document.pages.map((page) => [page.id, page]))
  const statuses = new Map(document.markupStatuses.map((status) => [status.id, status]))
  const layers = new Map(document.layers.map((layer) => [layer.id, layer]))
  const entryOf = (
    markup: PdfMarkup,
    index: number,
    pieces: readonly MarkupsListEntry[] | undefined,
  ): MarkupsListEntry => {
    const value = isMeasurementMarkup(markup) ? wholeMeasureValue(document, markup) : null
    const layer = layers.get(markup.layerId)
    const text: Record<PdfMarkupsListColumnId, string> = {
      subject: markup.subject,
      kind: MARKUP_KIND_NAMES[markup.kind],
      page: pages.get(markup.pageId)?.label ?? '',
      status: statuses.get(markup.statusId)?.name ?? markup.statusId,
      layer: layer?.name ?? markup.layerId,
      author: markup.author,
      date: formatListTime(markup.createdAt),
      modified: formatListTime(markup.modifiedAt),
      // A note's text, else the replies counted.
      comments: markupsListNote(markup)?.text || String(markup.comments.length),
      // An image's file name; searched as every column's text is.
      'file-name': (markup.kind === 'image' && markup.geometry.fileName) || '',
      ...(value && isMeasurementMarkup(markup)
        ? {
            ...measurementColumns(markup, value),
            ...measurementValueColumns(document, markup, value, pieces),
          }
        : EMPTY_MEASUREMENT_COLUMNS),
    }
    const quantities: Partial<Record<MarkupsListQuantityColumn, number>> = {}
    const q = value?.quantities
    if (q && value?.format) {
      if (q.lengthMm !== undefined) quantities.length = q.lengthMm
      if (q.areaMm2 !== undefined) quantities.area = q.areaMm2
      if (q.volumeMm3 !== undefined) quantities.volume = q.volumeMm3
      if (q.wallAreaMm2 !== undefined) quantities['wall-area'] = q.wallAreaMm2
      if (q.loopLengths) {
        quantities['outer-length'] = q.loopLengths.outerMm
        quantities['inner-length'] = q.loopLengths.innerMm
        quantities['total-length'] = q.loopLengths.totalMm
      }
      if (q.footprintAreaMm2 !== undefined) quantities['footprint-area'] = q.footprintAreaMm2
      if (q.footprintPerimeterMm !== undefined)
        quantities['count-perimeter'] = q.footprintPerimeterMm
      if (q.contactAreaMm2 !== undefined) quantities['contact-area'] = q.contactAreaMm2
    }
    if (q?.count !== undefined) quantities.count = q.count
    if (value) Object.assign(quantities, wasteNumbers(value))
    const values = customValues(markup)
    const parts =
      partsFieldIds.length && value
        ? pieces
          ? piecesMarkupParts(pieces, partsFieldIds, customColumns, formulaErrors)
          : markupParts(
              document,
              markup,
              value,
              values,
              partsFieldIds,
              customColumns,
              formulaErrors,
            )
        : undefined
    const cells = customColumns.length
      ? customColumnCells(
          customColumns,
          formulaContext(document, markup, value, values),
          formulaErrors,
        )
      : {}
    // A count's formulas and rules read each piece's Height and fields, so the row is their sum.
    const custom = pieces ? summedCustomCells(cells, pieces, customColumns) : cells
    // A formula blank on the whole markup (it reads a field its parts differ in) is their sum; a
    // rule, its parts' bands.
    if (parts && !pieces)
      for (const column of customColumns) {
        if (column.kind === 'rule' && !custom[column.id]?.text) {
          const cell = partsRuleCell(column, parts)
          if (cell) custom[column.id] = cell
          continue
        }
        if (column.kind !== 'formula' || custom[column.id]?.text) continue
        const numbers = parts.flatMap((part) => {
          const number = part.custom[column.id]?.number
          return number === undefined ? [] : [number]
        })
        if (!numbers.length) continue
        const number = numbers.reduce((sum, n) => sum + n, 0)
        custom[column.id] = {
          text: formatCustomNumber(number, column.decimals),
          sort: number,
          number,
        }
      }
    const haystack = [
      ...Object.values(text),
      ...Object.values(custom).map((cell) => cell.text),
      markupText(markup),
      // A text markup's note; a note's own text is its `markupText`.
      ...(markup.kind === 'text-markup' ? [markupNoteText(markup) ?? ''] : []),
      ...markup.comments.map((comment) => comment.text),
    ]
      .join('\n')
      .toLowerCase()
    // F18: each piece by its Repeat (and Levels copies, F11).
    const repeat = !value
      ? undefined
      : pieces
        ? summedListRepeat(
            pieces,
            pieces.map((piece) => countItemPieceShare(piece.markup)),
            value.settings.quantities.wastePercent ?? 0,
          )
        : listRepeat(markupFactorPieces(document, markup), quantities)
    return {
      markup,
      document,
      rowId: markup.id,
      memberIndex: 0,
      file: '',
      index,
      pageIndex: pageIndex.get(markup.pageId) ?? Number.MAX_SAFE_INTEGER,
      value,
      text,
      custom,
      customValues: values,
      // A count's items may be on levels of their own, so its row adds its pieces' sums.
      quantities: pieces?.some(
        (piece) => copiesOf(document, piece.markup, LEVELS_FIELD_ID).length > 1,
      )
        ? Object.fromEntries(
            Object.keys(quantities).map((column) => [
              column,
              pieces.reduce(
                (sum, piece) => sum + (piece.quantities[column as MarkupsListQuantityColumn] ?? 0),
                0,
              ),
            ]),
          )
        : quantitiesOverLevels(document, markup, quantities),
      format: value?.format ?? null,
      typeId: value ? value.settings.type.id : null,
      hidden: layer ? !layer.visible : false,
      haystack,
      ...(parts ? { parts } : {}),
      ...(repeat ? { repeat } : {}),
      ...(pieces ? { pieces } : {}),
    }
  }
  // Markups of earlier page versions (slip sheets) are not listed: they are read-only.
  return document.records.markups.flatMap((markup, index): MarkupsListEntry[] => {
    if (!pages.has(markup.pageId)) return []
    // Zones are not listed (owner answer 2): they are no takeoff objects.
    if (markup.kind === 'zone') return []
    const pieces = hasCountItemPieces(markup)
      ? countItemPieces(markup).map((piece) => entryOf(piece, index, undefined))
      : undefined
    return [entryOf(markup, index, pieces)]
  })
}

/**
 * The document scan behind `SheetQuery.usedConditionIds`: the conditions of the takeoff rows of
 * `markupsListEntriesInDocument`, without building a row (its fields and quantities). So the same
 * markups count: not those of earlier page versions, and a measurement naming no type of its kind
 * counts for the type it falls back to (`measurementTypeOf`), as its row's `typeId` does.
 */
export function usedConditionIdsInDocument(document: PdfDocument): ReadonlySet<string> {
  const pages = new Set(document.pages.map((page) => page.id))
  const named = new Map<string, string>()
  const ofKind = new Map<string, string>()
  for (const type of document.records.measurementTypes) {
    const key = `${type.kind}|${type.id}`
    if (!named.has(key)) named.set(key, type.id)
  }
  const used = new Set<string>()
  for (const markup of document.records.markups) {
    if (!isTakeoffKind(markup.kind) || !pages.has(markup.pageId)) continue
    const typeId = (markup as { typeId?: string }).typeId
    let id = named.get(`${markup.kind}|${typeId}`) ?? ofKind.get(markup.kind)
    if (id === undefined) {
      id = measurementTypeOf(document, { kind: markup.kind }).id
      ofKind.set(markup.kind, id)
    }
    used.add(id)
  }
  return used
}

/**
 * The document scan behind `SheetQuery.facets` (`PS-1` step 2; the store and tests only). The
 * choices of each filter facet: the values the document's markups have (pages, statuses and
 * layers in document order, the rest by name), plus a value the filter holds that no markup has
 * any more, so it can be cleared.
 */
export function markupsListFacetOptionsInDocument(
  document: PdfDocument,
  entries: readonly MarkupsListEntry[],
  filter: PdfMarkupsListFilter,
): Record<MarkupsListFilterFacet, MarkupsListFacetOption[]> {
  const byName = (options: MarkupsListFacetOption[]) =>
    options.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
  const unique = (values: Iterable<[string, string]>) =>
    [...new Map(values)].map(([value, label]) => ({ value, label }))
  const types = new Map(document.records.measurementTypes.map((type) => [type.id, type]))
  const result: Record<MarkupsListFilterFacet, MarkupsListFacetOption[]> = {
    kinds: byName(
      unique(
        entries.map((e) => [e.markup.kind, MARKUP_KIND_NAMES[e.markup.kind]] as [string, string]),
      ),
    ),
    subjects: byName(unique(entries.map((e) => [e.markup.subject, e.markup.subject]))),
    typeIds: byName(
      unique(
        entries.flatMap((e): [string, string][] => {
          if (!e.typeId) return []
          const type = types.get(e.typeId)
          return [[e.typeId, type ? `${type.name} (${MARKUP_KIND_NAMES[type.kind]})` : e.text.type]]
        }),
      ),
    ),
    pageIds: document.pages
      .filter((page) => entries.some((e) => e.markup.pageId === page.id))
      .map((page) => ({ value: page.id, label: page.label })),
    statusIds: document.markupStatuses
      .filter((status) => entries.some((e) => e.markup.statusId === status.id))
      .map((status) => ({ value: status.id, label: status.name })),
    layerIds: document.layers
      .filter((layer) => entries.some((e) => e.markup.layerId === layer.id))
      .map((layer) => ({ value: layer.id, label: layer.name })),
    authors: byName(unique(entries.map((e) => [e.markup.author, e.markup.author]))),
  }
  for (const facet of MARKUPS_LIST_FILTER_FACETS)
    for (const value of filter[facet])
      if (!result[facet].some((option) => option.value === value))
        result[facet].push({ value, label: value })
  return result
}
