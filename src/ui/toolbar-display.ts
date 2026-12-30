/**
 * How the top toolbar's Add and tool buttons show (docs/tasks/top-toolbar, "Display setting"); on
 * the ribbon: `large` the regular size (Large buttons, the default); `auto` Dense (large buttons at
 * the dense size), then small and icons only as the window narrows; `icons-text` large always, the
 * row scrolls; `text` small with no icon; `icons` small square buttons. Before the ribbon, `auto`
 * meant icons and text, icons only while the toolbar is narrow (800 px, `styles.css`), and the
 * other three held at every width.
 */
export type ToolbarDisplay = 'auto' | 'large' | 'icons-text' | 'text' | 'icons'

/** The values in menu order, with the names the View menu and the toolbar's menu show. */
export const TOOLBAR_DISPLAYS: readonly { value: ToolbarDisplay; label: string }[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'large', label: 'Large buttons' },
  { value: 'icons-text', label: 'Icons and text' },
  { value: 'text', label: 'Text only' },
  { value: 'icons', label: 'Icons only' },
]

/** Whether `value` is a Toolbar buttons value (a stored preference). */
export const isToolbarDisplay = (value: unknown): value is ToolbarDisplay =>
  TOOLBAR_DISPLAYS.some((option) => option.value === value)

/** The name of the setting: the View menu's submenu and the heading of the toolbar's menu. */
export const TOOLBAR_DISPLAY_TITLE = 'Toolbar buttons'
