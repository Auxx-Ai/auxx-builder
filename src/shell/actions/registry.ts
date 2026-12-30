/**
 * The action registry: one definition per editor action (label, icon, chord, surfaces, availability
 * and how it runs), resolved into the application menus and command search, the viewport context
 * menu, the toolbar buttons, canvas key chords and the shortcut help table. A new action is one
 * definition in the app's list; every surface reads it from there.
 *
 * Pure and React-free: the app supplies its own state, toolbar state, runtime, icon and menu name
 * types (`M`, the names of its application menus), and the fallback menu of an action without one.
 */
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import { recordRecentCommand } from '../command-line/recents'
import { runCommand } from './interaction-telemetry'
import {
  ariaKeyShortcuts,
  bindingProblems,
  currentPlatform,
  findShown,
  shownKeysText,
  shownShortcut,
  type KeyBinding,
  type KeyPlatform,
  type KeyScope,
  type ShownKey,
} from './keys'

export {
  canvasKeyAction,
  chordsOf,
  completesChord,
  startsChord,
  type KeyBinding,
  type ShownKey,
} from './keys'

/**
 * Lists an action appears in. `menu`: its application menu and command search (one list).
 * `context`: the viewport context menu's top group; `context-view`: its "View and visibility"
 * submenu; `context-design`: its bottom group. `insert`: the 2D objects group of the insertion
 * catalog (Add, Insert menu).
 */
export type ActionSurface = 'menu' | 'context' | 'context-view' | 'context-design' | 'insert'

/** One row of the keyboard shortcut help table: the keys printed, and what they do. */
export interface ShortcutHelpRow {
  keys: string
  text: string
}

/** An action's row in the help table: its text; the keys are printed from its bindings. */
export interface ActionHelp {
  text: string
}

/**
 * A toolbar button for an action, named by the slot's `label` or the action's fixed label.
 * Availability is its own rule where the toolbar's enablement differs from the menu's today.
 */
interface ToolbarSlot<T> {
  /**
   * The ribbon tab the button sits on: an id of the app's `RibbonAppSpec` tabs or contextual tabs
   * (`src/shell/ui/ribbon/contracts.ts`). Absent: the slot is not on the ribbon (the floating scene
   * toolbar's buttons, and until the ribbon delivery's wave 1 fills it in, every button of the old
   * tool row).
   */
  tab?: string
  /**
   * Toolbar group the button sits in (the toolbar decides where each group renders); on the ribbon,
   * the group id within `tab` (R5).
   */
  group: string
  /**
   * The ribbon button's size (R5): `large` (default) an icon above its label; `small` stacked three
   * high in one column, for secondary tools. The variants of a split button take the first's.
   */
  size?: RibbonButtonSize
  /** Position within the group (ascending; definition order breaks ties). */
  order?: number
  /**
   * Slots of one group with the same `menu` are variants behind one split button (for example the
   * two Mirrors, or the annotation tools); a slot without it is its own button.
   */
  menu?: string
  /**
   * The split button's main part always runs this variant (Copy ▾, Cut ▾, Component ▾, Detail
   * component ▾), not the last used one: for a menu whose other rows are one-time commands rather
   * than variants of one tool.
   */
  menuDefault?: boolean
  /**
   * The labeled section of its split button's menu the variant sits in (Rebar ▾'s Bars, Systems,
   * Cages, Detailing): consecutive variants with the same section share one heading, and a variant
   * without one after a section starts an unnamed section under a line. Absent on every variant:
   * the menu has no headings (`splitMenuSections`).
   */
  menuSection?: string
  /**
   * Slots of one group with the same `menuButton.id` are the entries of one menu button (Manage ›
   * Types › Styles ▾): a button with this fixed label and icon whose every click opens the list of
   * entries; it never runs an entry by itself, unlike a split button. The entries'
   * `menuRow.separator` draws a line above one. Excludes `menu`.
   */
  menuButton?: ToolbarMenuButton
  /**
   * On a phone and a tablet only: a command the desktop has elsewhere (in the browser, in Search)
   * and a finger does not find there. The desktop's ribbon leaves it out.
   */
  touchOnly?: true
  /** Visible text beside the icon; the button is icon-only without it. */
  text?: string
  /**
   * Button name where it differs from the menu label (for example "Zoom in" for "Zoom In"), or by
   * the state where the button names what it does there ("Fit board" on a board tab).
   */
  label?: string | ((state: T) => string)
  /** Tooltip where it differs from the name. */
  title?: string
  /**
   * The action whose keys the button shows where it has none of its own (the Dimension kinds'
   * split button shows `DI`, the chord that starts Dimension with the last kind).
   */
  keysOf?: string
  /**
   * The button is not in the bar at all (a tool the open view type cannot run, as the Insert
   * command leaves it out); absent: always shown. A tool that only cannot start now is `disabled`.
   */
  hidden?(state: T): boolean
  disabled(state: T): boolean
  /** Why the button is disabled, in its tooltip (a command with a reason); absent or null: none. */
  disabledReason?(state: T): string | null
  /** Toggle buttons only; a button without it is a plain button (no `aria-pressed`). */
  pressed?(state: T): boolean
  /**
   * A toggle whose pressed state lives in a store outside the editor state (the Temporary
   * Reference Point): the drawn button subscribes and reads it without a root render.
   */
  livePressed?: LivePressed
  /** How the variant reads in its split button's menu (`ToolbarMenuRow`); absent: a plain row. */
  menuRow?: ToolbarMenuRow
  /**
   * The variant's tile picture in its split button's menu, a `galleryPicture` key: a menu whose
   * variants have one draws them as a gallery; variants without one are rows under it.
   */
  picture?: string
  /**
   * Something waits behind the button (Types: a type update is available): a dot on its icon, and
   * these words in its tooltip card; null: nothing.
   */
  attention?: (state: T) => string | null
}

