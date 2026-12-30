/**
 * The people table of Project › Team and of an organization's Members page: one `DataTable` as
 * Project › Levels and grids draws its levels, a row per person (Name / email, Job role where
 * shown, the role, the ⋯ menu in the last cell), pending invitations as rows marked Invited, and
 * the add row as the last row. A cell that offers choices is a `CommandCell`: the cell is the
 * trigger and opens a searchable list (`RecordPicker`'s cell look with its chevron always shown, so
 * the cell reads as a choice), never a native select or a button beside it. Design-free.
 */
import type { ReactNode } from 'react'
import { JOB_ROLES, type TeamCandidate } from '../project-records/team'
import {
  DATA_TABLE_LABEL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  type DataTableColumn,
} from './data-table'
import { cn } from './lib/utils'
import { UserPlus } from 'lucide-react'
import { groupRecords, RecordPicker, type RecordPickerFooter } from './record-picker'

/** One choice of a `CommandCell`. */
export interface CommandCellOption {
  value: string
  /** The list's title (and the cell's text unless `display`). */
  label: string
  /** A muted text after the title (an email); searched too. */
  secondary?: string
  /** What the cell shows when chosen; defaults to `label`. */
  display?: string
  /** Help shown through an icon next to the title (what a role may do). */
  description?: string
  /** The heading the option is listed under ("Acme workspace"); options in order of headings. */
  group?: string
  /** Further words the search finds the option by (a contact's company). */
  keywords?: readonly string[]
}

/**
 * The people table's choice cells keep `RecordPicker`'s chevron in view (the cell look shows it
 * only on hover elsewhere), as a table's select cells do; hover and open darken it a little.
 */
const COMMAND_CELL_CLASS =
  '[&>svg]:opacity-40 hover:[&>svg]:opacity-70 data-[state=open]:[&>svg]:opacity-70'

/**
 * A choice cell of a `DataTable`: the cell shows the value with a chevron and opens a `Command`
 * list in a popover. `freeText` also takes what is typed ("Use “Site lead”"), `clear` offers an
 * entry that sets `''`, `actions` adds entries built from the search (Invite “…” by email).
 */
export function CommandCell({
  label,
  value,
  options,
  placeholder = '',
  searchPlaceholder = 'Search…',
  emptyText = 'Nothing found',
  freeText = false,
  clear,
  actions,
  disabled,
  onValueChange,
}: {
  label: string
  value: string
  options: readonly CommandCellOption[]
  /** The cell's text when no option has `value`. */
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  freeText?: boolean
  /** The label of the entry that clears the value (shown while there is one). */
  clear?: string
  /** More entries under the list, from what is typed (the Team's Invite “…” by email). */
  actions?: (query: string) => readonly RecordPickerFooter[]
  disabled?: boolean
  onValueChange: (value: string) => void
}) {
  const footer = (query: string): RecordPickerFooter[] => {
    const typed = query.trim()
    const entries: RecordPickerFooter[] = []
    if (
      freeText &&
      typed &&
      !options.some((option) => option.label.toLowerCase() === typed.toLowerCase())
    )
      entries.push({ label: `Use “${typed}”`, onSelect: () => onValueChange(typed) })
    if (clear && value) entries.push({ label: clear, onSelect: () => onValueChange('') })
    if (actions) entries.push(...actions(query))
    return entries
  }
  return (
    <RecordPicker
      look="cell"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      searchPlaceholder={searchPlaceholder}
      emptyText={emptyText}
      disabled={disabled}
      className={COMMAND_CELL_CLASS}
      groups={groupRecords(
        options.map((option) => ({
          group: option.group ?? '',
          value: option.value,
          title: option.label,
          ...(option.secondary && { secondary: option.secondary }),
          ...(option.display && { display: option.display }),
          ...(option.description && { description: option.description }),
          ...(option.keywords && { keywords: option.keywords }),
        })),
      )}
      footer={freeText || clear || actions ? footer : undefined}
      onValueChange={onValueChange}
    />
  )
}

/**
 * The add row's Name / email cell of a people table, the Team's of a local and of a cloud project
 * alike: a `CommandCell` listing the people one could add under their sources' headings (a
 * workspace's members, the project's contacts), name and email, searched by both; `onAddTyped` adds
 * what is typed (Add “…”), `actions` adds more entries from the search (Invite “…” by email).
 * Picking one calls `onPick`; the cell stays empty for the next.
 */
