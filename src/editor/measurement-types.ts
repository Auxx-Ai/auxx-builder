import type { LengthUnits } from '../units/length'
import type { MeasurementConstraint } from './measurement-constraint'
import type { SlopeFormat } from '../units/slope'
import type { ConnectorSymbol } from './mep/connector-labels/symbol'

/**
 * What a vertical or steep beam draws at its ends: in 3D and sections its `grips` (move square, two
 * arrows, two hollow extension grips), in plan its two end `discs`. The `+` go beside either
 * (`line-end-layout.ts`).
 */
export type SteepEndControls = 'grips' | 'discs'

/** Transient physical references for canvas measurements; never persisted. */
export type MeasurementPoint = [number, number, number]
export interface CanvasMeasurement {
  cursorReference?: { origin: { x: number; y: number }; direction: { x: number; y: number } }
  id: string
  spanReference?: { movingWallId: string; fixedWallId: string; fixedFraction?: number }
  itemId?: string
  field?: string
  fixedAnchor?: MeasurementPoint
  style?: 'dimension' | 'helper'
  label: string
  /** `factor`: a unitless ratio (Scale's factor), shown and typed as `displayText` and the badge's parser say. */
  kind: 'length' | 'angle' | 'factor'
  value: number
  anchor: MeasurementPoint
  lines?: MeasurementPoint[][]
  locked?: boolean
  /** The value is made up (no pointer gave one yet): the badge names the field instead. */
  guessed?: boolean
  readOnly?: boolean
  displayText?: string
  displayIcon?: 'lock'
  /**
   * A tiny glyph before the value naming what it measures (`H`: a height, the Pipe tool's elevation
   * badge, mep-piping-drawing-ux.md PDU7 as changed November 20).
   */
  glyph?: 'Z'
  /**
   * Enter in this badge applies its value only: the running tool does not also get Enter (the
   * Pipe tool's elevation badge sets the Offset and the run goes on, as the bar's Offset does).
   */
  enterApplies?: true
  /**
   * Text that does not read as a length goes to the tool as typed (`applyText`): the Pipe tool's
   * elevation badge takes the bar Offset's targets.
   */
  typedText?: true
  /**
   * Marks the primary badge that direct digit typing on the canvas opens (without relying on
   * `:length` or `:typed` id suffixes).
   */
  directType?: true
  /** Accept direct typing before there is a measured value to show. */
  hiddenUntilEditing?: boolean
  /** Tab and Shift+Tab cycle between the marked fields of a tool, e.g. bar count and spacing. */
  cycleTab?: true
  dimensionPrefix?: 'w' | 'h' | 'l' | 'X' | 'Y'
  hint?: string
  minimum?: number
  actionOnly?: boolean
  /**
   * Draws the badge `px` pixels from its projected `anchor`, along the on-screen direction from
   * `from` to `anchor`, before every other badge and without collision moves (the `+` buttons of a
   * line element sit beside its end handle at any zoom). `fallback` is the screen direction (x
   * right, y down) when the two points project onto each other. `slide`: placed after those, and
   * where it would cover a badge placed before it, moved further out along the same direction
   * instead (a connector label along its opening). `lineEnd`: the `+` of that end of a line element
   * whose other end is `from`, placed beside the end by `lineEndLayout` with `px` its distance off
   * the line. `steep`: that line is a vertical or steep beam, whose own grips the same layout
   * places. `passive`: drawn exactly at its anchor and taking no room, no badge steps clear of it
   * (`mark`).
   */
  screenOffset?: {
    from: MeasurementPoint
    px: number
    fallback: { x: number; y: number }
    slide?: boolean
    lineEnd?: 'start' | 'end'
    steep?: SteepEndControls
    passive?: true
  }
  /**
   * Not a badge but a passive mark at `anchor`: the end of a selected line element that stays while
   * its length or angle is typed, a round mark drawn only while one of the badges `whileEditing`
   * names (by id) has its editor open. Never interactive; read-only, so no Tab or typed digit
   * reaches it.
   */
  mark?: { kind: 'fixed-end'; whileEditing: readonly string[] }
  actionLabel?: string
  /**
   * Action is resolved by the editor, keeping descriptors free of UI callbacks. `continue-line`:
   * the `+` button at end `field` of line element `itemId` (`lineContinueMeasurements`).
   * `pipe-plus`: the piping `+` or `−` of a selected pipe's open end or a fitting's side
   * (`pipePlusMeasurements`): a drag continues, a click opens its menu. `pivot`: the fixed-end
   * switch (`⇄`) of a railing segment or framing member; walls, beams and gridlines switch theirs
   * in the selection bar and the Inspector.
   */
  action?: 'variant' | 'preset' | 'pivot' | 'continue-line' | 'pipe-plus'
  /**
   * The badge menu's Label action (a 3D object's dimension in edit mode): "Label as new parameter…"
   * and "Label as <name>" for each option. The editor resolves it through `labelDimension`.
   */
  labelMenu?: DimensionLabelMenu
  /**
   * The constraint glyph of a family dimension: a clamp beside the value, open or closed, or the EQ
   * toggle of a string; a click asks for the target's command.
   */
  constraint?: MeasurementConstraint
  /** The parameter that labels this dimension, shown before the value ("legHeight = 300 mm"). */
  parameterName?: string
  /**
   * A saved DI dimension of the active view that measures to the selection (dimension-driven
   * move): the badge sits at the dimension's label, which it replaces, and a typed value moves the
   * selection through `driveDimension`. Drawn exactly at its anchor (no collision moves).
   */
  dimensionDrive?: { dimensionId: string }
  /**
   * A value of a saved EL annotation of the active view that is selected or whose item is selected:
   * the badge sits at the annotation's label, which it replaces, and a typed value moves the item
   * through `driveElevation`. Drawn exactly at its anchor (no collision moves); zero and negative
   * values are valid.
   */
  elevationDrive?: { annotationId: string; face: 'top' | 'bottom' | 'edge' | 'deck' }
  /**
   * The value of a saved slope annotation of the active view that is selected or whose roof or
   * floor is selected: a `factor` badge at the annotation's label, which it replaces. `value` is
   * the slope in radians, the shown text is `displayText`, a typed text is read by the slope
   * grammar (a bare number in `format`) and changes the slope of the edge that defines the face
   * through `setSlopeAnnotationValue`.
   */
  slopeDrive?: { annotationId: string; format: SlopeFormat }
  /**
   * The units a bare typed number is read in when they differ from the design's (the unit
   * override of an elevation annotation or a driven dimension); the shown text is `displayText`.
   */
  displayUnits?: LengthUnits
  /**
   * A connector label of a selected fixture or fitting (`connectorLabelMeasurements`): the symbol
   * and the label stack drawn in a read-only badge.
   */
  connectorLabel?: { symbol: ConnectorSymbol; lines: string[] }
}
/** A dimension a 3D object's parameter can label (`LabelledDimension` of the commands). */
export type LabelledDimensionRef =
  | { kind: 'size'; axis: 'x' | 'y' | 'z' }
  | {
      kind: 'face-to-plane'
      childId: string
      face: 'left' | 'right' | 'front' | 'back' | 'base' | 'top'
      planeId: string
    }
  /**
   * A linear DI dimension drawn in a 2D family's edit session (detail components, `DC-BND`),
   * labelled through `labelDetailDimension` with the session's binding map.
   */
  | { kind: 'detail-dimension'; dimensionId: string }
export interface DimensionLabelMenu {
  dimension: LabelledDimensionRef
  /** Existing length parameters it can be labelled with, in family order. */
  options: { parameterId: string; name: string }[]
}
/** What a Label menu item labels the dimension with: an existing parameter or a new one. */
export type DimensionLabelTarget =
  | { id: string }
  | { create: { name: string; scope: 'type' | 'instance' } }
export interface MeasurementAnchor {
  id: string
  x: number
  y: number
  visible: boolean
}
export type MeasurementApplyReason = 'enter' | 'blur' | 'tab'

/** The Label menu's first item. */
export const LABEL_NEW_PARAMETER = 'Label as new parameter…'
/** A Label menu item for an existing parameter. */
export const labelAsText = (name: string) => `Label as ${name}`
