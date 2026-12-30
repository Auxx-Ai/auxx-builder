/**
 * Match properties (`MP`, `FP` its alias): what is picked up from a markup and which groups of it
 * are painted onto others. The sampling and the writes are
 * `src/pdf/selection-bar/match-properties.ts` (they read the selection bar's field descriptions);
 * the tool's state is `src/pdf/edit/format-painter.ts`.
 */
import type { PdfLinePattern } from '../../model/sketch'
import type { PdfLinkLook } from '../model/link'
import type { PdfFillPattern, PdfLineEnd, PdfMarkupKind } from '../model/markup'
import type { PdfMeasureEndMark, PdfMeasurementKind } from '../model/measurement'
import type { PdfNoteIconValue } from '../model/note'
import type { PdfCopiedFields, PdfFieldPastePlan } from './copy-fields'
import type { PdfMeasurementValuesPatch } from './measurement-types'
import type { PdfTextFormatSample } from './text-format'

/** The groups of values, in the bar's order (the plan's table). */
export const PDF_MATCH_GROUPS = [
  'line',
  'fill',
  'line-ends',
  'text',
  'measurement',
  'fields',
  'layer-status',
] as const
export type PdfMatchGroup = (typeof PDF_MATCH_GROUPS)[number]

/** The bar's names of the groups. */
export const PDF_MATCH_GROUP_LABELS: Readonly<Record<PdfMatchGroup, string>> = Object.freeze({
  line: 'Line',
  fill: 'Fill',
  'line-ends': 'Line ends',
  text: 'Text',
  measurement: 'Measurement',
  fields: 'Fields',
  'layer-status': 'Layer and status',
})

/** The bar's tooltips of the groups. */
export const PDF_MATCH_GROUP_TOOLTIPS: Readonly<Record<PdfMatchGroup, string>> = Object.freeze({
  line: 'Line color, width, pattern and opacity; a note’s icon',
  fill: 'Fill color and opacity; a note’s popup color',
  'line-ends': 'Start and end of lines and arrows; end marks of dimensions; leader ends',
  text: 'The text format of text boxes, callouts and notes; the label font of measurements',
  measurement:
    'Label, quantities (depth, height, slope, waste) and count symbol of measurements. This can change quantities',
  fields: 'The source’s field answers and rows, onto takeoff objects. This can change quantities',
  'layer-status': 'Markup layer and status',
})

/** The tool's options: a switch per group and Match type (Q9), remembered per browser. */
export interface PdfMatchOptions {
  groups: Readonly<Record<PdfMatchGroup, boolean>>
  /** Also set the source's measurement type on measurements of the same kind. */
  matchType: boolean
}

/**
 * Every group on but Measurement and Fields (repainting a color should not move quantities) and
 * Layer and status; Match type off.
 */
export const DEFAULT_PDF_MATCH_OPTIONS: PdfMatchOptions = Object.freeze({
  groups: Object.freeze({
    line: true,
    fill: true,
    'line-ends': true,
    text: true,
    measurement: false,
    fields: false,
    'layer-status': false,
  }),
  matchType: false,
})

/** A measurement's display values (the Measurement group), as its own values over a type. */
export type PdfMatchMeasurementValues = Pick<
  PdfMeasurementValuesPatch,
  'label' | 'countSymbol' | 'countSizeMm' | 'quantities'
>

/**
 * What was picked up. Each part is present only where the source has it (the selection bar shows
 * the field for it); painting writes a part only onto targets that have it too.
 */
export interface PdfMatchSample {
  /** The markup it was picked from; absent for a format picked up in a text editor. */
  source?: { id: string; kind: PdfMarkupKind }
  /** Line group: the values in force (a measurement's include its type's). */
  line?: { strokeColor?: string | null; lineWidthMm?: number; linePattern?: PdfLinePattern }
  /**
   * Fill group: the fill color (a zone's color) and, from a closed shape, Area or sized count, its
   * fill pattern (null: none).
   */
  fill?: { fillColor: string | null; fillPattern?: PdfFillPattern | null }
  /** Line and Fill groups. */
  /** The line's; a picture's whole opacity. */
  opacity?: number
  /** The fill's. */
  fillOpacity?: number
  /** A zone's tint, its `fillOpacity`: onto zones only, whose opacities are their own (FO5). */
  zoneTint?: number
  /** Line ends group: a line's or arrow's start and end. */
  lineEnds?: {
    start: PdfLineEnd
    end: PdfLineEnd
    /** Each end's size, paper mm; null: Auto (ES10). Absent: not matched. */
    startSizeMm?: number | null
    endSizeMm?: number | null
  }
  /** Line ends group: a dimension measurement's end marks. */
  endMarks?: PdfMeasureEndMark
  /**
   * Line ends group, with `endMarks`: a dimension's end mark size in force, paper mm; null: Auto.
   */
  endMarkSizeMm?: number | null
  /** Line ends group: the end of a text box's or callout's leaders. */
  leaderEnd?: PdfLineEnd
  /** Line ends group, with `leaderEnd`: the leaders' end size, paper mm; null: Auto (ES10). */
  leaderEndSizeMm?: number | null
  /**
   * Text group: a text box's or callout's format (with its box), or a measurement's label font as
   * a character format (size and color only).
   */
  text?: PdfTextFormatSample
  /** Measurement group, and Match type. */
  measurement?: {
    kind: PdfMeasurementKind
    typeId: string
    values: PdfMatchMeasurementValues
  }
  /**
   * Fields group: the source's answers, its Rows fields among them. Absent where it holds none.
   */
  fields?: PdfCopiedFields
  /** Layer and status group. */
  layer?: { layerId: string; statusId: string }
  /** Line and Fill groups: a link's look, onto links only. */
  link?: PdfLinkLook
  /**
   * A note's icon (Line group, onto notes) and the popup color of a note or a text markup's note
   * (Fill group, onto those that have a note).
   */
  note?: { noteIcon?: PdfNoteIconValue; popupColor?: string }
}

/** What one paint did. */
export interface PdfMatchOutcome {
  /** Targets that changed. */
  changed: number
  /** Locked targets left as they were. */
  locked: number
  /** What the Fields group did; absent when it did not run. */
  fields?: PdfFieldPastePlan
}

/** The note of locked targets left ("1 locked markup skipped."); null when none. */
export const matchLockedNote = (locked: number): string | null =>
  locked > 0 ? `${locked} locked ${locked === 1 ? 'markup' : 'markups'} skipped.` : null

/**
 * What the bar reports after a paint: the Fields group's report when it wrote or skipped something
 * (CA15), then the locked targets; null when neither.
 */
export function matchOutcomeNote(outcome: PdfMatchOutcome): string | null {
  const { fields } = outcome
  const report =
    fields && (fields.fieldsWritten || fields.fieldsAlreadySet || fields.skips.length)
      ? fields.report
      : null
  const locked = matchLockedNote(outcome.locked)
  return report && locked ? `${report}. ${locked}` : (report ?? locked)
}
