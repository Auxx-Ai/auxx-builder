/**
 * The sidebar header's find row: the borderless search field, the `3 of 5 ▲▼` counter while there
 * are hits, Match case and Whole word as toggles and the search options menu. The PDF app's left
 * panel and the estimate's sidebar both draw it; the app keeps its search mode
 * (`src/shell/search-mode.ts`) and passes its counter and options in. Customize sections follows in
 * the row, the app's.
 *
 * Keys in the field: Enter and ⇧Enter step through the hits, ↓ goes to the first result, Esc ends
 * search mode. In the results (`useSidebarResultsKeys`): ↑ and ↓ step through them, ↑ on the first
 * goes back to the field; a row clicked or taken with Enter leaves the focus in the field.
 */
import { CaseSensitive, ChevronDown, ChevronUp, SlidersHorizontal, WholeWord } from 'lucide-react'
import {
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useCallback,
  useRef,
} from 'react'
import { type FindCount, findCountText } from '../find-stepping'
import { cn } from '../lib/utils'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from './dropdown-menu'
import { IconButton } from './icon-button'
import {
  SIDEBAR_FIELD_BUTTON_CLASS as FIELD_BUTTON_CLASS,
  SIDEBAR_FIELD_TOGGLE_ON_CLASS as FIELD_TOGGLE_ON_CLASS,
  SidebarSearchField,
} from './sidebar-search-field'
import './sidebar-find-field.css'

/** Find in the field: Enter and ⇧Enter step, Esc ends search mode. */
export interface SidebarFind {
  step(step: 1 | -1): void
  end(): void
}

/** The rows of the results the field's ↓ and the results' ↑ ↓ visit (`data-search-result`). */
export const SIDEBAR_SEARCH_RESULT_ATTRIBUTE = 'data-search-result'

/** The focusable buttons of the results under `root`, in order (one per result row). */
export function sidebarResultButtons(root: ParentNode | null | undefined): HTMLElement[] {
  return [...(root?.querySelectorAll(`[${SIDEBAR_SEARCH_RESULT_ATTRIBUTE}]`) ?? [])].flatMap(
    (row) => {
      const button = row.querySelector<HTMLElement>('button')
      return button ? [button] : []
    },
  )
}

const plain = (event: KeyboardEvent) =>
  !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey

/**
 * The keys and the mouse of the search results (FN31): ↑ and ↓ step through them, ↑ on the first
 * goes back to the field; Enter on a row (its button takes it as a click first) and a click leave
 * the focus in the field (`find` on and a query held), so Enter goes on to the next hit.
 */
export function useSidebarResultsKeys({
  field,
  active,
  win,
}: {
  field: RefObject<HTMLInputElement | null>
  /** Find is on and the field holds a query: a click on a row keeps the focus in the field. */
  active: boolean
  /** The window the panel is in (a tile window's). */
  win: Window
}) {
  const results = useRef<HTMLDivElement | null>(null)
  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      const row = (event.target as Element).closest?.(`[${SIDEBAR_SEARCH_RESULT_ATTRIBUTE}]`)
      if (!row || !plain(event)) return
      if (event.key === 'Enter') {
        win.requestAnimationFrame(() => field.current?.focus())
        return
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      const buttons = sidebarResultButtons(results.current)
      const at = buttons.findIndex((button) => row.contains(button))
      const next = at + (event.key === 'ArrowDown' ? 1 : -1)
      if (next < 0) field.current?.focus()
      else buttons[Math.min(next, buttons.length - 1)]?.focus()
    },
    [field, win],
  )
  const onMouseDown = useCallback(
    (event: MouseEvent) => {
      if (!active || event.button !== 0) return
      if (!(event.target as Element).closest?.(`[${SIDEBAR_SEARCH_RESULT_ATTRIBUTE}]`)) return
      // The row does not take the focus: the field keeps it (or gets it) for the next Enter.
      event.preventDefault()
      field.current?.focus()
    },
    [active, field],
  )
  return { results, onKeyDown, onMouseDown }
}

export interface SidebarFindFieldProps
  extends Omit<ComponentProps<typeof SidebarSearchField>, 'value' | 'onChange' | 'ref'> {
  fieldRef: Ref<HTMLInputElement>
  query: string
  onQueryChange(query: string): void
  /** Find in the field; absent: a plain filter field (a board's search). */
  find?: SidebarFind
  /** The results' buttons, for ↓ from the field. */
  resultButtons?(): HTMLElement[]
}

/**
 * The search field of the find row: Enter and ⇧Enter step (`find`), ↓ goes to the first result,
 * Esc ends search mode. The app's own keys (`onKeyDown`) come first; one it handles
 * (`preventDefault`) is not stepped on.
 */
