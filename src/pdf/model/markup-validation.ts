/**
 * Atomic validation of a PDF document's markups (PDF-2 brief, P2-a). Every error is listed; a
 * document with any invalid markup is refused as a whole, never repaired.
 */
import {
  hasRichTextContent,
  RICH_TEXT_LIMITS,
  type RichText,
  richTextErrors,
} from '../../model/rich-text'
import { isDraftingFillPattern } from '../../model/fill-patterns'
import { PDF_LINE_PATTERNS } from '../../model/sketch'
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isPoint2,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import {
  PDF_FONT_FAMILIES,
  PDF_FONT_MARKUP_KINDS,
  isPdfEndSizeMm,
  PDF_END_SIZE_LIMITS_MM,
  PDF_LINE_ENDS,
  PDF_MARKUP_KINDS,
  PDF_TEXT_ALIGNMENTS,
  PDF_TEXT_FITS,
  PDF_TEXT_MARKUP_VARIANTS,
  PDF_TEXT_VERTICAL_ALIGNMENTS,
  PDF_BOX_SIDES,
  type PdfInkDrawn,
  PDF_FILL_PATTERN_LIMITS,
  PDF_FILL_PATTERN_UNITS,
  type PdfFillPattern,
  type PdfLeaderBranch,
  type PdfMarkup,
  type PdfMarkupBox,
  type PdfMarkupComment,
  type PdfMarkupFont,
  type PdfMarkupGeometryMap,
  type PdfMarkupKind,
  type PdfMarkupStyle,
  type PdfZoneFields,
} from './markup'
import { autoSetupMarkErrors } from './auto-setup-mark'
import { isFieldPlaceValueRecord, OLD_MODEL_KEYS, oldModelErrors } from './field-validation'
import {
  isPdfNoteIconValue,
  type PdfAttachedNote,
  type PdfNotePopup,
  type PdfNotePopupBox,
} from './note'
import { PDF_LABEL_LEADERS, takesLabel } from './label-text'
import { labelFontErrors, takesLabelFont } from './label-font'
import { isAnnotationRef, isImportedExtra, type PdfImportedAnnotation } from './imported'
import {
  PDF_COMPARE_CHANGES,
  PDF_COMPARE_SIDES,
  PDF_LINK_ACTION_KINDS,
  PDF_LINK_APPEARANCES,
  PDF_LINK_HOVERS,
  PDF_LINK_SHAPES,
  PDF_LINK_URL_PROTOCOLS,
  type PdfCompareTag,
  type PdfGeneratedLinkTag,
  type PdfLinkBoxMm,
  type PdfLinkRegion,
  type PdfLinkRegionSource,
  type PdfLinkView,
} from './link'
import type { PdfCustomColumnKind } from './markups-list'
import { loopErrors, measurementFieldErrors, measurementGeometryErrors } from './measure-validation'
import {
  isMeasurementKind,
  type PdfMeasurementFields,
  type PdfMeasurementKind,
} from './measurement'
import {
  imageFileBaseName,
  PDF_IMAGE_FILE_NAME_MAX,
  PDF_IMAGE_MEDIA_TYPES,
  PDF_SIGNATURE_MARK_ROLES,
  PDF_STAMP_MEDIA_TYPES,
  PDF_STAMP_SOURCE_KINDS,
  PDF_STANDARD_STAMP_IDS,
  SNAPSHOT_OUTLINE_MIN_POINTS,
  type PdfImageGeometry,
  type PdfSignaturePictureArt,
  type PdfStampGeometry,
} from './stamp'
import { vectorArtErrors } from './vector-art'
import {
  PDF_PICTURE_COLOR_MODES,
  type PdfPictureColorMode,
  type PdfPictureColorRow,
  type PdfPictureColors,
} from '../color-processing/colors'
import { markupSearchIdErrors } from '../visual-search/saved'
import { isTypedMarkupKind, markupTypeFields, type PdfMarkupTypeField } from './markup-type'

/** The ids a markup may refer to. */
export interface PdfMarkupReferences {
  pageIds: ReadonlySet<string>
  statusIds: ReadonlySet<string>
  layerIds: ReadonlySet<string>
  /** The kind of each measurement type id (`measurementTypeKinds`). */
  measurementTypeKinds: ReadonlyMap<string, PdfMeasurementKind>
  /** The kind of each markup type id (schema 43, `markupTypeKinds`); absent: none. */
  markupTypeKinds?: ReadonlyMap<string, string>
  /** The page of each markup group id (`markupGroupPages`); absent: no groups. */
  groupPages?: ReadonlyMap<string, string>
  /** The zone set ids of the document; absent: a zone's set is not checked (clipboard, tools). */
  zoneSetIds?: ReadonlySet<string>
  /** The custom columns by id (`customColumnsById`); absent: none. */
  customColumns?: ReadonlyMap<string, { kind: PdfCustomColumnKind; choices?: readonly string[] }>
}

const MARKUP_KEYS = keysOf<PdfMarkup>()([
  'id',
  'pageId',
  'kind',
  'geometry',
  'subject',
  'author',
  'statusId',
  'layerId',
  'comments',
  'createdAt',
  'modifiedAt',
  'locked',
  'style',
  'groupId',
  'seamItemId',
  'imported',
  'customValues',
  'generated',
  'compare',
  'autoSetup',
  'markupTypeId',
  'ownStyle',
  'labelText',
  'labelFont',
  'labelOffset',
  'labelRotationDeg',
  'labelLeader',
])
const MEASUREMENT_FIELD_KEYS = keysOf<PdfMeasurementFields>()([
  'typeId',
  'overrides',
  'volumeNote',
  'labelReference',
  'ownScale',
  'hostConditionId',
  'fields',
  'searchId',
])
const IMPORTED_KEYS = keysOf<PdfImportedAnnotation>()([
  'annotationRef',
  'nm',
  'extra',
  'appearanceAssetId',
  'editedSinceImport',
  'valueText',
])
const STAMP_SOURCE_KEYS = {
  standard: ['kind', 'standardId'],
  custom: ['kind', 'name', 'assetId', 'mediaType'],
  snapshot: ['kind', 'assetId', 'mediaType'],
  signature: ['kind', 'name', 'mark', 'art'],
} as const
const SIGNATURE_PICTURE_KEYS = keysOf<PdfSignaturePictureArt>()(['assetId', 'mediaType'])
const SHA256_HEX = /^[0-9a-f]{64}$/
/** An asset store id: SHA-256 of the bytes in lowercase hex. */
export const isAssetId = (value: unknown): value is string =>
  typeof value === 'string' && SHA256_HEX.test(value)
