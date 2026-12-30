/**
 * A row-list menu opened at a point (the paste menus of the builder and of the PDF app): a popover
 * on the Insert command's components with a list of rows, the first enabled one highlighted so the
 * opening key then Enter runs it; a disabled row shows its reason in the warning icon. A row may
 * open a sub-list: with checkboxes (a click or Space ticks a row, Enter or the footer button runs
 * the ticked rows, the highlighted one while none is ticked) or of single choices (a click or Enter
 * runs the row, and an entry of a single-choice list may open a sub-list of its own). Escape closes
 * without running anything. Rows and entries may carry a muted detail; a row of another `group`
 * than the one before starts after a separator (the PDF paste menu's level rows).
 */
import { Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Popover } from 'radix-ui'
import { type TileWindow, TileWindowContext } from '../app-windows/tile-window-context'
import { withPortalContainer } from './components/portal-container'
import { Button } from './components/button'
import {
  Command,
  CommandBreadcrumb,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
  CommandNavigableItem,
  CommandNavigation,
  CommandSeparator,
  useCommandNavigation,
} from './components/command'
import { menuContentStyles } from './components/menu-styles'
import { DisabledReasonIcon } from './disabled-reason-icon'
import { autoFocusOnOpen, keepKeyboardClosedOnOpen } from './lib/coarse-pointer'
import { cn } from './lib/utils'

/** Portalled into the app slot's container (`./components/portal-container.tsx`). */
const PopoverPortal = withPortalContainer(Popover.Portal)

/** One entry of a sub-list. */
export interface RowListChoice {
  id: string
  name: string
  enabled: boolean
  /** Why the entry is disabled (the warning icon's text). */
  reason?: string
  /** Muted text after the name ("Covering"). */
  detail?: string
  /** A sub-list the entry opens instead of running (single-choice lists, while it is enabled). */
  branch?: RowListBranch
}

/** The sub-list a row or an entry opens. */
export interface RowListBranch {
  /** The sub-list's heading and breadcrumb entry ("Selected levels"). */
  label: string
  /** Singular and plural of what it lists ("level", "levels"): search text and the button. */
  noun: readonly [string, string]
  choices: readonly RowListChoice[]
  /** `checkbox`: several ticked, run together; `single`: one runs at once. */
  mode: 'checkbox' | 'single'
  /** The footer button's text for `count` ticked entries (checkbox mode); default "Run". */
  buttonLabel?: (count: number) => string
  /** The footer's hint (checkbox mode). */
  hint?: string
}

export interface RowListRow {
  id: string
  label: string
  enabled: boolean
  /** Why the row is disabled; absent on an enabled row. */
  reason?: string
  /** A sub-list the row opens instead of running (only while it is enabled). */
  branch?: RowListBranch
  /** Muted text after the label, e.g. the row's target. */
  detail?: string
  /** Rows of another group than the row before them start after a separator. */
  group?: string
}

/** What was chosen: a row, or the row or entry whose sub-list it is with the entries run. */
export type RowListChoiceMade = { id: string } | { id: string; ids: string[] }

/**
 * Where the menu opens: client coordinates of the window of `document` (a popped-out tile's, tile
 * windows plan; absent: the window the menu renders in), and the row whose sub-list it opens on.
 */
export interface RowListAnchor {
  x: number
  y: number
  branch?: string
  document?: Document
}

/** The window the menu opens in for an anchor in `doc`; `inherited` when none is given. */
export function rowListWindow(
  doc: Document | undefined,
  inherited: TileWindow | null,
): TileWindow | null {
  const win = doc?.defaultView
  if (!doc || !win || doc === inherited?.document) return inherited
  return { window: win, document: doc }
}

/**
 * The entries Enter runs in a checkbox sub-list: the ticked ones in list order, or the highlighted
 * entry alone while nothing is ticked. Disabled entries never count.
 */
export function rowListChoiceIds(
  choices: readonly RowListChoice[],
  checked: readonly string[],
  highlighted: string | undefined,
): string[] {
  const enabled = choices.filter((choice) => choice.enabled)
  const ticked = enabled.filter((choice) => checked.includes(choice.id))
  const picked = ticked.length ? ticked : enabled.filter((choice) => choice.id === highlighted)
  return picked.map((choice) => choice.id)
}

/** `id` ticked or unticked in `checked`. */
export const toggleRowListChoice = (checked: readonly string[], id: string): string[] =>
  checked.includes(id) ? checked.filter((entry) => entry !== id) : [...checked, id]

/** The command value of a sub-list entry (ids are used as they are saved). */
export const rowListChoiceValue = (id: string) => `choice-${id}`

/** The sub-list `path` leads to: a row's id, then an entry's id per nested sub-list. */
export function rowListBranchAt(
  rows: readonly RowListRow[],
  path: readonly string[],
): RowListBranch | undefined {
  const [first, ...rest] = path
  const opened = rows.find((row) => row.id === first)?.branch
  return rest.reduce(
    (branch, id) => branch?.choices.find((choice) => choice.id === id)?.branch,
    opened,
  )
}

