/**
 * Adjustable constants of form authoring in the PDF app. The Detect thresholds are placeholders
 * until they are tuned on the owner's forms (permit applications, RFIs, submittals; "Risks and
 * checks").
 */

/** The field tools of the Form toolbar: the PDF kinds, plus Date and Number (text with a format). */
export type FormAuthoringTool =
  | 'text'
  | 'checkbox'
  | 'radio'
  | 'dropdown'
  | 'listbox'
  | 'signature'
  | 'date'
  | 'number'
  | 'button'

export const FORM_AUTHORING = Object.freeze({
  /** FA23: the box a click away from linework gives, width × height in mm, per tool. */
  defaultSizeMm: Object.freeze({
    text: Object.freeze({ widthMm: 50, heightMm: 6 }),
    checkbox: Object.freeze({ widthMm: 4, heightMm: 4 }),
    radio: Object.freeze({ widthMm: 4, heightMm: 4 }),
    dropdown: Object.freeze({ widthMm: 40, heightMm: 6 }),
    listbox: Object.freeze({ widthMm: 40, heightMm: 20 }),
    signature: Object.freeze({ widthMm: 60, heightMm: 15 }),
    date: Object.freeze({ widthMm: 30, heightMm: 6 }),
    number: Object.freeze({ widthMm: 25, heightMm: 6 }),
    button: Object.freeze({ widthMm: 25, heightMm: 8 }),
  } satisfies Record<FormAuthoringTool, { widthMm: number; heightMm: number }>),
  /** FA23: a click inside a closed box fills the box inset by this much on every side, mm. */
  boxInsetMm: 0.5,
  /** FA23: a square box below this side with the Text tool armed offers a checkbox instead, mm. */
  checkboxOfferMaxMm: 8,
  /** FA24: a label directly above a box is looked for within this many box heights. */
  labelAboveHeights: 1.5,
  /** FA33: Sort by rows puts boxes in one row within this share of the smaller height. */
  sortRowTolerance: 0.5,
  /** Border width of a new widget, pt. */
  defaultBorderWidthPt: 1,
  /** FA30 (placeholders): Detect's sizes, mm. */
  detect: Object.freeze({
    /** Height range of an empty rectangle read as a text field. */
    textHeightMinMm: 5,
    textHeightMaxMm: 12,
    /** Side range of an empty square read as a checkbox. */
    checkboxSideMinMm: 2.5,
    checkboxSideMaxMm: 6,
    /**
     * A square up to this side (18 pt is 6.35 mm) is a checkbox when it stands alone (no side shared
     * with another box) and has its label close on its right.
     */
    checkboxLabeledSideMaxMm: 7,
    /** Shortest underscore run (text or linework) read as a text field. */
    underlineMinLengthMm: 15,
    /** Fewest `_` characters in a row read as a text underline. */
    underlineMinUnderscores: 3,
    /** Tallest field made over an underline (text or linework), mm. */
    underlineFieldMaxHeightMm: 8,
    /** Narrowest empty rectangle of form height read as a text field, mm. */
    textWidthMinMm: 10,
    /**
     * A taller empty rectangle standing alone, up to this height and at least this wide, is a
     * multiline text field when a label ending in a colon (`Notes:`) is left of it
     * (`colonLabelMaxGapMm`) or within
     * `notesLabelAboveMaxMm` above it.
     */
    notesHeightMaxMm: 80,
    notesWidthMinMm: 40,
    notesLabelAboveMaxMm: 6,
    /** Diameter range of a small circle read as a radio button, mm. */
    radioDiameterMinMm: 2.5,
    radioDiameterMaxMm: 6,
    /** A square's sides may differ by this share and still be a checkbox. */
    squareTolerance: 0.2,
    /** A segment within this of horizontal or vertical (across its length) is axis-aligned, mm. */
    axisToleranceMm: 0.2,
    /** Collinear pieces of a line closer than this are one line (dashes, joins), mm. */
    joinGapMm: 1,
    /** Lines that meet within this make a corner (overshoots and gaps of the drawing), mm. */
    cornerToleranceMm: 0.6,
    /** Shorter lines are ignored when deciding whether an underline touches a box, mm. */
    tickMaxLengthMm: 1,
    /** Above this many horizontal or vertical lines a page is not searched for boxes. */
    maxLinesPerAxis: 6000,
    /** A label to the left (or right of a checkbox) is looked for within this gap, mm. */
    labelSideMaxGapMm: 40,
    /** A label ending in a colon is an underline's or a tall box's from this far, with nothing between them, mm. */
    colonLabelMaxGapMm: 80,
    /** A checkbox's label to its right counts first within this gap, mm. */
    checkboxLabelRightGapMm: 4,
    /** A caption under a linework underline (`Signature`, `Date`) within this, mm. */
    captionBelowMaxMm: 5,
    /** Radio circles in a row this close (centre to centre) are one group, mm. */
    radioRowGapMm: 60,
    /** Radio circles in a column this close (centre to centre) are one group, mm. */
    radioColumnGapMm: 12,
    /** A proposal over a box already a field's by this share of the smaller box is skipped. */
    overlapShare: 0.5,
  }),
  /** FA31: a Table fill column this narrow or narrower under a check-like header is checkboxes, mm. */
  tableCheckboxMaxWidthMm: 15,
  /** FA31: headers read as check-like (lowercase, compared after trimming). */
  tableCheckboxHeaders: Object.freeze([
    '✓',
    '✔',
    '☐',
    '□',
    'x',
    'check',
    'checked',
    'done',
    'yes',
    'no',
    'y/n',
    'ok',
    'pass',
    'fail',
    'n/a',
    'na',
    'complete',
    'completed',
    'approved',
    'incl',
    'included',
  ]) as readonly string[],
  /** FA31: the smallest ruled table Table fill proposes fields in, columns × rows. */
  tableMinColumns: 2,
  tableMinRows: 2,
})
