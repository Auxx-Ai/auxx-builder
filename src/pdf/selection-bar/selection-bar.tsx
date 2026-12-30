/**
 * The PDF selection bar: the bar of `resolvePdfSelectionBar` drawn as the design builder's
 * selection bars are (`SelectionStatus`, `src/ui/sketch-selection-status.tsx`):
 * `EditorActionStatus` with the title and the commands in the context row and, in the options row,
 * the category filter of a selection of several categories and then the fields; no prompt and no
 * Cancel or Accept (the Select text tool's bar alone has a prompt, while nothing is selected). The
 * app supplies each command's look and run (its PDF action) and writes the fields' changes.
 *
 * Inside Edit group (`editGroup`) it is the Edit group bar: the group as the title and Finish at
 * the end, as with nothing selected, and between them the selected member's title, commands and
 * fields.
 *
 * With `drag` (the selection's takeoff objects) a grip leads the commands: dragged onto a Takeoff
 * condition it reassigns them (tree list drag plan, on the drag session).
 */
import { actionIcon, type ColourIconId } from '../../ui/colour-icons/action-icon'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { ActionCapability } from '../../editor/actions/action-capability'
import { ActionBarButton, EditorActionStatus } from '../../shell/ui/editor-action-status'
import {
  ActionBarSplitButton,
  type ActionBarSplitMenuEntry,
} from '../../shell/ui/action-bar-split-button'
import { Kbd } from '../../ui/components/kbd'
import {
  StatusFields,
  type StatusFieldEmit,
  type StatusFieldRenderer,
} from '../../shell/ui/tool-status-bar'
import { ChevronDown, GripVertical } from 'lucide-react'
import { type DragSource, useDragSource } from '../../ui/drag/drag-session'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { usePersistedPreference } from '../../ui/preference-storage'
import { readJson, writeJson } from '../../shell/preference-values'
import type { PdfConvertMode } from '../edit/convert'
import { CategoryFilterSelect } from '../../ui/inspector-fields/category-filter-select'
import { SelectionFilterButton } from '../../ui/selection-tree/filter-popover'
import type { SelectionTreeKind } from '../../ui/selection-tree/types'
import type { PdfAppStatusField } from '../tools/common'
import { translatePdfStatusField } from '../app/status-entries'
import { withJustificationIcons } from './justification-icons'
import { DIMENSION_STRING_MESSAGES } from '../commands/dimension-strings'
import type { PdfBarCategory, PdfSelectionBar, PdfSelectionBarCommand } from './resolve'

/** The pixel sizes the bar draws its commands' colour icons at (CI4): bar buttons, menu rows. */
const BAR_ICON = 16
const MENU_ICON = 16

/** How the app shows and runs one command of the bar (its PDF action). */
export interface PdfSelectionBarCommandView {
  label: string
  /** The keys shown on the button (`Q`, `TC`; `selectionBarKey`), each a chip. */
  barKey?: readonly string[]
  /** Their names for `aria-keyshortcuts` ("Enter" for the chip's "↵"). */
  keyShortcuts?: string
  /** The action's colour icon id. */
  icon?: ColourIconId
  /** Why it is unavailable now, or null. */
  disabledReason: string | null
  run(): void
}

/** One row of the Arrange dropdown: a draw order action with its shortcut and availability. */
export interface PdfSelectionBarArrangeItem {
  command: string
  label: string
  icon: ColourIconId
  shortcut?: string
  /** A separator above it (Align and Distribute after the draw order). */
  separator?: boolean
  /** Why it is unavailable now, or null. */
  disabledReason: string | null
  run(): void
}

/** One row of the Convert dropdown: a target kind of Convert to or Duplicate as. */
export interface PdfSelectionBarConvertItem {
  target: string
  label: string
  icon: ColourIconId
  /** Shapes, Paths or Measurements. */
  heading: string
  /** Why it is unavailable now, or null. */
  disabledReason: string | null
  run(): void
}

/** One command of the Combine button or its ▾. */
export interface PdfSelectionBarCombineItem {
  label: string
  icon: ColourIconId
  /** Why it is unavailable now, or null. */
  disabledReason: string | null
  run(): void
}

/**
 * The Combine button of the selection bar (CB1, CB4): Merge, and a ▾ listing the keepers to merge
 * into when the selection holds several conditions or types, then Subtract and Intersect.
 */
