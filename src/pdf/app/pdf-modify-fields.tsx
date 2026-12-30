/**
 * The typed values of a running markup Move, Copy, Array, Rotate or Scale (P2-z): fields in the
 * action bar's options row, as the building editor's badges hold a typed distance, angle or factor.
 * A valid value is held at once (the preview follows it); Enter holds it and finishes the step
 * (Move, Copy and Array along the pointer's direction, Rotate and Scale about the picked origin).
 * Empty text releases the value; Escape in a field restores it and leaves the tool running. Move,
 * Copy and Array's Distance reads in the scale their canvas badges read in, and a value held from a
 * badge shows here (`moveFieldTexts`). Copy adds the builder's From and Multiple (`copyRow`), Array
 * its Count and Spacing or Fit (`arrayRow`), Mirror its Pick axis / Draw axis and Copy
 * (`mirrorAxisField`). Trim/Extend shows the builder's Repeat, Single and Multi switches and Align
 * its Repeat; Offset its mode, Distance and Copy, the distance in the page's measurement units
 * where the pick (or the current page) has a scale, else on paper. Fillet/Chamfer shows its mode
 * and the radius or distance, read the same way. Split shows its mode, Split or Knife. The keyed
 * fields come from `pdfModifyModeRow`, which the bar keys click as well (`BAR_SWITCH_KEYS`,
 * `BAR_MODE_KEYS`).
 */
import { useEffect, useRef, useState } from 'react'
import type { ArrayOptions } from '../../editor/actions/tools/array'
import type { CopyOptions } from '../../editor/actions/tools/copy-options'
import type { MirrorAxis } from '../../editor/actions/tools/mirror'
import {
  isMirrorAxis,
  MIRROR_AXIS_FIELD,
  mirrorAxisField,
  mirrorCopyField,
} from '../../editor/actions/tools/mirror-row'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import { arrayRow, arrayWith } from '../../editor/actions/tools/array-row'
import type { BarMode } from '../../shell/actions/bar-mode-keys'
import { splitModeKeyLabel } from '../../shell/actions/split-mode-keys'
import {
  REPEAT_TOOLTIP,
  TRIM_MULTI_TOOLTIP,
  TRIM_SINGLE_TOOLTIP,
} from '../../shell/ui/editor-action-status'
import { StatusFields, type StatusField } from '../../shell/ui/tool-status-bar'
import { copyRow, copyWith } from '../../ui/copy-array-status'
import { Input } from '../../ui/components/input'
import { formatDegrees, parseDegrees } from '../../units/angle'
import { defaultUnitFor } from '../../units/display'
import { parseLength } from '../../units/length'
import { formatMeasureLength, measureLengthFormat } from '../measure/format'
import type { PdfLengthScale } from '../measure/length-scale'
import type { PdfCalibration } from '../model/calibration'
import { parseScaleFactor } from '../../units/scale-factor'
import {
  type MarkupModifySession,
  PDF_FILLET_MODES,
  PDF_SPLIT_MODES,
  type PdfFilletMode,
  type PdfSplitMode,
  type PdfTrimOptions,
} from '../edit'
import { formatPdfLength, type PdfDisplayUnits } from './format'

export interface PdfModifyTyped {
  move?: { lengthMm?: number; angleDegrees?: number }
  degrees?: number | null
  factor?: number | null
}

/** What a click on (or the key of) a keyed field of the bar runs. */
export interface PdfModifyModeHandlers {
  /** Array's count and Spacing or Fit. */
  onArray(array: ArrayOptions): void
  /** Copy's From and Multiple. */
  onCopy?(copy: CopyOptions): void
  /** Mirror's Copy switch. */
  onMirrorCopy(copy: boolean): void
  /** Mirror's axis mode (Pick axis or Draw axis). */
  onMirrorAxis?(axis: MirrorAxis): void
  /** Trim/Extend's Repeat, Single and Multi, Align's Repeat. */
  onLineSwitches?(change: Partial<PdfTrimOptions>): void
  /** Offset's mode, Copy and distance (`distanceMm` on paper, `real` in measurement units). */
  onOffset?(change: {
    mode?: 'numerical' | 'graphical'
    copy?: boolean
    distanceMm?: number
    real?: number
  }): void
  /** Fillet/Chamfer's mode and size (`sizeMm` on paper, `real` in measurement units). */
  onFillet?(change: { mode?: PdfFilletMode; sizeMm?: number; real?: number }): void
}