/**
 * A split button variant's row in its menu, where the menu is a choice rather than a list of tools
 * (PDF appearance): `role` a radio row or a checkbox row, checked by `pressed` (a checkbox leaves
 * the menu open); `label` its words there where they differ from the button's name; `separator`
 * a line above it.
 */
export interface ToolbarMenuRow {
  role?: 'radio' | 'checkbox'
  label?: string
  separator?: boolean
}

/**
 * A menu button: its id, shared by its entries' slots, and the fixed label and colour icon id the
 * button shows whatever entry was used last.
 */
export interface ToolbarMenuButton {
  id: string
  label: string
  icon?: ColourIconId
}

/** A ribbon button's size. */
export type RibbonButtonSize = 'large' | 'small'

/**
 * A list-only place on the ribbon: the action is no button but a row of its group's full list (the
 * group name's menu), under `section` when given (a menu separator or submenu today becomes a
 * section heading).
 */
export interface RibbonPlace {
  /** The tab id (`RibbonAppSpec`). */
  tab: string
  /** The group id within the tab. */
  group: string
  /** The section heading in the group's list; absent: the list's first, unnamed section. */
  section?: string
  /** The section is a submenu of the list, not a heading; a button's row goes there too. */
  submenu?: boolean
}

/**
 * Where an entry lives outside the tabs: `file` the File menu at the start of the tab row,
 * `settings` the settings tile's menu (account, Settings, agent connection), `help` the settings
 * tile's Help entries.
 */
export type RibbonHome = 'file' | 'settings' | 'help'

/** Whether an action stays available in the editor's exclusive modes. */
interface ActionModes<S> {
  /** Available while walking (every other action is disabled in Walk). */
  walk?: boolean
  /** Disabled in Sections when false, or when the function returns false. */
  sections?: boolean | ((state: S) => boolean)
  /** Available while a sketch edit session is open (every other action waits for Accept/Cancel). */
  sketchSession?: boolean
}

