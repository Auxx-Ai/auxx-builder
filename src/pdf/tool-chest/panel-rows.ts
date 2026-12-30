/**
 * What the Tool Chest panel shows of a tool (item views plan), kept free of React so it is
 * unit-tested: the detail line of the List and the tooltip, the Draw or Place badge and the row
 * menu's entries that depend on the armed tool and the selection.
 */
import type { PdfArmedTool } from './actions'
import { canDrawTool, type PdfChestTool, type PdfToolUse } from './model'
import { toolBadges, toolScaleLabel } from './stamp'

export const USE_LABEL: Readonly<Record<PdfToolUse, string>> = Object.freeze({
  draw: 'Draw',
  place: 'Place',
})

/** The secondary text of a tool row: its use, its markup count when several, its scale. */
export function toolRowDetail(tool: PdfChestTool): string {
  const { count } = toolBadges(tool)
  const what = count === null ? '' : `${count} markups · `
  return `${USE_LABEL[tool.use]} · ${what}${toolScaleLabel(tool.scale)}`
}

/** A tool's tooltip: its name, the detail line and what a click and an Alt-click do. */
export function toolTooltip(tool: PdfChestTool): string {
  const other: PdfToolUse = tool.use === 'draw' ? 'place' : 'draw'
  const lines = [tool.name, toolRowDetail(tool), `Click: ${USE_LABEL[tool.use].toLowerCase()}`]
  if (other === 'place' || canDrawTool(tool))
    lines.push(`Alt-click: ${USE_LABEL[other].toLowerCase()} once`)
  return lines.join('\n')
}

/** The Draw or Place badge of a tile: its text, whether it toggles, and its tooltip. */
export function toolUseBadge(tool: PdfChestTool): {
  text: string
  next: PdfToolUse | null
  title: string
} {
  const next: PdfToolUse | null = tool.use === 'draw' ? 'place' : canDrawTool(tool) ? 'draw' : null
  return {
    text: USE_LABEL[tool.use],
    next,
    title: next
      ? `${USE_LABEL[tool.use]}: click to use as ${USE_LABEL[next]}`
      : `${USE_LABEL[tool.use]}: this tool can only be placed`,
  }
}

/** The row menu's entries that depend on the moment: which are enabled, and why not. */
export interface ToolMenuState {
  /** The other use (Use as Draw / Use as Place), null when Draw is not possible. */
  switchTo: PdfToolUse | null
  /** Save to tool: this tool runs in Draw and its bar changed. */
  canSave: boolean
  /** Apply tool style to selection, Update tool from selection: markups are selected. */
  canUseSelection: boolean
  /** This tool is the armed one (highlighted). */
  armed: boolean
}

export function toolMenuState(
  tool: PdfChestTool,
  armed: PdfArmedTool | null,
  hasSelection: boolean,
): ToolMenuState {
  const mine = armed?.toolId === tool.id
  return {
    switchTo: toolUseBadge(tool).next,
    canSave: mine && armed?.use === 'draw' && armed.changed,
    canUseSelection: hasSelection,
    armed: mine,
  }
}
