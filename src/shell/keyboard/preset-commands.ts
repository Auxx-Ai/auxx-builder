/**
 * Revit's commands with an Auxx equivalent: Revit's command id and name as its
 * `KeyboardShortcuts.xml` writes them (`<ShortcutItem CommandName="Move" CommandId="ID_EDIT_MOVE"
 * Shortcuts="MV" …/>`), Revit's default shortcuts, and the builder action each one is. One table
 * for two readers:
 *
 * - the **Revit preset** (`./preset-rows.ts`): where Revit's default differs from ours, the Revit
 *   key goes first on the builder row (ours stay after it), never on a reserved key and never
 *   taking a key another command has (those are skipped, so `SL` Split Element and `MA` Match
 *   Type, which are Slope's and Materials' here, stay ours);
 * - the **XML import**: a `ShortcutItem` is found by `CommandId`, else by `CommandName`
 *   (`revitCommandFor`), and its shortcuts are parsed with `parseRevitShortcut`.
 *
 * Command ids, names and default shortcuts checked October 26, 2026 against Autodesk's list of
 * Revit 2026's default `KeyboardShortcuts.xml` (`rvtkeyboardshortcuts.pdf` on damassets.autodesk.net,
 * columns CommandName, CommandId, Shortcuts, Paths). Commands with no default shortcut there have
 * `[]` (Revit's Ctrl+Z, Ctrl+C and the like are built in, not in the file). Several Revit commands
 * may map to one action (Zoom to Fit and Zoom All to Fit). Revit shortcuts of three letters
 * (`EOD`) are listed so the import can report them (KB5).
 *
 * Pure data and parsing; no React.
 */
import type { KeyBinding } from '../actions/keys'

export interface RevitCommand {
  /** `CommandId` in `KeyboardShortcuts.xml`. */
  readonly id: string
  /** `CommandName` as Revit writes it. */
  readonly name: string
  /** Revit's default shortcuts as written (`MV`, `Ctrl+Z`), in Revit's order. */
  readonly shortcuts: readonly string[]
  /** The builder action (`EDITOR_ACTION_REGISTRY` id) it is. */
  readonly action: string
}

const c = (
  id: string,
  name: string,
  shortcuts: readonly string[],
  action: string,
): RevitCommand => ({ id, name, shortcuts, action })