export interface ActionDefinition<S, R, T = never, I = unknown, M extends string = string> {
  readonly id: string
  /**
   * Explicit workspace support belongs to the canonical action descriptor, beside its handler.
   * Missing support refuses definition dispatch rather than inferring it from a camera/view.
   */
  readonly workspaceDomains?: { readonly family3D?: 'supported' | { readonly reason: string } }
  readonly label: string | ((state: S) => string)
  /**
   * Other words Search (⌘K, `/` and the Help search) finds the action by, where its label is not
   * what people call it (Select All Instances: "select similar").
   */
  readonly keywords?: readonly string[]
  readonly menu?: M
  /** A menu separator precedes the item. */
  readonly separator?: boolean
  /** The menu draws the entry in the destructive style (Delete design…). */
  readonly destructive?: boolean
  readonly surfaces: readonly ActionSurface[]
  /**
   * The action's keys: chords (`{ chord: 'mv' }`), canvas letters (`{ key: 'v' }`) and pressed keys
   * (`{ mod: true, key: 'z' }`, `{ key: 'Delete' }`). The first is the one menus, tooltips, the
   * ribbon, `aria-keyshortcuts` and the command line show (KB3); the help table lists them all.
   * Read through `effectiveBindings` once the user's keymap is in.
   */
  readonly bindings?: readonly KeyBinding[]
  /**
   * The id shared with the same command in the other app (KB2): `move`, `undo`. Absent: the
   * command is its app's own. A reserved key (KB6) belongs to the command named in `RESERVED_KEYS`.
   */
  readonly command?: string
  /**
   * Keys shown for the action that its app's matcher does not read (KB1): a key a running tool, a
   * session, the desktop file layer or the agent host handles (`Space`, `⌘S`, `⌘J`), or a gesture
   * in words (`double-click`). Printed after `bindings`; never matched or rebound.
   */
  readonly externalKeys?: readonly ShownKey[]
  /**
   * The document kind the action's keys apply to, where two actions of one scope share a key and
   * are never offered together (the Estimator's ⌘↵: New line in an estimate, New item in a cost
   * book). Absent: every kind; the key is unique in its scope.
   */
  readonly keyContext?: string
  /**
   * Another action of the scope that goes first on a key they share: this one runs on it only when
   * that one cannot (disabled, or its runner says no), and otherwise the key is as it was. Each keeps
   * its own bindings, so either can be rebound alone and a key only one of them holds is simply that
   * one's. Unlike `keyContext` it is a priority read at the press, not a kind of document: the PDF
   * app's Fully collapse falls back on Send Backward on ⌘/Ctrl [.
   */
  readonly keyFallbackOf?: string
  /**
   * The action runs through another action's keys and shows them (`ED` routes to Edit detail
   * component; ⌘/Ctrl C copies text where the text bar is): that action's id.
   */
  readonly keysOf?: string
  /**
   * `false`: no row on the Keyboard page, for a second button of a command whose row is another
   * action's (the Edit sketch tab's tools).
   */
  readonly keyRow?: false
  /**
   * One letter that runs the action only while its button is on the action bar (the sketch bar
   * keys, `SKETCH_BAR_KEYS`): unique among the bar keys of its group, and may repeat a `key` of
   * another mode.
   */
  readonly barKey?: string
  /**
   * The bar keys the letter is unique among (absent: the sketch bar keys; `switch`: the switches of
   * Align's and Trim's bar, `BAR_SWITCH_KEYS`). A letter may repeat across groups: the host's
   * liveness rule then says which of the two runs while both are on the bar.
   */
  readonly barKeyGroup?: string
  readonly icon?: I
  /** Row in the shortcut help table; absent keeps the action out of it. */
  readonly help?: ActionHelp
  readonly visible?: (state: S) => boolean
  /**
   * Whether the command applies to the whole current selection: the selection menu lists a
   * `context` command only when this is true, so a tool that merely can start never shows there.
   * Required on every `context` command of the builder (registry test). Unlike `visible`, it does
   * not hide the command from the menus, `/` or ⌘K.
   */
  readonly appliesToSelection?: (state: S) => boolean
  readonly disabled?: (state: S) => boolean
  /** Why a disabled action is unavailable, shown under its menu entry; null: no reason given. */
  readonly disabledReason?: (state: S) => string | null
  readonly checked?: (state: S) => boolean
  /** `checked` says that the action's tool runs or its panel is open: it is no setting's switch. */
  readonly startsTool?: true
  readonly modes?: ActionModes<S>
  readonly toolbar?: ToolbarSlot<T>
  /**
   * A row in a ribbon group's list only, no button. An action with a ribbon button (`toolbar.tab`)
   * is in its group's list already and has no `ribbon`.
   */
  readonly ribbon?: RibbonPlace
  /** The entry lives in File or the settings tile, not on a tab. */
  readonly home?: RibbonHome
  /**
   * Offered to AI agents by `list_actions` and `run_action` (A3 layer 3): an immediate action with
   * no pointer step and no dialog that stays inside the open document (selection, hide/isolate,
   * camera, view switching, downloads). Never deletion of documents, file writes outside downloads,
   * settings or Trash. Only menu actions are offered.
   */
  readonly agentSafe?: boolean
  /**
   * A command the command line at the cursor can repeat: running it records it among the app's
   * recent commands. Tools and commands yes; Undo, Redo, zoom, Save, settings and dialogs of the
   * app no.
   */
  readonly repeatable?: boolean
  readonly run: (runtime: R) => void
}

