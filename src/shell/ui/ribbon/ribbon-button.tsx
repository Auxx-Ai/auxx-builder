import { AlertTriangle, ChevronDown } from 'lucide-react'
import {
  Fragment,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../ui/components/dropdown-menu'
import { SimpleTooltip } from '../../../ui/components/tooltip'
import { DisabledReasonIcon } from '../../../ui/disabled-reason-icon'
import { GalleryGrid, type GalleryOption, type GalleryRow } from '../../../ui/gallery-picker'
import { galleryPicture } from '../../../ui/gallery-pictures'
import { actionIcon } from '../../../ui/colour-icons/action-icon'
import { cn } from '../../../ui/lib/utils'
import {
  ExplainPictureBox,
  explainEntry,
  useExplainAnimate,
} from '../../../ui/explain/explain-host'
import { usePreference } from '../../preferences/hooks'
import { MenuShortcut } from '../help-menu-search'
import {
  readToolbarLastUsed,
  splitButtonItem,
  toolbarMenuLabel,
  writeToolbarLastUsed,
} from '../../../ui/toolbar-split-button'
import type { RibbonButtonEntry } from '../../actions/ribbon-places'
import { splitMenuSections, type ToolbarItem, type ToolbarMenuButton } from '../../actions/registry'
import { liveActionState, useLiveActionState, useLivePressed } from '../../actions/live-disabled'
import { RibbonBadge, type RibbonBadgeKeys, ribbonBadgeKeys } from './ribbon-badge'
import { runFromRibbon, useRibbonChrome } from './ribbon-context'
import { RIBBON_ICON_PX, type RibbonButtonMode, ribbonButtonIconPx } from './ribbon-layout'

/**
 * The ribbon's buttons: large (an icon above its label), small (icon and label in a row, stacked
 * three high by the group), text only, icons only, and the split button of a tool's variants. Every
 * button has the tooltip card (R8). A disabled button stays focusable and hoverable
 * (`aria-disabled`), so its card can give the reason.
 */

/**
 * The action's icon at `size` px: an icon id draws its colour icon, a component (a generic
 * control's Lucide icon, CI7) draws at that size, an element as is.
 */
export function ribbonIcon(icon: unknown, size: number, className = 'shrink-0'): ReactNode {
  return actionIcon(icon, size, className)
}

/**
 * A button's visible name: the action's label without the menu's trailing "…" (a menu entry that
 * opens a dialog says so; a ribbon button does not, as in Revit). Menus and group lists keep it.
 */
export const ribbonButtonLabel = (label: string): string => label.replace(/\s*(…|\.\.\.)$/, '')

/** A chord as the card's key chip. */
function CardKey({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-current/30 px-1 font-sans text-[10px] font-medium">
      {children}
    </kbd>
  )
}

/** The dot of a button something waits behind (`ToolbarItem.attention`). */
const AttentionDot = ({ className }: { className?: string }) => (
  <span
    aria-hidden
    className={cn('size-1.5 shrink-0 rounded-full bg-info', className)}
    data-ribbon-attention=""
  />
)

/**
 * The tooltip card (R8): the name and the chord, the description (the action's help row,
 * `LentRibbon.describe`, else the button's `title` where it differs from its name) and, on a
 * disabled button, the reason.
 *
 * Revit's extended tooltip: when the action has an explanation (`explainEntry('action:<id>')`) and
 * Explanations on hover is on (`general.explainOnHover`, EC14), its picture sits between the title
 * row and the text, and its sentence is the description where the action has none. The picture has
 * its own background box: the tooltip's surface is a tint (`bg-primary-200`), and the drawings fill
 * with the theme's background colour.
 */
export function RibbonTooltipCard({
  item,
  description,
}: {
  item: Pick<
    ToolbarItem,
    'id' | 'label' | 'title' | 'shortcut' | 'disabled' | 'disabledReason' | 'attention'
  >
  description?: string
}) {
  const explainOn = usePreference('general.explainOnHover')
  const animate = useExplainAnimate()
  const entry = explainOn ? explainEntry(`action:${item.id}`) : undefined
  const text =
    description ??
    (item.title && item.title !== item.label ? item.title : undefined) ??
    entry?.sentence
  return (
    <div
      className={cn('flex flex-col gap-1 py-0.5', entry?.picture ? 'max-w-72' : 'max-w-64')}
      data-ribbon-card=""
    >
      <span className="flex items-center justify-between gap-3 font-semibold">
        {ribbonButtonLabel(item.label)}
        {item.shortcut && <CardKey>{item.shortcut}</CardKey>}
      </span>
      {entry?.picture && (
        <div
          className="my-0.5 overflow-hidden rounded-md bg-background text-foreground"
          data-ribbon-card-picture=""
        >
          <ExplainPictureBox picture={entry.picture} animate={animate} />
        </div>
      )}
      {text && <span className="opacity-80">{text}</span>}
      {item.attention && (
        <span className="flex items-center gap-1.5">
          <AttentionDot />
          {item.attention}
        </span>
      )}
      {item.disabled && item.disabledReason && (
        <span className="flex items-start gap-1.5 opacity-90">
          <AlertTriangle className="mt-px size-3.5 shrink-0 text-yellow-400" />
          {item.disabledReason}
        </span>
      )}
    </div>
  )
}

/**
 * The classes of one button face by mode (R18 sizes; the mockup's dense and regular buttons). A
 * large button fills the row's height (`tall`) unless it is a split button's main part, which
 * leaves the bottom to its chevron.
 */
/** A session's Finish and Cancel hover light green and light red (`ToolbarItem.tone`). */
const RIBBON_TONE_HOVER = {
  accept: 'hover:bg-emerald-500/15 dark:hover:bg-emerald-400/15',
  cancel: 'hover:bg-red-500/15 dark:hover:bg-red-400/15',
} as const

export function ribbonButtonClass(
  mode: RibbonButtonMode,
  pressed: boolean,
  small: boolean,
  tall = false,
  /** The button shows its chord as a badge. */
  badge = false,
  /** A tablet's ribbon (`RibbonChrome.touch`). */
  touch = false,
) {
  return cn(
    'ribbon-button flex items-center rounded-md text-[11px] leading-tight outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:opacity-50 aria-disabled:hover:bg-transparent',
    small
      ? cn(
          'gap-1.5 whitespace-nowrap rounded px-1.5',
          touch ? 'h-10 text-xs' : mode === 'large' ? 'h-[20px]' : 'h-[17px]',
          mode === 'icons' && (touch ? 'w-[40px]' : 'w-[22px]'),
          mode === 'icons' && ' justify-center px-0',
          // The button fills its stack, the chip at the right edge; RSB-D4: icon and chip.
          badge && (mode === 'icons' ? 'w-auto gap-1 px-1' : 'w-full'),
        )
      : cn(
          'flex-col px-1.5',
          mode === 'large' ? 'min-w-[52px] gap-1 pt-1.5 pb-1' : 'min-w-[46px] gap-0.5 pt-1 pb-0.5',
          tall && 'h-full',
          // The corner chip clears the icon.
          badge && cn('relative', mode === 'large' ? 'min-w-[60px]' : 'min-w-[52px]'),
        ),
    pressed && 'bg-info/15 text-info ring-1 ring-inset ring-info/40 hover:bg-info/20',
  )
}

/** A large button's label may break after a slash ("Visibility/" over "Graphics"). */
function wrapAtSlash(label: ReactNode): ReactNode {
  if (typeof label !== 'string' || !label.includes('/')) return label
  return label.split('/').map((part, index) => (
    <Fragment key={index}>
      {index > 0 && (
        <>
          /<wbr />
        </>
      )}
      {part}
    </Fragment>
  ))
}

/**
 * The face of one button: icon and label as the mode wants. A tall large button (no chevron under
 * it) wraps its label onto at most two lines, as Revit's; a split button's main part keeps one.
 */
function ButtonFace({
  item,
  mode,
  small,
  tall,
  badge,
}: {
  item: ToolbarItem
  mode: RibbonButtonMode
  small: boolean
  tall: boolean
  /** The chord's badge, when the ribbon shows them and it has one. */
  badge: RibbonBadgeKeys | null
}) {
  const label = ribbonButtonLabel(item.text ?? item.label)
  const drawn = ribbonIcon(item.icon, ribbonButtonIconPx(mode, small), 'shrink-0 text-info')
  // The dot sits at the icon's top-left corner: the chord's badge has the top-right one.
  const icon =
    item.attention && drawn ? (
      <span className="relative flex shrink-0">
        {drawn}
        <AttentionDot className="absolute -top-0.5 -left-1 ring-1 ring-background" />
      </span>
    ) : (
      drawn
    )
  if (!badge) {
    if (mode === 'text')
      return (
        <span className="flex items-center gap-1">
          {item.attention && <AttentionDot />}
          {label}
        </span>
      )
    if (mode === 'icons') return icon ?? <span>{label}</span>
  }
  // The chip beside the icon in place of the label.
  if (badge && mode === 'icons')
    return (
      <>
        {icon ?? <span>{label}</span>}
        <RibbonBadge keys={badge} />
      </>
    )
  // A stacked button's chip at the right edge, so a stack's chips line up (the 14 px margin and the
  // button's 6 px gap keep the mockup's 20 px from the label).
  if (badge && small)
    return (
      <>
        {mode !== 'text' && icon}
        <span className="flex-1 text-left whitespace-nowrap">{label}</span>
        <RibbonBadge keys={badge} className="ml-3.5" />
      </>
    )
  return (
    <>
      {icon}
      <span
        className={
          tall
            ? 'line-clamp-2 max-w-[72px] text-center leading-[13px] text-balance'
            : 'whitespace-nowrap'
        }
      >
        {tall ? wrapAtSlash(label) : label}
      </span>
      {/* The large button's top-right corner, over the icon's corner. */}
      {badge && (
        <span className="absolute top-0.5 right-0.5 flex">
          <RibbonBadge keys={badge} />
        </span>
      )}
    </>
  )
}

interface RibbonItemButtonProps {
  item: ToolbarItem
  /** Drawn small (stacked three high) rather than large. */
  small: boolean
  /** Runs instead of `item.run` (a split button's main part remembers the variant). */
  onRun?: () => void
  /** A split button's main part: one label line, the chevron under it. */
  splitMain?: boolean
  className?: string
}

/** One button of the button row, with its tooltip card. */
export const RibbonItemButton = memo(function RibbonItemButton({
  item,
  small,
  onRun,
  splitMain,
  className,
}: RibbonItemButtonProps) {
  const { mode, describe, afterRun, badges, touch } = useRibbonChrome()
  const liveItem = useLiveActionState(item)
  const pressed = useLivePressed(item)
  const tall = !small && !splitMain && mode !== 'icons' && mode !== 'text'
  const badge = badges ? ribbonBadgeKeys(item.shortcut) : null
  const run = () => {
    if (liveActionState(item).disabled) return
    ;(onRun ?? item.run)()
    afterRun?.()
  }
  return (
    <SimpleTooltip
      contentComponent={<RibbonTooltipCard item={liveItem} description={describe?.(item.id)} />}
      side={small ? 'right' : 'bottom'}
      align="start"
      delayDuration={500}
      closeOnClick
    >
      <button
        type="button"
        data-ribbon-button={item.id}
        data-ribbon-action={item.id}
        data-key-action={item.id}
        data-toolbar-item={item.id}
        data-pressed={pressed || undefined}
        aria-label={item.label}
        aria-description={item.attention}
        aria-keyshortcuts={item.keyShortcuts}
        aria-pressed={pressed}
        aria-disabled={liveItem.disabled || undefined}
        data-ribbon-tone={item.tone}
        className={cn(
          ribbonButtonClass(mode, !!pressed, small, tall, !!badge, touch),
          item.tone && RIBBON_TONE_HOVER[item.tone],
          className,
        )}
        onClick={(event) => {
          item.preview?.(false)
          runFromRibbon(event.currentTarget, run)
        }}
        {...(item.preview
          ? {
              onPointerEnter: () => item.preview?.(true),
              onPointerLeave: () => item.preview?.(false),
              onFocus: () => item.preview?.(true),
              onBlur: () => item.preview?.(false),
            }
          : {})}
      >
        <ButtonFace item={item} mode={mode} small={small} tall={tall} badge={badge} />
      </button>
    </SimpleTooltip>
  )
})

/**
 * The look of a section heading in a ribbon menu: a group list's `RibbonPlace.section` and a split
 * button's `menuSection`.
 */
export const RIBBON_MENU_SECTION_LABEL = 'text-[11px] tracking-wide text-muted-foreground uppercase'

/** A section of a split button's menu: a named group when the menu has sections, else its rows. */
function SplitMenuSectionBox({
  title,
  wrapped,
  children,
}: {
  title: string | undefined
  wrapped: boolean
  children: ReactNode
}) {
  if (!wrapped) return <>{children}</>
  return (
    <div role="group" aria-label={title} data-toolbar-menu-section={title ?? ''}>
      {children}
    </div>
  )
}

/**
 * A split button's menu rows cut into runs: the radio rows next to each other are one radio group,
 * every other row a run of its own.
 */
export function splitMenuRuns<T extends Pick<ToolbarItem, 'menuRow'>>(
  items: readonly T[],
): { radio: boolean; items: T[] }[] {
  const runs: { radio: boolean; items: T[] }[] = []
  for (const item of items) {
    const radio = item.menuRow?.role === 'radio'
    const last = runs[runs.length - 1]
    if (radio && last?.radio && !item.menuRow?.separator) last.items.push(item)
    else runs.push({ radio, items: [item] })
  }
  return runs
}

/**
 * A split button's variants as a gallery: when at least one has a `picture`, those draw as the
 * grid's tiles and the rest as ordinary rows under it (Detail level's Auto), each in the menu's
 * order; null when none has one (the menu keeps its rows).
 */
export function splitGalleryVariants<T extends Pick<ToolbarItem, 'picture'>>(
  items: readonly T[],
): { tiles: T[]; rows: T[] } | null {
  if (!items.some((item) => item.picture)) return null
  return {
    tiles: items.filter((item) => item.picture),
    rows: items.filter((item) => !item.picture),
  }
}

const NO_STORAGE: Pick<Storage, 'getItem' | 'setItem'> = { getItem: () => null, setItem: () => {} }

/** `window.sessionStorage`, or a store that holds nothing where reaching it throws. */
function sessionStore(): Pick<Storage, 'getItem' | 'setItem'> {
  try {
    return window.sessionStorage
  } catch {
    return NO_STORAGE
  }
}

/** The variant a split button last ran (this session, shared by every toolbar) and its setter. */
export function useSplitLastUsed(
  menu: string,
  items: readonly ToolbarItem[],
): [string | null, (id: string) => void] {
  const [lastUsed, setLastUsed] = useState(() => readToolbarLastUsed(sessionStore())[menu] ?? null)
  const remember = useCallback(
    (id: string) => {
      setLastUsed(id)
      writeToolbarLastUsed(sessionStore(), menu, id)
    },
    [menu],
  )
  // A variant started another way (chord, Search) is the last used too.
  const pressedId = items.find((item) => item.pressed)?.id
  useEffect(() => {
    if (pressedId) remember(pressedId)
  }, [pressedId, remember])
  return [lastUsed, remember]
}

/**
 * A split button (R7, `toolbar-split-button.tsx`'s rules and session memory): the main part runs
 * the pressed variant, else the last used, else the first; the chevron (under the label when
 * large, beside it when small) opens every variant.
 */
export const RibbonSplitButton = memo(function RibbonSplitButton({
  menu,
  items,
  small,
}: {
  menu: string
  items: readonly ToolbarItem[]
  small: boolean
}) {
  const { mode, afterRun, badges, touch } = useRibbonChrome()
  const subscribe = useCallback(
    (listener: () => void) => {
      const cleanups = items.flatMap((item) =>
        item.liveDisabled ? [item.liveDisabled.subscribe(listener)] : [],
      )
      return () => cleanups.forEach((cleanup) => cleanup())
    },
    [items],
  )
  const snapshot = () => JSON.stringify(items.map((item) => item.liveDisabled?.read() ?? null))
  useSyncExternalStore(subscribe, snapshot, snapshot)
  const liveItems = items.map(liveActionState)
  const [lastUsed, remember] = useSplitLastUsed(menu, items)
  // A chosen variant leaves the focus off the chevron, so keys go back to the canvas tools.
  const chosen = useRef(false)
  // Controlled, so a gallery tile (not a Radix item) can close the menu it chose in.
  const [open, setOpen] = useState(false)
  const shown = splitButtonItem(items, lastUsed)
  const runShown = useCallback(() => {
    if (!shown) return
    remember(shown.id)
    shown.run()
  }, [shown, remember])
  if (!shown) return null
  // A small split button in a stack that stretches its buttons (ribbon-group.tsx).
  const stretched = !!badges && small && mode !== 'icons'
  const gallery = splitGalleryVariants(liveItems)
  const sections = splitMenuSections(liveItems)
  const sectioned = sections.some((section) => section.title !== undefined)
  const rowProps = (item: ToolbarItem) => ({
    'aria-label': item.menuRow?.label ?? item.label,
    'aria-keyshortcuts': item.keyShortcuts,
    'data-toolbar-menu-item': item.id,
    'data-ribbon-action': item.id,
    'data-key-action': item.id,
    disabled: item.disabled,
  })
  const rowContent = (item: ToolbarItem) => (
    <>
      {ribbonIcon(item.icon, RIBBON_ICON_PX.row)}
      <span className="min-w-0 flex-1">{item.menuRow?.label ?? item.label}</span>
      {item.shortcut && <MenuShortcut shortcut={item.shortcut} />}
    </>
  )
  const choose = (item: ToolbarItem) => () => {
    if (liveActionState(item).disabled) return
    chosen.current = true
    remember(item.id)
    item.run()
    afterRun?.()
  }
  /** A tile's or gallery row's hooks: the same `data-*` the menu's rows carry. */
  const galleryItemProps = (item: ToolbarItem) => ({
    'aria-keyshortcuts': item.keyShortcuts,
    'data-toolbar-menu-item': item.id,
    'data-ribbon-action': item.id,
    'data-key-action': item.id,
  })
  const galleryMenu = gallery && (
    <GalleryGrid
      role="menu"
      aria-label={toolbarMenuLabel(menu, items)}
      options={gallery.tiles.map(
        (item): GalleryOption => ({
          value: item.id,
          title: item.menuRow?.label ?? item.label,
          picture: galleryPicture(item.picture),
          disabled: item.disabled,
          itemProps: galleryItemProps(item),
        }),
      )}
      rows={gallery.rows.map(
        (item): GalleryRow => ({
          value: item.id,
          title: item.menuRow?.label ?? item.label,
          disabled: item.disabled,
          itemProps: galleryItemProps(item),
        }),
      )}
      value={liveItems.find((item) => item.pressed)?.id ?? null}
      onChoose={(id) => {
        const item = liveItems.find((variant) => variant.id === id)
        if (!item || liveActionState(item).disabled) return
        choose(item)()
        setOpen(false)
      }}
    />
  )
  return (
    <div
      className={cn('ribbon-split flex', small ? 'flex-row' : 'flex-col')}
      data-toolbar-menu={menu}
      data-pressed={shown.pressed || undefined}
    >
      <RibbonItemButton
        item={shown}
        small={small}
        splitMain
        className={
          small
            ? // In a stretched stack the main part takes the width beside its chevron.
              cn('rounded-r-none', stretched && 'w-auto flex-1')
            : 'rounded-b-none pb-0'
        }
        onRun={runShown}
      />
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger
          disabled={liveItems.every((item) => item.disabled)}
          aria-label={toolbarMenuLabel(menu, items)}
          data-ribbon-button={`${menu}:variants`}
          className={cn(
            'flex items-center justify-center text-muted-foreground outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 data-[state=open]:bg-accent',
            small
              ? cn(
                  'rounded-r',
                  touch ? 'h-10 w-7' : cn('w-3.5', mode === 'large' ? 'h-[20px]' : 'h-[17px]'),
                  stretched && 'shrink-0',
                )
              : cn('rounded-b-md', touch ? 'h-[26px]' : 'h-3.5'),
            shown.pressed && 'bg-secondary',
          )}
        >
          <ChevronDown className="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="min-w-48"
          onCloseAutoFocus={(event) => {
            if (chosen.current) event.preventDefault()
            chosen.current = false
          }}
        >
          {galleryMenu ||
            // Sections (`menuSection`): a line between two, a heading on a named one; a menu that
            // names none is one unwrapped section, as before.
            sections.map((section, sectionIndex) => (
              <SplitMenuSectionBox
                key={section.title ?? `section-${sectionIndex}`}
                title={section.title}
                wrapped={sectioned}
              >
                {sectionIndex > 0 && <DropdownMenuSeparator />}
                {section.title && (
                  <DropdownMenuLabel className={RIBBON_MENU_SECTION_LABEL}>
                    {section.title}
                  </DropdownMenuLabel>
                )}
                {splitMenuRuns(section.items).map((run, runIndex) => {
                  const first = run.items[0]
                  return (
                    <Fragment key={first.id}>
                      {runIndex > 0 && first.menuRow?.separator && <DropdownMenuSeparator />}
                      {run.radio ? (
                        <DropdownMenuRadioGroup value={run.items.find((item) => item.pressed)?.id}>
                          {run.items.map((item) => (
                            <DropdownMenuRadioItem
                              key={item.id}
                              {...rowProps(item)}
                              value={item.id}
                              onSelect={choose(item)}
                            >
                              {rowContent(item)}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      ) : first.menuRow?.role === 'checkbox' ? (
                        <DropdownMenuCheckboxItem
                          {...rowProps(first)}
                          checked={!!first.pressed}
                          onSelect={(event) => {
                            // A toggle runs with the menu left open, as in the group's list.
                            event.preventDefault()
                            if (liveActionState(first).disabled) return
                            first.run()
                          }}
                        >
                          {rowContent(first)}
                        </DropdownMenuCheckboxItem>
                      ) : (
                        <DropdownMenuItem {...rowProps(first)} onSelect={choose(first)}>
                          {rowContent(first)}
                        </DropdownMenuItem>
                      )}
                    </Fragment>
                  )
                })}
              </SplitMenuSectionBox>
            ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
})

/**
 * A menu button (R7a: Manage › Types › Styles ▾): its fixed label and icon over a chevron (beside
 * it when small); any click, Enter or Space opens the list of its entries, each with its icon,
 * label, keys and disabled reason, a line above an entry with `menuRow.separator`. It never runs an
 * entry by itself and remembers none, unlike a split button.
 */
export const RibbonMenuButton = memo(function RibbonMenuButton({
  button,
  items,
  small,
}: {
  button: ToolbarMenuButton
  items: readonly ToolbarItem[]
  small: boolean
}) {
  const { mode, describe, afterRun, touch } = useRibbonChrome()
  const subscribe = useCallback(
    (listener: () => void) => {
      const cleanups = items.flatMap((item) =>
        item.liveDisabled ? [item.liveDisabled.subscribe(listener)] : [],
      )
      return () => cleanups.forEach((cleanup) => cleanup())
    },
    [items],
  )
  const snapshot = () => JSON.stringify(items.map((item) => item.liveDisabled?.read() ?? null))
  useSyncExternalStore(subscribe, snapshot, snapshot)
  const liveItems = items.map(liveActionState)
  // A chosen entry leaves the focus off the button, so keys go back to the canvas tools.
  const chosen = useRef(false)
  const tall = !small && mode !== 'icons' && mode !== 'text'
  const label = ribbonButtonLabel(button.label)
  const icon = ribbonIcon(button.icon, ribbonButtonIconPx(mode, small), 'shrink-0 text-info')
  const chevron = <ChevronDown className="size-2.5 shrink-0 text-muted-foreground" />
  const face =
    mode === 'text' ? (
      <span className="flex items-center gap-0.5">
        {label}
        {chevron}
      </span>
    ) : mode === 'icons' ? (
      (icon ?? <span>{label}</span>)
    ) : small ? (
      <>
        {icon}
        <span className="whitespace-nowrap">{label}</span>
        {chevron}
      </>
    ) : (
      <>
        {icon}
        <span className="flex max-w-[72px] items-center gap-0.5 text-center leading-[13px]">
          <span className="line-clamp-2 text-balance">{wrapAtSlash(label)}</span>
          {chevron}
        </span>
      </>
    )
  const choose = (item: ToolbarItem) => () => {
    if (liveActionState(item).disabled) return
    chosen.current = true
    item.run()
    afterRun?.()
  }
  return (
    <DropdownMenu>
      <SimpleTooltip
        contentComponent={
          <RibbonTooltipCard
            item={{ id: button.id, label: button.label, disabled: false }}
            description={describe?.(button.id)}
          />
        }
        side={small ? 'right' : 'bottom'}
        align="start"
        delayDuration={500}
        closeOnClick
      >
        <DropdownMenuTrigger
          data-ribbon-button={button.id}
          data-ribbon-menu-button={button.id}
          aria-label={label}
          disabled={liveItems.every((item) => item.disabled)}
          className={cn(
            ribbonButtonClass(mode, false, small, tall, false, touch),
            'disabled:opacity-50 disabled:hover:bg-transparent data-[state=open]:bg-accent',
          )}
        >
          {face}
        </DropdownMenuTrigger>
      </SimpleTooltip>
      <DropdownMenuContent
        align="start"
        className="min-w-48"
        data-ribbon-menu-button-list={button.id}
        onCloseAutoFocus={(event) => {
          if (chosen.current) event.preventDefault()
          chosen.current = false
        }}
      >
        {liveItems.map((item) => (
          <Fragment key={item.id}>
            {item.menuRow?.separator && <DropdownMenuSeparator />}
            <DropdownMenuItem
              aria-label={item.menuRow?.label ?? item.label}
              aria-keyshortcuts={item.keyShortcuts}
              data-toolbar-menu-item={item.id}
              data-ribbon-action={item.id}
              data-key-action={item.id}
              disabled={item.disabled}
              onSelect={choose(item)}
            >
              {ribbonIcon(item.icon, RIBBON_ICON_PX.row) ?? <span className="size-4 shrink-0" />}
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="min-w-0 truncate">{item.menuRow?.label ?? item.label}</span>
                {item.disabled && <DisabledReasonIcon reason={item.disabledReason} />}
              </span>
              {item.shortcut && <MenuShortcut shortcut={item.shortcut} />}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
})

/** One place of the button row: a button, a split button or a menu button. */
export const RibbonEntryButton = memo(function RibbonEntryButton({
  entry,
  small,
}: {
  entry: RibbonButtonEntry
  small: boolean
}) {
  if (entry.kind === 'item') return <RibbonItemButton item={entry.item} small={small} />
  return entry.button ? (
    <RibbonMenuButton button={entry.button} items={entry.items} small={small} />
  ) : (
    <RibbonSplitButton menu={entry.menu} items={entry.items} small={small} />
  )
})

/**
 * A quiet icon button of the tab row (the Sidebar and Inspector toggles, Undo, Redo, collapse;
 * the mockup's 28 px quick buttons), exported for the frame and `RB-1b`'s File and history.
 */
export function RibbonQuickButton({
  label,
  shortcut,
  pressed,
  disabled,
  onClick,
  children,
  className,
  ...rest
}: {
  label: string
  shortcut?: string
  pressed?: boolean
  disabled?: boolean
  onClick?: () => void
  children: ReactNode
  className?: string
  [data: `data-${string}`]: string | undefined
}) {
  return (
    <SimpleTooltip content={label} shortcut={shortcut} closeOnClick>
      <button
        type="button"
        aria-label={label}
        aria-keyshortcuts={shortcut}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          'ribbon-quick flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 [&_svg]:size-4',
          pressed && 'bg-secondary text-foreground',
          className,
        )}
        {...rest}
      >
        {children}
      </button>
    </SimpleTooltip>
  )
}
