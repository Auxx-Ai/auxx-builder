import { type ReactNode, useState } from 'react'
import { takeCommandSearchSeed } from '../command-line/recents'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../../ui/components/dialog'
import type { MenuStructure } from '../actions/menu-structure'
import { cn } from '../../ui/lib/utils'
import { coarsePointer, focusSearchOnOpen } from '../../ui/lib/coarse-pointer'
import type { LentRibbon } from './ribbon/contracts'
import { type SearchPlace, useRibbonSearch } from './ribbon/ribbon-reveal'
import { liveActionState } from '../actions/live-disabled'
import type { ResolvedAction } from '../actions/registry'
import type { ColourIconId } from '../../ui/colour-icons/action-icon'

/** One entry of an app's menus, generic over the app's menu names. */
export interface MenuCommand<M extends string = string> {
  id: string
  label: string
  menu: M
  run: () => void
  /** Other words Search finds the command by (`ResolvedAction.keywords`). */
  keywords?: readonly string[]
  disabled?: boolean
  /** Why it is disabled, shown under the label ("Open edit mode first (ED)"). */
  disabledReason?: string
  liveDisabled?: ResolvedAction['liveDisabled']
  shortcut?: string
  checked?: boolean
  separator?: boolean
  /** Drawn in the destructive style (Delete design…); only present when true. */
  destructive?: true
  /**
   * The command's colour icon id (`ResolvedAction.icon`, CI6): drawn in the menus' 16 px icon
   * column (`MenuIcon`); absent leaves the column empty, so the labels stay aligned.
   */
  icon?: ColourIconId
}

/** An entry of the building editor's menus. */
export type EditorAction = MenuCommand<
  'File' | 'Edit' | 'View' | 'Insert' | 'Design' | 'Project' | 'Help'
>

/**
 * Closes the open menu (or the command search) and runs `then` on the next task, so the menu's
 * focus handling has finished before the command starts.
 */
export type CloseThen = (then: () => void) => void

/** A menu whose content the app draws itself (the design's Insert). */
export interface MenuContentSlot {
  'aria-label'?: string
  className?: string
  render: (closeThen: CloseThen) => ReactNode
}

/** One row of an entry's submenu (`EntrySubmenu`). */
export interface EntrySubmenuRow {
  id: string
  label: string
  enabled: boolean
  /** Why the row is disabled (the warning icon's text). */
  reason?: string
}

/** Rows an entry opens as its submenu instead of running (the design's Paste). */
export interface EntrySubmenu {
  rows: readonly EntrySubmenuRow[]
  onOption(id: string): void
}

/** What the command search's content is given to draw and run its rows. */
export interface CommandPaletteRenderArgs<A extends MenuCommand> {
  /** Runs an action as the menus do (the dialog closes first). */
  invoke: (action: A) => void
  /** Closes the dialog, then runs `then`. */
  closeThen: CloseThen
  /**
   * Where an action lives on the ribbon: its row shows `path` (`View › Graphics`, or File,
   * Settings, Help; `CommandPlace`). Undefined: not placed, or no ribbon lent.
   */
  place: (action: Pick<A, 'id'>) => SearchPlace | undefined
  /** Closes the dialog and reveals the action on the ribbon (M9); false when it has no place. */
  reveal: (action: Pick<A, 'id'>) => boolean
  /**
   * The search text to open with (⌘/Ctrl K in the command line; `seedCommandSearch`); empty when
   * opened otherwise.
   */
  initialText: string
}

/**
 * A command search row's ribbon place (M9): `View › Graphics` (or File, Settings, Help) in the
 * row's muted second line; nothing when the command has no place.
 */
export function CommandPlace({ place, className }: { place?: SearchPlace; className?: string }) {
  if (!place) return null
  return (
    <span className={cn('truncate text-xs text-muted-foreground', className)}>{place.path}</span>
  )
}

/** The command search dialog's content, drawn by the app. */
export interface CommandPaletteSlot<A extends MenuCommand> {
  title: string
  description: string
  render: (args: CommandPaletteRenderArgs<A>) => ReactNode
  /**
   * A footer line pointing to the command line at the cursor (`/`), in an app that has one (the
   * builder, the PDF app); absent or false: none.
   */
  commandLineHint?: boolean
}