/** A pressed state read from a store (`ToolbarSlot.livePressed`). */
export interface LivePressed {
  subscribe(listener: () => void): () => void
  read(): boolean
}

/** An action as the menus, command search and context menu consume it. */
export interface ResolvedAction<M extends string = string> {
  id: string
  label: string
  menu: M
  /** `ActionDefinition.keywords`; only present when set. */
  keywords?: readonly string[]
  run: () => void
  disabled?: boolean
  /** Why it is disabled (`ActionDefinition.disabledReason`); only on a disabled action. */
  disabledReason?: string
  /** Optional narrow dynamic disabled state; null means enabled. */
  liveDisabled?: {
    subscribe(listener: () => void): () => void
    read(): string | null
  }
  shortcut?: string
  checked?: boolean
  /** `ActionDefinition.startsTool`; only present when true. */
  startsTool?: true
  separator?: boolean
  /** `ActionDefinition.destructive`; only present when true. */
  destructive?: true
  surfaces: readonly ActionSurface[]
  /** Offered to AI agents (`ActionDefinition.agentSafe`); only present when true. */
  agentSafe?: true
  /**
   * `ActionDefinition.appliesToSelection` for the state; only present when the definition has it.
   */
  appliesToSelection?: boolean
  /** `ActionDefinition.ribbon`; only present when set. */
  ribbon?: RibbonPlace
  /** `ActionDefinition.home`; only present when set. */
  home?: RibbonHome
  /**
   * The action's colour icon id (`ActionDefinition.icon` when it is one, CI6, CI9): the menus,
   * help search and right-click menu draw it in their 16 px icon column. Only present when set.
   */
  icon?: ColourIconId
}

/** A toolbar button as the toolbar renders it. */
export interface ToolbarItem<I = unknown> {
  id: string
  /** The ribbon tab (`ToolbarSlot.tab`); only present when set. */
  tab?: string
  group: string
  /** The ribbon button's size (`ToolbarSlot.size`); only present when set. */
  size?: RibbonButtonSize
  /** The split button the item belongs to, shared with the other variants of its group. */
  menu?: string
  /** `ToolbarSlot.menuDefault`; only present when set. */
  menuDefault?: boolean
  /** `ToolbarSlot.menuSection`; only present when set. */
  menuSection?: string
  /** The menu button the item is an entry of (`ToolbarSlot.menuButton`); only present when set. */
  menuButton?: ToolbarMenuButton
  /** `ToolbarSlot.touchOnly`; only present when set. */
  touchOnly?: true
  /** Accessible name (and tooltip unless `title` is set). */
  label: string
  title?: string
  text?: string
  /** Shortcut shown in the tooltip, on the button and in its split button's menu (printed). */
  shortcut?: string
  /** The shortcut as `aria-keyshortcuts` reads it (`MV`, `Meta+Z`). */
  keyShortcuts?: string
  icon?: I
  /** Absent for plain (non-toggle) buttons. */
  pressed?: boolean
  /** `ToolbarSlot.livePressed`; only present when set. */
  livePressed?: LivePressed
  /** `ToolbarSlot.menuRow`; only present when set. */
  menuRow?: ToolbarMenuRow
  /** `ToolbarSlot.picture`; only present when set. */
  picture?: string
  /** `ToolbarSlot.attention`; only present while there is something to say. */
  attention?: string
  disabled: boolean
  /** A session's Finish (`accept`) or Cancel (`cancel`): a light green or red hover. */
  tone?: 'accept' | 'cancel'
  /** Why it is disabled (`ToolbarSlot.disabledReason`); only on a disabled item. */
  disabledReason?: string
  /** Optional page-scoped disabled state for this individual toolbar item. */
  liveDisabled?: ResolvedAction['liveDisabled']
  /**
   * Hover or focus of the ribbon button: draws what it would do (a sketch session's Connect and
   * Merge points); set by the app, absent: none.
   */
  preview?: (on: boolean) => void
  run: () => void
}