const STYLE_KEYS = keysOf<PdfMarkupStyle>()([
  'strokeColor',
  'fillColor',
  'opacity',
  'fillOpacity',
  'lineWidthMm',
  'linePattern',
  'font',
  'fillPattern',
  'noteIcon',
  'popupColor',
])
const FILL_PATTERN_KEYS = keysOf<PdfFillPattern>()([
  'pattern',
  'color',
  'spacingMm',
  'angleDeg',
  'units',
])
const FONT_KEYS = keysOf<PdfMarkupFont>()([
  'family',
  'sizePt',
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
  'align',
  'lineSpacing',
])
const COMMENT_KEYS = keysOf<PdfMarkupComment>()(['id', 'author', 'text', 'createdAt'])
const BOX_KEYS = keysOf<PdfMarkupBox>()(['center', 'widthMm', 'heightMm', 'rotationDeg'])
const LEADER_KEYS = keysOf<PdfLeaderBranch>()(['side', 'knee', 'tips'])
/** The keys of every member of a union (a link's geometry is a union by shape). */
type KeysOfUnion<T> = T extends unknown ? keyof T : never
const GEOMETRY_KEYS: { [K in PdfMarkupKind]: readonly KeysOfUnion<PdfMarkupGeometryMap[K]>[] } = {
  pen: ['strokes', 'drawn'],
  highlighter: ['strokes', 'drawn'],
  'text-markup': ['variant', 'quads', 'text', 'note'],
  line: ['start', 'end', 'lineEnds', 'endSizesMm'],
  arrow: ['start', 'end', 'lineEnds', 'endSizesMm'],
  polyline: ['points'],
  polygon: ['points'],
  cloud: ['points', 'arcLengthMm'],
  rectangle: ['box', 'cloudy', 'arcLengthMm'],
  ellipse: ['box', 'cloudy', 'arcLengthMm'],
  'text-box': [
    'box',
    'content',
    'fit',
    'verticalAlign',
    'paddingMm',
    'leaders',
    'leaderEnd',
    'leaderEndSizeMm',
  ],
  callout: [
    'box',
    'content',
    'fit',
    'verticalAlign',
    'paddingMm',
    'leaders',
    'leaderEnd',
    'leaderEndSizeMm',
  ],
  note: ['anchor', 'content', 'popup'],
  stamp: keysOf<PdfStampGeometry>()(['box', 'source', 'outline', 'colors']),
  image: keysOf<PdfImageGeometry>()([
    'box',
    'assetId',
    'mediaType',
    'pixelWidth',
    'pixelHeight',
    'crop',
    'flipX',
    'flipY',
    'fileName',
  ]),
  link: ['shape', 'box', 'points', 'action', 'appearance', 'hover'],
  'measure-length': ['a', 'b', 'offsetMm', 'witnessAMm', 'witnessBMm', 'stringId'],
  'measure-polylength': ['points'],
  'measure-area': ['loops', 'holeFields', 'varyingFieldIds', 'folds', 'varyingArrows'],
  'measure-perimeter': ['loops'],
  zone: ['loops'],
  'measure-count': ['points', 'rotations', 'marks', 'itemGroupIds', 'itemGroups'],
  'measure-angle': ['vertex', 'a', 'b', 'radiusMm'],
  'measure-radius': ['center', 'radiusMm', 'angleDeg'],
  'measure-diameter': ['center', 'radiusMm', 'angleDeg'],
  'measure-arc-length': ['center', 'radiusMm', 'startDeg', 'sweepDeg', 'offsetMm'],
}
/** Fewest points of a point-list kind. */
const MIN_POINTS: Partial<Record<PdfMarkupKind, number>> = { polyline: 2, polygon: 3, cloud: 3 }

/** A colour as saved: `#rrggbb` in lowercase. */
export const isMarkupColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)
/** An ISO 8601 date and time that `Date` reads. */
export const isIsoDateTime = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) &&
  !Number.isNaN(Date.parse(value))

const unsupported = (where: string, value: Record<string, unknown>, allowed: readonly string[]) =>
  unsupportedKeys(value, allowed).map((key) => `${where} has an unsupported field "${key}".`)

/** The errors of a document's markup list; empty when every markup is valid. */
export function pdfMarkupListErrors(markups: unknown, references: PdfMarkupReferences): string[] {
  if (!Array.isArray(markups)) return ['A PDF document needs a markup list.']
  const errors: string[] = []
  const ids = new Set<string>()
  markups.forEach((markup: unknown, index) => {
    const where = `Markup ${index + 1}`
    if (isPlainObject(markup) && isSafeId(markup.id)) {
      if (ids.has(markup.id)) errors.push(`${where} repeats the markup id "${markup.id}".`)
      ids.add(markup.id)
    }
    errors.push(...pdfMarkupErrors(markup, references, where))
  })
  return errors
}

/** The errors of one markup; empty when valid. */
export function pdfMarkupErrors(
  markup: unknown,
  references: PdfMarkupReferences,
  where = 'A markup',
): string[] {
  if (!isPlainObject(markup)) return [`${where} must be an object.`]
  const measurement = typeof markup.kind === 'string' && isMeasurementKind(markup.kind)
  const zone = markup.kind === 'zone'
  const errors = unsupported(
    where,
    markup,
    measurement
      ? [...MARKUP_KEYS, ...MEASUREMENT_FIELD_KEYS, ...OLD_MODEL_KEYS.values]
      : zone
        ? [...MARKUP_KEYS, ...ZONE_FIELD_KEYS, ...OLD_MODEL_KEYS.zone]
        : MARKUP_KEYS,
  )
  if (!isSafeId(markup.id)) errors.push(`${where} needs a valid id.`)
  if (!isSafeId(markup.pageId) || !references.pageIds.has(markup.pageId))
    errors.push(`${where} needs a page of the document.`)
  if (!isSafeId(markup.statusId) || !references.statusIds.has(markup.statusId))
    errors.push(`${where} needs a status of the document.`)
  if (!isSafeId(markup.layerId) || !references.layerIds.has(markup.layerId))
    errors.push(`${where} needs a markup layer of the document.`)
  if (typeof markup.subject !== 'string') errors.push(`${where} needs a subject.`)
  // A zone converted from schema 15 has no author or dates.
  const blankAllowed = (value: unknown) => zone && value === ''
  if (!isNonBlankText(markup.author) && !blankAllowed(markup.author))
    errors.push(`${where} needs an author.`)
  if (!isIsoDateTime(markup.createdAt) && !blankAllowed(markup.createdAt))
    errors.push(`${where} needs its creation date.`)
  if (!isIsoDateTime(markup.modifiedAt) && !blankAllowed(markup.modifiedAt))
    errors.push(`${where} needs its modification date.`)
  if (typeof markup.locked !== 'boolean') errors.push(`${where} needs its locked flag.`)
  errors.push(...commentErrors(markup.comments, where))
  if (markup.groupId !== undefined) {
    const groupPage = isSafeId(markup.groupId)
      ? references.groupPages?.get(markup.groupId)
      : undefined
    if (groupPage === undefined)
      errors.push(`${where} needs a markup group of the document or none.`)
    else if (groupPage !== markup.pageId) errors.push(`${where} needs a markup group on its page.`)
  }
  if (markup.seamItemId !== undefined) {
    if (!isMeasurementKind(markup.kind as string))
      errors.push(`${where} is not a measurement and saves no seam item.`)
    else if (!isSafeId(markup.seamItemId)) errors.push(`${where} needs a safe seam item id.`)
  }
  if (markup.imported !== undefined) errors.push(...importedErrors(markup.imported, where))
  if (markup.customValues !== undefined)
    errors.push(...customValueErrors(markup.customValues, references, where))
  if (markup.generated !== undefined) {
    if (markup.kind !== 'link') errors.push(`${where} is not a link and saves no Batch Link tag.`)
    else errors.push(...generatedTagErrors(markup.generated, where))
  }
  if (markup.compare !== undefined) {
    if (markup.kind === 'link') errors.push(`${where} is a link and saves no Compare tag.`)
    else errors.push(...compareTagErrors(markup.compare, where))
  }
  if (markup.autoSetup !== undefined) errors.push(...autoSetupMarkErrors(markup.autoSetup, where))
  errors.push(...labelFieldErrors(markup, where))
  if (!isOneOf(PDF_MARKUP_KINDS, markup.kind)) {
    errors.push(`${where} has an unknown kind.`)
    return errors
  }
  errors.push(...styleErrors(markup.style, markup.kind, where))
  errors.push(...geometryErrors(markup.geometry, markup.kind, where))
  if (isMeasurementKind(markup.kind))
    errors.push(
      ...measurementFieldErrors(markup, markup.kind, references.measurementTypeKinds, where),
    )
  if (zone) errors.push(...zoneFieldErrors(markup, where))
  if (measurement) errors.push(...markupSearchIdErrors(markup, where))
  errors.push(...markupTypeFieldErrors(markup, references, where))
  return errors
}

