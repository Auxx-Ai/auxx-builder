/**
 * Convert to and Duplicate as: the selected markups become another kind with the same geometry
 * (`../edit/convert.ts`), in place or as copies over them, one undo step per run.
 *
 * What carries over (D2): geometry, page, layer, status, author and custom column values always;
 * comments, group and creation time on Convert only (Convert keeps the id; Duplicate as makes new
 * ids, without groups). Style and subject are the target kind's current tool's: its remembered
 * style, or for a measurement its remembered type (else the kind's Default). Convert skips locked
 * markups; Duplicate as copies them (the copies are unlocked). A converted imported markup keeps
 * its source annotation's `/NM` and `extra` (Export writes only the `extra` keys the new kind does
 * not set) and drops the original appearance and stated value, which belong to the old kind. Text
 * box ↔ callout keeps the markup's style as well: only the kind and the subject change.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  type PdfConvertedGeometry,
  type PdfConvertMode,
  type PdfConvertTarget,
  convertedGeometry,
  markupConvertTargets,
} from '../edit/convert'
import {
  bandVertex,
  hasSegmentJustifications,
  measurementJustification,
} from '../measure/band-sides'
import type { PdfDocument } from '../model/document'
import { measurementSubjectAndStyle } from '../model/factory'
import {
  DEFAULT_CLOUD_ARC_LENGTH_MM,
  defaultLineEnds,
  defaultMarkupSubject,
  type PdfMarkup,
  type PdfMarkupStyle,
  roundMarkupPoints,
} from '../model/markup'
import {
  isMeasurementKind,
  type PdfMeasurementKind,
  type PdfMeasurePolylengthGeometry,
} from '../model/measurement'
import { fallbackMeasurementType, type PdfMeasurementOverrides } from '../model/measurement-type'
import {
  type MarkupCommandOptions,
  markupCommandId,
  markupCommandTime,
  markupsById,
  refuse,
} from './markups'

/** Where the target kind's current tool settings come from (the app: the tools' memories). */
export interface PdfConvertSettings {
  /** The style a new markup of a plain kind takes (`PdfMarkupStyleDefaults.read`). */
  style(kind: PdfConvertTarget): PdfMarkupStyle
  /** The remembered measurement type of `kind`, or null (a type no longer there falls back). */
  typeId(kind: PdfMeasurementKind): string | null
}

/** What a run did, for the selection and the toast. */
export interface PdfConvertOutcome {
  /** The markups to select: the converted ones (in place) or the copies. */
  ids: string[]
  /** Locked markups Convert left as they were. */
  skippedLocked: number
}

export const CONVERT_ALL_LOCKED = 'The selected markups are locked.'

/** "2 locked markups were not converted." */
export const convertSkippedMessage = (count: number): string =>
  `${count} locked markup${count === 1 ? ' was' : 's were'} not converted.`

const geometryOf = (converted: PdfConvertedGeometry): PdfMarkup['geometry'] => {
  switch (converted.kind) {
    case 'line':
    case 'arrow':
      return {
        start: converted.start,
        end: converted.end,
        lineEnds: defaultLineEnds(converted.kind),
      }
    case 'measure-length':
      return { a: converted.a, b: converted.b, offsetMm: 0 }
    case 'polyline':
    case 'polygon':
      return { points: converted.points }
    case 'cloud':
      return { points: converted.points, arcLengthMm: DEFAULT_CLOUD_ARC_LENGTH_MM }
    case 'measure-polylength':
      return { points: converted.points }
    case 'measure-area':
    case 'measure-perimeter':
      return converted.loops
    case 'rectangle':
      return { box: converted.box, cloudy: false, arcLengthMm: DEFAULT_CLOUD_ARC_LENGTH_MM }
    case 'text-box':
    case 'callout':
      return converted.frame
  }
}

/**
 * `markup` as `target` (`mode` decides its identity), or null when `target` is not one of its
 * targets. The document supplies the measurement types.
 */
