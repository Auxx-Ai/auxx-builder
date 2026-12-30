import { ChevronDown } from 'lucide-react'
import { type KeyboardEvent, useId, useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '../../../ui/components/dropdown-menu'
import { Switch } from '../../../ui/components/switch'
import { SimpleTooltip } from '../../../ui/components/tooltip'
import { GalleryGrid, type GalleryKey, galleryNextEnabledIndex } from '../../../ui/gallery-picker'
import { galleryPicture } from '../../../ui/gallery-pictures'
import { TOOLBAR_DISPLAYS, type ToolbarDisplay } from '../../../ui/toolbar-display'

/**
 * Ribbon options: the chevron at the tab row's right end opens a panel of two galleries, **Show**
 * (Always show, Tabs only: the shared `collapsed` value, R9) and **Buttons** (the Toolbar buttons
 * setting, `general.toolbarButtons`, R12, R18). A choice keeps the panel open (RO9), so the user
 * sees the ribbon change. Under 800 px the Show tiles are disabled with a note (RO6). Double-click
 * on a tab and ⌃F1 still toggle (RO5): the ribbon owns those. Under the galleries, a switch row
 * turns the buttons' shortcut badges on and off (the preference `general.ribbonShortcutBadges`).
 */

/** The Show gallery's values (RO3). */
export type RibbonShow = 'always' | 'tabs'

/** The panel's sections in focus order: its two galleries, then the badges switch. */
export type RibbonOptionsSection = 'show' | 'buttons' | 'badges'
const SECTIONS: readonly RibbonOptionsSection[] = ['show', 'buttons', 'badges']

/** A tile of the panel without its picture (`pictureKey` is `galleryPicture`'s key, RO7). */
export interface RibbonOptionChoice<V extends string> {
  value: V
  title: string
  pictureKey: string
  disabled: boolean
}

export const RIBBON_OPTIONS_LABEL = 'Ribbon options'
export const RIBBON_OPTIONS_NARROW_NOTE = 'The window is too narrow to keep the ribbon open.'
/** The switch row's name. */
export const RIBBON_OPTIONS_BADGES_LABEL = 'Show shortcut keys on buttons'
/** The tiles per row of both galleries: the same tile size in each. */
export const RIBBON_OPTIONS_COLUMNS = 3

/** The Show tile of the saved collapse. */
export const ribbonShowValue = (collapsed: boolean): RibbonShow => (collapsed ? 'tabs' : 'always')

/** Whether the Show value `value` collapses the ribbon. */
export const ribbonShowCollapsed = (value: RibbonShow): boolean => value === 'tabs'

/** The Show tiles (RO3), disabled while the window keeps the ribbon collapsed (RO6). */
export function ribbonShowChoices(narrow: boolean): RibbonOptionChoice<RibbonShow>[] {
  return [
    { value: 'always', title: 'Always show', pictureKey: 'ribbon-show/always', disabled: narrow },
    { value: 'tabs', title: 'Tabs only', pictureKey: 'ribbon-show/tabs', disabled: narrow },
  ]
}

/** The Buttons tiles (RO4): the Toolbar buttons values in `TOOLBAR_DISPLAYS` order, always enabled. */
export function ribbonButtonsChoices(): RibbonOptionChoice<ToolbarDisplay>[] {
  return TOOLBAR_DISPLAYS.map(({ value, label }) => ({
    value,
    title: label,
    pictureKey: `ribbon-buttons/${value}`,
    disabled: false,
  }))
}

/**
 * Where a key moves the focus between the panel's sections, or null when the section keeps it (a
 * gallery's own roving focus, `GalleryGrid`). Tab goes to the next section and ⇧Tab (`back`) to the
 * previous one, round the panel (a Radix menu otherwise swallows Tab); ↓ past a gallery's last row
 * reaches the next section and ↑ past its first row (or from the switch) the previous one. Never
 * into Show while its tiles are all disabled (`showEnabled` false, under 800 px).
 */
export function ribbonOptionsCrossing(
  section: RibbonOptionsSection,
  key: string,
  index: number,
  disabled: readonly boolean[],
  showEnabled: boolean,
  columns: number = RIBBON_OPTIONS_COLUMNS,
  back = false,
): RibbonOptionsSection | null {
  const open = SECTIONS.filter((each) => each !== 'show' || showEnabled)
  const at = open.indexOf(section)
  if (at < 0) return null
  const step = (by: number) => open[(at + by + open.length) % open.length]
  if (key === 'Tab') return open.length > 1 ? step(back ? -1 : 1) : null
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return null
  const down = key === 'ArrowDown'
  // Arrows stop at the panel's ends rather than wrap.
  if (down ? at === open.length - 1 : at === 0) return null
  if (section === 'badges') return step(down ? 1 : -1)
  if (index < 0) return null
  return galleryNextEnabledIndex(index, key as GalleryKey, disabled, columns) === index
    ? step(down ? 1 : -1)
    : null
}

/** The look of the tab row's quick buttons (`RibbonQuickButton`), here on a menu trigger. */
const QUICK_BUTTON_CLASS =
  'ribbon-quick flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 data-[state=open]:bg-accent data-[state=open]:text-foreground [&_svg]:size-4'

const SECTION = 'data-ribbon-options-section'
const BADGES = 'data-ribbon-options-badges'

export interface RibbonOptionsMenuProps {
  /** The saved collapse (R9), the Show gallery's value. */
  collapsed: boolean
  /** The window keeps the ribbon collapsed (under 800 px, RO6): the Show tiles are disabled. */
  narrow: boolean
  /** The Toolbar buttons setting, the Buttons gallery's value. */
  display: ToolbarDisplay
  /** The buttons show their chords (`general.ribbonShortcutBadges`), the switch's value. */
  badges: boolean
  onCollapsedChange(collapsed: boolean): void
  onDisplayChange(display: ToolbarDisplay): void
  onBadgesChange(badges: boolean): void
}

export function RibbonOptionsMenu({
  collapsed,
  narrow,
  display,
  badges,
  onCollapsedChange,
  onDisplayChange,
  onBadgesChange,
}: RibbonOptionsMenuProps) {
  const [open, setOpen] = useState(false)
  const badgesId = useId()
  const show = ribbonShowChoices(narrow)
  const buttons = ribbonButtonsChoices()
  const tiles = <V extends string>(choices: RibbonOptionChoice<V>[]) =>
    choices.map((choice) => ({
      value: choice.value,
      title: choice.title,
      picture: galleryPicture(choice.pictureKey),
      disabled: choice.disabled,
    }))

  // Between the sections (each gallery roves inside itself and stops its own keys): in the capture
  // phase, before the grid or the menu take the key.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const target = event.target as HTMLElement
    const sectionElement = target.closest<HTMLElement>(`[${SECTION}]`)
    const section = sectionElement?.getAttribute(SECTION) as RibbonOptionsSection | undefined
    if (!sectionElement || !section) return
    const items = Array.from(
      sectionElement.querySelectorAll<HTMLElement>('[data-gallery-tile], [data-gallery-row]'),
    )
    const disabled = items.map((item) => item.getAttribute('aria-disabled') === 'true')
    const showEnabled = !show.every((choice) => choice.disabled)
    const to = ribbonOptionsCrossing(
      section,
      event.key,
      items.indexOf(target),
      disabled,
      showEnabled,
      RIBBON_OPTIONS_COLUMNS,
      event.shiftKey,
    )
    if (!to) return
    const next = event.currentTarget.querySelector<HTMLElement>(
      to === 'badges' ? `[${BADGES}]` : `[${SECTION}="${to}"] [data-gallery-tile][tabindex="0"]`,
    )
    if (!next) return
    event.preventDefault()
    event.stopPropagation()
    next.focus({ preventScroll: true })
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <SimpleTooltip content={RIBBON_OPTIONS_LABEL} closeOnClick>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={RIBBON_OPTIONS_LABEL}
            data-ribbon-collapse=""
            data-ribbon-options=""
            className={QUICK_BUTTON_CLASS}
          >
            <ChevronDown />
          </button>
        </DropdownMenuTrigger>
      </SimpleTooltip>
      <DropdownMenuContent
        align="end"
        aria-label={RIBBON_OPTIONS_LABEL}
        className="max-w-[calc(100vw-1rem)] p-1"
        style={{ width: `${RIBBON_OPTIONS_COLUMNS * 7.5}rem` }}
        data-ribbon-options-panel=""
      >
        <div onKeyDownCapture={onKeyDownCapture}>
          <div {...{ [SECTION]: 'show' }}>
            <DropdownMenuLabel className="flex items-center justify-between">
              Show
              {/* ⌃F1 still toggles (RO5); the chevron no longer does, so its chord is named here. */}
              <kbd className="font-sans text-[10px] font-normal text-muted-foreground">⌃F1</kbd>
            </DropdownMenuLabel>
            <GalleryGrid<RibbonShow>
              role="menu"
              aria-label="Show"
              columns={RIBBON_OPTIONS_COLUMNS}
              options={tiles(show)}
              value={ribbonShowValue(collapsed)}
              onChoose={(value) => onCollapsedChange(ribbonShowCollapsed(value))}
            />
            {narrow && (
              <p className="px-2 pb-1 text-xs text-muted-foreground" data-ribbon-options-note="">
                {RIBBON_OPTIONS_NARROW_NOTE}
              </p>
            )}
          </div>
          <div {...{ [SECTION]: 'buttons' }} className="mt-1 border-t pt-1">
            <DropdownMenuLabel>Buttons</DropdownMenuLabel>
            <GalleryGrid<ToolbarDisplay>
              role="menu"
              aria-label="Buttons"
              columns={RIBBON_OPTIONS_COLUMNS}
              options={tiles(buttons)}
              value={display}
              onChoose={onDisplayChange}
            />
          </div>
          {/* Not a menu item: a click toggles and keeps the panel open (RO9). */}
          <div {...{ [SECTION]: 'badges' }} className="mt-1 border-t pt-1">
            <div className="flex items-center justify-between gap-3 px-2 py-1.5 text-sm">
              <label htmlFor={badgesId}>{RIBBON_OPTIONS_BADGES_LABEL}</label>
              <Switch
                id={badgesId}
                checked={badges}
                onCheckedChange={onBadgesChange}
                {...{ [BADGES]: '' }}
              />
            </div>
          </div>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