/** A markup's label and its place (schema 48): labelled kinds only. */
function labelFieldErrors(markup: Record<string, unknown>, where: string): string[] {
  if (
    markup.labelText === undefined &&
    markup.labelOffset === undefined &&
    markup.labelRotationDeg === undefined &&
    markup.labelLeader === undefined &&
    markup.labelFont === undefined
  )
    return []
  if (typeof markup.kind !== 'string' || !takesLabel(markup.kind))
    return [`${where} is of a kind that has no label.`]
  const errors: string[] = []
  if (markup.labelText !== undefined && typeof markup.labelText !== 'string')
    errors.push(`${where} needs its label as text, or none.`)
  const offset = markup.labelOffset
  if (
    offset !== undefined &&
    !(
      isPlainObject(offset) &&
      unsupportedKeys(offset, ['alongMm', 'acrossMm']).length === 0 &&
      isFiniteNumber(offset.alongMm) &&
      isFiniteNumber(offset.acrossMm)
    )
  )
    errors.push(`${where} needs its label place as distances along and across, or none.`)
  const turn = markup.labelRotationDeg
  if (turn !== undefined && !(isFiniteNumber(turn) && turn > -180 && turn <= 180))
    errors.push(`${where} needs its label rotation in degrees over -180 up to 180, or none (Auto).`)
  if (markup.labelLeader !== undefined && !isOneOf(PDF_LABEL_LEADERS, markup.labelLeader))
    errors.push(`${where} needs a label leader of away, arc, elbow or never, or none.`)
  // pdf-markup-type-fonts.md (TF1; schema 53): the labelled plain kinds only.
  if (markup.labelFont !== undefined) {
    if (!takesLabelFont(markup.kind))
      errors.push(`${where} of kind ${markup.kind} has no label font.`)
    else errors.push(...labelFontErrors(markup.labelFont, where))
  }
  return errors
}

/** A markup's type and own fields (schema 43). */
function markupTypeFieldErrors(
  markup: Record<string, unknown>,
  references: PdfMarkupReferences,
  where: string,
): string[] {
  if (markup.markupTypeId === undefined)
    return markup.ownStyle === undefined ? [] : [`${where} has own type values but no type.`]
  if (typeof markup.kind !== 'string' || !isTypedMarkupKind(markup.kind))
    return [`${where} is of a kind that has no markup types.`]
  const kind = markup.kind
  const errors: string[] = []
  if (
    !isSafeId(markup.markupTypeId) ||
    references.markupTypeKinds?.get(markup.markupTypeId) !== kind
  )
    errors.push(`${where} needs a markup type of its kind or none.`)
  const own = markup.ownStyle
  if (
    own !== undefined &&
    (!Array.isArray(own) ||
      !own.length ||
      new Set(own).size !== own.length ||
      !own.every(
        (field) =>
          typeof field === 'string' && markupTypeFields(kind).includes(field as PdfMarkupTypeField),
      ))
  )
    errors.push(`${where} needs its own type values as distinct fields of its kind, or none.`)
  return errors
}

const ZONE_FIELD_KEYS = keysOf<PdfZoneFields>()(['zoneFields'])

/**
 * A zone's own fields: since schema 75 the field values it gives, at least one (`zoneFields`; that
 * they name fields of the document, apply to objects and are not read by the drawing is checked
 * with the list, `field-validation.ts`); its own color (the stroke) or none of its own (schema 73,
 * D3). `categories` and `values` are the old model's (schema 74, pdf-zone-category-picker.md step
 * 2): refused, only the upgrade reads them.
 */
function zoneFieldErrors(markup: Record<string, unknown>, where: string): string[] {
  const errors: string[] = []
  if (!isFieldPlaceValueRecord(markup.zoneFields))
    errors.push(`${where} needs at least one field value.`)
  else
    for (const value of Object.values(markup.zoneFields as Record<string, unknown>))
      if (Array.isArray(value)) errors.push(`${where} gives one value of each field, not a list.`)
  errors.push(...oldModelErrors(markup, OLD_MODEL_KEYS.zone, where))
  if (
    isPlainObject(markup.style) &&
    markup.style.strokeColor !== null &&
    !isMarkupColor(markup.style.strokeColor)
  )
    errors.push('A zone needs a color of its own, or none.')
  return errors
}

function importedErrors(imported: unknown, where: string): string[] {
  const at = `The import record of ${where.charAt(0).toLowerCase()}${where.slice(1)}`
  if (!isPlainObject(imported)) return [`${at} must be an object.`]
  const errors = unsupported(at, imported, IMPORTED_KEYS)
  if (!isAnnotationRef(imported.annotationRef))
    errors.push(`${at} needs an annotation reference such as "12 0 R".`)
  if (imported.nm !== null && typeof imported.nm !== 'string')
    errors.push(`${at} needs a text /NM or none.`)
  if (!isImportedExtra(imported.extra)) errors.push(`${at} needs its extra keys as a dictionary.`)
  if (imported.appearanceAssetId !== undefined && !isAssetId(imported.appearanceAssetId))
    errors.push(`${at} needs an appearance asset id (SHA-256 hex) or none.`)
  if (typeof imported.editedSinceImport !== 'boolean') errors.push(`${at} needs its edited flag.`)
  if (imported.valueText !== undefined && typeof imported.valueText !== 'string')
    errors.push(`${at} needs a text value or none.`)
  return errors
}