export interface PdfSelectionBarCombine {
  merge: PdfSelectionBarCombineItem
  /** Merge into another keeper; empty when the selection holds one condition or type. */
  keepers: readonly {
    keeperId: string
    label: string
    current: boolean
    run(): void
  }[]
  /** Subtract and Intersect. */
  others: readonly PdfSelectionBarCombineItem[]
}

/**
 * The split Simplify *n* ▾: the safe cleanup's count over the selection, its hint card and run, and
 * the ▾ entries (the safe cleanup now; `SG-4` appends the special tools).
 */
export interface PdfSelectionBarSimplify {
  /** Nodes the click removes over the selection; 0: the main part opens the menu. */
  count: number
  /** The hint card's lines (`pdfSimplifyHint`); null with nothing to remove. */
  hint: { counts: readonly string[]; change: string; kept: string | null } | null
  /** The chord, shown on the hint and the menu ("SN"). */
  shortcut?: string
  disabledReason: string | null
  run(): void
  /** The pointer came onto or left the main part (the page preview). */
  preview(on: boolean): void
  entries: readonly ActionBarSplitMenuEntry[]
}

/** The "Duplicate instead" switch of the Convert dropdown, per browser (`auxx-pdf-convert` v1). */
export const PDF_CONVERT_PREFERENCE_KEY = 'auxx-pdf-convert'
const readDuplicateInstead = (storage: Pick<Storage, 'getItem'>): boolean =>
  readJson(
    storage,
    PDF_CONVERT_PREFERENCE_KEY,
    (value) => {
      const stored = value as { version?: unknown; duplicate?: unknown } | null
      return stored?.version === 1 && stored.duplicate === true
    },
    () => false,
  )
const writeDuplicateInstead = (storage: Pick<Storage, 'setItem'>, duplicate: boolean) =>
  writeJson(storage, PDF_CONVERT_PREFERENCE_KEY, { version: 1, duplicate })

/** The Edit group bar around a selected member's bar. */
export interface PdfEditGroupBar {
  /** "Edit group: Tower". */
  title: string
  /** The prompt, shown while nothing inside is selected. */
  description: string
  finish(): void
}

export interface PdfSelectionStatusProps {
  /** Null: nothing selected inside Edit group (`editGroup` alone shows). */
  bar: PdfSelectionBar | null
  command: (id: PdfSelectionBarCommand) => PdfSelectionBarCommandView | null
  /** The keys in effect of an action (`bar.toolAction`), as chips after the title. */
  actionKeys?: (actionId: string) => readonly string[]
  /** The rows of the Arrange dropdown (`arrange` among the bar's commands). */
  arrange?: readonly PdfSelectionBarArrangeItem[]
  /** The rows of the Convert dropdown in a mode (`convert` among the bar's commands). */
  convert?: (mode: PdfConvertMode) => readonly PdfSelectionBarConvertItem[]
  /** The Combine button and its ▾ (`combine` among the bar's commands). */
  combine?: PdfSelectionBarCombine
  /** The split Simplify command (`simplify` among the bar's commands). */
  simplify?: PdfSelectionBarSimplify
  /** A field's value changed. */
  emit: StatusFieldEmit<PdfAppStatusField>
  renderField: StatusFieldRenderer<PdfAppStatusField>
  /** The filter's category was chosen (`usePdfBarCategory`). */
  onCategory: (category: PdfBarCategory) => void
  /** Narrows the selection to markup `id`: a click on an item row of the filter's expanded kind. */
  onNarrow?: (id: string) => void
  /** Pre-highlights markup `id` while its filter row is hovered; null when it leaves. */
  onHover?: (id: string | null) => void
  /** Currently selected markup ids (for unified filter checkboxes and the Filter button). */
  selectedIds?: readonly string[]
  /** Single-kind tree kinds used by the Filter button when `bar.filter` is absent. */
  selectionKinds?: readonly SelectionTreeKind<string>[]
  /** Adds or removes `ids` from the selection live inside the filter popover. */
  onToggleSelection?: (ids: readonly string[], selected: boolean) => void
  /** Replaces the selection with just `ids` (hover "Only" action). */
  onOnlySelection?: (ids: readonly string[]) => void
  /** Clears the selection from the filter popover footer. */
  onClearSelection?: () => void
  /** Deletes the selected items from the filter popover footer. */
  onDeleteSelection?: () => void
  /** Delete capability for the filter popover footer. */
  deletion?: ActionCapability
  editGroup?: PdfEditGroupBar
  /** The selection's takeoff objects, dragged from the bar's grip onto a condition; null: no grip. */
  drag?: DragSource | null
}

