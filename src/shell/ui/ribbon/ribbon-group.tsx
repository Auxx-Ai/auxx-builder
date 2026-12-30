import { useTileWindow } from '../../../app-windows/tile-window-context'
import { ChevronDown, LayoutGrid } from 'lucide-react'
import { forwardRef, memo, type ReactNode, useEffect, useRef, useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../../ui/components/dropdown-menu'
import { DisabledReasonIcon } from '../../../ui/disabled-reason-icon'
import { cn } from '../../../ui/lib/utils'
import { MenuShortcut } from '../help-menu-search'
import {
  listBesideButtons,
  type RibbonGroupModel,
  type RibbonListRow,
} from '../../actions/ribbon-places'
import { liveActionState, useLiveActionState } from '../../actions/live-disabled'
import { RIBBON_MENU_SECTION_LABEL, RibbonEntryButton, ribbonIcon } from './ribbon-button'
import { useRibbonChrome } from './ribbon-context'
import {
  RIBBON_ICON_PX,
  RIBBON_TOUCH_STACK,
  ribbonButtonIconPx,
  ribbonColumns,
  ribbonGroupButtonsHeightPx,
} from './ribbon-layout'

/**
 * One group of the button row: its buttons in columns (small ones stacked three high) over its
 * name, which opens the group's full list. Folded (the plan's Overflow), the group is one button
 * with its first icon and its name, opening the same list.
 */

const sectionLabel = RIBBON_MENU_SECTION_LABEL

function LiveRibbonMenuRow({
  row: value,
  toggles,
  onChosen,
  afterRun,
}: {
  row: RibbonListRow
  toggles: boolean
  onChosen: () => void
  afterRun?: () => void
}) {
  const row = useLiveActionState(value)
  const select = (event: Event) => {
    // A toggle runs with the list left open, as in the menu bar.
    if (row.checked !== undefined) event.preventDefault()
    else onChosen()
    if (liveActionState(row).disabled) {
      event.preventDefault()
      return
    }
    row.run()
    if (row.checked === undefined) afterRun?.()
  }
  // The row's icon (an empty place without one), its label and reason, its shortcut
  // as keys; a toggle's blue check at the right, as the menu bar's.
  const content = (
    <>
      {ribbonIcon(row.icon, RIBBON_ICON_PX.row) ?? <span className="size-4 shrink-0" />}
      {/* The reason sits right after the label (as `ActionLabel`); the shortcut keeps right. */}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 truncate">{row.label}</span>
        {row.disabled && <DisabledReasonIcon reason={row.disabledReason} />}
      </span>
      {row.shortcut && <MenuShortcut shortcut={row.shortcut} />}
      {/* The check's place, so the shortcuts line up beside toggles. */}
      {row.checked === undefined && toggles && <span className="size-4 shrink-0" />}
    </>
  )
  return row.checked !== undefined ? (
    <DropdownMenuCheckboxItem
      key={row.id}
      data-ribbon-row={row.id}
      data-ribbon-action={row.id}
      data-key-action={row.id}
      checked={row.checked}
      disabled={row.disabled}
      onSelect={select}
    >
      {content}
    </DropdownMenuCheckboxItem>
  ) : (
    <DropdownMenuItem
      key={row.id}
      data-ribbon-row={row.id}
      data-ribbon-action={row.id}
      data-key-action={row.id}
      disabled={row.disabled}
      onSelect={select}
    >
      {content}
    </DropdownMenuItem>
  )
}

/**
 * The group's list (R6): every action of the group, or under an open group only those its buttons
 * do not show (`listBesideButtons`), with section headings and shortcuts, a
 * toggle's check, disabled rows with their reason (`DisabledReasonIcon`). A section marked
 * `submenu` is a submenu of the list. Its trigger is the child.
 */
export function RibbonGroupMenu({
  group,
  children,
  open,
  onOpenChange,
  revealSerial,
  revealSection,
}: {
  group: RibbonGroupModel
  children: ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Search revealed a list-only entry (M9): each new serial opens its submenu, if it has one. */
  revealSerial?: number
  revealSection?: string
}) {
  const { afterRun } = useRibbonChrome()
  // A chosen row leaves the focus off the trigger, so keys go back to the canvas tools.
  const chosen = useRef(false)
  const toggles = group.list.some((section) =>
    section.rows.some((row) => row.checked !== undefined),
  )
  const tile = useTileWindow()
  const [subOpen, setSubOpen] = useState<string | null>(null)
  useEffect(() => {
    if (revealSerial === undefined) return
    // After the list has taken the focus: opened with it, the focus reads as leaving the submenu.
    const win = tile.window
    const frame = win.requestAnimationFrame(() => setSubOpen(revealSection ?? null))
    return () => win.cancelAnimationFrame(frame)
  }, [revealSerial, revealSection, tile])
  const renderRow = (row: RibbonListRow) => (
    <LiveRibbonMenuRow
      key={row.id}
      row={row}
      toggles={toggles}
      onChosen={() => {
        chosen.current = true
      }}
      afterRun={afterRun}
    />
  )
  return (
    <DropdownMenu
      {...(open !== undefined ? { open } : {})}
      onOpenChange={(next) => {
        if (!next) setSubOpen(null)
        onOpenChange?.(next)
      }}
    >
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={8}
        // A long list on 44 px touch rows would run off the screen: it scrolls in what is left.
        className="max-h-(--radix-dropdown-menu-content-available-height) w-64 overflow-y-auto"
        data-ribbon-group-menu={group.id}
        onCloseAutoFocus={(event) => {
          if (chosen.current) event.preventDefault()
          chosen.current = false
        }}
      >
        <DropdownMenuLabel className={sectionLabel}>{group.label}</DropdownMenuLabel>
        {group.list.map((section, index) => (
          <div key={section.title ?? `section-${index}`} role="group" aria-label={section.title}>
            {/* Submenus in a row read as one block. */}
            {index > 0 && !(section.submenu && group.list[index - 1].submenu) && (
              <DropdownMenuSeparator />
            )}
            {section.title && !section.submenu && (
              <DropdownMenuLabel className={sectionLabel}>{section.title}</DropdownMenuLabel>
            )}
            {section.submenu ? (
              <DropdownMenuSub
                open={subOpen === section.title}
                onOpenChange={(next) => setSubOpen(next ? (section.title ?? null) : null)}
              >
                <DropdownMenuSubTrigger data-ribbon-submenu={section.title}>
                  <span className="size-4 shrink-0" />
                  {section.title}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-64" data-ribbon-submenu-list={section.title}>
                  {section.rows.map(renderRow)}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : (
              section.rows.map(renderRow)
            )}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The group's name under its buttons, across the group's width, opening its list (R6). */
const GroupName = forwardRef<
  HTMLButtonElement,
  { label: string; largeRow: boolean /** No list to open: the name only. */; plain?: boolean }
>(function GroupName({ label, largeRow, plain, ...rest }, ref) {
  if (plain)
    return (
      <span
        data-ribbon-group-name=""
        className={cn(
          'flex w-full items-center justify-center px-1.5 text-muted-foreground',
          largeRow ? 'h-4 text-[10.5px]' : 'h-3.5 text-[10px]',
        )}
      >
        {label}
      </span>
    )
  return (
    <button
      ref={ref}
      type="button"
      data-ribbon-group-name=""
      className={cn(
        'flex w-full items-center justify-center gap-0.5 rounded px-1.5 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring data-[state=open]:bg-info/15 data-[state=open]:text-info',
        largeRow ? 'h-4 text-[10.5px]' : 'h-3.5 text-[10px]',
      )}
      {...rest}
    >
      {label}
      <ChevronDown className="size-2.5" />
    </button>
  )
})

/**
 * The icon of the group's folded button: the group's own (`RibbonGroupSpec.icon`), else the first
 * among its buttons, then its list rows.
 */
function groupIcon(group: RibbonGroupModel): unknown {
  if (group.icon) return group.icon
  for (const entry of group.buttons) {
    const icon =
      entry.kind === 'item' ? entry.item.icon : (entry.button?.icon ?? entry.items[0]?.icon)
    if (icon) return icon
  }
  return group.list[0]?.rows.find((row) => row.icon)?.icon
}

/** A folded group's one button: its icon and name over a chevron, opening its list. */
const FoldedButton = forwardRef<HTMLButtonElement, { group: RibbonGroupModel; large: boolean }>(
  function FoldedButton({ group, large, ...rest }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        data-ribbon-button={`group:${group.id}`}
        aria-label={`${group.label} tools`}
        className={cn(
          'ribbon-button flex flex-col items-center rounded-md px-1.5 text-[11px] leading-tight outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring data-[state=open]:bg-accent',
          large ? 'min-w-[52px] gap-1 pt-1.5 pb-1' : 'min-w-[46px] gap-0.5 pt-1 pb-0.5',
        )}
        {...rest}
      >
        {ribbonIcon(
          groupIcon(group) ?? LayoutGrid,
          ribbonButtonIconPx(large ? 'large' : 'dense', false),
          'shrink-0 text-info',
        )}
        <span className="flex items-center gap-0.5 whitespace-nowrap">
          {group.label}
          <ChevronDown className="size-2.5 text-muted-foreground" />
        </span>
      </button>
    )
  },
)

export const RibbonGroup = memo(function RibbonGroup({
  group,
  folded,
  compact,
  revealSerial,
  revealSection,
  content,
}: {
  group: RibbonGroupModel
  folded?: boolean
  compact?: boolean
  /** Search revealed a list-only entry of this group (M9): each new serial opens the list. */
  revealSerial?: number
  /** The revealed entry's list section, opened when it is a submenu. */
  revealSection?: string
  /** The app's own content after the buttons (`LentRibbon.groupContent`: fields, check rows). */
  content?: ReactNode
}) {
  const { mode, largeRow, badges, touch } = useRibbonChrome()
  const [listOpen, setListOpen] = useState(false)
  useEffect(() => {
    if (revealSerial !== undefined) setListOpen(true)
  }, [revealSerial])
  const rowHeight = { height: ribbonGroupButtonsHeightPx(mode, touch) }
  // A group with no buttons (its entries are list-only) is drawn as its folded button rather than
  // an empty space over its name (RB-Z).
  // Lent content (a field) has no folded form: such a group stays open while the row scrolls.
  if ((folded && !content) || (!group.buttons.length && !content))
    return (
      <div
        className="flex flex-col"
        data-ribbon-group={group.id}
        data-folded=""
        role="group"
        aria-label={group.label}
      >
        <div className="flex items-start" style={rowHeight}>
          <RibbonGroupMenu
            group={group}
            open={listOpen}
            onOpenChange={setListOpen}
            revealSerial={revealSerial}
            revealSection={revealSection}
          >
            <FoldedButton group={group} large={mode === 'large'} />
          </RibbonGroupMenu>
        </div>
      </div>
    )
  const columns = ribbonColumns(
    group.buttons,
    compact ? 'small' : mode,
    touch ? RIBBON_TOUCH_STACK : undefined,
  )
  // Open, the list holds only what the buttons above do not show; folded (above), all of it.
  const shortList = listBesideButtons(group.list)
  return (
    <div
      className="flex flex-col"
      data-ribbon-group={group.id}
      data-compact={compact || undefined}
      role="group"
      aria-label={group.label}
    >
      <div className="flex items-start gap-0.5" style={rowHeight}>
        {columns.map((column, index) =>
          column.kind === 'large' ? (
            <RibbonEntryButton key={entryKey(column.entry)} entry={column.entry} small={false} />
          ) : (
            <div
              key={`stack-${index}`}
              data-ribbon-stack=""
              // A stack with a split button keeps a chevron's width after the other chips.
              data-split-gap={
                badges &&
                mode !== 'icons' &&
                column.entries.some((entry) => entry.kind === 'menu' && !entry.button)
                  ? ''
                  : undefined
              }
              className={cn(
                'flex flex-col',
                // A stack's buttons fill its width, so their chord badges line up.
                badges && mode !== 'icons' ? 'items-stretch' : 'items-start',
                touch ? 'gap-0.5' : 'gap-px',
                mode === 'large' && !touch && 'pt-0.5',
              )}
            >
              {column.entries.map((entry) => (
                <RibbonEntryButton key={entryKey(entry)} entry={entry} small />
              ))}
            </div>
          ),
        )}
        {content}
      </div>
      {/* A list that only repeats the buttons above has nothing to open: the name only. */}
      {shortList.length ? (
        <RibbonGroupMenu
          group={{ ...group, list: shortList }}
          open={listOpen}
          onOpenChange={setListOpen}
          revealSerial={revealSerial}
          revealSection={revealSection}
        >
          <GroupName label={group.label} largeRow={largeRow} />
        </RibbonGroupMenu>
      ) : (
        <GroupName label={group.label} largeRow={largeRow} plain />
      )}
    </div>
  )
})

const entryKey = (entry: RibbonGroupModel['buttons'][number]) =>
  entry.kind === 'item' ? entry.item.id : `menu:${entry.menu}`
