/**
 * The canvas cursor of a running modify tool on markups: Split and its Knife mode the knife (the
 * refusal while the Knife's cut refuses an item it crosses), Trim/Extend and Align their badges.
 * The transform tools (Move, Copy, Array, Rotate, Scale, Mirror, Offset) show their badge on the
 * arrow while they pick markups or a line, on the crosshair while they pick points
 * (`transformCursor`). Fillet keeps the crosshair the tool overlay sets.
 */
import { mirrorPicking, pickCursor, type ToolCursor, transformCursor } from '../../ui/tool-cursor'
import { knifeRefusal } from './area-cut'
import type { MarkupModifySession } from './modify-session'

export function markupModifyCursor(session: MarkupModifySession): ToolCursor | undefined {
  switch (session.tool) {
    case 'split':
      return 'split'
    case 'knife':
      return pickCursor('split', !!session.preview && !!knifeRefusal(session.preview.result))
    case 'trim':
      return 'trim'
    case 'align':
      return 'align'
    case 'move':
    case 'copy':
    case 'array':
    case 'rotate':
    case 'scale':
      return transformCursor(session.tool, session.machine.phase === 'select')
    case 'mirror':
      return transformCursor('mirror', mirrorPicking(session.machine))
    case 'offset':
      return transformCursor('offset', session.machine.phase === 'hover')
    default:
      return undefined
  }
}