export const REVIT_COMMANDS: readonly RevitCommand[] = [
  // Modify
  c('ID_EDIT_MOVE', 'Move', ['MV'], 'move'),
  c('ID_EDIT_MOVE_COPY', 'Copy', ['CO', 'CC'], 'copy'),
  c('ID_EDIT_ROTATE', 'Rotate', ['RO'], 'rotate'),
  c('ID_EDIT_MIRROR', 'Mirror - Pick Axis', ['MM'], 'mirror'),
  c('ID_EDIT_MIRROR_LINE', 'Mirror - Draw Axis', ['DM'], 'mirror-draw'),
  c('ID_EDIT_CREATE_PATTERN', 'Array', ['AR'], 'array'),
  c('ID_EDIT_SCALE', 'Scale', ['RE'], 'scale'),
  c('ID_ALIGN', 'Align', ['AL'], 'align'),
  c('ID_TRIM_EXTEND_CORNER', 'Trim/Extend to Corner', ['TR'], 'trim'),
  c('ID_SPLIT', 'Split Element', ['SL'], 'split'),
  c('ID_SPLIT_WITH_GAP', 'Split with Gap', [], 'knife'),
  c('ID_OFFSET', 'Offset', ['OF'], 'offset'),
  c('ID_BUTTON_DELETE', 'Delete', ['DE'], 'delete'),
  c('ID_LOCK_ELEMENTS', 'Pin', ['PN'], 'lock-selection'),
  c('ID_UNLOCK_ELEMENTS', 'Unpin', ['UP'], 'unlock-selection'),
  c('ID_EDIT_MATCH_TYPE', 'Match Type Properties', ['MA'], 'match-type'),
  c('ID_EDIT_CREATE_SIMILAR', 'Create Similar', ['CS'], 'create-similar'),
  c('ID_JOIN_ELEMENTS_EDITOR', 'Join; Join Geometry', [], 'join-geometry'),
  c('ID_UNJOIN_ELEMENTS_EDITOR', 'Join:Unjoin Geometry', [], 'unjoin-geometry'),
  c('ID_SWITCH_JOIN_ORDER_EDITOR', 'Join:Switch Join Order', [], 'switch-geometry-join-order'),
  // Cut and Uncut Geometry: no default shortcut in Revit or here. The ids follow Join's pattern and
  // are not yet checked against Autodesk's list; the import also finds them by name.
  c('ID_CUT_ELEMENTS_EDITOR', 'Cut:Cut Geometry', [], 'cut-geometry'),
  c('ID_UNCUT_ELEMENTS_EDITOR', 'Cut:Uncut Geometry', [], 'uncut-geometry'),
  c('ID_EXTEND_WALLS_TOP', 'Attach:Attach Top', [], 'wall-attach-top'),
  c('ID_EXTEND_WALLS_BASE', 'Attach:Attach Base', [], 'wall-attach-base'),
  c('ID_UNEXTEND_WALLS', 'Detach:Detach Top/Base', [], 'wall-detach-top'),
  c('ID_EDIT_ELEVATION_SKETCH', 'Edit Profile; Edit Profile', [], 'edit-wall-profile'),
  // Groups
  c(
    'ID_EDIT_GROUP',
    'Model Group:Create Group; Detail Group:Create Group',
    ['GP'],
    'group-selection',
  ),
  c('ID_EDITGROUP_UNGROUP', 'Ungroup', ['UG'], 'ungroup-selection'),
  c('ID_EDITGROUP_GROUP_EDIT', 'Edit Group', ['EG'], 'edit-item'),
  c('ID_EDITGROUP_ADD_TO_GROUP', 'Add to Group', ['AP'], 'add-to-group'),
  c('ID_EDITGROUP_REMOVE_FROM_GROUP', 'Remove from Group', ['RG'], 'remove-from-group'),
  c('ID_ELEM_GROUP_EXCLUDED_MEMBER', 'Restore Excluded Member', ['RB'], 'restore-excluded-members'),
  c('ID_RESTORE_ALL_EXCLUDED', 'Restore All Excluded', ['RA'], 'restore-excluded-members'),
  // Select
  c('ID_BUTTON_SELECT', 'Modify', ['MD'], 'select'),
  c(
    'ID_SEL_ALL_IN_PRJ',
    'Select All Instances: In Entire Project',
    ['SA'],
    'select-instances-design',
  ),
  c('ID_SEL_ALL_IN_VIEW', 'Select All Instances: Visible in View', [], 'select-instances-view'),
  c('ID_VIEW_APPLY_SELECTION_BOX', 'Selection Box', ['BX'], 'selection-box'),
  // Clipboard and history (Revit's own keys, not in the shortcuts file)
  c('ID_BUTTON_UNDO', 'Undo', [], 'undo'),
  c('ID_BUTTON_REDO', 'Redo', [], 'redo'),
  c('ID_EDIT_COPY', 'Copy to Clipboard', [], 'clipboard-copy'),
  c('ID_EDIT_CUT', 'Cut to Clipboard', [], 'clipboard-cut'),
  c('ID_EDIT_PASTE', 'Paste; Paste from Clipboard', [], 'paste'),
  // Architecture and structure
  c('ID_OBJECTS_WALL', 'Wall; Wall:Wall: Architectural', ['WA'], 'draw-wall'),
  c('ID_OBJECTS_STRUCTURAL_WALL', 'Wall:Wall: Structural', [], 'draw-wall'),
  c('ID_OBJECTS_DOOR', 'Door', ['DR'], 'insert-door'),
  c('ID_OBJECTS_WINDOW', 'Window', ['WN'], 'insert-window'),
  c('ID_OBJECTS_FAMSYM', 'Place a Component', ['CM'], 'add-object'),
  c('ID_OBJECTS_STRUCTURAL_COLUMN', 'Column; Structural Column', ['CL'], 'insert-column'),
  c('ID_OBJECTS_BEAM', 'Structural Framing: Beam', ['BM'], 'draw-beam'),
  c('ID_OBJECTS_SLAB', 'Floor:Floor: Structural', ['SB'], 'floor'),
  c('ID_OBJECTS_FLOOR', 'Floor; Floor:Floor: Architectural', [], 'floor'),
  c(
    'ID_OBJECTS_JOIST_SYSTEM',
    'Structural Beam System; Automatic Beam System',
    ['BS'],
    'joists-only-floor',
  ),
  c('ID_OBJECTS_ISOLATED_FOOTING', 'Structural Foundation: Isolated', [], 'insert-footing'),
  c('ID_CREATE_SHAFT_OPENING_TB', 'Shaft Opening', [], 'shaft'),
  c('ID_CREATE_WALL_OPENING_TB', 'Wall Opening', [], 'wall-opening'),
  c('ID_CREATE_OPENING_BY_FACE_TB', 'Opening by Face', [], 'face-opening'),
  c('ID_ROOF_FOOTPRINT', 'Roof; Roof by Footprint', [], 'roof'),
  c('ID_OBJECTS_CEILING', 'Ceiling', [], 'ceiling'),
  c('ID_OBJECTS_RAMP', 'Ramp', [], 'ramp'),
  // Datums
  c('ID_OBJECTS_GRID', 'Grid', ['GR'], 'gridline'),
  // The project tool; the family editor's (`reference-line`) goes first on RP where it runs.
  c('ID_OBJECTS_CLINE', 'Reference Plane; Reference Plane', ['RP'], 'reference-plane'),
  c('ID_VOLUME_OF_INTEREST', 'Scope Box', [], 'scope-box'),
  // Annotate
  c('ID_ANNOTATIONS_DIMENSION_ALIGNED', 'Aligned Dimension', ['DI'], 'dimension'),
  c('ID_ANNOTATIONS_DIMENSION_ANGULAR', 'Angular Dimension', [], 'dimension-angular'),
  c('ID_ANNOTATIONS_DIMENSION_RADIAL', 'Radial Dimension', [], 'dimension-radius'),
  c('ID_ANNOTATIONS_DIMENSION_DIAMETER', 'Diameter Dimension', [], 'dimension-diameter'),
  c('ID_ANNOTATIONS_DIMENSION_ARCLENGTH', 'Arc Length Dimension', [], 'dimension-arc-length'),
  c('ID_SPOT_ELEVATION', 'Spot Elevation; Spot Elevation', ['EL'], 'elevation'),
  c('ID_SPOT_COORDINATE', 'Spot Coordinate; Spot Coordinate', [], 'coordinate'),
  c('ID_SPOT_SLOPE', 'Spot Slope; Spot Slope', [], 'slope'),
  c('ID_OBJECTS_DETAIL_CURVES', 'Detail Line', ['DL'], 'detail-line'),
  c('ID_OBJECTS_FILLED_REGION', 'Filled Region; Filled Region', [], 'filled-region'),
  c('ID_OBJECTS_FAMDETAIL', 'Detail Component; Detail Component', [], 'detail-component'),
  c('ID_OBJECTS_FAM_ANN_INST', 'Symbol', [], 'symbol'),
  c('ID_OBJECTS_REVISION_CLOUD', 'Revision Cloud', ['RC'], 'revision-cloud'),
  c('ID_OBJECTS_TEXT_NOTE', 'Text', ['TX'], 'text'),
  c('ID_BUTTON_TAG', 'Tag by Category; Tag by Category', ['TG'], 'tag'),
  // Views
  c('ID_VIEW_DEFAULT_3DVIEW', '3D View; Default 3D View', [], 'view-Isometric'),
  c('ID_VIEW_NEW_SECTION', 'Section', [], 'create-section'),
  c('ID_VIEW_NEW_SHEET', 'Sheet; New Sheet', [], 'new-sheet'),
  c('ID_VIEW_PLACE_VIEW', 'Place View', [], 'place-view'),
  c('ID_VIEW_CATEGORY_VISIBILITY', 'Visibility/ Graphics', ['VV', 'VG'], 'visibility-graphics'),
  c('ID_VIEW_HIDE_ELEMENTS', 'Hide in View:Hide Elements', ['EH'], 'hide-in-view-elements'),
  c('ID_VIEW_HIDE_CATEGORY', 'Hide in View:Hide Category', ['VH'], 'hide-in-view-category'),
  c('ID_VIEW_UNHIDE_ELEMENTS', 'Unhide Element', ['EU'], 'unhide-in-view-elements'),
  c('ID_VIEW_UNHIDE_BY_CATEGORY', 'Unhide Category', ['VU'], 'unhide-in-view-category'),
  c('ID_VIEW_FRAME_REVEALHIDDEN', 'Toggle Reveal Hidden Elements Mode', ['RH'], 'reveal-hidden'),
  c(
    'ID_VIEW_OVERRIDE_ELEMENTS',
    'Override Graphics in View:Override by Element',
    ['EOD'],
    'override-graphics-elements',
  ),
  c(
    'ID_VIEW_OVERRIDE_CATEGORY',
    'Override Graphics in View:Override by Category',
    [],
    'override-graphics-category',
  ),
  c('ID_TEMPHIDE_HIDE', 'Hide Element', ['HH'], 'temp-hide-element'),
  c('ID_TEMPHIDE_ISOLATE', 'Isolate Element', ['HI'], 'temp-isolate-element'),
  c('ID_TEMPHIDE_HIDECAT', 'Hide Category', ['HC'], 'temp-hide-category'),
  c('ID_TEMPHIDE_ISOLATECAT', 'Isolate Category', ['IC'], 'temp-isolate-category'),
  c('ID_TEMPHIDE_RESET', 'Reset Temporary Hide/Isolate', ['HR'], 'temp-reset'),
  c('ID_ZOOM_FIT', 'Zoom to Fit', ['ZF', 'ZE', 'ZX'], 'fit'),
  c('ID_ZOOM_ALL_ALL', 'Zoom All to Fit', ['ZA'], 'fit'),
  c('ID_ZOOM_OUT_X2', 'Zoom Out(2x)', ['ZO', 'ZV'], 'zoom-out'),
  c('ID_ZOOM_IN', 'Zoom in Region', ['ZR', 'ZZ'], 'zoom-in'),
  c('ID_VIEW_ZOOMANDPAN_PREVIOUSVIEW', 'Previous Pan/Zoom', ['ZP', 'ZC'], 'previous-view'),
  c('ID_PAN_VIEW', 'Pan Active View', [], 'pan'),
  c('ID_NAVBAR_3DCONTROLLER_WALK', 'Walk Mode (3D Mouse)', ['3W'], 'walk-inside'),
  c('ID_DETAIL_LEVEL_COARSE', 'Coarse Detail', [], 'detail-coarse'),
  c('ID_DETAIL_LEVEL_MEDIUM', 'Medium Detail', [], 'detail-medium'),
  c('ID_DETAIL_LEVEL_FINE', 'Fine Detail', [], 'detail-fine'),
  c('ID_IMAGE_SHADING', 'Shaded', [], 'style-shaded'),
  c('ID_IMAGE_SHADING_WITH_EDGES', 'Shaded with Edges', ['SD'], 'style-shaded'),
  c('ID_IMAGE_HIDDENLINE', 'Hidden Line', ['HL'], 'style-hidden-line'),
  c('ID_IMAGE_CONSISTENT_COLORS', 'Consistent Colors', [], 'style-colors'),
  c('ID_IMAGE_REALISTIC', 'Realistic', [], 'style-realistic'),
  // Manage and window
  c(
    'ID_TOGGLE_PROPERTIES_PALETTE',
    'Properties; Toggle Properties Palette',
    ['PP', 'Ctrl+1', 'VP'],
    'properties-panel',
  ),
  c('ID_EDIT', 'Instance Properties', ['PR'], 'properties-panel'),
  c('ID_VIEW_PROJECTEXPLORER', 'Project Browser', [], 'objects-panel'),
  c('ID_SETTINGS_MATERIALS', 'Materials', [], 'materials'),
  c('ID_EDIT_TYPE', 'Type Properties', [], 'types'),
  c('ID_SETTINGS_PROJECT_PARAMETERS', 'Project Parameters', [], 'parameters'),
  c('ID_REVIEW_WARNINGS', 'Review Warnings', [], 'issues'),
  // Id and name from Autodesk's 2018 Revit LT list. Revit opens its settings; here Sun is a switch.
  c('ID_SETTINGS_SUNANDSHADOWSSETTINGS', 'Additional Settings:Sun Settings', ['SU'], 'view-sun'),
  c('ID_KEYBOARD_SHORTCUT_DIALOG', 'Keyboard Shortcuts', ['KS'], 'settings.keyboard'),
  c('ID_REVIT_FILE_OPEN', 'Open; Revit file', [], 'file-open'),
  c('ID_REVIT_FILE_SAVE', 'Save', [], 'file-save'),
  c('ID_REVIT_FILE_CLOSE', 'Close', [], 'file-close'),
]