type AnyDefinition = ActionDefinition<never, never, never, unknown>

/** The keys an action shows: its own, or those of the action named by `keysOf`. */
function keysSource<D extends { id: string; keysOf?: string }>(
  definitions: readonly D[],
  definition: D,
  keysOf: string | undefined = definition.keysOf,
): D {
  return (keysOf && definitions.find((candidate) => candidate.id === keysOf)) || definition
}

const labelOf = <S>(label: string | ((state: S) => string), state: S) =>
  typeof label === 'function' ? label(state) : label

export const findAction = <D extends { id: string }>(
  definitions: readonly D[],
  id: string,
): D | undefined => definitions.find((definition) => definition.id === id)

export const actionsOn = <D extends { surfaces: readonly ActionSurface[] }>(
  definitions: readonly D[],
  surface: ActionSurface,
): D[] => definitions.filter((definition) => definition.surfaces.includes(surface))

/**
 * One bound handler per action, running its definition against the app runtime. With `app`, a
 * `repeatable` action is recorded among that app's recent commands as it runs (R5). Each run is the
 * interaction `command.<id>`.
 */
export function actionHandlers<R>(
  definitions: readonly ActionDefinition<never, R, never, unknown>[],
  runtime: R,
  app?: string,
): Record<string, () => void> {
  return Object.fromEntries(
    definitions.map((definition) => [
      definition.id,
      () =>
        runCommand(definition.id, () => {
          if (app && definition.repeatable) recordRecentCommand(app, definition.id)
          definition.run(runtime)
        }),
    ]),
  )
}

/**
 * The menu list (application menus and command search) in definition order, each action bound to
 * `handlers[id]`. An action without a `menu` is listed in `fallbackMenu`. Optional fields are
 * present only when the definition has them, so a checkbox item is exactly one with `checked`.
 */
export function resolveActions<S, M extends string>(
  definitions: readonly ActionDefinition<S, never, never, unknown, M>[],
  state: S,
  handlers: Readonly<Record<string, () => void>>,
  fallbackMenu: NoInfer<M>,
  platform: KeyPlatform = currentPlatform(),
): ResolvedAction<M>[] {
  return actionsOn(definitions, 'menu')
    .filter((definition) => definition.visible?.(state) !== false)
    .map((definition) => {
      const disabled = definition.disabled?.(state)
      const reason = disabled ? definition.disabledReason?.(state) : null
      const shortcut = shownShortcut(keysSource(definitions, definition), platform)
      return {
        id: definition.id,
        menu: definition.menu ?? fallbackMenu,
        label: labelOf(definition.label, state),
        run: handlers[definition.id],
        ...(definition.keywords?.length ? { keywords: definition.keywords } : {}),
        ...(definition.separator ? { separator: true } : {}),
        ...(definition.destructive ? { destructive: true as const } : {}),
        ...(definition.disabled ? { disabled } : {}),
        ...(reason ? { disabledReason: reason } : {}),
        ...(shortcut ? { shortcut } : {}),
        ...(definition.checked ? { checked: definition.checked(state) } : {}),
        ...(definition.startsTool ? { startsTool: true as const } : {}),
        ...(definition.agentSafe ? { agentSafe: true as const } : {}),
        ...(definition.appliesToSelection
          ? { appliesToSelection: definition.appliesToSelection(state) }
          : {}),
        ...(definition.ribbon ? { ribbon: definition.ribbon } : {}),
        ...(definition.home ? { home: definition.home } : {}),
        ...(typeof definition.icon === 'string' && definition.icon
          ? { icon: definition.icon }
          : {}),
        surfaces: definition.surfaces,
      }
    })
}

