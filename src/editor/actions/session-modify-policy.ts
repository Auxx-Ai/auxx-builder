/**
 * The sketch-session rows of the modify tools' behaviour and texts (`modify-policy.ts`, TU-POL-1),
 * in a module of their own so the record-free sketch core and the PDF app read them without the
 * model rows and their design imports. Re-exported from `modify-policy.ts` under the same names.
 */
import { OFFSET_ZERO_REASON, ZERO_DISTANCE_REASON } from './modify-reasons'
import {
  ALIGN_PARALLEL_MESSAGE,
  ALIGN_SAME_LINE_MESSAGE,
  ALIGN_SKETCH_LINE_MESSAGE,
  ALIGN_TARGET_MESSAGE,
  ALIGNED_MESSAGE,
  OFFSET_LINE_MESSAGE,
  REFERENCE_AT_ORIGIN_MESSAGE,
  SCALE_INVALID_FACTOR_MESSAGE,
  SCALE_UNIT_FACTOR_MESSAGE,
  SKETCH_MODIFY_LABELS,
  TRIM_BOUNDARY_MESSAGE,
  TRIM_ELEMENT_MESSAGE,
  TRIM_SECOND_MESSAGE,
  TRIM_SKETCH_LINE_MESSAGE,
  ZERO_ANGLE_MESSAGE,
  MIRROR_CURVE_AXIS_MESSAGE,
  MIRROR_PICK_AXIS_MESSAGE,
  SPLIT_AXIS_MESSAGE,
  SPLIT_FIRST_MESSAGE,
  SPLIT_HAS_POINT_MESSAGE,
  SPLIT_SECOND_MESSAGE,
  SPLIT_SECOND_PICK_MESSAGE,
  MIRROR_ZERO_AXIS_MESSAGE,
} from '../sketch/modify-tools/messages'
import {
  NO_SEGMENTS_SELECTED_MESSAGE,
  NOTHING_SELECTED_MESSAGE,
} from '../sketch/modify-tools/selection'
import type { ModifyPolicy, ModifyToolTexts } from './modify-policy-types'

export const SKETCH_SESSION_POLICY = {
  /**
   * `move-machine.ts`, `rotate-machine.ts` and `scale-machine.ts` `commit`: `ZERO_DISTANCE_REASON`,
   * `ZERO_ANGLE_MESSAGE` and `SCALE_UNIT_FACTOR_MESSAGE`.
   */
  onZeroMove: {
    move: 'message',
    copy: 'message',
    array: 'message',
    rotate: 'message',
    scale: 'message',
  },
  /**
   * `move-destination.ts` `typedDestination`, as `src/editor/sketch/chain-tool.ts`
   * `constrainTypedPoint` (the drawing tools): the cursor's projection onto the typed direction,
   * at least zero.
   */
  typedLengthFrom: 'projection',
  /**
   * A negative held distance moves backwards, as before TU-MOD-2 (the badges refuse such a value
   * before the tool sees it; characterised). Values that are not finite are refused (`RF-GATE-5`).
   */
  typedMoveChecks: false,
  /**
   * `move-machine.ts` `moveKey` (Escape) and `movePoint` (the base click) release the held values,
   * as the session reducer did before TU-MOD-2 (characterised).
   */
  heldValuesSurviveStepBack: false,
  /**
   * Owner decision 15 (TU-MOD-2; was `false`: any non-empty selection started at the base point,
   * and Copy and Array on points only then placed nothing and recorded an empty undo step). The
   * session passes its chains to `initialModifyTool`; a selection the tool cannot act on stays in
   * the selection step with "Select lines or points in the sketch first." or "Select the lines to
   * copy.".
   */
  beginChecksSelection: true,
  /** `tools.ts` `click` case `'reference'`: the ray through the live point. */
  rotateReference: 'point',
  /**
   * `tools.ts` `alignSegment`: refuses lines more than `ALIGN_PARALLEL_SINE` (0.01°) apart with
   * `ALIGN_PARALLEL_MESSAGE`, then translates.
   */
  alignRule: 'parallel-only',
  /**
   * `tools.ts` `click` case `'second'`: the default of the session bar's Repeat switch
   * (`SketchModifyState.repeat`, TU-LINE-4); on stays active for the next pair, as before.
   */
  repeatDefault: { align: true, trim: true },
  /**
   * `modify-tools/line.ts` `pairSample`: a dry run of `alignSegment`/`trimToCorner` on the working
   * chains for the hovered second pick. It serves the refusal (`SketchModifyState.error`) and the
   * dashed result segments (`SketchModifyState.result`); the working chains are not replaced while
   * hovering (`preview` stays null for Align and Trim).
   */
  preview: { align: true, trim: true },
  /** `tools.ts` `escape` case `'second'`: back to `'first'` with the first pick dropped. */
  escapeStepsBack: { align: true, trim: true },
  /** `src/editor/sketch/modify-tools/align.ts` `alignSegment`: refuses with `ALIGNED_MESSAGE`. */
  alignAligned: 'refuse',
  /** `modify-tools/line.ts`: no step of Align or Trim sets the session selection but the end. */
  pickSelects: { align: 'none', trim: 'none' },
  /**
   * `modify-tools/line.ts` `ended` (Escape with nothing picked, Cancel, a result with Repeat
   * off): Align, Trim and Offset end with the selection cleared.
   */
  endClearsSelection: true,
  /**
   * `tools/offset.ts` clears the hover at Graphical's pick and after a placement, so Enter
   * without a mouse move does nothing after a placement or after Escape from the point step.
   */
  offsetHoverAfterPlacement: 'clear',
  /**
   * New in `TU-MOD-5` (owner decisions 8 and 14; `modify-tools/split.ts` on
   * `sessionSplitTarget`): Split at a point in every session; a piece is cut out only of an open
   * chain in a session whose policy allows open lines (the detail-line edit session), and where no
   * cut is possible the first click splits at once; a closed line gains a vertex and stays closed.
   */
  split: { atPoint: true, cut: 'open-chains-only', closedLoop: 'insert-vertex' },
  /**
   * `tools.ts` `escape` (cases `'base'`/`'origin'`/`'select'` return the selection) and
   * `sketchModifyReducer` case `'cancel'` (transform tools return their selection).
   */
  rotateEscapeKeepsSelection: true,
  /** `tools.ts` `click` case `'reference'`: with `typed.angleDegrees` held the click commits. */
  rotateHeldAngleClick: 'commits',
  /** New with Scale: as `rotateEscapeKeepsSelection`. */
  scaleEscapeKeepsSelection: true,
  /** New with Scale, as `rotateHeldAngleClick`: with a factor held the click scales at once. */
  scaleHeldFactorClick: 'commits',
  /** New in `TU-MOD-1`, as on the model. */
  mirror: { copyDefault: true },
  /** As on the model; a session's Copy takes the editor's remembered values. */
  copy: { fromDefault: 'last', multipleDefault: true },
} as const satisfies ModifyPolicy