/**
 * Names Revit gives to more than one command (`Copy` is also Copy/Monitor's, `Close` a snap's):
 * never matched by name, only by id.
 */
const AMBIGUOUS_NAMES: ReadonlySet<string> = new Set([
  'add to group',
  'close',
  'copy',
  'delete',
  'edit profile; edit profile',
  'opening by face',
  'remove from group',
  'select all',
  'wall opening',
])

/** A Revit shortcut that is no Auxx binding, and why (KB5, the import's report). */
export type RevitShortcutProblem = 'three-letters' | 'unreadable'

/**
 * A shortcut as Revit writes it, as a binding: two letters or digits a chord (`MV` → `mv`), one
 * letter a key, `Ctrl+Shift+S` a combination (Ctrl is ⌘/Ctrl, KB6); three or more letters and
 * anything unreadable are problems.
 */
export function parseRevitShortcut(
  text: string,
): { binding: KeyBinding } | { problem: RevitShortcutProblem } {
  const trimmed = text.trim()
  // Function keys are written `Fn9` (System Browser, Background Processes).
  const fn = /^Fn([1-9]|1[0-2])$/.exec(trimmed)
  if (fn) return { binding: { key: `F${fn[1]}` } }
  if (/^[A-Za-z0-9]{3,}$/.test(trimmed)) return { problem: 'three-letters' }
  if (/^[A-Za-z0-9]{2}$/.test(trimmed)) return { binding: { chord: trimmed.toLowerCase() } }
  if (/^[A-Za-z]$/.test(trimmed)) return { binding: { key: trimmed.toLowerCase() } }
  const parts = trimmed.split('+').map((part) => part.trim())
  const key = parts.pop()
  if (!key) return { problem: 'unreadable' }
  let mod = false
  let shift = false
  let alt = false
  for (const part of parts) {
    const lower = part.toLowerCase()
    if (lower === 'ctrl' || lower === 'control') mod = true
    else if (lower === 'shift') shift = true
    else if (lower === 'alt') alt = true
    else return { problem: 'unreadable' }
  }
  const named: Readonly<Record<string, string>> = {
    del: 'Delete',
    delete: 'Delete',
    enter: 'Enter',
    home: 'Home',
    end: 'End',
    plus: '=',
    minus: '-',
    space: ' ',
  }
  const pressed = key.length === 1 ? key.toLowerCase() : named[key.toLowerCase()]
  if (!pressed) return { problem: 'unreadable' }
  // Alt and a letter is matched by its code: macOS turns the key into another character.
  const code = alt && /^[a-z]$/.test(pressed) ? `Key${pressed.toUpperCase()}` : undefined
  return {
    binding: {
      ...(mod ? { mod: true } : {}),
      ...(shift ? { shift: true } : {}),
      ...(alt ? { alt: true } : {}),
      key: pressed,
      ...(code ? { code } : {}),
    },
  }
}

/**
 * The table's entry for a `ShortcutItem`: by `CommandId`, else by `CommandName` (case-blind; not
 * for names Revit gives to several commands).
 */
export function revitCommandFor(id: string, name?: string): RevitCommand | undefined {
  return (
    REVIT_COMMANDS.find((command) => command.id === id) ??
    (name && !AMBIGUOUS_NAMES.has(name.trim().toLowerCase())
      ? REVIT_COMMANDS.find((command) => command.name.toLowerCase() === name.trim().toLowerCase())
      : undefined)
  )
}