/** The grip that drags the selection's takeoff objects onto a condition. */
function SelectionDragHandle({ source }: { source: DragSource }) {
  const { startDrag } = useDragSource()
  return (
    <ActionBarButton
      label="Drag onto a Takeoff condition to reassign"
      icon={<GripVertical />}
      iconOnly
      className="cursor-grab touch-none"
      data-selection-drag-handle
      onPointerDown={(event) => startDrag(event, source)}
    />
  )
}

/**
 * The category of the filter for the selection `ids`: Common again whenever the selected ids
 * change, as the builder's filter (`useInspectorCategoryFilter`).
 */
export function usePdfBarCategory(
  ids: readonly string[],
): [PdfBarCategory, (category: PdfBarCategory) => void] {
  const key = [...ids].sort().join('\n')
  const [chosen, setChosen] = useState<{
    key: string
    category: PdfBarCategory
  }>({
    key,
    category: 'common',
  })
  return [
    chosen.key === key ? chosen.category : 'common',
    (category) => setChosen({ key, category }),
  ]
}

/** The Arrange dropdown (O5): one bar button opening the four commands with their shortcuts. */
function ArrangeDropdown({ items }: { items: readonly PdfSelectionBarArrangeItem[] }) {
  const allDisabled = items.every((item) => item.disabledReason)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ActionBarButton
          label="Arrange"
          icon={actionIcon('move-up', BAR_ICON)}
          disabled={allDisabled}
          disabledReason={
            allDisabled
              ? (items.find((item) => item.disabledReason)?.disabledReason ?? '')
              : undefined
          }
          data-selection-command="arrange"
          aria-haspopup="menu"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        {items.map((item) => (
          <Fragment key={item.command}>
            {item.separator && <DropdownMenuSeparator />}
            <DropdownMenuItem
              aria-label={item.label}
              data-arrange-command={item.command}
              disabled={!!item.disabledReason}
              title={item.disabledReason ?? undefined}
              onSelect={item.run}
            >
              {actionIcon(item.icon, MENU_ICON)}
              <span className="min-w-0 flex-1">{item.label}</span>
              {item.shortcut && <DropdownMenuShortcut>{item.shortcut}</DropdownMenuShortcut>}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The Combine button: Merge runs at once; the ▾ beside it lists the conditions or types to keep
 * (CB4), then Subtract and Intersect.
 */
function CombineButton({ combine }: { combine: PdfSelectionBarCombine }) {
  const { merge, keepers, others } = combine
  return (
    <>
      <ActionBarButton
        label={merge.label}
        icon={actionIcon(merge.icon, BAR_ICON)}
        disabled={!!merge.disabledReason}
        disabledReason={merge.disabledReason ?? undefined}
        data-selection-command="combine"
        onClick={merge.run}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <ActionBarButton
            label="More ways to combine"
            icon={<ChevronDown />}
            iconOnly
            data-selection-command="combine-menu"
            aria-haspopup="menu"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-52" data-pdf-combine-menu>
          {keepers.length > 0 && (
            <>
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                Merge into
              </DropdownMenuLabel>
              {keepers.map((keeper) => (
                <DropdownMenuCheckboxItem
                  key={keeper.keeperId}
                  checked={keeper.current}
                  data-combine-keeper={keeper.keeperId}
                  disabled={!!merge.disabledReason}
                  onSelect={keeper.run}
                >
                  {keeper.label}
                </DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuSeparator />
            </>
          )}
          {others.map((item) => (
            <DropdownMenuItem
              key={item.label}
              aria-label={item.label}
              data-combine-operation={item.label.toLowerCase()}
              disabled={!!item.disabledReason}
              title={item.disabledReason ?? undefined}
              onSelect={item.run}
            >
              {actionIcon(item.icon, MENU_ICON)}
              <span className="min-w-0 flex-1">{item.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** The hint card under Simplify while the pointer is on it (G6, mockup flow A). */
function SimplifyHint({
  hint,
  shortcut,
}: {
  hint: NonNullable<PdfSelectionBarSimplify['hint']>
  shortcut?: string
}) {
  return (
    <div className="max-w-64 text-xs" data-simplify-hint>
      <div>
        <b>Simplify</b>
        {shortcut && (
          <Kbd variant="ghost" className="ml-1">
            {shortcut}
          </Kbd>
        )}
      </div>
      {hint.counts.length > 0 && (
        <ul className="mt-1 list-disc pl-4">
          {hint.counts.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <div className="mt-1.5">{hint.change}.</div>
      {hint.kept && <div className="mt-1 opacity-80">{hint.kept}.</div>}
    </div>
  )
}

/** Simplify *n* ▾ (G6): the click applies the safe cleanup; the ▾ lists the ways to simplify. */
function SimplifyButton({ simplify }: { simplify: PdfSelectionBarSimplify }) {
  // The preview goes with the button (a selection changed under the pointer).
  const preview = useRef(simplify.preview)
  preview.current = simplify.preview
  useEffect(() => () => preview.current(false), [])
  return (
    <ActionBarSplitButton
      label="Simplify"
      icon={actionIcon('edit-shape', BAR_ICON)}
      count={simplify.count}
      {...(simplify.shortcut ? { barKey: simplify.shortcut } : {})}
      commandId="simplify"
      menuLabel="Ways to simplify"
      entries={simplify.entries}
      disabledReason={simplify.disabledReason ?? undefined}
      onRun={simplify.run}
      onHoverChange={simplify.preview}
      hint={
        simplify.hint ? (
          <SimplifyHint
            hint={simplify.hint}
            {...(simplify.shortcut ? { shortcut: simplify.shortcut } : {})}
          />
        ) : undefined
      }
    />
  )
}

/**
 * The Convert dropdown: a "Duplicate instead" switch on top, then the kinds of Convert to, or of
 * Duplicate as while the switch is on, under their headings.
 */
function ConvertDropdown({
  items,
}: {
  items: (mode: PdfConvertMode) => readonly PdfSelectionBarConvertItem[]
}) {
  const [duplicate, setDuplicate] = usePersistedPreference(
    readDuplicateInstead,
    writeDuplicateInstead,
  )
  const rows = items(duplicate ? 'duplicate' : 'convert')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ActionBarButton
          label="Convert"
          icon={actionIcon('find-replace', BAR_ICON)}
          data-selection-command="convert"
          aria-haspopup="menu"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52" data-pdf-convert-menu>
        <DropdownMenuCheckboxItem
          checked={duplicate}
          data-convert-duplicate-instead
          // The switch changes the list below; the menu stays open.
          onSelect={(event) => {
            event.preventDefault()
            setDuplicate(!duplicate)
          }}
        >
          Duplicate instead
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {!rows.length && (
          <DropdownMenuItem disabled>
            {duplicate ? 'No kind to duplicate as' : 'No kind to convert to'}
          </DropdownMenuItem>
        )}
        {rows.map((item, index) => (
          <Fragment key={item.target}>
            {item.heading !== rows[index - 1]?.heading && (
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                {item.heading}
              </DropdownMenuLabel>
            )}
            <DropdownMenuItem
              aria-label={item.label}
              data-convert-target={item.target}
              disabled={!!item.disabledReason}
              title={item.disabledReason ?? undefined}
              onSelect={item.run}
            >
              {actionIcon(item.icon, MENU_ICON)}
              <span className="min-w-0 flex-1">{item.label}</span>
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function PdfSelectionStatus({
  bar,
  command,
  arrange,
  convert,
  combine,
  simplify,
  emit,
  renderField,
  onCategory,
  onNarrow,
  onHover,
  selectedIds,
  selectionKinds,
  onToggleSelection,
  onOnlySelection,
  onClearSelection,
  onDeleteSelection,
  deletion,
  editGroup,
  drag,
  actionKeys,
}: PdfSelectionStatusProps) {
  const selectedSet = useMemo(() => (selectedIds ? new Set(selectedIds) : undefined), [selectedIds])
  if (!bar && !editGroup) return null
  const titleKeys = bar?.toolAction ? (actionKeys?.(bar.toolAction) ?? []) : []
  const handle = bar && drag?.ids.length ? [<SelectionDragHandle key="drag" source={drag} />] : []
  const filterButton =
    selectedIds && selectedIds.length > 1 && onToggleSelection
      ? [
          bar?.filter ? (
            <SelectionFilterButton
              key="filter-selection"
              scope="pdf"
              barKey="FS"
              ids={selectedIds}
              kinds={bar.filter.entries}
              value={bar.filter.value}
              onChoose={onCategory}
              onToggle={onToggleSelection}
              onOnly={onOnlySelection}
              onHover={onHover}
              deletion={deletion}
              onDelete={onDeleteSelection}
              onClear={onClearSelection}
            />
          ) : (
            <SelectionFilterButton
              key="filter-selection"
              scope="pdf"
              barKey="FS"
              ids={selectedIds}
              kinds={selectionKinds ?? []}
              onToggle={onToggleSelection}
              onOnly={onOnlySelection}
              onHover={onHover}
              deletion={deletion}
              onDelete={onDeleteSelection}
              onClear={onClearSelection}
            />
          ),
        ]
      : []
  const commands = [
    ...handle,
    ...filterButton,
    ...(bar?.commands ?? []).flatMap((id) => {
      if (id === 'arrange')
        return arrange?.length ? [<ArrangeDropdown key={id} items={arrange} />] : []
      if (id === 'convert') return convert ? [<ConvertDropdown key={id} items={convert} />] : []
      if (id === 'combine') return combine ? [<CombineButton key={id} combine={combine} />] : []
      if (id === 'simplify')
        return simplify ? [<SimplifyButton key={id} simplify={simplify} />] : []
      // Where Split would be with a whole dimension string selected (DL6): text, not a button.
      if (id === 'dimension-segment-hint')
        return [
          <span
            key={id}
            data-selection-hint={id}
            className="self-center whitespace-nowrap px-1 text-muted-foreground text-xs"
          >
            {DIMENSION_STRING_MESSAGES.pickOne}
          </span>,
        ]
      const view = command(id)
      if (!view) return []
      return (
        <ActionBarButton
          key={id}
          label={view.label}
          barKey={view.barKey}
          aria-keyshortcuts={view.keyShortcuts}
          icon={actionIcon(view.icon, BAR_ICON)}
          disabled={!!view.disabledReason}
          disabledReason={view.disabledReason ?? undefined}
          data-selection-command={id}
          onClick={view.run}
        />
      )
    }),
  ]
  return (
    <EditorActionStatus
      className={editGroup ? 'pdf-edit-group-status' : 'selection-status pdf-selection-status'}
      aria-label={editGroup ? 'Edit group' : 'Selection actions'}
      crumbs={editGroup && bar ? [editGroup.title] : undefined}
      title={
        bar?.titleReserve ? (
          <span className="editor-action-status-title-hold" data-reserve={bar.titleReserve}>
            {bar.title}
          </span>
        ) : bar?.toolAction && titleKeys.length ? (
          <>
            {bar.title}{' '}
            {titleKeys.map((key) => (
              <Kbd key={key} variant="ghost">
                {key}
              </Kbd>
            ))}
          </>
        ) : (
          (bar?.title ?? editGroup?.title)
        )
      }
      description={bar ? bar.prompt : editGroup?.description}
      error={bar?.error}
      commands={commands.length ? commands : undefined}
      modes={
        bar?.filter ? (
          <div className="editor-action-status-group">
            <CategoryFilterSelect
              scope="pdf"
              size="xs"
              entries={bar.filter.entries}
              value={bar.filter.value}
              onChange={onCategory}
              selected={selectedSet}
              onToggle={onToggleSelection}
              onOnly={onOnlySelection}
              onNarrow={onNarrow}
              onHover={onHover}
            />
          </div>
        ) : undefined
      }
      options={
        bar?.fields.length ? (
          <StatusFields
            row={{ fields: withJustificationIcons(bar.fields) }}
            emit={emit}
            renderField={renderField}
            translateField={translatePdfStatusField}
          />
        ) : undefined
      }
      accept={
        editGroup && {
          label: 'Finish group edit',
          text: 'Finish',
          onClick: editGroup.finish,
        }
      }
    />
  )
}