function customValueErrors(
  values: unknown,
  references: PdfMarkupReferences,
  where: string,
): string[] {
  if (!isPlainObject(values)) return [`${where} needs its custom column values as an object.`]
  const errors: string[] = []
  for (const [id, value] of Object.entries(values)) {
    const column = references.customColumns?.get(id)
    if (!column) {
      errors.push(`${where} has a value for an unknown custom column "${id}".`)
      continue
    }
    if (column.kind === 'formula' || column.kind === 'rule')
      errors.push(`${where} saves no value for the ${column.kind} column "${id}".`)
    else if (column.kind === 'number') {
      if (!isFiniteNumber(value)) errors.push(`${where} needs a number in the column "${id}".`)
    } else if (typeof value !== 'string') errors.push(`${where} needs text in the column "${id}".`)
    else if (column.kind === 'choice' && value !== '' && !column.choices?.includes(value))
      errors.push(`${where} needs one of the choices of the column "${id}".`)
  }
  return errors
}

function commentErrors(comments: unknown, where: string): string[] {
  if (!Array.isArray(comments)) return [`${where} needs a comment list.`]
  const errors: string[] = []
  const ids = new Set<string>()
  for (const comment of comments as unknown[]) {
    const at = `A comment of ${where.charAt(0).toLowerCase()}${where.slice(1)}`
    if (!isPlainObject(comment)) {
      errors.push(`${at} must be an object.`)
      continue
    }
    errors.push(...unsupported(at, comment, COMMENT_KEYS))
    if (!isSafeId(comment.id)) errors.push(`${at} needs a valid id.`)
    else if (ids.has(comment.id)) errors.push(`${at} repeats the comment id "${comment.id}".`)
    else ids.add(comment.id)
    if (!isNonBlankText(comment.author)) errors.push(`${at} needs an author.`)
    if (!isNonBlankText(comment.text)) errors.push(`${at} needs its text.`)
    if (!isIsoDateTime(comment.createdAt)) errors.push(`${at} needs its creation date.`)
  }
  return errors
}

/** The errors of a markup style for `kind`; empty when valid (also the remembered defaults). */
export function styleErrors(style: unknown, kind: PdfMarkupKind, where: string): string[] {
  if (!isPlainObject(style)) return [`${where} needs a style.`]
  const errors = unsupported(`The style of ${where}`, style, STYLE_KEYS)
  if (style.strokeColor !== null && !isMarkupColor(style.strokeColor))
    errors.push(`${where} needs a stroke color as #rrggbb or none.`)
  if (style.fillColor !== null && !isMarkupColor(style.fillColor))
    errors.push(`${where} needs a fill color as #rrggbb or none.`)
  if (!isFiniteNumber(style.opacity) || style.opacity < 0 || style.opacity > 1)
    errors.push(`${where} needs an opacity from 0 to 1.`)
  if (!isFiniteNumber(style.fillOpacity) || style.fillOpacity < 0 || style.fillOpacity > 1)
    errors.push(`${where} needs a fill opacity from 0 to 1.`)
  if (!isFiniteNumber(style.lineWidthMm) || style.lineWidthMm < 0)
    errors.push(`${where} needs a line width of zero or more.`)
  if (!isOneOf(PDF_LINE_PATTERNS, style.linePattern)) errors.push(`${where} needs a line pattern.`)
  const wantsFont = isOneOf(PDF_FONT_MARKUP_KINDS, kind)
  // A text markup may save its note's font and popup color.
  const mayNote = kind === 'text-markup'
  if (style.font === undefined) {
    if (wantsFont) errors.push(`${where} needs a font.`)
  } else if (!wantsFont && !mayNote) errors.push(`${where} of kind ${kind} saves no font.`)
  else errors.push(...fontErrors(style.font, where))
  // N4, N5 (schema 50): a note's icon and popup color.
  if (style.noteIcon === undefined) {
    if (kind === 'note') errors.push(`${where} needs a note icon.`)
  } else if (kind !== 'note') errors.push(`${where} of kind ${kind} saves no note icon.`)
  else if (!isPdfNoteIconValue(style.noteIcon))
    errors.push(`${where} needs a known note icon or an imported icon name.`)
  if (style.popupColor === undefined) {
    if (kind === 'note') errors.push(`${where} needs a popup color.`)
  } else if (kind !== 'note' && !mayNote)
    errors.push(`${where} of kind ${kind} saves no popup color.`)
  else if (!isMarkupColor(style.popupColor)) errors.push(`${where} needs a popup color as #rrggbb.`)
  if (style.fillPattern !== undefined) errors.push(...fillPatternErrors(style.fillPattern, where))
  return errors
}

/** The range of a set end size as the errors name it (ES8). */
export const END_SIZE_RANGE = `${PDF_END_SIZE_LIMITS_MM.min} to ${PDF_END_SIZE_LIMITS_MM.max} mm`

/**
 * The errors of a line's or arrow's `endSizesMm` (ES4; PDF schema 93): absent, or two sizes, each
 * a number in range or null (Auto). Also a markup type's kind style.
 */
export function lineEndSizesErrors(sizes: unknown, where: string): string[] {
  if (sizes === undefined) return []
  return Array.isArray(sizes) &&
    sizes.length === 2 &&
    sizes.every((size) => size === null || isPdfEndSizeMm(size))
    ? []
    : [`${where} needs its end sizes as two of ${END_SIZE_RANGE} or Auto, or none.`]
}

/**
 * The errors of a saved fill pattern (schema 45); empty when valid. Any markup kind may carry one
 * (it draws only on `PDF_FILL_PATTERN_KINDS`).
 */
export function fillPatternErrors(pattern: unknown, where: string): string[] {
  if (!isPlainObject(pattern)) return [`${where} needs a fill pattern as an object, or none.`]
  const errors = unsupported(`The fill pattern of ${where}`, pattern, FILL_PATTERN_KEYS)
  if (!isDraftingFillPattern(pattern.pattern))
    errors.push(`${where} needs a drafting pattern for its fill pattern.`)
  if (!isMarkupColor(pattern.color)) errors.push(`${where} needs a fill pattern color as #rrggbb.`)
  if (
    !isFiniteNumber(pattern.spacingMm) ||
    pattern.spacingMm <= 0 ||
    pattern.spacingMm > PDF_FILL_PATTERN_LIMITS.maxSpacingMm
  )
    errors.push(
      `${where} needs a fill pattern spacing above 0 and at most ${PDF_FILL_PATTERN_LIMITS.maxSpacingMm} mm.`,
    )
  if (!isFiniteNumber(pattern.angleDeg)) errors.push(`${where} needs a fill pattern angle.`)
  if (!isOneOf(PDF_FILL_PATTERN_UNITS, pattern.units))
    errors.push(`${where} needs fill pattern units (paper).`)
  return errors
}

