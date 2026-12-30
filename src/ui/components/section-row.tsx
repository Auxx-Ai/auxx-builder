import type { ReactNode, RefObject } from 'react'
import { EXPAND_HEADER_ATTRIBUTE, type ExpandScopeProps, useExpandScope } from '../lib/expand/scope'
import { RowMenu } from '../row-menu'
import {
  SplitSection,
  type SplitSectionAttributes,
  splitOrderItemProps,
  useSplitSectionOrder,
  useSplitSections,
} from './split-sections'
import { TreeRow } from './tree-row'

/** A section header's checkbox over all its rows: all, some (indeterminate) or none selected. */
export interface SectionSelection {
  selected: boolean | 'indeterminate'
  /** Several rows of the section are selected: the checkbox shows without a hover. */
  selecting: boolean
  label: string
  onChange: (checked: boolean) => void
}

/** The state of a section's checkbox for `keys`, its rows, and the selected ones. */
export function sectionChecked(
  keys: readonly string[],
  selected: ReadonlySet<string>,
): boolean | 'indeterminate' {
  const count = keys.filter((key) => selected.has(key)).length
  return count === 0 ? false : count === keys.length ? true : 'indeterminate'
}

const SECTION_HEADER_LINE = { [EXPAND_HEADER_ATTRIBUTE]: '' }

/**
 * A sidebar section's heading: a compact, expandable tree row with an icon, a count, a ⋯ menu and
 * an optional checkbox over its rows. Inside a docked sidebar's `SplitSections` (sidebar split
 * sections plan; the builder's since `BS-2`) the same row heads a section whose rows scroll on
 * their own; elsewhere (a narrow window's overlay) the rows follow the header in the one scroll.
 * Shared by the PDF sidebar, the builder's and the Estimator's. The header reads, as in AuxxAI,
 * [icon] [label] [count] [chevron] … [⋯ menu] [actions] [trailing]: the hover-only ⋯ comes before
 * the permanent buttons, so those keep to the edge; `actions` are the section's one or two main
 * icon buttons (New, Edit), its other options sit in the ⋯ `menu`.
 *
 * Every section is a one-level target of the expand and collapse keys through `open` and
 * `onToggle`, whatever store holds them: its header targets it, and a list registered in its rows
 * takes over in its body.
 */
export function SectionRow({
  sectionId,
  label,
  icon,
  open,
  onToggle,
  secondary,
  trailing,
  actions,
  ariaLabel,
  description,
  nested = false,
  selection,
  menu,
  defaultRows,
  fixedHeight,
  toolbar,
  footer,
  attributes,
  sectionRef,
  children,
}: {
  /** The section's id in the split (its saved height); absent: never split. */
  sectionId?: string
  label: string
  icon: ReactNode
  open: boolean
  onToggle: () => void
  secondary?: ReactNode
  trailing?: ReactNode
  /**
   * The section's main actions, after the ⋯ menu at the header's end: one or two `IconButton`s
   * (`size="icon-xs"`, each with its label as its accessible name and tooltip).
   */
  actions?: ReactNode
  /** The header button's accessible name; absent: its label. */
  ariaLabel?: string
  description?: string
  /** The section's rows sit one level down, under a tree line (they pass their own depth). */
  nested?: boolean
  selection?: SectionSelection
  /** The section's options: the ⋯ menu before the `actions`, as Views options in the builder. */
  menu?: ReactNode
  /** Rows the section shows at most until the user sizes it; absent: the split's default. */
  defaultRows?: number
  /** A body of this fixed height, CSS px, with no divider (`SplitSection.fixedHeight`). */
  fixedHeight?: number
  /**
   * The section's search and filters, pinned over its rows while open (a `SectionToolbar`): in a
   * split, outside the rows' scroll and shadow.
   */
  toolbar?: ReactNode
  /** The section's count, status or closing actions, pinned under its rows (a `SectionFooter`). */
  footer?: ReactNode
  /** Attributes of the section's outer element, which holds its header, strips and rows. */
  attributes?: SplitSectionAttributes
  /** The section's outer element (a drop target over the whole section). */
  sectionRef?: RefObject<HTMLDivElement | null>
  children: ReactNode
}) {
  const split = useSplitSections()
  const order = useSplitSectionOrder(sectionId)
  const expandScope = useExpandScope(
    {
      nodes: () => [{ id: 'section', parentId: null, hasChildren: true, open }],
      apply: () => onToggle(),
    },
    'section',
  )
  const menuButton = menu && <RowMenu label={`${label} options`}>{menu}</RowMenu>
  const row = (rows?: ReactNode, rootProps?: ExpandScopeProps) => (
    <TreeRow
      compact
      rootProps={rootProps}
      rowProps={SECTION_HEADER_LINE}
      label={label}
      icon={icon}
      secondary={secondary}
      secondaryPlacement="title"
      trailing={trailing}
      description={description}
      endActions={
        actions ? (
          <span className="flex items-center gap-0.5" data-section-row-actions="">
            {menuButton}
            {actions}
          </span>
        ) : (
          menuButton
        )
      }
      ariaLabel={ariaLabel}
      connector={rows !== undefined && nested}
      selectable={!!selection}
      selecting={selection?.selecting}
      selected={selection?.selected}
      selectionLabel={selection?.label}
      onSelectChange={selection?.onChange}
      expandable
      isOpen={open}
      onToggleOpen={onToggle}
      rowClassName="font-medium"
    >
      {rows}
    </TreeRow>
  )
  if (!split || !sectionId) {
    const rows =
      toolbar || footer ? (
        <>
          {toolbar}
          {children}
          {footer}
        </>
      ) : (
        children
      )
    // Unsplit in an ordered column (a narrow window's overlay): the row takes its place.
    return order === undefined && !attributes && !sectionRef ? (
      row(rows, expandScope)
    ) : (
      <div ref={sectionRef} {...attributes} {...expandScope} {...splitOrderItemProps(order)}>
        {row(rows)}
      </div>
    )
  }
  return (
    <SplitSection
      id={sectionId}
      header={row()}
      open={open}
      defaultRows={defaultRows}
      fixedHeight={fixedHeight}
      toolbar={toolbar}
      footer={footer}
      attributes={attributes ? { ...attributes, ...expandScope } : expandScope}
      sectionRef={sectionRef}
    >
      <div className="relative flex flex-col">
        {nested && (
          // The tree line from the header's icon down through the rows, as `TreeRow` draws it.
          <div aria-hidden className="absolute top-0 bottom-0 left-4 z-0 w-px bg-border" />
        )}
        {children}
      </div>
    </SplitSection>
  )
}
