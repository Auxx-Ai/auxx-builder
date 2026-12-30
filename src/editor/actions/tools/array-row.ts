/**
 * Array's options row (Count, then Spacing or Fit) as generic bar fields, shared by the building
 * editor's Array (`src/ui/copy-array-status.tsx`) and the PDF's Array on markups.
 */
import {
  ARRAY_MAX_COUNT,
  ARRAY_MIN_COUNT,
  arrayAssociates,
  arrayKind,
  type ArrayKind,
  type ArrayLinkedBy,
  type ArrayMode,
  type ArrayOptions,
  RADIAL_ARRAY_MAX_DEGREES,
} from './array'
import type { StatusRow } from '../../../shell/ui/tool-status-bar'

/**
 * What the Array kind needs of the running tool: the angle shown in the Angle field (the typed one,
 * else the picks' so far) and whether Pick center is pressed (the next click picks the center).
 */
export interface ArrayRadialRow {
  angleDeg: number
  pickingCenter: boolean
}

/** The bar's field names of the Array kind (`arrayWith` reads `kind` and `angle`). */
export const ARRAY_ROW_FIELDS = Object.freeze({
  kind: 'kind',
  angle: 'angle',
  pickCenter: 'pickCenter',
})

/**
 * Array's options row as generic fields: Count, then Spacing or Fit. `keys`: the options name their
 * mode keys (`BAR_MODE_KEYS`: S, F), as in the builder; the PDF app has none. `family`: true in a
 * 3D family editor, which adds Group and associate and, while it is on, Linked by (FM12, FM20), to
 * Linear; `'detail'` in a 2D family session, which adds Group and associate to Linear and Radial
 * (the part's own array) and no Linked by (DFE1, DFE12). `radial`: the
 * builder's Array tool, which leads with the Array kind, Linear (L) or Radial (R), and in Radial
 * adds the Angle and Pick center (C) (DFE1, DFE12); absent: Linear only (the PDF app, a sketch
 * session).
 */
export const arrayRow = (
  array: ArrayOptions,
  keys = true,
  family: boolean | 'detail' = false,
  radial?: ArrayRadialRow,
): StatusRow => ({
  className: 'copy-array-inputs',
  fields: [
    ...(radial ? [arrayKindField(arrayKind(array), keys)] : []),
    {
      kind: 'count',
      field: 'count',
      label: 'Count',
      name: 'Array count',
      title: `${ARRAY_MIN_COUNT}–${ARRAY_MAX_COUNT} items, including the original`,
      value: array.count,
      min: ARRAY_MIN_COUNT,
      max: ARRAY_MAX_COUNT,
    },
    {
      kind: 'choice',
      field: 'mode',
      label: 'Array spacing',
      as: 'tabs',
      value: array.mode,
      options: [
        {
          value: 'spacing',
          label: 'Spacing',
          ...(keys ? { barMode: 'array-spacing' as const } : {}),
          tooltip:
            radial && arrayKind(array) === 'radial'
              ? 'The angle is the turn between items'
              : 'The picked distance is the step between items',
        },
        {
          value: 'fit',
          label: 'Fit',
          tooltip:
            radial && arrayKind(array) === 'radial'
              ? 'The angle is the whole sweep'
              : 'The picked distance spans the whole row',
          ...(keys ? { barMode: 'array-fit' as const } : {}),
        },
      ],
    },
    ...(radial && arrayKind(array) === 'radial' ? radialArrayFields(radial, keys) : []),
    // A connected array (FM12) repeats along one step: Radial makes plain copies.
    ...(family === 'detail'
      ? [detailAssociateField(array)]
      : family && arrayKind(array) === 'linear'
        ? familyArrayFields(array)
        : []),
  ],
})

/** The Array kind (DFE12): Linear (L) or Radial (R), as tabs. */
const arrayKindField = (kind: ArrayKind, keys: boolean): StatusRow['fields'][number] => ({
  kind: 'choice',
  field: ARRAY_ROW_FIELDS.kind,
  label: 'Array kind',
  as: 'tabs',
  value: kind,
  options: [
    {
      value: 'linear',
      label: 'Linear',
      tooltip: 'Copies in a row along the picked distance',
      ...(keys ? { barMode: 'array-linear' as const } : {}),
    },
    {
      value: 'radial',
      label: 'Radial',
      tooltip: 'Copies turned about a center',
      ...(keys ? { barMode: 'array-radial' as const } : {}),
    },
  ],
})

/** Radial's Angle (degrees) and Pick center (C, pressed until a center is picked). */
const radialArrayFields = (radial: ArrayRadialRow, keys: boolean): StatusRow['fields'] => [
  {
    kind: 'count',
    field: ARRAY_ROW_FIELDS.angle,
    label: 'Angle',
    name: 'Array angle',
    title: `Degrees, counterclockwise positive, at most ${RADIAL_ARRAY_MAX_DEGREES} either way`,
    value: Math.round(radial.angleDeg * 100) / 100,
    min: -RADIAL_ARRAY_MAX_DEGREES,
    max: RADIAL_ARRAY_MAX_DEGREES,
    signed: true,
  },
  {
    kind: 'switch',
    field: ARRAY_ROW_FIELDS.pickCenter,
    label: 'Pick center',
    tooltip: 'Click the point the copies turn about; until then, the selection’s center',
    on: radial.pickingCenter,
    ...(keys ? { barMode: 'array-center' as const } : {}),
  },
]

/** Group and associate in a 2D family session (DFE12): the part's own array, or plain copies. */
const detailAssociateField = (array: ArrayOptions): StatusRow['fields'][number] => ({
  kind: 'switch',
  field: 'associate',
  label: 'Group and associate',
  tooltip: 'On: the part’s own array, which keeps its count and spacing; off: plain copies',
  on: arrayAssociates(array),
})

/** Group and associate, then Linked by while it is on. */
const familyArrayFields = (array: ArrayOptions): StatusRow['fields'] => [
  {
    kind: 'switch',
    field: 'associate',
    label: 'Group and associate',
    tooltip: 'On: one connected array that keeps its count and spacing; off: plain copies',
    on: arrayAssociates(array),
  },
  ...(arrayAssociates(array)
    ? [
        {
          kind: 'choice' as const,
          field: 'linkedBy',
          label: 'Linked by',
          as: 'select' as const,
          value: array.linkedBy ?? 'none',
          options: [
            { value: 'none', label: 'Nothing', tooltip: 'Copies are not joined to each other' },
            { value: 'fixed', label: 'Fixed', tooltip: 'Each copy is fixed to the one before' },
            { value: 'hinge', label: 'Hinge', tooltip: 'Each copy turns on the one before' },
          ],
        },
      ]
    : []),
]

/** `array` with the value of field `field` of `arrayRow`. */
export const arrayWith = (
  array: ArrayOptions,
  field: string,
  value: number | string | boolean,
): ArrayOptions =>
  field === 'count'
    ? { ...array, count: value as number }
    : field === 'mode'
      ? { ...array, mode: value as ArrayMode }
      : field === 'associate'
        ? { ...array, associate: value as boolean }
        : field === 'linkedBy'
          ? { ...array, linkedBy: value as ArrayLinkedBy }
          : field === ARRAY_ROW_FIELDS.kind
            ? { ...array, kind: value as ArrayKind }
            : field === ARRAY_ROW_FIELDS.angle && typeof value === 'number'
              ? { ...array, angleDeg: value }
              : array