export function AddPersonCell({
  label = 'Add a person',
  candidates,
  placeholder,
  searchPlaceholder = 'Search by name or email…',
  emptyText = 'No one matches.',
  onAddTyped,
  actions,
  disabled,
  onPick,
}: {
  label?: string
  candidates: readonly TeamCandidate[]
  /** The cell's text; defaults to "Add a person…". */
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  /** Adds the typed text as a person (a local team's name); absent: not offered. */
  onAddTyped?: (typed: string) => void
  actions?: (query: string) => readonly RecordPickerFooter[]
  disabled?: boolean
  onPick: (candidate: TeamCandidate) => void
}) {
  const footer = (query: string): RecordPickerFooter[] => {
    const typed = query.trim()
    const entries: RecordPickerFooter[] = []
    if (
      onAddTyped &&
      typed &&
      !candidates.some((one) => one.name.toLowerCase() === typed.toLowerCase())
    )
      entries.push({
        label: `Add “${typed}”`,
        icon: <UserPlus />,
        onSelect: () => onAddTyped(typed),
      })
    if (actions) entries.push(...actions(query))
    return entries
  }
  return (
    <CommandCell
      label={label}
      value=""
      placeholder={placeholder ?? 'Add a person…'}
      searchPlaceholder={searchPlaceholder}
      emptyText={emptyText}
      disabled={disabled}
      options={candidates.map((one) => {
        const secondary = one.email && one.email !== one.name ? one.email : one.detail
        return {
          value: one.key,
          label: one.name,
          group: one.group,
          ...(secondary && { secondary }),
          keywords: [one.email, one.detail].filter((word): word is string => !!word),
        }
      })}
      actions={onAddTyped || actions ? footer : undefined}
      onValueChange={(key) => {
        const candidate = candidates.find((one) => one.key === key)
        if (candidate) onPick(candidate)
      }}
    />
  )
}

/** A job role cell: the usual job roles, or what is typed; No job role clears it. */
export function JobRoleCell({
  label,
  value,
  disabled,
  onValueChange,
}: {
  label: string
  value: string
  disabled?: boolean
  onValueChange: (jobRole: string) => void
}) {
  const roles: string[] = [...JOB_ROLES]
  if (value && !roles.includes(value)) roles.push(value)
  return (
    <CommandCell
      label={label}
      value={value}
      options={roles.map((role) => ({ value: role, label: role }))}
      placeholder="Job role"
      searchPlaceholder="Search or type a job role…"
      emptyText="Type a job role"
      freeText
      clear="No job role"
      disabled={disabled}
      onValueChange={onValueChange}
    />
  )
}

/** A value only shown in a cell (a role someone may not change). */
export function PeopleTableText({
  children,
  label,
  muted,
  title,
}: {
  children: ReactNode
  label?: string
  muted?: boolean
  title?: string
}) {
  return (
    <output
      aria-label={label}
      title={title}
      className={cn(DATA_TABLE_TEXT_CLASS, muted && 'text-muted-foreground')}
    >
      <span className="truncate">{children}</span>
    </output>
  )
}

/** The Name / email cell's content: the name, "(you)", the email or a note, and a badge. */
export function PersonLabel({
  name,
  detail,
  you,
  badge,
}: {
  name: string
  /** The email, or why the row differs ("Not in the organization"). */
  detail?: string
  you?: boolean
  /** A tag after the name ("Invited"). */
  badge?: string
}) {
  return (
    <span className={cn(DATA_TABLE_LABEL_CLASS, 'px-1.5 text-xs')} title={detail}>
      <span className="min-w-0 shrink truncate">
        {name}
        {you && <span className="text-muted-foreground"> (you)</span>}
      </span>
      {badge && (
        <span className="shrink-0 rounded-sm bg-primary-200/60 px-1 text-[10px] leading-4 text-muted-foreground">
          {badge}
        </span>
      )}
      {detail && <span className="min-w-0 flex-1 truncate text-muted-foreground">{detail}</span>}
    </span>
  )
}

/**
 * The table: Name / email (the row label), Job role when `jobRole`, the role column when `role`
 * names its heading, and the ⋯ of each row in the last cell. The rows are the children.
 */
export function PeopleTable({
  label,
  role,
  jobRole = false,
  storageKey,
  children,
  ...props
}: {
  label: string
  /** The role column's heading ("Project role", "Role"); absent: no role column. */
  role?: string
  jobRole?: boolean
  storageKey: string
  /** The table's `<tbody>`. */
  children: ReactNode
  'data-testid'?: string
}) {
  const columns: DataTableColumn[] = [
    { key: 'name', heading: 'Name / email', width: 260 },
    ...(jobRole ? [{ key: 'jobRole', heading: 'Job role', width: 150 }] : []),
    ...(role ? [{ key: 'role', heading: role, width: 180 }] : []),
  ]
  return (
    <DataTable
      label={label}
      columns={columns}
      last={{ heading: <span className="sr-only">Actions</span>, minWidth: 40 }}
      storageKey={storageKey}
      scrollClassName="max-h-[min(50vh,24rem)]"
      {...props}
    >
      {children}
    </DataTable>
  )
}