export function fontErrors(font: unknown, where: string): string[] {
  if (!isPlainObject(font)) return [`${where} needs a font.`]
  const errors = unsupported(`The font of ${where}`, font, FONT_KEYS)
  if (!isOneOf(PDF_FONT_FAMILIES, font.family)) errors.push(`${where} needs a font family.`)
  // Positive as before schema 4, so an upgraded markup is never refused; runs clamp to the limits.
  if (!isFiniteNumber(font.sizePt) || font.sizePt <= 0)
    errors.push(`${where} needs a positive font size.`)
  if (
    typeof font.bold !== 'boolean' ||
    typeof font.italic !== 'boolean' ||
    typeof font.underline !== 'boolean' ||
    typeof font.strike !== 'boolean'
  )
    errors.push(`${where} needs its bold, italic, underline and strikethrough flags.`)
  if (!isMarkupColor(font.color)) errors.push(`${where} needs a text color as #rrggbb.`)
  if (!isOneOf(PDF_TEXT_ALIGNMENTS, font.align)) errors.push(`${where} needs a text alignment.`)
  if (
    !isFiniteNumber(font.lineSpacing) ||
    font.lineSpacing < RICH_TEXT_LIMITS.minLineSpacing ||
    font.lineSpacing > RICH_TEXT_LIMITS.maxLineSpacing
  )
    errors.push(`${where} needs a line spacing from 0.5 to 10.`)
  return errors
}

function geometryErrors(geometry: unknown, kind: PdfMarkupKind, where: string): string[] {
  if (!isPlainObject(geometry)) return [`${where} needs its geometry.`]
  const errors = unsupported(`The geometry of ${where}`, geometry, GEOMETRY_KEYS[kind])
  const g = geometry
  if (kind === 'text-box' || kind === 'callout') errors.push(...textFrameErrors(g, where))
  switch (kind) {
    case 'pen':
    case 'highlighter':
      if (!Array.isArray(g.strokes) || !g.strokes.length)
        errors.push(`${where} needs at least one stroke.`)
      else if (!g.strokes.every((stroke) => pointListValid(stroke, 2)))
        errors.push(`${where} needs strokes of at least two finite points.`)
      if (g.drawn !== undefined) errors.push(...inkDrawnErrors(g.drawn, g.strokes, where))
      break
    case 'text-markup':
      if (!isOneOf(PDF_TEXT_MARKUP_VARIANTS, g.variant))
        errors.push(`${where} needs highlight, underline or strikeout.`)
      if (!Array.isArray(g.quads) || !g.quads.length)
        errors.push(`${where} needs at least one text quad.`)
      else if (!g.quads.every((quad) => Array.isArray(quad) && pointListValid(quad, 4, 4)))
        errors.push(`${where} needs quads of four finite points.`)
      if (typeof g.text !== 'string') errors.push(`${where} needs the text it covers.`)
      if (g.note !== null) errors.push(...attachedNoteErrors(g.note, where))
      break
    case 'line':
    case 'arrow':
      if (!isPoint2(g.start) || !isPoint2(g.end)) errors.push(`${where} needs two finite points.`)
      if (
        !Array.isArray(g.lineEnds) ||
        g.lineEnds.length !== 2 ||
        !g.lineEnds.every((end) => isOneOf(PDF_LINE_ENDS, end))
      )
        errors.push(`${where} needs a start and an end line end.`)
      errors.push(...lineEndSizesErrors(g.endSizesMm, where))
      break
    case 'polyline':
    case 'polygon':
    case 'cloud': {
      const fewest = MIN_POINTS[kind] ?? 2
      if (!pointListValid(g.points, fewest))
        errors.push(`${where} needs at least ${fewest === 2 ? 'two' : 'three'} finite points.`)
      else if (kind !== 'cloud')
        errors.push(...bulgeErrors(g.points as unknown[], kind === 'polygon', where))
      if (kind === 'cloud') errors.push(...arcLengthErrors(g.arcLengthMm, where))
      break
    }
    case 'rectangle':
    case 'ellipse':
      errors.push(...boxErrors(g.box, where))
      if (typeof g.cloudy !== 'boolean') errors.push(`${where} needs its cloudy flag.`)
      errors.push(...arcLengthErrors(g.arcLengthMm, where))
      break
    case 'text-box':
    case 'callout':
      errors.push(...boxErrors(g.box, where))
      errors.push(...leaderErrors(g.leaders, where))
      if (g.leaderEnd !== undefined && !isOneOf(PDF_LINE_ENDS, g.leaderEnd))
        errors.push(`${where} needs a known leader end or none.`)
      if (g.leaderEndSizeMm !== undefined && !isPdfEndSizeMm(g.leaderEndSizeMm))
        errors.push(`${where} needs a leader end size of ${END_SIZE_RANGE}, or none.`)
      break
    case 'note': {
      if (!isPoint2(g.anchor)) errors.push(`${where} needs a finite anchor point.`)
      const contentErrors = richTextErrors(g.content, PDF_FONT_FAMILIES, where)
      errors.push(...contentErrors)
      if (!contentErrors.length && !hasRichTextContent(g.content as RichText))
        errors.push(`${where} needs its text.`)
      errors.push(...notePopupErrors(g.popup, where))
      break
    }
    case 'stamp':
      errors.push(...boxErrors(g.box, where))
      errors.push(...stampSourceErrors(g.source, where))
      if (g.outline !== undefined) errors.push(...snapshotOutlineErrors(g, where))
      if (g.colors !== undefined) {
        if (!isPlainObject(g.source) || g.source.kind !== 'snapshot')
          errors.push(`${where} saves a color mode on a snapshot only.`)
        else errors.push(...pictureColorsErrors(g.colors, where))
      }
      break
    case 'image':
      errors.push(...boxErrors(g.box, where))
      if (!isAssetId(g.assetId)) errors.push(`${where} needs an image asset id (SHA-256 hex).`)
      if (!isOneOf(PDF_IMAGE_MEDIA_TYPES, g.mediaType))
        errors.push(`${where} needs a PNG or JPEG image.`)
      if (!positiveInteger(g.pixelWidth) || !positiveInteger(g.pixelHeight))
        errors.push(`${where} needs its pixel size.`)
      if (g.crop !== undefined && !isImageCrop(g.crop))
        errors.push(`${where} needs a crop inside its picture with a positive size.`)
      if (
        (g.flipX !== undefined && g.flipX !== true) ||
        (g.flipY !== undefined && g.flipY !== true)
      )
        errors.push(`${where} saves a flip only when it is flipped.`)
      // pdf-images-for-agents.md, PIA-4 (schema 92): the base name of the file it came from.
      if (g.fileName !== undefined && !isImageFileName(g.fileName))
        errors.push(
          `${where} needs a file name of 1 to ${PDF_IMAGE_FILE_NAME_MAX} characters, without a folder.`,
        )
      break
    case 'link':
      errors.push(...linkHotspotErrors(g, where), ...linkActionErrors(g.action, where))
      // LK10 (schema 34): its look.
      if (!isOneOf(PDF_LINK_APPEARANCES, g.appearance))
        errors.push(`${where} needs a hidden, outline, underline or highlight appearance.`)
      if (!isOneOf(PDF_LINK_HOVERS, g.hover))
        errors.push(`${where} needs a hover of none, outline or invert.`)
      break
    case 'zone':
      errors.push(...loopErrors(g, where))
      break
    default:
      errors.push(...measurementGeometryErrors(g, kind, where))
  }
  return errors
}

/** A crop in fractions of the picture: inside 0 to 1 (a rounding's width beyond), positive size. */
/** A saved image file name: a base name (`imageFileBaseName` leaves it as it is). */
function isImageFileName(value: unknown): boolean {
  return typeof value === 'string' && imageFileBaseName(value) === value
}

