/**
 * The Levels group of the PDF scene toolbar, right of Snap: ↓ [Level ▾] ↑ [Discipline ▾] [Aspect
 * ▾], then the `overlay` slot (`LG-5`'s Overlay ▾), then Stitch (a toggle, disabled with its
 * reason). Level and Discipline are searchable pickers (a popover with a command list, as
 * `type-select.tsx`) opening upward: Level lists only the levels, highest first, with their
 * elevations, a level with no view of this discipline greyed out with why; Discipline lists each
 * discipline's views at this level, found by sheet number too. Aspect stays a menu in the builder's
 * camera orientation style (`CameraOrientationDropdown`, `src/ui/editor-toolbars.tsx`). Disabled
 * with its reason on a page with no view at a level.
 *
 * Narrow windows (800 px and under, as the scene toolbar's own rule): the group folds into the
 * Level picker alone, which then lists the Discipline and Aspect groups too.
 *
 * Plain props: the app builds them (`level-wiring.ts`) from the drawing index.
 */
import { useNarrow } from '../../ui/lib/viewport'
import { ArrowDown, ArrowUp, ChevronDown, Columns2 } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from '../../ui/components/command'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { Spinner } from '../../ui/components/spinner'
import { IconButton } from '../../ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'

/** A level, a view or a choice of a menu. */
export interface PdfLevelsMenuItem {
  /** Stable within the menu (`data-levels-item`). */
  id: string
  label: string
  /** Right-aligned beside the label (a level's elevation). */
  detail?: string
  /** Muted after the label (a typical floor's sheet). */
  note?: string
  /** More words a search finds it by (a level's aliases, a view's sheet number). */
  keywords?: readonly string[]
  /** The one shown now (marked). */
  current?: boolean
  /** Listed but not chosen, with why ("No structural view"): shown in place of `detail`. */
  disabledReason?: string
  run(): void
}

export interface PdfLevelsMenuGroup {
  label: string
  items: PdfLevelsMenuItem[]
}

/** A menu button: the current value, and its menu's groups. */
export interface PdfLevelsMenu {
  label: string
  groups: PdfLevelsMenuGroup[]
}

/** ↓ or ↑. */
export interface PdfLevelsStep {
  /** "LEVEL 5"; the tooltip names it. */
  target: string | null
  /** Why there is no step (no level above with a view of this discipline). */
  disabledReason?: string
  run(): void
}

/** The Stitch toggle. */
export interface PdfStitchToggle {
  on: boolean
  /** Why it cannot be turned on; shown as its tooltip. Absent: it can. */
  disabledReason?: string
  /** What it does now, when that is more than joining the sheets. */
  tooltip?: string
  /** On and waiting (`stitchReadingState`): a spinner with this in place of its name. */
  reading?: string
  onToggle(): void
}

export interface PdfLevelsGroupProps {
  /** Why the group is off (no view at a level on this page); absent: on. */
  disabledReason?: string
  level: PdfLevelsMenu | null
  discipline: PdfLevelsMenu | null
  /** Shown when this discipline has more than one aspect at the level. */
  aspect: PdfLevelsMenu | null
  down: PdfLevelsStep | null
  up: PdfLevelsStep | null
  /**
   * The slot after Aspect: `LG-5`'s Overlay ▾ menu, drawn in the group at every width (it does not
   * fold into the Level picker). Absent: nothing.
   */
  overlay?: ReactNode
  /** After the overlay slot, at every width as it is. Absent: nothing. */
  stitch?: PdfStitchToggle | null
  /**
   * Before the group, its own group: `SR-5`'s Rev toggle (`revision-overlay-button.tsx`). Absent:
   * nothing.
   */
  before?: ReactNode
}

/**
 * The searchable list of a picker: groups with headings, the current item checked, disabled items
 * showing why.
 */