/**
 * The value highlighted when the menu or the sub-list at `path` opens: the first enabled row or
 * entry ('' for none).
 */
export function firstRowListValue(rows: readonly RowListRow[], path: readonly string[]): string {
  if (!path.length) return rows.find((row) => row.enabled)?.id ?? ''
  const choices = rowListBranchAt(rows, path)?.choices ?? []
  const choice = choices.find((entry) => entry.enabled)
  return choice ? rowListChoiceValue(choice.id) : ''
}

export interface RowListMenuProps {
  /** Null: closed. */
  at: RowListAnchor | null
  rows: readonly RowListRow[]
  onChoose: (choice: RowListChoiceMade) => void
  onClose: () => void
  /** The popover's name, the root heading and the breadcrumb's root ("Paste"). */
  title: string
  /** The root search field's placeholder and name. */
  placeholder: string
  searchLabel: string
  className?: string
  /**
   * A key that runs the highlighted row or entry, as Enter does (⇧⌘V pressed again in the PDF
   * app's Paste Special); absent: none.
   */
  repeatKey?: (event: {
    key: string
    metaKey: boolean
    ctrlKey: boolean
    shiftKey: boolean
  }) => boolean
}

export function RowListMenu({
  at,
  rows,
  onChoose,
  onClose,
  title,
  placeholder,
  searchLabel,
  className,
  repeatKey,
}: RowListMenuProps) {
  // The content stays as it was while the popover closes.
  const shown = useRef(at)
  if (at) shown.current = at
  const point = shown.current
  const anchor = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () =>
          DOMRect.fromRect({ x: point?.x ?? 0, y: point?.y ?? 0, width: 0, height: 0 }),
      },
    }),
    [point?.x, point?.y],
  )
  const initialRow = point?.branch ? rows.find((row) => row.id === point.branch) : undefined
  const inherited = useContext(TileWindowContext)
  const opensIn = useMemo(
    () => rowListWindow(point?.document, inherited),
    [point?.document, inherited],
  )
  return (
    <TileWindowContext value={opensIn}>
      <Popover.Root open={!!at} onOpenChange={(open) => !open && onClose()}>
        <Popover.Anchor virtualRef={anchor} />
        <PopoverPortal>
          <Popover.Content
            aria-label={title}
            side="bottom"
            align="start"
            sideOffset={4}
            collisionPadding={8}
            className={cn(...menuContentStyles, className, 'w-[min(300px,calc(100vw-32px))] p-0')}
            onOpenAutoFocus={keepKeyboardClosedOnOpen}
            // The app puts the focus back on the canvas (there is no trigger to return to).
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <CommandNavigation
              initial={
                initialRow?.branch
                  ? [{ id: initialRow.id, label: initialRow.branch.label }]
                  : undefined
              }
            >
              <RowListContent
                rows={rows}
                onChoose={onChoose}
                title={title}
                placeholder={placeholder}
                searchLabel={searchLabel}
                repeatKey={repeatKey}
              />
            </CommandNavigation>
          </Popover.Content>
        </PopoverPortal>
      </Popover.Root>
    </TileWindowContext>
  )
}