export function SidebarFindField({
  fieldRef,
  query,
  onQueryChange,
  find,
  resultButtons,
  onKeyDown,
  ...props
}: SidebarFindFieldProps) {
  return (
    <SidebarSearchField
      ref={fieldRef}
      value={query}
      onChange={(event) => onQueryChange(event.target.value)}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (event.defaultPrevented || !find || event.nativeEvent.isComposing) return
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
          event.preventDefault()
          find.step(event.shiftKey ? -1 : 1)
        } else if (event.key === 'ArrowDown' && plain(event) && query.trim()) {
          const first = resultButtons?.()[0]
          if (!first) return
          event.preventDefault()
          first.focus()
        } else if (event.key === 'Escape' && query) {
          event.preventDefault()
          event.stopPropagation()
          find.end()
        }
      }}
      {...props}
    />
  )
}

/**
 * The counter at the right end of the search field (FN14): `3 of 47` (`47+` while the text is
 * read) with ▲ ▼, so stepping works with the results scrolled away or collapsed.
 */
export function SidebarFindCounter({
  count,
  step,
}: {
  count: FindCount | null
  step(step: 1 | -1): void
}) {
  const none = !count || count.total === 0
  return (
    <div
      className="flex items-center"
      data-sidebar-find-counter={count ? findCountText(count) : ''}
    >
      {count && (
        <span className="pr-0.5 text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
          {findCountText(count)}
        </span>
      )}
      <IconButton
        variant="ghost"
        size="icon-xs"
        className={FIELD_BUTTON_CLASS}
        label="Find previous"
        tooltip="Find previous (⇧Enter, ⇧F3)"
        disabled={none}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => step(-1)}
      >
        <ChevronUp />
      </IconButton>
      <IconButton
        variant="ghost"
        size="icon-xs"
        className={FIELD_BUTTON_CLASS}
        label="Find next"
        tooltip="Find next (Enter, F3)"
        disabled={none}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => step(1)}
      >
        <ChevronDown />
      </IconButton>
    </div>
  )
}

/** Keeps a menu open on a checkbox row. */
export const keepMenuOpen = (event: Event) => event.preventDefault()

/** The options the toggles switch. */
export interface SidebarCaseOptions {
  matchCase: boolean
  wholeWord: boolean
}

/**
 * The search field's options at its right end: Match case and Whole word as toggles, and the
 * options menu, with both again (`caseInMenu`) and the app's own entries (`menu`). The toggles and
 * the menu leave the focus in the field.
 */
export function SidebarSearchToggles({
  options,
  onOptionsChange,
  disabled,
  field,
  menu,
  caseInMenu = true,
  menuPressed = false,
}: {
  options: SidebarCaseOptions
  onOptionsChange(change: Partial<SidebarCaseOptions>): void
  disabled: boolean
  field: { readonly current: HTMLInputElement | null }
  /** The app's entries of the options menu, after Match case and Whole word. */
  menu?: ReactNode
  /** Match case and Whole word in the menu too (the PDF's); default on. */
  caseInMenu?: boolean
  /** The menu button shows pressed: an option only the menu shows is on. */
  menuPressed?: boolean
}) {
  const toggle = (key: keyof SidebarCaseOptions, label: string, icon: ReactNode): ReactNode => (
    <IconButton
      variant="ghost"
      size="icon-xs"
      className={cn(FIELD_BUTTON_CLASS, options[key] && FIELD_TOGGLE_ON_CLASS)}
      label={label}
      aria-pressed={options[key]}
      data-sidebar-search-option={key}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onOptionsChange({ [key]: !options[key] })}
    >
      {icon}
    </IconButton>
  )
  return (
    <>
      {toggle('matchCase', 'Match case', <CaseSensitive />)}
      {toggle('wholeWord', 'Whole word', <WholeWord />)}
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <IconButton
            variant="ghost"
            size="icon-xs"
            className={cn(FIELD_BUTTON_CLASS, menuPressed && FIELD_TOGGLE_ON_CLASS)}
            label="Search field options"
            data-sidebar-search-options=""
            onMouseDown={(event) => event.preventDefault()}
          >
            <SlidersHorizontal />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            field.current?.focus()
          }}
        >
          {caseInMenu && (
            <>
              <DropdownMenuCheckboxItem
                checked={options.matchCase}
                onSelect={keepMenuOpen}
                onCheckedChange={(on) => onOptionsChange({ matchCase: on === true })}
              >
                Match case
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={options.wholeWord}
                onSelect={keepMenuOpen}
                onCheckedChange={(on) => onOptionsChange({ wholeWord: on === true })}
              >
                Whole word
              </DropdownMenuCheckboxItem>
            </>
          )}
          {menu}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
