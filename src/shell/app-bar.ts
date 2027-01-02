/**
 * The values of the shell's one top row (project routes plan; since the ribbon, the ribbon row: no
 * app bar is drawn). Inside the root route the shell draws the row once (`ShellRibbonRow`,
 * `ui/ribbon/ribbon-row.tsx`) and keeps it mounted across routes; the shown app lends it values,
 * not elements, through value slots (`shell-slots.tsx`):
 *
 * - `menus` (`AppBarMenus`): the app's menus and action registry, read by File, the settings tile's
 *   Help and Search (P14 adds the shell's File items inside a project); the command search's
 *   dialog stays with the app (`CommandPaletteDialog`);
 * - `title` (`AppBarTitle`): the document's name, whether it can be renamed and the rename, its save
 *   or file status, and the settings entry;
 * - `brand` (`AppBarBrand`): the app's kind and switcher (the workspace tile's hub);
 * - `ribbon` (`LentRibbon`): the app's tabs and actions for the ribbon.
 *
 * An app gives them together as `AppFrame`'s `appBar` (`AppBarProps`); outside the router (the
 * Shopify embed) `AppFrame` draws them itself as a `RibbonRow`, with the embed's own controls.
 *
 * Types only: no React rendering here.
 */
import type { PointerEventHandler, ReactNode, Ref } from 'react'
import type { AppSwitcherProps } from './ui/app-switcher'
import type { AppMenuBarProps, ApplicationMenuProps, MenuCommand } from './ui/application-menu'
import type { LentRibbon } from './ui/ribbon/contracts'
import type { HubRecentDocument } from './ui/ribbon/workspace-tile'

/** The app's menus as the ribbon row reads them (File, Help, Search). */
export interface AppBarMenus extends AppMenuBarProps<MenuCommand> {
  /**
   * A pointer down anywhere on the bar, before it reaches the bar's controls (the builder remembers
   * the focused element, so it goes back to the canvas after a menu, `useEditorFocusReturn`).
   */
  captureFocus?: PointerEventHandler<HTMLElement>
}

/** The open document as the bar shows it: its name field, its status and its settings entry. */
export interface AppBarTitle {
  /** The document's name (absent: none open, the placeholder shows). */
  name?: string
  /** The document's id: a new document starts a new name field (its draft is not carried over). */
  id?: string
  /** A document is open (the settings entry and the name field are enabled only then). */
  hasDocument: boolean
  /** The name can be renamed now (also needs `hasDocument`). */
  editable: boolean
  /** Renames the document; returns the reason it was refused, or null. */
  onRename: (name: string) => string | null
  /** The save state (`saveStatusText`), shown when there is no `fileStatus`. */
  saveState?: string
  /**
   * The document's status in place of the save status (a cloud document's menu, the desktop's
   * working copy and file, the PDF open elsewhere).
   */
  fileStatus?: ReactNode
  /**
   * The document's kind before its name, as "3D family · <name>" (a family document); absent: the
   * name alone.
   */
  kind?: string
  /**
   * The people in a live document, after the crumb at the end of the ribbon's tab row; absent:
   * none.
   */
  people?: ReactNode
  /** Share, last in the ribbon's tab row; absent: none. A phone shows none. */
  share?: ReactNode
  /** A short state after the status (a family document's publish state, FL41). */
  badge?: { text: string; tone?: 'neutral' | 'attention' }
  /** Accessible name of the name field (default "Design name"). */
  label?: string
  /** Placeholder of the empty name field (default "No design open"). */
  placeholder?: string
  /**
   * Opens the one settings dialog on the document's first page: the bar's Settings (the account
   * menu's entry, or the Settings button) while a document is open, as ⌘ ,.
   */
  onSettings?: () => void
}

/**
 * The app's brand and switcher (absent: the Auxx Builder brand with no menu), with the recent
 * documents the workspace tile's hub lists (R17; the app's `useRecentDocuments` rows, the shown one
 * marked `current` or left out; ignored in the embed, M13).
 */
export type AppBarBrand = AppSwitcherProps & { recent?: readonly HubRecentDocument[] }

/** The embed's expand and collapse control (outside the router only). */
export interface AppBarEmbed {
  connected?: boolean
  expanded?: boolean
  onExpansion?: () => void
}

/**
 * What an app gives its frame for the top row (`AppFrame.appBar`): inside the shell the values go
 * to the shell's ribbon row, the command search stays in the app; outside it the frame draws a
 * `RibbonRow` from them.
 */
export interface AppBarProps<A extends MenuCommand = MenuCommand> {
  /** The app's menus and its command search (`ApplicationMenu`'s props). */
  menus: ApplicationMenuProps<A>
  title: AppBarTitle
  brand?: AppBarBrand
  /** `captureFocus` of `AppBarMenus`. */
  captureFocus?: PointerEventHandler<HTMLElement>
  /** The bar's element (inside the shell, the shell's bar: an app finds its name field in it). */
  headerRef?: Ref<HTMLElement>
  /** The embed's expand and collapse control (ignored inside the shell). */
  embed?: AppBarEmbed
  /**
   * The app's ribbon (`lendRibbon`): lent to the shell's `ribbon` value slot inside it, drawn by
   * the frame outside it (the embed). Absent: the app has none yet (until which the row shows an
   * empty tab row).
   */
  ribbon?: LentRibbon
}
