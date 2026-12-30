/**
 * One icon per command, everywhere: the colour icon ids of the commands Design, PDF and Estimator
 * share, so a command looks the same in every app's menus, ribbon and bars. Each app's definition
 * of the command takes its icon from here. None of these commands has a drawing of its own yet but
 * Undo and Redo (the hooked arrows): each other is the most legible drawn icon that stands in (the
 * magnifier for both zooms).
 */
import type { ColourIconId } from '../../ui/colour-icons/action-icon'

export const SHARED_COMMAND_ICONS = {
  undo: 'undo',
  redo: 'redo',
  zoomIn: 'find',
  zoomOut: 'find',
  /** Fit model (Design) and Fit page (PDF): one view filling the frame. */
  fit: 'layout-single',
  pan: 'move',
  select: 'modify-select',
  /** The Agent panel and Ask agent about this: a conversation. */
  agent: 'panel-comments',
  agentActivity: 'show-changes',
  /** Switch workspace… (`WS`): the person in front of the workspace. */
  workspaceSwitcher: 'workspace-person',
  keyboardSettings: 'settings',
  /** Close project and Close window. */
  close: 'close-window',
  /** File's Close of the open document (Close Design, the PDF's Close): the file with a cross. */
  closeDocument: 'file-close',
  /** File's Save and Save As of a file-backed document (the desktop's, a family document's Save). */
  save: 'file-save',
  saveAs: 'file-save-as',
  /** File's Open PDF, in the tile's Library pane. */
  openPdf: 'doc-pdf',
  exportPdf: 'export-pdf',
  /** Show in Folder (desktop). */
  revealInFolder: 'doc-folder-open',
  /** File › … › Move to workspace…: the open document to another workspace. */
  moveToWorkspace: 'move-to-workspace',
  /** The Inspector (Properties) panel. */
  inspector: 'parameters',
  gettingStarted: 'est-next-step',
  /** Help › Help center: the solid book. */
  helpCenter: 'cost-book',
  guide: 'guide-entry',
  /** Help › Performance: the gauge. */
  performance: 'est-budget',
} as const satisfies Readonly<Record<string, ColourIconId>>