export interface PdfModifyFieldsProps extends PdfModifyModeHandlers {
  session: MarkupModifySession
  units: PdfDisplayUnits
  /** Holds a value (or releases it with `undefined`/`null`). */
  onTyped(value: PdfModifyTyped): void
  /** Enter in a field: finish the step with the held value. */
  onEnter(): void
  /** Split's mode (Split or Knife). */
  onSplitMode?(mode: PdfSplitMode): void
  /** Offset: the distance shown and the scale it is read at (`markupOffsetDistance`). */
  offsetDistance?: { mm: number; scale: PdfCalibration | null }
  /** Fillet/Chamfer: the size shown and the scale it is read at (`markupFilletSize`). */
  filletSize?: { mm: number; scale: PdfCalibration | null }
  /** Move, Copy, Array: the scale of the Distance (`markupMoveDistanceScale`); null: paper units. */
  moveDistanceScale?: PdfLengthScale | null
}

/**
 * A Distance typed in the bar, in paper mm for the session: on a calibrated page in its real units,
 * as the canvas badge reads it; null while it does not parse or is negative.
 */
export function moveDistanceFromText(
  text: string,
  units: PdfDisplayUnits,
  scale: PdfLengthScale | null,
): number | null {
  const result = scale?.calibration ? scale.parse(text) : parseLength(text, units)
  return result.ok && result.millimeters >= 0 ? result.millimeters : null
}

/** What the Distance and Angle fields show of the held values, as the canvas badges show them. */
export function moveFieldTexts(
  typed: { lengthMm?: number; angleDegrees?: number },
  units: PdfDisplayUnits,
  scale: PdfLengthScale | null,
): { distance?: string; angle?: string } {
  return {
    ...(typed.lengthMm !== undefined
      ? {
          distance: scale ? scale.format(typed.lengthMm) : formatPdfLength(typed.lengthMm, units),
        }
      : {}),
    ...(typed.angleDegrees !== undefined ? { angle: formatDegrees(typed.angleDegrees) } : {}),
  }
}

const SPLIT_MODE_LABELS: Readonly<Record<PdfSplitMode, [string, string]>> = {
  split: ['Split', 'Split a line, polyline or Linear at a point, or cut a piece out'],
  knife: [
    'Knife',
    'Draw a cut through areas, perimeters, zones and shapes (polygons, clouds, rectangles, ellipses) to separate them into pieces',
  ],
}

const FILLET_MODE_LABELS: Readonly<Record<PdfFilletMode, [string, string, BarMode]>> = {
  fillet: ['Fillet', 'Round the picked corner with an arc of the radius', 'fillet-fillet'],
  chamfer: [
    'Chamfer',
    'Cut the picked corner the distance back along both segments',
    'fillet-chamfer',
  ],
}

const TOOL_NAMES = { move: 'Move', copy: 'Copy', array: 'Array' } as const

/** A keyed row of the bar: its fields and what a click on one runs. */
export interface PdfModifyModeRow {
  fields: readonly StatusField[]
  emit: (field: StatusField, value: string | number | boolean) => void
}

/** The name of a field (null for a group). */
const fieldName = (field: StatusField) => (field.kind === 'group' ? null : field.field)