/** The shortcut an action shows (`shownShortcut`), from `keysOf` where it names another action. */
export function actionShortcutOf<
  D extends {
    id: string
    keysOf?: string
    bindings?: readonly KeyBinding[]
    externalKeys?: readonly ShownKey[]
  },
>(
  definitions: readonly D[],
  id: string,
  platform: KeyPlatform = currentPlatform(),
): string | undefined {
  const definition = definitions.find((candidate) => candidate.id === id)
  return definition && shownShortcut(keysSource(definitions, definition), platform)
}

/**
 * Toolbar buttons for every action with a toolbar slot that is not `hidden`, by `order`, then
 * definition order.
 */
export function resolveToolbar<T, I>(
  definitions: readonly ActionDefinition<never, never, T, I>[],
  state: T,
  handlers: Readonly<Record<string, () => void>>,
  platform: KeyPlatform = currentPlatform(),
): ToolbarItem<I>[] {
  const slotted = definitions.filter((definition) => definition.toolbar)
  const ordered = slotted
    .map((definition, index) => ({ definition, index }))
    .sort(
      (a, b) =>
        (a.definition.toolbar!.order ?? 0) - (b.definition.toolbar!.order ?? 0) ||
        a.index - b.index,
    )
    .map(({ definition }) => definition)
  return ordered.flatMap((definition) => {
    const slot = definition.toolbar
    if (!slot || slot.hidden?.(state)) return []
    const source = keysSource(definitions, definition, slot.keysOf ?? definition.keysOf)
    const shortcut = shownShortcut(source, platform)
    const first = findShown(source)
    const disabled = slot.disabled(state)
    const reason = disabled ? slot.disabledReason?.(state) : null
    const attention = slot.attention?.(state)
    return [
      {
        id: definition.id,
        ...(slot.tab ? { tab: slot.tab } : {}),
        group: slot.group,
        ...(slot.size ? { size: slot.size } : {}),
        ...(slot.menu ? { menu: slot.menu } : {}),
        ...(slot.menuDefault ? { menuDefault: true } : {}),
        ...(slot.menuSection ? { menuSection: slot.menuSection } : {}),
        ...(slot.menuButton ? { menuButton: slot.menuButton } : {}),
        ...(slot.touchOnly ? { touchOnly: true as const } : {}),
        label:
          (typeof slot.label === 'function' ? slot.label(state) : slot.label) ??
          (typeof definition.label === 'string' ? definition.label : definition.id),
        ...(slot.title ? { title: slot.title } : {}),
        ...(slot.text ? { text: slot.text } : {}),
        ...(shortcut ? { shortcut } : {}),
        ...(first ? { keyShortcuts: ariaKeyShortcuts(first) } : {}),
        ...(definition.icon !== undefined ? { icon: definition.icon } : {}),
        ...(slot.pressed ? { pressed: slot.pressed(state) } : {}),
        ...(slot.livePressed
          ? { livePressed: slot.livePressed, pressed: slot.livePressed.read() }
          : {}),
        ...(slot.menuRow ? { menuRow: slot.menuRow } : {}),
        ...(slot.picture ? { picture: slot.picture } : {}),
        ...(attention ? { attention } : {}),
        disabled,
        ...(reason ? { disabledReason: reason } : {}),
        run: handlers[definition.id],
      },
    ]
  })
}

/** The id an item is gathered under: its split button's `menu`, else its menu button's id. */
const gatheredUnder = (item: Pick<ToolbarItem, 'menu' | 'menuButton'>): string | undefined =>
  item.menu ?? item.menuButton?.id

/**
 * The buttons of `groups`, group by group in the order given. Of the items sharing a `menu` (or a
 * `menuButton`) only the first is listed: the others are its variants or entries, reached through
 * the split button's or menu button's list.
 */