export function LevelsPickerList({
  name,
  groups,
  placeholder,
  onChosen,
}: {
  /** Prefixes the items' values (`data-levels-item` keeps the bare id). */
  name: string
  groups: readonly PdfLevelsMenuGroup[]
  placeholder: string
  /** After an item ran. */
  onChosen(): void
}) {
  const current = groups.flatMap((group) => group.items).find((item) => item.current)
  return (
    <Command defaultValue={current ? `${name}:${current.id}` : undefined}>
      <CommandInput aria-label={placeholder} placeholder={`${placeholder}…`} />
      <CommandList>
        <CommandEmpty>Nothing found</CommandEmpty>
        {groups.map((group, index) => (
          <CommandGroup
            key={`${index}:${group.label}`}
            heading={group.label}
            data-levels-group={group.label}
          >
            {group.items.map((item) => (
              <CommandDetailItem
                key={item.id}
                value={`${name}:${item.id}`}
                keywords={[
                  item.label,
                  group.label,
                  ...(item.note ? [item.note] : []),
                  ...(item.keywords ?? []),
                ]}
                data-levels-item={item.id}
                aria-current={item.current || undefined}
                disabled={!!item.disabledReason}
                title={item.label}
                secondary={item.note}
                trailing={
                  item.disabledReason || item.detail ? (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {item.disabledReason ?? item.detail}
                    </span>
                  ) : undefined
                }
                selected={!!item.current}
                selectionMode="check"
                onSelect={() => {
                  item.run()
                  onChosen()
                }}
              />
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  )
}

/** A searchable picker of the group (Level, Discipline). */
function LevelsPicker({
  name,
  menu,
  placeholder,
  folded,
  className,
}: {
  name: string
  menu: PdfLevelsMenu
  placeholder: string
  /** Groups listed in this picker only in narrow windows (the folded Discipline and Aspect). */
  folded?: readonly PdfLevelsMenuGroup[]
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const narrow = useNarrow()
  // A choice leaves the focus off the button, so the canvas keys work next (as the camera menu).
  const chosen = useRef(false)
  const groups = narrow && folded?.length ? [...menu.groups, ...folded] : menu.groups
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton
          variant="ghost"
          size="xs"
          className={className}
          role="combobox"
          aria-expanded={open}
          label={`${name}: ${menu.label}`}
          tooltip={`Choose the ${name.toLowerCase()}`}
          data-levels-menu={name.toLowerCase()}
        >
          {menu.label} <ChevronDown size={12} />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        className="w-80 p-0"
        onCloseAutoFocus={(event) => {
          if (chosen.current) event.preventDefault()
          chosen.current = false
        }}
      >
        <LevelsPickerList
          name={name}
          groups={groups}
          placeholder={placeholder}
          onChosen={() => {
            chosen.current = true
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** The Aspect menu: a few choices, no search. */
function AspectMenu({ menu, className }: { menu: PdfLevelsMenu; className?: string }) {
  const chosen = useRef(false)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          variant="ghost"
          size="xs"
          className={className}
          label={`Aspect: ${menu.label}`}
          tooltip="Choose the aspect"
          data-levels-menu="aspect"
        >
          {menu.label} <ChevronDown size={12} />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        className="max-h-[70vh] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          if (chosen.current) event.preventDefault()
          chosen.current = false
        }}
      >
        {menu.groups.map((group, index) => (
          <div key={`aspect:${group.label}`} data-levels-group={group.label}>
            {index > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
            {group.items.map((item) => (
              <DropdownMenuItem
                key={item.id}
                data-levels-item={item.id}
                aria-current={item.current || undefined}
                className={item.current ? 'font-semibold' : undefined}
                onSelect={() => {
                  chosen.current = true
                  item.run()
                }}
              >
                {item.label}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function StepButton({ step, direction }: { step: PdfLevelsStep | null; direction: 'down' | 'up' }) {
  const Icon = direction === 'down' ? ArrowDown : ArrowUp
  const reason = step ? step.disabledReason : 'No level to step to'
  return (
    <IconButton
      variant="ghost"
      size="icon-xs"
      className="max-[800px]:hidden"
      wrap={!!reason}
      label={direction === 'down' ? 'Level below' : 'Level above'}
      tooltip={
        step?.target
          ? `${direction === 'down' ? 'Next below' : 'Next above'}: ${step.target}`
          : undefined
      }
      shortcut={direction === 'down' ? '⌥ ↓' : '⌥ ↑'}
      aria-keyshortcuts={direction === 'down' ? 'Alt+ArrowDown' : 'Alt+ArrowUp'}
      disabledReason={reason}
      data-levels-step={direction}
      onClick={() => step?.run()}
    >
      <Icon />
    </IconButton>
  )
}

/** The Stitch toggle; on, it can always be turned off. */
function StitchButton({ stitch }: { stitch: PdfStitchToggle }) {
  const reason = stitch.on ? undefined : stitch.disabledReason
  return (
    <IconButton
      variant={stitch.on ? 'secondary' : 'ghost'}
      size="xs"
      wrap={!!reason}
      label="Stitch"
      tooltip={stitch.tooltip ?? 'Join the sheets this plan continues on'}
      aria-pressed={stitch.on}
      disabledReason={reason}
      aria-busy={stitch.reading ? true : undefined}
      data-stitch-toggle={stitch.on ? 'on' : 'off'}
      data-stitch-reading={stitch.reading}
      onClick={stitch.onToggle}
    >
      {stitch.reading ? <Spinner className="size-3" /> : <Columns2 size={12} />}{' '}
      {stitch.reading ?? 'Stitch'}
    </IconButton>
  )
}

/** The Levels group (see the file comment). */
export function PdfLevelsGroup(props: PdfLevelsGroupProps) {
  const { disabledReason, level, discipline, aspect, down, up, overlay, stitch, before } = props
  const folded = [...(discipline ? discipline.groups : []), ...(aspect ? aspect.groups : [])]
  return (
    <>
      {before}
      <div className="toolbar-group" role="group" aria-label="Levels" data-toolbar-group="levels">
        {disabledReason || !level ? (
          <IconButton
            variant="ghost"
            size="xs"
            wrap
            label="Level"
            disabledReason={disabledReason ?? 'No level here'}
            data-levels-menu="level"
          >
            Level <ChevronDown size={12} />
          </IconButton>
        ) : (
          <>
            <StepButton step={down} direction="down" />
            <LevelsPicker name="Level" menu={level} placeholder="Search levels" folded={folded} />
            <StepButton step={up} direction="up" />
            {discipline && (
              <LevelsPicker
                name="Discipline"
                menu={discipline}
                placeholder="Search sheets and views"
                className="max-[800px]:hidden"
              />
            )}
            {aspect && <AspectMenu menu={aspect} className="max-[800px]:hidden" />}
          </>
        )}
        {overlay}
        {stitch && <StitchButton stitch={stitch} />}
      </div>
    </>
  )
}
