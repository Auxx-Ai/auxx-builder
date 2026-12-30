/**
 * The Estimator's lists on the house `TreeRow` (Estimator UI consistency): a labelled list
 * (`role="list"` around a `TreeRowList`, one `listitem` per row), a read-only label/value row, a
 * row action button and the empty state of a sidebar list. Here, not in the Estimator, since the
 * guide editor's parts (`guide-editor/`) are shared with the project's view of a guide.
 */
import type { ReactNode } from 'react'
import { cn } from './lib/utils'
import { EmptySection } from './components/section'
import { TreeRow, TreeRowButton, type TreeRowLineProps } from './components/tree-row'
import { TreeRowList } from './components/tree-row-list'

/** A `TreeRowList` named `label` for assistive technology (and for the specs: role `list`). */
export function TreeList<T>({
  label,
  items,
  getKey,
  renderRow,
  className,
  testId,
}: {
  label: string
  items: readonly T[]
  getKey: (item: T, index: number) => string
  renderRow: (item: T, index: number) => ReactNode
  className?: string
  testId?: string
}) {
  return (
    <div role="list" aria-label={label} className={className} data-testid={testId}>
      <TreeRowList
        items={[...items]}
        getKey={getKey}
        renderRow={(item, index) => <div role="listitem">{renderRow(item, index)}</div>}
      />
    </div>
  )
}

/**
 * A read-only label/value row: a compact `TreeRow` whose title is the label and the value at its
 * end (no button: nothing to click).
 */
export function ValueRow({
  label,
  value,
  depth,
  icon,
  strong,
  muted,
  valueClassName,
  valueTestId,
  rowProps,
  title,
}: {
  label: ReactNode
  value?: ReactNode
  depth?: number
  icon?: ReactNode
  strong?: boolean
  /** A row left out (struck through and muted). */
  muted?: boolean
  valueClassName?: string
  valueTestId?: string
  rowProps?: TreeRowLineProps
  /** The tooltip of the label (a long text cut off). */
  title?: string
}) {
  return (
    <TreeRow
      compact
      depth={depth}
      icon={icon}
      connector={false}
      rowProps={rowProps}
      rowClassName={cn(strong && 'font-medium', muted && 'text-muted-foreground line-through')}
      titleContent={
        <div className="flex min-w-0 items-center gap-2 py-1">
          <span className="min-w-0 flex-1 truncate" title={title}>
            {label}
          </span>
          {value !== undefined && (
            <span className={cn('shrink-0 tabular-nums', valueClassName)} data-testid={valueTestId}>
              {value}
            </span>
          )}
        </div>
      }
    />
  )
}

/**
 * An icon button in a `TreeRow`'s `actions` (revealed on row hover or focus, always shown on
 * touch; `persistent` always shown), its label the accessible name and the tooltip.
 */
export function RowAction({
  label,
  onClick,
  disabled,
  persistent,
  destructive,
  children,
}: {
  label: string
  onClick(): void
  disabled?: boolean
  persistent?: boolean
  destructive?: boolean
  children: ReactNode
}) {
  return (
    <TreeRowButton
      aria-label={label}
      tooltipText={label}
      disabled={disabled}
      persistent={persistent}
      variant={destructive ? 'destructive' : 'default'}
      onClick={onClick}
    >
      {children}
    </TreeRowButton>
  )
}

/** A record's code (muted, cut to a column) before its name, in a row's title. */
export function CodeTitle({ code, name }: { code: string; name: string }) {
  return (
    <>
      <span className="inline-block w-16 truncate align-bottom tabular-nums text-muted-foreground">
        {code}
      </span>{' '}
      {name}
    </>
  )
}

/** The empty state of a list in a sidebar section or a card: one `EmptySection` line. */
export function ListEmpty({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <EmptySection
      orientation="horizontal"
      title={children}
      className={cn('mx-2 my-1 min-h-8', className)}
    />
  )
}