/**
 * Sketch-session modify tools. Sources: `src/editor/sketch/modify-tools/tools.ts`
 * `SKETCH_MODIFY_LABELS`, `sketchModifyPrompt` and the `*_MESSAGE` constants;
 * `src/editor/sketch/modify-tools/selection.ts`. Split's row is new (`TU-MOD-5`).
 */
export const SKETCH_SESSION_TEXTS = {
  move: {
    title: SKETCH_MODIFY_LABELS.move,
    prompts: {
      select: 'Select the lines or points to move, then press Enter.',
      base: 'Click the base point.',
      destination: 'Click the destination or type a distance and angle.',
    },
    refusals: { nothingSelected: NOTHING_SELECTED_MESSAGE, zeroDistance: ZERO_DISTANCE_REASON },
  },
  copy: {
    title: SKETCH_MODIFY_LABELS.copy,
    prompts: {
      select: 'Select the lines or points to copy, then press Enter.',
      base: 'Click the base point.',
      destination: 'Click the destination or type a distance and angle. Escape ends.',
    },
    refusals: {
      nothingSelected: NOTHING_SELECTED_MESSAGE,
      noSegments: NO_SEGMENTS_SELECTED_MESSAGE,
      zeroDistance: ZERO_DISTANCE_REASON,
    },
  },
  array: {
    title: SKETCH_MODIFY_LABELS.array,
    prompts: {
      select: 'Select the lines or points to copy in a row, then press Enter.',
      base: 'Click the base point.',
      destination:
        'Click the destination or type a distance and angle. Count and Spacing or Fit set the row.',
    },
    refusals: {
      nothingSelected: NOTHING_SELECTED_MESSAGE,
      noSegments: NO_SEGMENTS_SELECTED_MESSAGE,
      zeroDistance: ZERO_DISTANCE_REASON,
    },
  },
  rotate: {
    title: SKETCH_MODIFY_LABELS.rotate,
    prompts: {
      select: 'Select the lines or points to rotate, then press Enter.',
      origin: 'Click the rotation origin.',
      reference: 'Click a reference direction, or type the angle.',
      angle: 'Click the new direction, or type the angle.',
    },
    refusals: {
      nothingSelected: NOTHING_SELECTED_MESSAGE,
      zeroAngle: ZERO_ANGLE_MESSAGE,
      referenceAtOrigin: REFERENCE_AT_ORIGIN_MESSAGE,
    },
  },
  scale: {
    /** New with Scale (`src/editor/sketch/modify-tools/scale.ts`). */
    title: SKETCH_MODIFY_LABELS.scale,
    prompts: {
      select: 'Select the lines or points to scale, then press Enter.',
      origin: 'Click the scale origin.',
      reference: 'Click a reference length, or type the factor.',
      factor: 'Click the new length, or type the factor.',
    },
    refusals: {
      nothingSelected: NOTHING_SELECTED_MESSAGE,
      unitFactor: SCALE_UNIT_FACTOR_MESSAGE,
      referenceAtOrigin: REFERENCE_AT_ORIGIN_MESSAGE,
      invalidFactor: SCALE_INVALID_FACTOR_MESSAGE,
    },
  },
  align: {
    title: SKETCH_MODIFY_LABELS.align,
    prompts: {
      first: 'Click the line to align to.',
      second: 'Click the sketch line to move onto it.',
    },
    refusals: {
      target: ALIGN_TARGET_MESSAGE,
      sketchLine: ALIGN_SKETCH_LINE_MESSAGE,
      parallel: ALIGN_PARALLEL_MESSAGE,
      sameLine: ALIGN_SAME_LINE_MESSAGE,
      /** No model counterpart (wave 0: the model has no already-aligned check). */
      aligned: ALIGNED_MESSAGE,
    },
  },
  trim: {
    title: SKETCH_MODIFY_LABELS.trim,
    prompts: {
      first: 'Click a sketch line on the part to keep.',
      second: 'Click a second line or a boundary on the part to keep.',
      /** Trim/Extend Single (`SketchModifyState.single`): the first pick, which never changes. */
      boundary: TRIM_BOUNDARY_MESSAGE,
      /** Trim/Extend Single: the second pick. */
      element: TRIM_ELEMENT_MESSAGE,
    },
    refusals: {
      sketchLine: TRIM_SKETCH_LINE_MESSAGE,
      second: TRIM_SECOND_MESSAGE,
      /** Trim/Extend Single: a first click on nothing. */
      boundary: TRIM_BOUNDARY_MESSAGE,
      /** Trim/Extend Single: a second click that is no sketch line. */
      element: TRIM_ELEMENT_MESSAGE,
    },
  },
  offset: {
    title: SKETCH_MODIFY_LABELS.offset,
    prompts: {
      numerical: 'Hover a sketch line and click to offset its chain by the distance.',
      graphical: 'Click a sketch line to offset its chain.',
      point: 'Click the point the offset should reach, or type the distance.',
      /** Numerical with no distance yet (`OffsetOptions.blankAllowed`). */
      noDistance: 'Type a distance.',
      /** Numerical on the selected segments. */
      onSelection: 'Click the side to offset the selected lines to.',
    },
    refusals: { pick: OFFSET_LINE_MESSAGE, zero: OFFSET_ZERO_REASON },
  },
  split: {
    /** New in `TU-MOD-5` (owner decision 14). */
    title: SKETCH_MODIFY_LABELS.split,
    prompts: { first: SPLIT_FIRST_MESSAGE, second: SPLIT_SECOND_MESSAGE },
    refusals: {
      secondPick: SPLIT_SECOND_PICK_MESSAGE,
      hasPoint: SPLIT_HAS_POINT_MESSAGE,
      axis: SPLIT_AXIS_MESSAGE,
    },
  },
  mirror: {
    /** New in `TU-MOD-1`; the title is the running command's label (`SKETCH_MODIFY_LABELS`). */
    title: 'Mirror',
    prompts: {
      select: 'Select the lines or points to mirror, then press Enter.',
      pick: 'Click a line to mirror about.',
      first: 'Click the first point of the axis.',
      second: 'Click the second point of the axis.',
    },
    refusals: {
      nothingSelected: NOTHING_SELECTED_MESSAGE,
      noSegments: NO_SEGMENTS_SELECTED_MESSAGE,
      pickAxis: MIRROR_PICK_AXIS_MESSAGE,
      curveAxis: MIRROR_CURVE_AXIS_MESSAGE,
      zeroAxis: MIRROR_ZERO_AXIS_MESSAGE,
    },
  },
} as const satisfies Record<string, ModifyToolTexts>