export function toolbarButtons<I>(
  items: readonly ToolbarItem<I>[],
  groups: readonly string[],
): ToolbarItem<I>[] {
  return groups.flatMap((group) => {
    const menus = new Set<string>()
    return items.filter((item) => {
      if (item.group !== group) return false
      const menu = gatheredUnder(item)
      if (!menu) return true
      if (menus.has(menu)) return false
      menus.add(menu)
      return true
    })
  })
}

/**
 * One place in a toolbar group: a button, or the items sharing a `menu` (a split button) or a
 * `menuButton` (a menu button, `button` set: its fixed label and icon, R7a).
 */
export type ToolbarEntry<I = unknown> =
  | { kind: 'item'; item: ToolbarItem<I> }
  | { kind: 'menu'; menu: string; items: ToolbarItem<I>[]; button?: ToolbarMenuButton }

/**
 * The buttons of one group in order, with the items sharing a `menu` or `menuButton` gathered into
 * one entry at the place of the first. A split button with a single item is a plain button; a menu
 * button stays a menu button with one entry (its label is fixed, not the entry's).
 */
export function toolbarEntries<I>(
  items: readonly ToolbarItem<I>[],
  group: string,
): ToolbarEntry<I>[] {
  return toolbarButtons(items, [group]).map((item): ToolbarEntry<I> => {
    const menu = gatheredUnder(item)
    if (!menu) return { kind: 'item', item }
    const variants = items.filter((other) => other.group === group && gatheredUnder(other) === menu)
    if (item.menuButton) return { kind: 'menu', menu, items: variants, button: item.menuButton }
    return variants.length > 1 ? { kind: 'menu', menu, items: variants } : { kind: 'item', item }
  })
}

/** One labeled section of a split button's menu (`splitMenuSections`). */
export interface SplitMenuSection<T> {
  /** The heading (`ToolbarSlot.menuSection`); absent: an unnamed section. */
  title?: string
  items: T[]
}

/**
 * A split button's variants cut into its menu's sections, in the menu's order: a run of variants
 * with the same `menuSection` is one section under that heading; a variant without one starts an
 * unnamed section after a named one (Rebar ▾'s Shape browser, last). A menu whose variants name no
 * section is one unnamed section.
 */
export function splitMenuSections<T extends Pick<ToolbarItem, 'menuSection'>>(
  items: readonly T[],
): SplitMenuSection<T>[] {
  const sections: SplitMenuSection<T>[] = []
  for (const item of items) {
    const last = sections[sections.length - 1]
    if (last && last.title === item.menuSection) last.items.push(item)
    else
      sections.push({
        ...(item.menuSection !== undefined ? { title: item.menuSection } : {}),
        items: [item],
      })
  }
  return sections
}

/**
 * A help-table layout: fixed rows (gestures and keys that are not actions), rows taken from an
 * action's `help`, and one `actions` slot listing every other action with `help` in definition
 * order (so a new tool with help text appears there without editing the layout).
 */
export type HelpLayoutEntry = ShortcutHelpRow | { action: string } | { actions: 'remaining' }

/** What the help table reads of an action. */
interface HelpDefinition {
  id: string
  help?: ActionHelp
  bindings?: readonly KeyBinding[]
  externalKeys?: readonly ShownKey[]
  keysOf?: string
}

/** The help rows of `layout`: every key of an action printed (`GP or ⌘G`), with its text. */
export function shortcutHelpRows(
  definitions: readonly HelpDefinition[],
  layout: readonly HelpLayoutEntry[],
  platform: KeyPlatform = currentPlatform(),
): ShortcutHelpRow[] {
  const placed = new Set(layout.flatMap((entry) => ('action' in entry ? [entry.action] : [])))
  const row = (definition: HelpDefinition): ShortcutHelpRow[] =>
    definition.help
      ? [
          {
            keys: shownKeysText(keysSource(definitions, definition), platform),
            text: definition.help.text,
          },
        ]
      : []
  return layout.flatMap((entry): ShortcutHelpRow[] => {
    if ('keys' in entry) return [{ keys: entry.keys, text: entry.text }]
    if ('action' in entry) {
      const definition = findAction(definitions, entry.action)
      return definition ? row(definition) : []
    }
    return definitions.flatMap((definition) => (placed.has(definition.id) ? [] : row(definition)))
  })
}

