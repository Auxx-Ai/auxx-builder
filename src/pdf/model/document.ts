/**
 * The saved PDF document (PDF-1 brief, P1-f and decision 6). Coordinates on a page are millimetres
 * with the origin at the lower-left corner of the unrotated page (PDF user space × `MM_PER_POINT` ×
 * `UserUnit`), Y up. A page's rotation is applied on display only, so what lies on a page keeps its
 * place when the page is turned.
 */
import type { ColorPalette } from '../../config/color-palette'
import type { DrawingPhase } from '../../guides/phase'
import type { TakeoffGuideState } from '../../guides/project-state'
import type { PdfEntryHeader } from '../../persistence/library-entry'
import type { PdfAutoSetupMark } from './auto-setup-mark'
import type { PdfCalibration } from './calibration'
import type { PdfFormValues } from './form'
import type { PdfGuideLine, PdfRulerUnits } from './guide-line'
import type { PdfOwnedForm } from './owned-form'
import type { PdfField } from './field'
import type { PdfMarkupGroup } from './group'
import type { PdfHeaderFooter } from './header-footer'
import { DEFAULT_MARKUP_LAYER_ID, DEFAULT_MARKUP_STATUS_ID, type PdfMarkup } from './markup'
import type { PdfMarkupsListSetup } from './markups-list'
import type { PdfMeasurementType } from './measurement-type'
import type { PdfMarkupType } from './markup-type'
import type { PdfPageAlignment } from './page-alignment'
import type { PdfTakeoffFolder, PdfTakeoffSummarySetup, PdfTakeoffView } from './takeoff'

/**
 * The PDF schema this build writes, `PDF_CHAIN.current` (`pdf-steps.ts`; schema 96 is also the
 * oldest read; the step modules named below were removed with it) (96: eight new text families
 * (`osifont`, `arimo`, `arimo-narrow`, `tinos`, `cousine`, `carlito`, `caladea`, `gelasio`)
 * wherever a family is saved, `upgrade-v95.ts`; 95: a dimension (Length) measurement type's Snap
 * distance, `snapDistanceMm` in paper mm, optional, `upgrade-v94.ts`; 94: a label's leader drawn as
 * an elbow, `elbow` on `labelLeader`, `upgrade-v93.ts`; 93: an end mark's own size in paper mm,
 * `endSizesMm` on lines and arrows, `leaderEndSizeMm` on text boxes and callouts, `endMarkSizeMm`
 * on dimension measurements and their types, the same on markup types, all optional,
 * `upgrade-v92.ts`; 92: the file an image markup was placed from, `fileName` on `PdfImageGeometry`,
 * optional, `upgrade-v91.ts`; 91: a family carries no pricing, the Extras the old rule read are
 * marked `extra` and a family's record is kept as its `classRecord`, `upgrade-v90.ts`; 90: a
 * field's `workItem`, `upgrade-v89.ts` (90 and 91 were 89 and 90 before the merge with main); 89:
 * labels 18 pt by default, the 10 pt of before written onto the labelled markups, zones and markup
 * types saved without a label font, `upgrade-v88.ts`; 88: a family's `drawnAs`,
 * concrete-template-fields.md bug 7, `upgrade-v87.ts`; 87: the fixed hole kinds and size rule
 * removed, `upgrade-v86.ts`; 86: the system Levels field's `level`, `names` and `discipline`,
 * `upgrade-v85.ts`; 85: repairs of records stamped past a step they missed, a link's
 * `style.fillOpacity` first, `upgrade-v84.ts`; 84: a field of kind `rows`, its variables and rows
 * as a value, `upgrade-v83.ts`; 83: Placement and a negative Offset, `upgrade-v82.ts`; 82: a bare
 * number beside a quantity in a field formula gets its unit, `upgrade-v81.ts`; 81: a slope arrow on
 * a varying field, `varyingArrows`, `upgrade-v80.ts`; 80: varying fields, folds and the Volume
 * presets on `[Solid area]`, `upgrade-v79.ts`; 79: a Linear's segment values,
 * `PdfMeasureVertex.segment`, `upgrade-v78.ts`; 78: a pricing names only what prices it,
 * `upgrade-v77.ts`; 77: where a Length's witness lines start, `witnessAMm` and `witnessBMm`,
 * `upgrade-v76.ts`; 76: a field's `readOnly` and formulas on zones and in what a choice brings,
 * `upgrade-v75.ts`; 75: takeoff fields, `records.fields` and the values they hold in place of
 * category sets, set properties, inputs, Formulas, edge tags and multipliers, with the "What
 * changed on upgrade" note, `upgrade-v74.ts`; 74: a zone's several categories, `categories` in
 * place of `zoneSetId` and `name`, pdf-zone-category-picker.md step 2; 73: a zone's color only as
 * an override of its value's swatch; 72: the inch length units and a type's area and volume format;
 * 71: a category set limited to families; 70: the items of a count holding values of their own,
 * item groups in its geometry; 69: a label's arc leader; 68: the condition a blockout belongs to;
 * 67: several values of the Levels set on a markup; 66: Depth, Height, Deduct and Waste as inputs,
 * Volume, Wall area and Contact area as formulas; 65: a folder's and a category set's link to a
 * cost book's takeoff template, with the set's properties and values keeping their template ids;
 * 78: a pricing names only its record and Lines by, what it read is in `fieldDefaults`,
 * `upgrade-v77.ts`; 64: ids behind a pricing's names and what an input field answers; 63: a
 * required input; 62: a Linear band saved with no fill takes a soft one, its line the border; 61: a
 * linked item across a seam, `seamItemId` on a measurement, `seamEdge` on the vertex of a cut edge
 * and `seamHole` on an edge of a hole the cut opened; 60: a fill opacity of its own,
 * `style.fillOpacity`, on every saved style; 59: a label's own rotation; 58: a count condition's
 * attached faces and size as projection, and a condition's zone opt-out; 57: a perimeter's Height
 * and Deduct, giving its Wall area; 56: a measurement label's family, background and Follow line,
 * and a zone's label font; 55: a stamp type's color mode kept in step on its snapshots, an own
 * color mode in `ownStyle`; 54: a label's background color, `labelFont.background`; 53: markup type
 * fonts, the label font of labelled plain markups and their types, and kind fields on markup types;
 * 52: a snapshot's color mode; 51: a snapshot's border and fill; 50: notes with rich text and a
 * popup, text markups with a note).
 */