export function convertedMarkup(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  target: PdfConvertTarget,
  mode: PdfConvertMode,
  settings: PdfConvertSettings,
  options?: MarkupCommandOptions,
): PdfMarkup | null {
  const converted = convertedGeometry(markup, target, mode)
  if (!converted) return null
  const now = markupCommandTime(options)
  const kept = {
    pageId: markup.pageId,
    author: markup.author,
    statusId: markup.statusId,
    layerId: markup.layerId,
    locked: false,
    modifiedAt: now,
    ...(markup.customValues ? { customValues: structuredClone(markup.customValues) } : {}),
  }
  const identity =
    mode === 'convert'
      ? {
          id: markup.id,
          createdAt: markup.createdAt,
          comments: structuredClone(markup.comments),
          ...(markup.groupId ? { groupId: markup.groupId } : {}),
          ...(markup.imported
            ? (() => {
                const { appearanceAssetId: _look, valueText: _value, ...imported } = markup.imported
                return { imported: { ...imported, editedSinceImport: true } }
              })()
            : {}),
        }
      : { id: markupCommandId(options), createdAt: now, comments: [] }
  let look: Record<string, unknown>
  if (isMeasurementKind(target)) {
    const remembered = settings.typeId(target)
    const typeOf = (id: string | null) =>
      document.records.measurementTypes.find((type) => type.id === id && type.kind === target)
    const type =
      typeOf(remembered) ?? fallbackMeasurementType(document.records.measurementTypes, target)
    if (!type) return refuse(`The document has no ${target} type.`)
    // A perimeter of an area counts every loop by its type's Perimeter from (Total by default, A6).
    const overrides: PdfMeasurementOverrides = {}
    // A Linear duplicated as a Linear lies where the original does: the justification in force
    // stays its own, an own value where the new type's differs.
    if (markup.kind === 'measure-polylength' && target === 'measure-polylength') {
      const justification = measurementJustification(document, markup)
      if (justification !== (type.justification ?? 'center'))
        overrides.justification = justification
    }
    look = { ...measurementSubjectAndStyle(type, overrides), typeId: type.id, overrides }
  } else if (
    (target === 'text-box' || target === 'callout') &&
    (markup.kind === 'text-box' || markup.kind === 'callout')
  ) {
    // Text box ↔ callout: one geometry, so only the kind and its subject change; the style stays
    // the markup's, its font being the text's own.
    look = { subject: defaultMarkupSubject(target), style: structuredClone(markup.style) }
  } else {
    look = { subject: defaultMarkupSubject(target), style: settings.style(target) }
  }
  const geometry = geometryOf(converted)
  // And each segment keeps its side: the conversion carries points and bulges only.
  if (
    markup.kind === 'measure-polylength' &&
    converted.kind === 'measure-polylength' &&
    hasSegmentJustifications(markup.geometry.points)
  )
    (geometry as PdfMeasurePolylengthGeometry).points = converted.points.map((vertex, index) =>
      bandVertex(vertex, markup.geometry.points[index]?.justification),
    )
  return roundMarkupPoints({
    ...identity,
    ...kept,
    kind: target,
    geometry,
    ...look,
  } as PdfMarkup)
}

/**
 * Convert (`mode` `convert`): the markups with `ids` become `target` in place, locked ones left;
 * refused when all are locked or one cannot become `target`. Duplicate as (`duplicate`): a copy of
 * each as `target` right above it in the draw order. `onDone` reports what to select.
 */
export function convertMarkupsMutation(
  ids: readonly string[],
  target: PdfConvertTarget,
  mode: PdfConvertMode,
  settings: PdfConvertSettings,
  options?: MarkupCommandOptions & { onDone?: (outcome: PdfConvertOutcome) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = markupsById(candidate, ids)
    if (markups.some((markup) => !markupConvertTargets(markup, mode).has(target)))
      refuse(
        `The selection cannot be ${mode === 'convert' ? 'converted to' : 'duplicated as'} ${defaultMarkupSubject(target)}.`,
      )
    // Convert leaves locked markups and those already of the kind.
    const acting =
      mode === 'convert'
        ? markups.filter((markup) => !markup.locked && markup.kind !== target)
        : markups
    const skippedLocked =
      mode === 'convert'
        ? markups.filter((markup) => markup.locked && markup.kind !== target).length
        : 0
    if (!acting.length) refuse(skippedLocked ? CONVERT_ALL_LOCKED : 'Nothing to convert.')
    const made = new Map<string, PdfMarkup>()
    for (const markup of acting) {
      const next = convertedMarkup(candidate, markup, target, mode, settings, options)
      if (!next) refuse(`The selection cannot become ${defaultMarkupSubject(target)}.`)
      made.set(markup.id, next)
    }
    candidate.records.markups =
      mode === 'convert'
        ? candidate.records.markups.map((markup) => made.get(markup.id) ?? markup)
        : candidate.records.markups.flatMap((markup) => {
            const copy = made.get(markup.id)
            return copy ? [markup, copy] : [markup]
          })
    options?.onDone?.({
      ids:
        mode === 'convert'
          ? markups.map((markup) => markup.id)
          : [...made.values()].map((m) => m.id),
      skippedLocked,
    })
  }
}