/**
 * The fields of the running tool's bar that the bar keys click, the builder's: Trim/Extend's Repeat
 * R, Single S and (with Single) Multi M, Align's Repeat R, Mirror's Pick axis K, Draw axis D and
 * Copy C, Copy's Last copy L, Original R and Multiple M, Array's Spacing S and Fit F, Offset's
 * Numerical N, Graphical G and Copy C, and the PDF's own Fillet F and Chamfer C. Null for a tool
 * without them (Move, Rotate, Scale; Split's S and K are `SPLIT_MODE_KEYS`).
 */
export function pdfModifyModeRow(
  session: MarkupModifySession,
  handlers: PdfModifyModeHandlers,
): PdfModifyModeRow | null {
  switch (session.tool) {
    case 'trim':
    case 'align': {
      const repeat = session.tool === 'trim' ? session.options.repeat : session.repeat
      const fields: StatusField[] = [
        {
          kind: 'switch',
          field: 'repeat',
          label: 'Repeat',
          tooltip: REPEAT_TOOLTIP,
          on: repeat,
          barSwitch: 'repeat',
        },
      ]
      if (session.tool === 'trim') {
        fields.push({
          kind: 'switch',
          field: 'single',
          label: 'Single',
          tooltip: TRIM_SINGLE_TOOLTIP,
          on: session.options.single,
          barSwitch: 'single',
        })
        if (session.options.single)
          fields.push({
            kind: 'switch',
            field: 'multiple',
            label: 'Multi',
            tooltip: TRIM_MULTI_TOOLTIP,
            on: session.options.multiple,
            barSwitch: 'multi',
          })
      }
      return {
        fields,
        emit: (field, value) => {
          const name = fieldName(field)
          if (name === 'repeat' || name === 'single' || name === 'multiple')
            handlers.onLineSwitches?.({ [name]: value === true })
        },
      }
    }
    case 'mirror':
      return {
        fields: [mirrorAxisField(session.machine.axis), mirrorCopyField('copy', session.copy)],
        emit: (field, value) => {
          const name = fieldName(field)
          if (name === MIRROR_AXIS_FIELD && isMirrorAxis(value)) handlers.onMirrorAxis?.(value)
          else if (name === 'copy') handlers.onMirrorCopy(value === true)
        },
      }
    case 'copy': {
      const copy = session.machine.copy
      return {
        fields: copyRow(copy).fields,
        emit: (field, value) => {
          const name = fieldName(field)
          if (name) handlers.onCopy?.(copyWith(copy, name, value))
        },
      }
    }
    case 'array': {
      const array = session.machine.array
      return {
        fields: arrayRow(array).fields,
        emit: (field, value) => {
          const name = fieldName(field)
          if (name) handlers.onArray(arrayWith(array, name, value))
        },
      }
    }
    case 'offset':
      return {
        fields: [
          {
            kind: 'choice',
            field: 'mode',
            label: 'Offset mode',
            as: 'buttons',
            value: session.options.mode,
            options: [
              {
                value: 'numerical',
                label: 'Numerical',
                tooltip: 'Offset by the distance, on the side of the cursor',
                barMode: 'offset-numerical',
              },
              {
                value: 'graphical',
                label: 'Graphical',
                tooltip: 'Pick the markup, then the point the offset reaches',
                barMode: 'offset-graphical',
              },
            ],
          },
          {
            kind: 'switch',
            field: 'copy',
            label: 'Copy',
            tooltip: 'Copy: keep the original and add the offset copy; off: move it',
            on: session.options.copy,
            barMode: 'offset-copy',
          },
        ],
        emit: (field, value) => {
          const name = fieldName(field)
          if (name === 'mode')
            handlers.onOffset?.({ mode: value === 'graphical' ? 'graphical' : 'numerical' })
          else if (name === 'copy') handlers.onOffset?.({ copy: value === true })
        },
      }
    case 'fillet':
      return {
        fields: [
          {
            kind: 'choice',
            field: 'mode',
            label: 'Fillet or chamfer',
            as: 'buttons',
            value: session.mode,
            options: PDF_FILLET_MODES.map((mode) => ({
              value: mode,
              label: FILLET_MODE_LABELS[mode][0],
              tooltip: FILLET_MODE_LABELS[mode][1],
              barMode: FILLET_MODE_LABELS[mode][2],
            })),
          },
        ],
        emit: (field, value) => {
          if (fieldName(field) === 'mode') handlers.onFillet?.({ mode: value as PdfFilletMode })
        },
      }
    default:
      return null
  }
}