function RowListContent({
  rows,
  onChoose,
  title,
  placeholder,
  searchLabel,
  repeatKey,
}: Pick<
  RowListMenuProps,
  'rows' | 'onChoose' | 'title' | 'placeholder' | 'searchLabel' | 'repeatKey'
>) {
  const { stack, push, pop } = useCommandNavigation()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState('')
  const [checked, setChecked] = useState<string[]>([])
  const root = useRef<HTMLDivElement>(null)
  const branch = rowListBranchAt(
    rows,
    stack.map((item) => item.id),
  )
  const current = branch ? stack.at(-1)?.id : undefined
  const choices = branch?.choices ?? []
  useEffect(() => {
    setQuery('')
    // The first row that can be chosen ("Place at cursor" whenever it is enabled).
    setSelected(firstRowListValue(rows, current ? stack.map((item) => item.id) : []))
    setChecked([])
    root.current?.querySelector('[data-slot="scroll-area-viewport"]')?.scrollTo({ top: 0 })
    // On touch the search field waits for a tap, so the keyboard does not cover the rows.
    if (autoFocusOnOpen()) root.current?.querySelector('input')?.focus({ preventScroll: true })
  }, [current])
  const open = (row: RowListRow) => {
    if (!row.enabled) return
    if (row.branch) push({ id: row.id, label: row.branch.label })
    else onChoose({ id: row.id })
  }
  const highlightedChoice = choices.find((choice) => rowListChoiceValue(choice.id) === selected)
  const highlighted = highlightedChoice?.id
  const checkbox = branch?.mode === 'checkbox'
  const targets = current ? rowListChoiceIds(choices, checkbox ? checked : [], highlighted) : []
  const ticked = current && checkbox ? rowListChoiceIds(choices, checked, undefined) : []
  const run = (ids: string[]) => {
    if (current && ids.length) onChoose({ id: current, ids })
  }
  const pick = (choice: RowListChoice) => {
    if (!choice.enabled) return
    if (choice.branch) push({ id: choice.id, label: choice.branch.label })
    else run([choice.id])
  }
  const runHighlighted = () => {
    if (highlightedChoice?.branch && !checkbox) pick(highlightedChoice)
    else if (current) run(targets)
    else {
      const row = rows.find((candidate) => candidate.id === selected)
      if (row) open(row)
    }
  }
  const noun = branch?.noun[1] ?? ''
  return (
    <Command
      value={selected}
      onValueChange={setSelected}
      onKeyDown={(event) => {
        if (repeatKey?.(event)) {
          event.preventDefault()
          event.stopPropagation()
          runHighlighted()
          return
        }
        if (current && !event.nativeEvent.isComposing) {
          // Enter runs; in a checkbox list a click or Space ticks (Space only with no search text).
          if (event.key === 'Enter') {
            event.preventDefault()
            runHighlighted()
          }
          if (checkbox && event.key === ' ' && !query && highlighted) {
            event.preventDefault()
            setChecked((now) => toggleRowListChoice(now, highlighted))
          }
        }
        if (event.key === 'ArrowRight' && !query) {
          const row = current ? undefined : rows.find((candidate) => candidate.id === selected)
          if (row?.enabled && row.branch) {
            event.preventDefault()
            open(row)
          }
          if (highlightedChoice?.enabled && highlightedChoice.branch && !checkbox) {
            event.preventDefault()
            pick(highlightedChoice)
          }
        }
        if (event.key === 'ArrowLeft' && !query && stack.length) {
          event.preventDefault()
          pop()
        }
        if (event.key !== 'Escape') event.stopPropagation()
      }}
    >
      <div ref={root}>
        {!query && <CommandBreadcrumb rootLabel={title} />}
        <CommandInput
          autoFocus={autoFocusOnOpen()}
          aria-label={current ? `Search ${noun}` : searchLabel}
          placeholder={current ? `Search ${noun}…` : placeholder}
          value={query}
          onValueChange={setQuery}
        />
        {/* A click on a row leaves the focus in the search field, which owns the menu's keys. */}
        <div onMouseDown={(event) => event.preventDefault()}>
          <CommandList key={current ?? 'root'}>
            <CommandEmpty>{current ? `No matching ${noun}.` : 'No matching options.'}</CommandEmpty>
            {branch ? (
              <CommandGroup heading={branch.label}>
                {choices.map((choice) =>
                  checkbox ? (
                    <CommandDetailItem
                      key={choice.id}
                      value={rowListChoiceValue(choice.id)}
                      keywords={[choice.name]}
                      title={choice.name}
                      disabled={!choice.enabled}
                      selected={checked.includes(choice.id)}
                      selectionMode="checkbox"
                      aria-checked={checked.includes(choice.id)}
                      trailing={<DisabledReasonIcon reason={choice.reason} />}
                      onSelect={() => setChecked((now) => toggleRowListChoice(now, choice.id))}
                    />
                  ) : (
                    <CommandNavigableItem
                      key={choice.id}
                      value={rowListChoiceValue(choice.id)}
                      keywords={[choice.name, ...(choice.detail ? [choice.detail] : [])]}
                      hasChildren={!!choice.branch && choice.enabled}
                      disabled={!choice.enabled}
                      onSelect={() => pick(choice)}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="min-w-0">{choice.name}</span>
                        <RowDetail text={choice.detail} />
                        <DisabledReasonIcon reason={choice.reason} />
                      </span>
                    </CommandNavigableItem>
                  ),
                )}
              </CommandGroup>
            ) : (
              <CommandGroup heading={title}>
                {rows.map((row, index) => (
                  <Fragment key={row.id}>
                    {index > 0 && !query && row.group !== rows[index - 1].group && (
                      <CommandSeparator className="my-1" />
                    )}
                    <CommandNavigableItem
                      value={row.id}
                      keywords={[row.label, ...(row.detail ? [row.detail] : [])]}
                      hasChildren={!!row.branch && row.enabled}
                      disabled={!row.enabled}
                      onSelect={() => open(row)}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="min-w-0">{row.label}</span>
                        <RowDetail text={row.detail} />
                        <DisabledReasonIcon reason={row.reason} />
                      </span>
                    </CommandNavigableItem>
                  </Fragment>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </div>
        {branch && checkbox && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/50 px-2 py-1.5 dark:border-[#323842]/80">
            <span className="text-xs text-muted-foreground">
              {branch.hint ?? 'Space selects, Enter runs'}
            </span>
            <Button size="xs" disabled={!ticked.length} onClick={() => run(ticked)}>
              {branch.buttonLabel?.(ticked.length) ?? 'Run'}
            </Button>
          </div>
        )}
      </div>
    </Command>
  )
}

/** A row's or entry's muted detail, right of the label. */
function RowDetail({ text }: { text?: string }) {
  return text ? (
    <span className="ml-auto min-w-0 shrink truncate text-xs text-muted-foreground tabular-nums">
      {text}
    </span>
  ) : null
}