export const PDF_SCHEMA_VERSION = 96
import type { PdfOutlineEntry } from './outline'
import type { PdfSavedScale } from './saved-scale'
import type { PdfVisualSearch } from '../visual-search/saved'
import type { Point2 } from '../../geometry/vec2'

/** Clockwise page rotation in degrees, as the PDF's `/Rotate`. */
export type PdfPageRotation = 0 | 90 | 180 | 270
export const PDF_PAGE_ROTATIONS: readonly PdfPageRotation[] = [0, 90, 180, 270]

export interface PdfSource {
  /** SHA-256 of the PDF's bytes in lowercase hex: the key in the asset store. */
  assetId: string
  fileName: string
  byteLength: number
  /** Pages of the source file. */
  pageCount: number
  /**
   * The derived drawing copy: the source minus the imported annotations, written once per import
   * and kept in the asset store (SHA-256 hex). Tiles and linework read it when present; Export and
   * `.auxx` keep using `assetId`. Absent: draw the source.
   */
  drawingAssetId?: string
}

/**
 * Reserved, always empty: since schema 3 scale regions are calibrations in `records.calibrations`
 * (`calibration.ts`), so a page's list stays empty in every schema.
 */
export type PdfScaleRegion = never

export interface PdfPage {
  /** Stable and independent of the order: reordering or inserting pages never changes it. */
  id: string
  /** The page of the source file, from 0. */
  sourceIndex: number
  /** The page's label (the PDF's page labels, or its number from 1). */
  label: string
  /** Size of the unrotated page, mm. */
  widthMm: number
  heightMm: number
  rotation: PdfPageRotation
  scaleRegions: PdfScaleRegion[]
  /**
   * The page this one replaced in a slip sheet (schema 10): its earlier version, kept in
   * `PdfDocument.pageVersions`. Absent: the page has no earlier version.
   */
  previousVersionId?: string
  /**
   * Set on an earlier version only (schema 10; every page of `PdfDocument.pageVersions` has it,
   * none of `pages`): the page that replaced it.
   */
  supersededBy?: string
  /**
   * Set when the page's label was set by Auto-setup (`auto-setup-mark.ts`); absent: the file's or
   * the user's label.
   */
  autoSetup?: PdfAutoSetupMark
  /**
   * The issue this page came with (schema 41): set on a page a slip sheet brought in, replacing a
   * sheet or added, when the slip sheet named its issue ("Bulletin 3", Oct 21). An earlier version
   * keeps the issue it came with.
   */
  issue?: PdfPageIssue
  /**
   * The rulers' origin on this page (schema 47; `guide-line.ts`), page mm. Absent: the page's top
   * left as shown.
   */
  rulerOrigin?: Point2
  /**
   * What the rulers of this page read (schema 47, RG2): `real` or `paper`. Absent: real units where
   * the page or scale region is calibrated, paper elsewhere.
   */
  rulerUnits?: PdfRulerUnits
}