export function PdfModifyFields({
  session,
  units,
  onTyped,
  onEnter,
  onSplitMode,
  offsetDistance,
  filletSize,
  moveDistanceScale = null,
  ...handlers
}: PdfModifyFieldsProps) {
  const mode = pdfModifyModeRow(session, handlers)
  const modeFields = (fields: readonly StatusField[]) =>
    mode && <StatusFields row={{ fields: [...fields] }} emit={mode.emit} />
  if (session.tool === 'fillet')
    return (
      <>
        {mode && modeFields(mode.fields)}
        <OffsetDistanceField
          label={session.mode === 'fillet' ? 'Radius' : 'Distance'}
          name={session.mode === 'fillet' ? 'Fillet radius' : 'Chamfer distance'}
          units={units}
          distance={filletSize ?? { mm: session.sizeMm, scale: null }}
          onDistance={(change) =>
            handlers.onFillet?.(
              change.real !== undefined ? { real: change.real } : { sizeMm: change.distanceMm },
            )
          }
        />
      </>
    )
  if (session.tool === 'trim' || session.tool === 'align' || session.tool === 'mirror')
    return mode && modeFields(mode.fields)
  if (session.tool === 'offset')
    return (
      <>
        {mode && modeFields(mode.fields.filter((field) => fieldName(field) === 'mode'))}
        <OffsetDistanceField
          units={units}
          distance={offsetDistance ?? { mm: session.options.distanceMm, scale: null }}
          onDistance={(change) => handlers.onOffset?.(change)}
        />
        {mode && modeFields(mode.fields.filter((field) => fieldName(field) === 'copy'))}
      </>
    )
  if (session.tool === 'split' || session.tool === 'knife')
    return (
      <StatusFields
        row={{
          fields: [
            {
              kind: 'choice',
              field: 'mode',
              label: 'Split mode',
              as: 'buttons',
              value: session.tool,
              options: PDF_SPLIT_MODES.map((mode) => ({
                value: mode,
                label: SPLIT_MODE_LABELS[mode][0],
                tooltip: SPLIT_MODE_LABELS[mode][1],
                barKey: splitModeKeyLabel(mode),
              })),
            },
          ],
        }}
        emit={(_field, value) => onSplitMode?.(value === 'knife' ? 'knife' : 'split')}
      />
    )
  if (session.tool === 'move' || session.tool === 'copy' || session.tool === 'array') {
    const typed = session.machine.typed
    const name = TOOL_NAMES[session.tool]
    const shown = moveFieldTexts(typed, units, moveDistanceScale)
    return (
      <>
        {mode && modeFields(mode.fields)}
        <TypedField
          label="Distance"
          name={`${name} distance`}
          held={typed.lengthMm !== undefined}
          {...(shown.distance !== undefined ? { heldText: shown.distance } : {})}
          parse={(text) => moveDistanceFromText(text, units, moveDistanceScale)}
          onValue={(lengthMm) => onTyped({ move: { ...typed, lengthMm: lengthMm ?? undefined } })}
          onEnter={onEnter}
        />
        <TypedField
          label="Angle"
          name={`${name} angle`}
          held={typed.angleDegrees !== undefined}
          {...(shown.angle !== undefined ? { heldText: shown.angle } : {})}
          parse={degreesOf}
          onValue={(angleDegrees) =>
            onTyped({ move: { ...typed, angleDegrees: angleDegrees ?? undefined } })
          }
          onEnter={onEnter}
        />
      </>
    )
  }
  if (session.tool === 'rotate')
    return (
      <TypedField
        label="Angle"
        name="Rotate angle"
        held={session.machine.typedDegrees !== null}
        parse={degreesOf}
        onValue={(degrees) => onTyped({ degrees })}
        onEnter={onEnter}
      />
    )
  if (session.tool !== 'scale') return null
  return (
    <TypedField
      label="Factor"
      name="Scale factor"
      held={session.machine.typedFactor !== null}
      parse={parseScaleFactor}
      onValue={(factor) => onTyped({ factor })}
      onEnter={onEnter}
    />
  )
}