function isImageCrop(value: unknown): boolean {
  if (!isPlainObject(value)) return false
  if (Object.keys(value).some((key) => !['x', 'y', 'width', 'height'].includes(key))) return false
  const { x, y, width, height } = value as Record<string, unknown>
  if (![x, y, width, height].every((part) => typeof part === 'number' && Number.isFinite(part)))
    return false
  const [cx, cy, cw, ch] = [x, y, width, height] as number[]
  const slack = 1e-9
  return cx >= 0 && cy >= 0 && cw > 0 && ch > 0 && cx + cw <= 1 + slack && cy + ch <= 1 + slack
}

const positiveInteger = (value: unknown): boolean =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/**
 * A polygon snapshot's outline (schema 51): on a snapshot only, at least three points in fractions
 * of the box (0 to 1, a rounding's width beyond).
 */
function snapshotOutlineErrors(g: Record<string, unknown>, where: string): string[] {
  if (!isPlainObject(g.source) || g.source.kind !== 'snapshot')
    return [`${where} saves an outline on a snapshot only.`]
  const slack = 1e-6
  const inside = (value: number) => value >= -slack && value <= 1 + slack
  if (
    !pointListValid(g.outline, SNAPSHOT_OUTLINE_MIN_POINTS) ||
    !(g.outline as Record<string, unknown>[]).every(
      (point) =>
        !unsupportedKeys(point, ['x', 'y']).length &&
        inside(point.x as number) &&
        inside(point.y as number),
    )
  )
    return [`${where} needs an outline of at least three points inside its box.`]
  return []
}

const PICTURE_COLOR_KEYS = keysOf<PdfPictureColors>()([
  'mode',
  'threshold',
  'color',
  'rows',
  'whiteTransparent',
])
const PICTURE_COLOR_ROW_KEYS = keysOf<PdfPictureColorRow>()(['from', 'to', 'tolerance'])

/**
 * A picture's color mode (schema 52): a known mode, its own fields only (a threshold 0 to 1 for
 * Black & White, a color for Colorize, rows for Modify Colors, each a color to a color or none
 * within a tolerance of 0 to 255), and White transparent. Also a stamp type's `pictureColors`.
 */
export function pictureColorsErrors(colors: unknown, where: string): string[] {
  if (!isPlainObject(colors) || !isOneOf(PDF_PICTURE_COLOR_MODES, colors.mode))
    return [`${where} needs a color mode of none, grayscale, black-and-white, colorize or modify.`]
  const errors = unsupported(`The color mode of ${where}`, colors, PICTURE_COLOR_KEYS)
  if (typeof colors.whiteTransparent !== 'boolean')
    errors.push(`${where} needs White transparent on or off.`)
  const only = (key: string, mode: PdfPictureColorMode) => {
    if (colors[key] !== undefined && colors.mode !== mode)
      errors.push(`${where} saves "${key}" in the ${mode} color mode only.`)
  }
  only('threshold', 'black-and-white')
  only('color', 'colorize')
  only('rows', 'modify')
  const t = colors.threshold
  if (t !== undefined && (!isFiniteNumber(t) || t < 0 || t > 1))
    errors.push(`${where} needs a black and white threshold from 0 to 1.`)
  if (colors.color !== undefined && !isMarkupColor(colors.color))
    errors.push(`${where} needs a colorize color as #rrggbb.`)
  if (colors.rows !== undefined) {
    if (!Array.isArray(colors.rows)) errors.push(`${where} needs its color rows as a list.`)
    else
      for (const row of colors.rows as unknown[])
        if (
          !isPlainObject(row) ||
          unsupportedKeys(row, PICTURE_COLOR_ROW_KEYS).length ||
          !isMarkupColor(row.from) ||
          (row.to !== null && !isMarkupColor(row.to)) ||
          !isFiniteNumber(row.tolerance) ||
          row.tolerance < 0 ||
          row.tolerance > 255
        ) {
          errors.push(
            `${where} needs each color row as a #rrggbb color to a color or none, within 0 to 255.`,
          )
          break
        }
  }
  return errors
}

function stampSourceErrors(source: unknown, where: string): string[] {
  if (!isPlainObject(source) || !isOneOf(PDF_STAMP_SOURCE_KINDS, source.kind))
    return [`${where} needs a standard, custom, snapshot or signature stamp.`]
  const errors = unsupported(`The stamp of ${where}`, source, STAMP_SOURCE_KEYS[source.kind])
  if (source.kind === 'standard') {
    if (!isOneOf(PDF_STANDARD_STAMP_IDS, source.standardId))
      errors.push(`${where} needs a known standard stamp.`)
    return errors
  }
  if (source.kind === 'signature') {
    errors.push(...signatureSourceErrors(source, where))
    return errors
  }
  if (source.kind === 'custom' && !isNonBlankText(source.name))
    errors.push(`${where} needs its stamp name.`)
  if (!isAssetId(source.assetId)) errors.push(`${where} needs a stamp asset id (SHA-256 hex).`)
  if (!isOneOf(PDF_STAMP_MEDIA_TYPES, source.mediaType))
    errors.push(`${where} needs a PDF, PNG or JPEG stamp file.`)
  return errors
}

/**
 * A placed signature (schema 6): the signer's name, which mark it copies and its art, a picture in
 * the asset store (an object with an `assetId`) or vector art.
 */
function signatureSourceErrors(source: Record<string, unknown>, where: string): string[] {
  const errors: string[] = []
  if (!isNonBlankText(source.name)) errors.push(`${where} needs the signer's name.`)
  if (!isOneOf(PDF_SIGNATURE_MARK_ROLES, source.mark))
    errors.push(`${where} needs a signature or initials mark.`)
  const { art } = source
  if (!isPlainObject(art) || !('assetId' in art)) {
    errors.push(...vectorArtErrors(art, where))
    return errors
  }
  errors.push(...unsupported(`The signature picture of ${where}`, art, SIGNATURE_PICTURE_KEYS))
  if (!isAssetId(art.assetId)) errors.push(`${where} needs a signature asset id (SHA-256 hex).`)
  if (!isOneOf(PDF_IMAGE_MEDIA_TYPES, art.mediaType))
    errors.push(`${where} needs a PNG or JPEG signature picture.`)
  return errors
}

const NOTE_POPUP_KEYS = keysOf<PdfNotePopup>()(['box', 'open'])
const NOTE_POPUP_BOX_KEYS = keysOf<PdfNotePopupBox>()(['x', 'y', 'widthMm', 'heightMm'])
const ATTACHED_NOTE_KEYS = keysOf<PdfAttachedNote>()(['content', 'popup'])