/** `PdfPage.issue` (schema 41): the issue's name, its ISO date and the issue PDF's document. */
export interface PdfPageIssue {
  name: string
  /** ISO 8601 date (`2026-10-21`). */
  date: string
  /** The issue PDF kept in the project (role `issue` or a re-issue's source); absent: not kept. */
  documentId?: string
}

/** A saved scale (schema 17): `saved-scale.ts`. */
export type { PdfSavedScale } from './saved-scale'

/** A markup (schema 2): `markup.ts`. */
export type { PdfMarkup } from './markup'

/** A markup status (plan decision 9: Bluebeam's defaults seeded, editable). */
export interface PdfMarkupStatus {
  id: string
  name: string
}

/** A markup layer (seeded with the defaults; used from PDF-2). */
export interface PdfMarkupLayer {
  id: string
  name: string
  visible: boolean
}

/**
 * The document's records (schema 3: calibrations, measurement types and the list setup added;
 * schema 4: rich text; schema 5: markup groups; schema 6: placed signatures, a stamp source;
 * schema 9: links, Batch Link and Compare tags, page alignments; schema 11: arcs in polylines and
 * polygons; schema 12: takeoff folders, the Summary setup and its views; schema 13: headers and
 * footers; schema 14: zones; schema 15: crop and flip of image markups, nothing new here; schema 16:
 * zones moved into the markups; schema 17: saved scales; schema 19: bold and italic
 * measurement labels; schema 24: form values; schema 25: the owned form; schema 26: condition pricing;
 * schema 29: the takeoff guide state).
 */
export interface PdfDocumentRecords {
  markups: PdfMarkup[]
  /** Markup groups (`group.ts`). */
  groups: PdfMarkupGroup[]
  /** Page scales and scale regions (`calibration.ts`). */
  calibrations: PdfCalibration[]
  /** Named measurement types, at least the seeded Default of each kind (`measurement-type.ts`). */
  measurementTypes: PdfMeasurementType[]
  /** The Markups List setup (`markups-list.ts`). */
  markupsList: PdfMarkupsListSetup
  /** Remembered alignments of page pairs, this document the newer side (`page-alignment.ts`). */
  pageAlignments: PdfPageAlignment[]
  /** Folders of the Conditions panel (`takeoff.ts`, schema 12). */
  takeoffFolders: PdfTakeoffFolder[]
  /** The Summary tab's current setup (`takeoff.ts`, schema 12). */
  takeoffSummary: PdfTakeoffSummarySetup
  /** The Summary's named views (`takeoff.ts`, schema 12). */
  takeoffViews: PdfTakeoffView[]
  /** Headers and footers (schema 13, `header-footer.ts`): setups on the document, not markups. */
  headerFooters: PdfHeaderFooter[]
  /**
   * The project's fields (schema 75; `field.ts`), in their order, Repeat and the measures not among
   * them: ids and names unique (names case-insensitive, the built-ins' included). Written by the
   * upgrade from `zoneSets`, inputs and Formulas (`upgrade-v74.ts`); stream H edits it. Empty:
   * none.
   */
  fields: PdfField[]
  /**
   * Saved scales (`saved-scale.ts`, schema 17): the Scale list's Saved group; a template's Scales
   * section copies them.
   */
  savedScales: PdfSavedScale[]
  /**
   * Values of the source's form fields the user changed (`form.ts`, schema 24), by full field name;
   * present only with at least one. An untouched field keeps the file's.
   */
  formValues?: PdfFormValues
  /**
   * The owned form (`owned-form.ts`, schema 25): absent while the form is the file's; the
   * document's fields once adopted. Values stay in `formValues`.
   */
  form?: PdfOwnedForm
  /**
   * The takeoff's guide state while the PDF is outside a Set (schema 29;
   * `src/guides/project-state.ts`): project layers and the checklist; present only when not empty.
   * It moves to the Set when the PDF joins one.
   */
  guides?: TakeoffGuideState
  /**
   * The document's own outline (schema 36; `outline.ts`): beside the file's bookmarks, never in
   * place of them; present only with at least one entry.
   */
  outline?: PdfOutlineEntry[]
  /**
   * Saved Visual Searches (schema 42; `../visual-search/saved.ts`): present only with at least one.
   */
  visualSearches?: PdfVisualSearch[]
  /**
   * Markup types (schema 43; `markup-type.ts`): named styles of the plain markup kinds; present
   * only with at least one (none is seeded, MT7).
   */
  markupTypes?: PdfMarkupType[]
  /**
   * Guide lines (schema 47; `guide-line.ts`): lines on one page each that snap and never print;
   * present only with at least one.
   */
  guideLines?: PdfGuideLine[]
}

