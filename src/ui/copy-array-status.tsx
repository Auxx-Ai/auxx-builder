import type { ArrayOptions } from '../editor/actions/tools/array'
import type { CopyFrom, CopyOptions } from '../editor/actions/tools/copy-options'
import { arrayRow, arrayWith } from '../editor/actions/tools/array-row'
// The shell's bar, not the design's: these rows have generic fields only, and the PDF app shares them.
import { StatusFields, type StatusRow } from '../shell/ui/tool-status-bar'

export { arrayRow, arrayWith }

/** Array's Count and Spacing/Fit inputs (the editor's Array and Array inside a sketch session). */
export function ArrayRowInputs({
  array,
  setArray,
}: {
  array: ArrayOptions
  setArray: (options: ArrayOptions) => void
}) {
  return (
    <StatusFields
      row={arrayRow(array)}
      emit={(field, value) => {
        if (field.kind !== 'group') setArray(arrayWith(array, field.field, value))
      }}
    />
  )
}

/** Copy's options row as generic fields: From (Last copy or Original), then the Multiple switch. */
export const copyRow = (copy: CopyOptions): StatusRow => ({
  className: 'copy-array-inputs',
  fields: [
    {
      kind: 'choice',
      field: 'from',
      label: 'Copy from',
      as: 'tabs',
      value: copy.from,
      options: [
        {
          value: 'last',
          label: 'Last copy',
          barMode: 'copy-last',
          tooltip:
            'Each copy is made from the copy placed before it, measured from its destination',
        },
        {
          value: 'original',
          label: 'Original',
          barMode: 'copy-original',
          tooltip: 'Every copy is made from the original items, measured from the first base point',
        },
      ],
    },
    {
      kind: 'switch',
      field: 'multiple',
      label: 'Multiple',
      tooltip: 'Multiple: keep placing copies until Escape; off: Copy ends after one',
      on: copy.multiple,
      barMode: 'copy-multiple',
    },
  ],
})

/** `copy` with the value of field `field` of `copyRow`. */
export const copyWith = (
  copy: CopyOptions,
  field: string,
  value: number | string | boolean,
): CopyOptions =>
  field === 'from'
    ? { ...copy, from: value as CopyFrom }
    : field === 'multiple'
      ? { ...copy, multiple: value as boolean }
      : copy

/** Copy's From and Multiple inputs (Copy inside a sketch session). */
export function CopyRowInputs({
  copy,
  setCopy,
}: {
  copy: CopyOptions
  setCopy: (options: CopyOptions) => void
}) {
  return (
    <StatusFields
      row={copyRow(copy)}
      emit={(field, value) => {
        if (field.kind !== 'group') setCopy(copyWith(copy, field.field, value))
      }}
    />
  )
}