/** A note's popup: a finite box of positive size and its open state. */
function notePopupErrors(popup: unknown, where: string): string[] {
  if (!isPlainObject(popup)) return [`${where} needs its popup.`]
  const errors = unsupported(`The popup of ${where}`, popup, NOTE_POPUP_KEYS)
  const box = popup.box
  if (!isPlainObject(box)) errors.push(`${where} needs its popup box.`)
  else {
    errors.push(...unsupported(`The popup box of ${where}`, box, NOTE_POPUP_BOX_KEYS))
    if (!isFiniteNumber(box.x) || !isFiniteNumber(box.y))
      errors.push(`${where} needs a finite popup corner.`)
    if (!isFiniteNumber(box.widthMm) || box.widthMm <= 0)
      errors.push(`${where} needs a positive popup width.`)
    if (!isFiniteNumber(box.heightMm) || box.heightMm <= 0)
      errors.push(`${where} needs a positive popup height.`)
  }
  if (typeof popup.open !== 'boolean') errors.push(`${where} needs its popup open or closed.`)
  return errors
}

/** A text markup's note (N17): rich text (it may be blank) and its popup; or null. */
function attachedNoteErrors(note: unknown, where: string): string[] {
  if (!isPlainObject(note)) return [`${where} needs a note or null.`]
  return [
    ...unsupported(`The note of ${where}`, note, ATTACHED_NOTE_KEYS),
    ...richTextErrors(note.content, PDF_FONT_FAMILIES, `the note of ${where}`),
    ...notePopupErrors(note.popup, `the note of ${where}`),
  ]
}

/** The content and fitting of a text box or callout: valid rich text with a non-blank character. */
function textFrameErrors(g: Record<string, unknown>, where: string): string[] {
  const errors = richTextErrors(g.content, PDF_FONT_FAMILIES, where)
  if (!errors.length && !hasRichTextContent(g.content as RichText))
    errors.push(`${where} needs its text.`)
  if (!isOneOf(PDF_TEXT_FITS, g.fit)) errors.push(`${where} needs Grow or Fixed.`)
  if (!isOneOf(PDF_TEXT_VERTICAL_ALIGNMENTS, g.verticalAlign))
    errors.push(`${where} needs a vertical alignment.`)
  if (!isFiniteNumber(g.paddingMm) || g.paddingMm < 0)
    errors.push(`${where} needs a padding of zero or more.`)
  return errors
}

/**
 * A polyline's or polygon's arcs (PDF schema 11): a point may hold a finite `bulge` (the segment it
 * starts is an arc) and nothing else beside `x` and `y`; a polyline's last point none.
 */
function bulgeErrors(points: readonly unknown[], closed: boolean, where: string): string[] {
  const errors: string[] = []
  points.forEach((point, index) => {
    const record = point as Record<string, unknown>
    if (unsupportedKeys(record, ['x', 'y', 'bulge']).length)
      errors.push(`${where} has a point with an unsupported field.`)
    else if (record.bulge !== undefined) {
      if (!isFiniteNumber(record.bulge) || record.bulge === 0)
        errors.push(`${where} needs a finite, non-zero bulge or none.`)
      else if (!closed && index === points.length - 1)
        errors.push(`${where} cannot bend past its last point.`)
    }
  })
  return errors
}

const INK_DRAWN_KEYS = keysOf<PdfInkDrawn>()(['strokes', 'straight', 'smoothing', 'mmPerPixel'])

/**
 * The errors of a pen or highlighter markup's strokes as drawn (schema 44): one drawn stroke of two
 * or more points per shown stroke, each with its straight segments' indices ascending inside it, a
 * smoothing from 0 to 100 and a positive mm per px.
 */
function inkDrawnErrors(drawn: unknown, strokes: unknown, where: string): string[] {
  if (!isPlainObject(drawn)) return [`${where} needs its strokes as drawn.`]
  const errors = unsupported(`The strokes as drawn of ${where}`, drawn, INK_DRAWN_KEYS)
  const count = Array.isArray(strokes) ? strokes.length : -1
  if (
    !Array.isArray(drawn.strokes) ||
    drawn.strokes.length !== count ||
    !drawn.strokes.every((stroke) => pointListValid(stroke, 2))
  )
    errors.push(`${where} needs one drawn stroke of at least two finite points per stroke.`)
  else if (
    !Array.isArray(drawn.straight) ||
    drawn.straight.length !== count ||
    !drawn.straight.every((indices, s) => {
      const last = (drawn.strokes as unknown[][])[s].length - 2
      return (
        Array.isArray(indices) &&
        indices.every(
          (index, i) =>
            Number.isInteger(index) &&
            index >= 0 &&
            index <= last &&
            (i === 0 || index > indices[i - 1]),
        )
      )
    })
  )
    errors.push(`${where} needs the straight segments of each drawn stroke in order.`)
  if (!isFiniteNumber(drawn.smoothing) || drawn.smoothing < 0 || drawn.smoothing > 100)
    errors.push(`${where} needs a smoothing from 0 to 100.`)
  if (!isFiniteNumber(drawn.mmPerPixel) || drawn.mmPerPixel <= 0)
    errors.push(`${where} needs the positive mm per pixel its strokes were drawn at.`)
  return errors
}

function pointListValid(points: unknown, fewest: number, most = Number.POSITIVE_INFINITY): boolean {
  return (
    Array.isArray(points) &&
    points.length >= fewest &&
    points.length <= most &&
    points.every((point) => isPoint2(point))
  )
}

/**
 * The errors of a text box's or callout's leaders: a list of branches, each on a box side no other
 * branch takes, with a finite knee and at least one finite tip.
 */
function leaderErrors(leaders: unknown, where: string): string[] {
  if (!Array.isArray(leaders)) return [`${where} needs its leader list.`]
  const errors: string[] = []
  const sides = new Set<unknown>()
  leaders.forEach((branch: unknown, index) => {
    const at = `Leader ${index + 1} of ${where}`
    if (!isPlainObject(branch)) {
      errors.push(`${at} must be an object.`)
      return
    }
    errors.push(...unsupported(at, branch, LEADER_KEYS))
    if (!isOneOf(PDF_BOX_SIDES, branch.side)) errors.push(`${at} needs a box side.`)
    else if (sides.has(branch.side))
      errors.push(`${where} has two leader branches on its ${branch.side} side.`)
    sides.add(branch.side)
    if (!isPoint2(branch.knee)) errors.push(`${at} needs a finite knee.`)
    if (!Array.isArray(branch.tips) || !branch.tips.length || !branch.tips.every(isPoint2))
      errors.push(`${at} needs at least one finite tip.`)
  })
  return errors
}

function boxErrors(box: unknown, where: string): string[] {
  if (!isPlainObject(box)) return [`${where} needs its box.`]
  const errors = unsupported(`The box of ${where}`, box, BOX_KEYS)
  if (!isPoint2(box.center)) errors.push(`${where} needs a finite box center.`)
  if (!isFiniteNumber(box.widthMm) || box.widthMm <= 0)
    errors.push(`${where} needs a positive box width.`)
  if (!isFiniteNumber(box.heightMm) || box.heightMm <= 0)
    errors.push(`${where} needs a positive box height.`)
  if (!isFiniteNumber(box.rotationDeg) || box.rotationDeg < 0 || box.rotationDeg >= 360)
    errors.push(`${where} needs a rotation from 0 up to 360 degrees.`)
  return errors
}

function arcLengthErrors(arcLengthMm: unknown, where: string): string[] {
  return isFiniteNumber(arcLengthMm) && arcLengthMm > 0
    ? []
    : [`${where} needs a positive cloud arc length.`]
}