export interface PdfDocument extends PdfEntryHeader {
  documentId: string
  name: string
  kind: 'pdf'
  pdfSchemaVersion: typeof PDF_SCHEMA_VERSION
  revisionId: string
  parentRevisionId: string | null
  /** ISO 8601; set by the session when it saves. */
  modifiedAt?: string
  /**
   * The drawing phase of this PDF (schema 29, TG3): its own outside a Set; inside one, absent
   * follows the Set (a Set member's override lives on the Set, `ProjectMember.phase`).
   */
  phase?: DrawingPhase
  source: PdfSource
  /**
   * When the source's annotations were imported as markups, ISO 8601. Absent: not yet imported, so
   * the next open imports them once (also every document upgraded from schema 3).
   */
  importedAt?: string
  /**
   * When the source's `/Link` annotations were imported as link markups, ISO 8601. Absent: not yet,
   * so the next open imports them once (also every document upgraded from schema 8, whose
   * `importedAt` predates link import).
   */
  linksImportedAt?: string
  /** The page order: the current pages, the only ones listed, navigated, searched and exported. */
  pages: PdfPage[]
  /**
   * Superseded versions of pages (schema 10: slip sheets), present only with at least one: out of
   * the page order, read-only, kept with their markups and calibrations. Each has `supersededBy`,
   * the page that replaced it (a current page or a later version), which names it back as its
   * `previousVersionId`; the chain ends at a current page (`page-versions.ts`).
   */
  pageVersions?: PdfPage[]
  records: PdfDocumentRecords
  markupStatuses: PdfMarkupStatus[]
  layers: PdfMarkupLayer[]
  /**
   * The document's color palettes (schema 7), present only when there is at least one. Saved in the
   * `.auxx` body only; an exported PDF does not carry them.
   */
  colorPalettes?: ColorPalette[]
  /**
   * takeoff-fields.md M1 (schema 75): the "What changed on upgrade" note, one line each for what the
   * fields upgrade dropped or merged (`upgrade-v74.ts`), shown once when the document opens
   * (`fields-upgrade-note.tsx`) and then removed with no undo step (`PdfSession.dismissFieldsUpgradeNote`).
   * Absent: nothing to say; never empty.
   */
  fieldsUpgradeNote?: string[]
}

/** Bluebeam's default statuses (plan decision 9); `none` is a new markup's status. */
export const DEFAULT_MARKUP_STATUSES: readonly Readonly<PdfMarkupStatus>[] = Object.freeze([
  { id: DEFAULT_MARKUP_STATUS_ID, name: 'None' },
  { id: 'accepted', name: 'Accepted' },
  { id: 'rejected', name: 'Rejected' },
  { id: 'cancelled', name: 'Canceled' },
  { id: 'completed', name: 'Completed' },
])

/** The default markup layer every new document is seeded with. */
export const DEFAULT_MARKUP_LAYERS: readonly Readonly<PdfMarkupLayer>[] = Object.freeze([
  { id: DEFAULT_MARKUP_LAYER_ID, name: 'Markups', visible: true },
])

/**
 * A deep copy (every command's candidate, Undo and Redo). The document is plain saved data, so it is
 * copied field by field, about five times faster than `structuredClone` at 6,000 markups (B10: one
 * command and its undo); anything that is not a plain object or array goes through
 * `structuredClone`.
 */
export function clonePdfDocument(document: PdfDocument): PdfDocument {
  return clonePlain(document)
}

function clonePlain<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) {
    const out = new Array(value.length)
    for (let i = 0; i < value.length; i++) out[i] = clonePlain(value[i])
    return out as T
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return structuredClone(value)
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value))
    out[key] = clonePlain((value as Record<string, unknown>)[key])
  return out as T
}

export function newPdfId(): string {
  return globalThis.crypto.randomUUID()
}

/** The clockwise rotation `pageId` is shown at; 0 for a page not in `document`. */
export const pageRotationOf = (
  document: Pick<PdfDocument, 'pages'>,
  pageId: string,
): PdfPageRotation | 0 => document.pages.find((page) => page.id === pageId)?.rotation ?? 0
