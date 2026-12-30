/**
 * A Field block: a framed block in an Inspector field panel with a header line (icon, title, muted
 * secondary, chevron, summary at the right, then the caller's actions) and any content under it,
 * such as the Joined elements and Gridlines lists. Between a panel's groups it is a white block
 * whose lines, above, below and inside, are the field rows' own. `RowsBlock` is the field block for
 * a column table and renders through this one.
 *
 * Collapsible (default): the header is a button that opens and closes the block, remembered under
 * `stateId` (`useGroupOpen`); the actions sit after the button, so a click on them does not toggle.
 * Not collapsible: the header is a plain line and the body always shows.
 */
import { ChevronDown, ChevronRight } from 'lucide-react'
import {
  Children,
  type ClipboardEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
  type Ref,
} from 'react'
import { useGroupOpen } from './field-panel-group'
import { FieldPanelFooter } from './field-panel'
import { cn } from './lib/utils'

type DataProps = Readonly<Record<`data-${string}`, string | undefined>>

export interface FieldBlockProps {
  /** The block's accessible name (a `group`) and its header's title. */
  title: string
  /** `data-field-block` on the root, for tests and lookups. */
  blockId?: string | undefined
  /** The header's icon (12px). */
  icon?: ReactNode
  /** Small muted text after the title, such as the type a list comes from. Nothing when empty. */
  secondary?: ReactNode
  /** At the header's right end, such as a count. */
  summary?: ReactNode
  /** After the summary, outside the toggle: such as a ⋯ `RowMenu`. */
  actions?: ReactNode
  /** False: no chevron, the header is not a button, the body always shows. True when absent. */
  collapsible?: boolean | undefined
  /** The id the open state is remembered under (`useGroupOpen`); `block/<blockId ?? title>` when absent. */
  stateId?: string | undefined
  /** Open at first; true when absent. */
  defaultOpen?: boolean | undefined
  /** Opens the block for this mount while true, as a field group's `reveal`. */
  reveal?: boolean | undefined
  /** Ghost `xs` buttons in a footer strip under the body; no strip when there are none. */
  footer?: ReactNode
  /** Shown in place of `children` when given, such as an empty list's action rows or a muted line. */
  empty?: ReactNode
  children?: ReactNode

  /** `data-slot` of the root; `field-block` when absent. */
  slot?: string | undefined
  /** Extra `data-*` attributes on the root, on the secondary text and on the summary. */
  dataProps?: DataProps | undefined
  secondaryDataProps?: DataProps | undefined
  summaryDataProps?: DataProps | undefined
  /** The root, which takes focus (`tabIndex={-1}`) and key handlers (a `RowsBlock` clipboard layer). */
  rootRef?: Ref<HTMLDivElement> | undefined
  onKeyDown?: KeyboardEventHandler<HTMLDivElement> | undefined
  onPaste?: ClipboardEventHandler<HTMLDivElement> | undefined
  className?: string | undefined
}

const shown = (node: ReactNode) =>
  node !== undefined && node !== null && node !== false && node !== ''

/** The look of a muted line in a field block's body, such as an empty or pending list's. */
export function FieldBlockMessage({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return (
    <p
      data-field-block-message=""
      className={cn(
        'border-t px-3 py-[7px] text-xs text-muted-foreground dark:border-[#404754]/20',
        className,
      )}
    >
      {children}
    </p>
  )
}

export function FieldBlock(props: FieldBlockProps) {
  const {
    title,
    blockId,
    icon,
    secondary,
    summary,
    actions,
    collapsible = true,
    stateId,
    defaultOpen = true,
    reveal = false,
    footer,
    empty,
    children,
  } = props
  const [savedOpen, setOpen] = useGroupOpen(
    stateId ?? `block/${blockId ?? title}`,
    defaultOpen,
    reveal,
  )
  const open = !collapsible || savedOpen
  const headerContent = (
    <>
      {icon}
      <span className="truncate">{title}</span>
      {shown(secondary) && (
        <span
          {...props.secondaryDataProps}
          className="truncate text-[11px] font-normal text-muted-foreground"
        >
          {secondary}
        </span>
      )}
      {collapsible &&
        (open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />)}
      <span
        {...props.summaryDataProps}
        className="ms-auto shrink-0 truncate font-normal tabular-nums text-muted-foreground"
      >
        {summary}
      </span>
    </>
  )
  const headerClass =
    'flex h-[29px] min-w-0 flex-1 items-center gap-1.5 ps-3.5 text-left text-xs font-medium [&_svg]:size-3 [&_svg]:shrink-0 [&_svg]:text-primary-600'
  const hasActions = Children.toArray(actions).length > 0
  return (
    <div
      ref={props.rootRef}
      tabIndex={-1}
      {...props.dataProps}
      data-slot={props.slot ?? 'field-block'}
      data-field-block={blockId}
      role="group"
      aria-label={title}
      className={cn(
        // Over the line of the row or group before it, as a field group; a group after it drops its own.
        '-mt-px border-y bg-background outline-none dark:border-[#404754]/20 [&+[data-slot=field-group]]:mt-0 [&+[data-slot=field-group]]:border-t-0',
        // At the panel's edges: no line on that side (the panel's border is there), the panel's
        // padding covered and its rounded corners followed, as a field group's header does.
        'first:-mt-0.5 first:overflow-hidden first:rounded-t-[15px] first:border-t-0 first:pt-0.5',
        // Last: no row, group or note after it (the panel's resizer and badge come later).
        '[&:not(:has(~[data-slot]))]:-mb-0.5 [&:not(:has(~[data-slot]))]:overflow-hidden [&:not(:has(~[data-slot]))]:rounded-b-[15px] [&:not(:has(~[data-slot]))]:border-b-0 [&:not(:has(~[data-slot]))]:pb-0.5',
        props.className,
      )}
      onKeyDown={props.onKeyDown}
      onPaste={props.onPaste}
    >
      <div
        data-field-block-header=""
        className={cn(
          'flex items-center',
          collapsible && 'hover:bg-primary-200/40 dark:hover:bg-white/5',
        )}
      >
        {collapsible ? (
          <button
            type="button"
            aria-expanded={open}
            className={cn(
              headerClass,
              hasActions ? 'pe-1' : 'pe-3.5',
              'focus-visible:bg-primary-200/40 focus-visible:outline-none',
            )}
            onClick={() => setOpen(!open)}
          >
            {headerContent}
          </button>
        ) : (
          <div className={cn(headerClass, hasActions ? 'pe-1' : 'pe-3.5')}>{headerContent}</div>
        )}
        {hasActions && (
          <div data-field-block-actions="" className="flex shrink-0 items-center gap-0.5 pe-1">
            {actions}
          </div>
        )}
      </div>
      {open && (
        <>
          {shown(empty) ? empty : children}
          <FieldPanelFooter data-field-block-footer="">{footer}</FieldPanelFooter>
        </>
      )}
    </div>
  )
}