const GENERATED_TAG_KEYS = keysOf<PdfGeneratedLinkTag>()(['batchLinkRunId', 'matchedText'])
const COMPARE_TAG_KEYS = keysOf<PdfCompareTag>()(['runId', 'side', 'change'])
const LINK_VIEW_KEYS = keysOf<PdfLinkView>()(['centerMm', 'zoom'])
const LINK_REGION_KEYS = keysOf<PdfLinkRegion>()(['kind', 'boxMm', 'from'])
const LINK_BOX_KEYS = keysOf<PdfLinkBoxMm>()(['minX', 'minY', 'maxX', 'maxY'])
const LINK_REGION_SOURCE_KEYS = keysOf<PdfLinkRegionSource>()(['sheet', 'detail', 'title'])
const LINK_ACTION_KEYS = {
  page: ['kind', 'pageId', 'view'],
  document: ['kind', 'documentId', 'fileName', 'relativePath', 'pageLabel', 'pageIndex', 'region'],
  url: ['kind', 'url'],
} as const

/**
 * A region target (schema 34): a box of positive size and, when it was picked from the drawing
 * index, the view it came from (its sheet, its detail number or none, and its title when it has
 * one).
 */
export function linkRegionErrors(region: unknown, where: string): string[] {
  if (!isPlainObject(region) || region.kind !== 'region') return [`${where} needs a target region.`]
  const errors = unsupported(`The target region of ${where}`, region, LINK_REGION_KEYS)
  const box = region.boxMm
  if (!isPlainObject(box)) errors.push(`${where} needs the box of its target region.`)
  else {
    errors.push(...unsupported(`The target region box of ${where}`, box, LINK_BOX_KEYS))
    if (
      ![box.minX, box.minY, box.maxX, box.maxY].every(isFiniteNumber) ||
      !((box.maxX as number) > (box.minX as number)) ||
      !((box.maxY as number) > (box.minY as number))
    )
      errors.push(`${where} needs a target region of positive size.`)
  }
  const from = region.from
  if (from !== undefined) {
    if (!isPlainObject(from)) errors.push(`${where} needs the view its region came from or none.`)
    else {
      errors.push(...unsupported(`The region source of ${where}`, from, LINK_REGION_SOURCE_KEYS))
      if (!isNonBlankText(from.sheet)) errors.push(`${where} needs the sheet its region came from.`)
      if (from.detail !== null && !isNonBlankText(from.detail))
        errors.push(`${where} needs the detail number its region came from, or none.`)
      if (from.title !== undefined && !isNonBlankText(from.title))
        errors.push(`${where} needs the title of the view its region came from, or none.`)
    }
  }
  return errors
}

/** A link's hotspot (schema 9, L1): a box for a rectangle or ellipse, a polygon's points. */
function linkHotspotErrors(g: Record<string, unknown>, where: string): string[] {
  if (!isOneOf(PDF_LINK_SHAPES, g.shape))
    return [`${where} needs a rectangle, ellipse or polygon hotspot.`]
  if (g.shape === 'polygon') {
    const errors = g.box === undefined ? [] : [`${where} is a polygon and saves no box.`]
    if (!pointListValid(g.points, 3)) errors.push(`${where} needs at least three finite points.`)
    return errors
  }
  const errors = g.points === undefined ? [] : [`${where} is a ${g.shape} and saves no points.`]
  errors.push(...boxErrors(g.box, where))
  return errors
}

/** A URL a link may open: an absolute http, https or mailto URL without surrounding spaces (L1). */
export function isLinkUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value !== value.trim()) return false
  try {
    return isOneOf(PDF_LINK_URL_PROTOCOLS, new URL(value).protocol)
  } catch {
    return false
  }
}

/** A link's action (schema 9, L1). A page target is not checked against the pages (L2). */
function linkActionErrors(action: unknown, where: string): string[] {
  if (!isPlainObject(action) || !isOneOf(PDF_LINK_ACTION_KINDS, action.kind))
    return [`${where} needs a page, document or URL action.`]
  const errors = unsupported(`The action of ${where}`, action, LINK_ACTION_KEYS[action.kind])
  switch (action.kind) {
    case 'page':
      if (!isSafeId(action.pageId)) errors.push(`${where} needs the id of its target page.`)
      if (action.view !== undefined) {
        const view = action.view
        if (!isPlainObject(view)) errors.push(`${where} needs a target view or none.`)
        else if (view.kind !== undefined) errors.push(...linkRegionErrors(view, where))
        else {
          errors.push(...unsupported(`The target view of ${where}`, view, LINK_VIEW_KEYS))
          if (!isPoint2(view.centerMm)) errors.push(`${where} needs a finite view center.`)
          if (!isFiniteNumber(view.zoom) || view.zoom <= 0)
            errors.push(`${where} needs a positive view zoom.`)
        }
      }
      break
    case 'document':
      if (action.documentId !== null && !isSafeId(action.documentId))
        errors.push(`${where} needs the id of its target document or none.`)
      if (!isNonBlankText(action.fileName)) errors.push(`${where} needs its target's file name.`)
      if (action.relativePath !== undefined && !isNonBlankText(action.relativePath))
        errors.push(`${where} needs a relative path or none.`)
      if (action.pageLabel !== undefined && typeof action.pageLabel !== 'string')
        errors.push(`${where} needs a target page label or none.`)
      if (
        action.pageIndex !== undefined &&
        !(
          typeof action.pageIndex === 'number' &&
          Number.isSafeInteger(action.pageIndex) &&
          action.pageIndex >= 0
        )
      )
        errors.push(`${where} needs a target page index of zero or more, or none.`)
      if (action.region !== undefined) errors.push(...linkRegionErrors(action.region, where))
      break
    case 'url':
      if (!isLinkUrl(action.url)) errors.push(`${where} needs an http, https or mailto URL.`)
      break
  }
  return errors
}

function generatedTagErrors(tag: unknown, where: string): string[] {
  if (!isPlainObject(tag)) return [`${where} needs its Batch Link tag as an object.`]
  const errors = unsupported(`The Batch Link tag of ${where}`, tag, GENERATED_TAG_KEYS)
  if (!isSafeId(tag.batchLinkRunId)) errors.push(`${where} needs the id of its Batch Link run.`)
  if (!isNonBlankText(tag.matchedText)) errors.push(`${where} needs the text it matched.`)
  return errors
}

function compareTagErrors(tag: unknown, where: string): string[] {
  if (!isPlainObject(tag)) return [`${where} needs its Compare tag as an object.`]
  const errors = unsupported(`The Compare tag of ${where}`, tag, COMPARE_TAG_KEYS)
  if (!isSafeId(tag.runId)) errors.push(`${where} needs the id of its Compare run.`)
  if (!isOneOf(PDF_COMPARE_SIDES, tag.side)) errors.push(`${where} needs the older or newer side.`)
  if (!isOneOf(PDF_COMPARE_CHANGES, tag.change))
    errors.push(`${where} needs an added, removed or changed region.`)
  return errors
}