/**
 * Offset's distance: in the scale's units where there is one (real mm), else on paper. The text
 * shows the value in use until the field is edited; a valid value applies as it is typed.
 */
function OffsetDistanceField({
  label = 'Distance',
  name = 'Offset distance',
  units,
  distance,
  onDistance,
}: {
  label?: string
  name?: string
  units: PdfDisplayUnits
  distance: { mm: number; scale: PdfCalibration | null }
  onDistance(change: { distanceMm?: number; real?: number }): void
}) {
  const [text, setText] = useState<string | null>(null)
  const { scale } = distance
  const shown =
    text ??
    (scale ? formatMeasureLength(distance.mm, scale.format) : formatPdfLength(distance.mm, units))
  const parse = (value: string): number | null => {
    const result = parseLength(
      value,
      scale ? defaultUnitFor(measureLengthFormat(scale.format)) : units,
    )
    return result.ok && result.millimeters > 0 ? result.millimeters : null
  }
  const valid = text === null || parse(text) !== null
  const apply = (mm: number) => onDistance(scale ? { real: mm } : { distanceMm: mm })
  return (
    <ActionBarField label={label} width="count">
      <Input
        size="sm"
        aria-label={name}
        value={shown}
        aria-invalid={!valid}
        onFocus={(event) => event.target.select()}
        onBlur={() => setText(null)}
        onChange={(event) => {
          setText(event.target.value)
          const mm = parse(event.target.value)
          if (mm !== null) apply(mm)
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape') {
            event.preventDefault()
            setText(null)
            event.currentTarget.blur()
            return
          }
          if (event.key !== 'Enter') return
          event.preventDefault()
          if (!valid) return
          setText(null)
          event.currentTarget.blur()
        }}
      />
    </ActionBarField>
  )
}

const degreesOf = (text: string) => {
  const result = parseDegrees(text)
  return result.ok ? result.degrees : null
}

function TypedField({
  label,
  name,
  held,
  heldText,
  parse,
  onValue,
  onEnter,
}: {
  label: string
  name: string
  /** Whether the session holds a value; when it drops one (after a placement) the text clears. */
  held: boolean
  /** The held value as text: shown where nothing was typed here (a canvas badge held it). */
  heldText?: string
  parse(text: string): number | null
  onValue(value: number | null): void
  onEnter(): void
}) {
  const [text, setText] = useState('')
  const wasHeld = useRef(held)
  useEffect(() => {
    if (wasHeld.current && !held) setText('')
    wasHeld.current = held
  }, [held])
  // Held from elsewhere while this field isn't being typed in: this field's text is out of date.
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText('')
  }, [heldText])
  const valid = !text.trim() || parse(text) !== null
  return (
    <ActionBarField label={label} width="count">
      <Input
        size="sm"
        aria-label={name}
        value={text || heldText || ''}
        aria-invalid={!valid}
        onFocus={(event) => {
          focused.current = true
          event.target.select()
        }}
        onBlur={() => {
          focused.current = false
        }}
        onChange={(event) => {
          const next = event.target.value
          setText(next)
          if (!next.trim()) onValue(null)
          else {
            const value = parse(next)
            if (value !== null) onValue(value)
          }
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape') {
            event.preventDefault()
            setText('')
            onValue(null)
            event.currentTarget.blur()
            return
          }
          if (event.key !== 'Enter') return
          event.preventDefault()
          if (!valid) return
          event.currentTarget.blur()
          onEnter()
        }}
      />
    </ActionBarField>
  )
}