/**
 * Registry consistency: unique IDs; the bindings of the scope (`bindingProblems`: chords two
 * lowercase letters or digits, every binding unique, reserved keys only for their owner commands);
 * a `keysOf` names an action of the list; a menu surface needs a menu; a toolbar `menu` or
 * `menuButton` stays in one group, and one id names a split button or a menu button. Returns
 * readable problems (empty when consistent). A ribbon button (`toolbar.tab`), a list-only place
 * (`ribbon`) and a `home` exclude each other. Bar keys are unique within their group
 * (`barKeyGroup`). A key may be the first letter of a chord (Orbit's `o`, Offset's `of`): the
 * shortcut handler defers such a key for `INTERACTION_DEFAULTS.chordWaitMs` (`createCanvasKeys`).
 */
export function registryProblems(
  definitions: readonly AnyDefinition[],
  scope: KeyScope = 'global',
): string[] {
  const problems: string[] = [...bindingProblems(definitions, scope)]
  const ids = new Set(definitions.map((definition) => definition.id))
  const seen = new Map<string, string>()
  const menuGroups = new Map<string, string>()
  const menuShapes = new Map<string, string>()
  const claim = (slot: string, id: string) => {
    const owner = seen.get(slot)
    if (owner) problems.push(`${slot} is used by ${owner} and ${id}`)
    else seen.set(slot, id)
  }
  for (const definition of definitions) {
    claim(`id ${definition.id}`, definition.id)
    for (const keysOf of [definition.keysOf, definition.toolbar?.keysOf])
      if (keysOf && !ids.has(keysOf))
        problems.push(`${definition.id}: keysOf ${keysOf} is no action of the list`)
    if (definition.barKey !== undefined) {
      if (!/^[a-z]$/.test(definition.barKey))
        problems.push(`${definition.id}: bar key must be one lowercase letter`)
      const group = definition.barKeyGroup ? `${definition.barKeyGroup} ` : ''
      claim(`${group}bar key ${definition.barKey}`, definition.id)
    }
    if (definition.surfaces.includes('menu') && !definition.menu)
      problems.push(`${definition.id}: menu actions need a menu`)
    if (definition.toolbar && !definition.toolbar.label && typeof definition.label !== 'string')
      problems.push(`${definition.id}: toolbar actions need a fixed label`)
    if (definition.toolbar?.menu && definition.toolbar.menuButton)
      problems.push(`${definition.id}: a toolbar slot is a split button or a menu button entry`)
    const menu = definition.toolbar?.menu ?? definition.toolbar?.menuButton?.id
    if (definition.toolbar && menu) {
      const { tab } = definition.toolbar
      const group = tab ? `${tab}/${definition.toolbar.group}` : definition.toolbar.group
      const owner = menuGroups.get(menu)
      if (owner !== undefined && owner !== group)
        problems.push(`${definition.id}: toolbar menu ${menu} is in groups ${owner} and ${group}`)
      else menuGroups.set(menu, group)
      // A menu button's entries share one label and icon; an id is a split button or a menu button.
      const button = definition.toolbar.menuButton
      const shape = button ? `menu button ${button.label} ${button.icon ?? ''}` : 'split button'
      const first = menuShapes.get(menu)
      if (first !== undefined && first !== shape)
        problems.push(`${definition.id}: toolbar menu ${menu} differs from its first entry`)
      else menuShapes.set(menu, shape)
    }
    // Ribbon places: one place per action, a button or a list row or a home.
    if (definition.ribbon && !definition.ribbon.submenu && definition.toolbar?.tab)
      problems.push(`${definition.id}: a ribbon button has no list-only place`)
    if (definition.ribbon && !definition.surfaces.includes('menu'))
      problems.push(`${definition.id}: a list-only ribbon place needs the menu surface`)
    if (definition.home && (definition.ribbon || definition.toolbar?.tab))
      problems.push(`${definition.id}: an action with a home has no ribbon place`)
  }
  return problems
}
