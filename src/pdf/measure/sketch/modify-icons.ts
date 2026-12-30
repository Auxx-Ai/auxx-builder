import type { SketchModifyToolKind } from '../../../editor/sketch/modify-tools'
import type { ColourIconId } from '../../../ui/colour-icons/action-icon'

/**
 * The colour icon ids of the sketch session's modify tools: the Edit sketch tab's actions and the
 * session's icon-only buttons, the same as the Modify tab's markup tools
 * (`src/pdf/app/actions.ts`), so a tool looks the same in the menu and on the session's buttons.
 * Mirror with a drawn axis has its own drawing, so the two Mirror buttons differ; their tooltips
 * name them.
 */
export const PDF_SKETCH_MODIFY_ICON_IDS: Readonly<
  Partial<Record<SketchModifyToolKind, ColourIconId>>
> = Object.freeze({
  move: 'move',
  copy: 'copy',
  array: 'array',
  rotate: 'rotate',
  scale: 'scale',
  mirror: 'mirror-pick',
  'mirror-draw': 'mirror-draw',
  align: 'align',
  trim: 'trim-extend',
  split: 'split',
  offset: 'offset',
})