/** The command search's footer: `/` at the cursor is the quicker way (not on touch, CL13). */
export function CommandLineHint() {
  if (coarsePointer()) return null
  return (
    <div
      className="flex items-center gap-1.5 border-t border-foreground/10 px-3 py-1.5 text-xs text-muted-foreground"
      data-testid="command-search-command-line-hint"
    >
      Faster: press
      <kbd className="rounded border border-(--command-line-border) bg-(--command-line-bg) px-1 font-mono text-(--command-line-ink)">
        /
      </kbd>
      over the drawing to type a command at the cursor.
    </div>
  )
}

/**
 * `ApplicationMenuProps` without the command search: what an app lends the shell as its `menus`
 * (project routes plan: there is no menu bar any more, the ribbon's File, settings tile and Search
 * read them). The command search stays with the app (`CommandPaletteDialog`), whose content may
 * read the app's own contexts.
 */
export type AppMenuBarProps<A extends MenuCommand> = Omit<
  ApplicationMenuProps<A>,
  'paletteOpen' | 'palette'
>

export interface ApplicationMenuProps<A extends MenuCommand> {
  actions: A[]
  /** The menu bar's menus, in order. */
  menus: readonly A['menu'][]
  /** The app's submenu table and Help search (`createMenuStructure`). */
  structure: MenuStructure<A>
  paletteOpen: boolean
  onPaletteOpenChange: (open: boolean) => void
  /** Menus the app draws itself, by menu name; the others list their actions. */
  contentMenus?: Partial<Record<A['menu'], MenuContentSlot>>
  /** The command search (⌘/Ctrl K). */
  palette: CommandPaletteSlot<A>
  /** Entries that open rows as a submenu, by action id (absent: a plain entry). */
  entrySubmenus?: Readonly<Record<string, EntrySubmenu | undefined>>
  /**
   * File entries with a pane in the workspace tile's menu, by action id: hovering the row shows the
   * content, clicking it still runs the action. Ignored where the menu has no panes (the embed).
   */
  entryPanes?: Readonly<Record<string, ((closeThen: CloseThen) => ReactNode) | undefined>>
  /**
   * The app's lent ribbon (`AppBarProps.ribbon`): the Help search and command search show each
   * command's ribbon place and reveal it there. Absent: menu paths, no reveal.
   */
  ribbon?: LentRibbon
}

/**
 * The command search (⌘/Ctrl K) of an app: a dialog over the app's palette content. `invoke` closes
 * it and runs the action on the next task, as the menus do; with the app's `ribbon`, `place` gives
 * each row its ribbon place and `reveal` shows it there.
 */
export function CommandPaletteDialog<A extends MenuCommand>({
  open,
  onOpenChange,
  palette,
  ribbon,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  palette: CommandPaletteSlot<A>
  /** The app's lent ribbon (`AppBarProps.ribbon`); absent: no places, no reveal. */
  ribbon?: LentRibbon
}) {
  const search = useRibbonSearch(ribbon)
  // The seeded text is taken once per opening (`seedCommandSearch`).
  const [seed, setSeed] = useState<{ open: boolean; text: string }>({ open: false, text: '' })
  if (seed.open !== open) setSeed({ open, text: open ? takeCommandSearchSeed() : '' })
  const closeThen: CloseThen = (then) => {
    onOpenChange(false)
    window.setTimeout(then, 0)
  }
  const invoke = (action: A) => {
    if (liveActionState(action).disabled) return
    onOpenChange(false)
    window.setTimeout(() => {
      if (!liveActionState(action).disabled) action.run()
    }, 0)
  }
  const place = (action: Pick<A, 'id'>) => search?.placeOf(action.id)
  const reveal = (action: Pick<A, 'id'>) => {
    if (!search?.placeOf(action.id)) return false
    // M9: the dialog closes first, so the outlined button is not under it.
    closeThen(() => search.reveal(action.id))
    return true
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="command-dialog"
        size="lg"
        innerClassName="p-0"
        onOpenAutoFocus={focusSearchOnOpen}
      >
        <DialogTitle className="sr-only">{palette.title}</DialogTitle>
        <DialogDescription className="sr-only">{palette.description}</DialogDescription>
        {open && palette.render({ invoke, closeThen, place, reveal, initialText: seed.text })}
        {open && palette.commandLineHint && <CommandLineHint />}
      </DialogContent>
    </Dialog>
  )
}
