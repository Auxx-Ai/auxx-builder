/**
 * The canvas cursor of a session modify tool inside a sketch, the same badges the standalone tools
 * show: Split's knife and Trim/Extend's and Align's badges for the whole run; the transform tools'
 * badge on the arrow while they pick items or a line, on the crosshair while they pick points
 * (`transformCursor`). The builder's sketch sessions and the PDF app's Edit sketch both read it.
 */
import { modifyToolState, type SketchCoreMachine } from '../editor/sketch/core/machine'
import { mirrorPicking, type ToolCursor, transformCursor } from './tool-cursor'

export function sketchModifyCursor(machine: SketchCoreMachine): ToolCursor | undefined {
  const state = modifyToolState(machine)
  if (!state) return undefined
  switch (state.tool) {
    case 'split':
      return 'split'
    case 'trim':
      return 'trim'
    case 'align':
      return 'align'
    case 'move':
    case 'copy':
    case 'array':
    case 'rotate':
    case 'scale':
      return transformCursor(state.tool, state.phase === 'select')
    case 'mirror':
    case 'mirror-draw':
      return transformCursor(
        'mirror',
        state.mirror ? mirrorPicking(state.mirror.machine) : state.phase === 'select',
      )
    // Offset picks a line first; started on selected segments it goes straight to the side.
    case 'offset':
      return transformCursor('offset', state.phase === 'first' && !state.offsetRuns)
    default:
      return undefined
  }
}
