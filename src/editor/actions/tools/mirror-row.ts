/**
 * Mirror's options as generic bar fields, shared by the building editor's Mirror and Mirror inside
 * a sketch session: the axis mode (Pick or Draw, keys K and D) and the Copy switch (C).
 */
import type { StatusField } from '../../../shell/ui/tool-status-bar'
import type { MirrorAxis } from './mirror'

export const MIRROR_AXIS_FIELD = 'axis'
export const MIRROR_COPY_TOOLTIP =
  'Copy: keep the originals and place mirrored copies; off: mirror the items themselves'

/**
 * The axis mode: pick a line, edge or face, or draw the axis with two points (`field`: the bar's
 * name for it).
 */
export const mirrorAxisField = (
  axis: MirrorAxis,
  field: string = MIRROR_AXIS_FIELD,
): StatusField => ({
  kind: 'choice',
  field,
  label: 'Mirror axis',
  as: 'buttons',
  value: axis,
  options: [
    {
      value: 'pick',
      label: 'Pick axis',
      tooltip: 'Pick axis: mirror about a picked line, edge or face',
      barMode: 'mirror-pick',
    },
    {
      value: 'draw',
      label: 'Draw axis',
      tooltip: 'Draw axis: mirror about an axis drawn with two points',
      barMode: 'mirror-draw',
    },
  ],
})

/** The Copy switch (`field`: the bar's name for it). */
export const mirrorCopyField = (field: string, on: boolean, focus = false): StatusField => ({
  kind: 'switch',
  field,
  label: 'Copy',
  tooltip: MIRROR_COPY_TOOLTIP,
  on,
  barMode: 'mirror-copy',
  ...(focus ? { focus: true as const } : {}),
})

export const isMirrorAxis = (value: unknown): value is MirrorAxis =>
  value === 'pick' || value === 'draw'
