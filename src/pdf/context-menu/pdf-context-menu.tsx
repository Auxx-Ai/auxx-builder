/**
 * The PDF app's right-click menu (PDF context menu plan): the markup menu for the selection and the
 * page menu for an empty place, as the content of a `<ContextMenu>` around a pane or the Markups
 * List. The command entries are the app's actions sorted by `pdfContextMenuStructure` and drawn by
 * the shell's shared renderer; Status, Layer, Category and Page are built here from the document
 * (their rows are data, not actions). Condition: the conditions of the selected takeoff objects'
 * kind, a choice reassigns them all (one undo step); objects of several kinds take none, the entry
 * says why. Fields (was Category): one submenu per choice field that reaches the selection under
 * Fields, each with its choices and the field list's editor at its foot. Hole (HF15): the first
 * holes field's choices for the selected area's holes. Edge tags: the values of every set that
 * applies to edges as check items over the right-clicked or picked edges of the selected area,
 * perimeter or Linear (checked on all, mixed on some); a choice toggles it, one undo step. Select:
 * Same categories, then All "<value>" for each value the selected takeoff objects have, under its
 * set's name, each on this page or in the document.
 */
import { Fragment, type ReactNode } from 'react'
import { ownerDocument } from '../../app-windows/owner'
import { plainMenuEntries } from '../../shell/actions/menu-structure'
import type { ActionSurface } from '../../shell/actions/registry'
import type { MenuCommand } from '../../shell/ui/application-menu'
import { ContextMenuCommandLineItem, ContextMenuEntries } from '../../shell/ui/context-menu-entries'
import { ActionLabel } from '../../shell/ui/menu-labels'
import type { RowListChoice, RowListChoiceMade, RowListRow } from '../../ui/row-list-menu'
import {
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '../../ui/components/context-menu'
import { type PdfContextMenuTarget, pdfContextMenuStructure } from './structure'

/** A submenu that sets one value over the selection (Status, Layer): a radio list. */
export interface PdfContextMenuChoice {
  rows: readonly { id: string; label: string }[]
  /** The selection's value; null when the markups differ (no row is checked). */
  value: string | null
  /** Why it cannot be set now (a locked markup); the submenu's entry is disabled with it. */
  disabledReason?: string
  onChoose(id: string): void
  /** A last entry under a separator (Markup statuses). */
  manage?: { label: string; run(): void }
}

/** Edge tags ▸ (ET8): a check list per set that applies to edges. */
export interface PdfContextMenuEdgeTags {
  /** Why they cannot be changed now (a locked markup). */
  disabledReason?: string
  sets: readonly {
    id: string
    title: string
    rows: readonly { id: string; label: string; checked: boolean | 'indeterminate' }[]
    onToggle(id: string): void
  }[]
  manage?: { label: string; run(): void }
}

/** Select ▸: entries under small headings, each selecting markups. */
export interface PdfContextMenuSelect {
  sections: readonly {
    /** The heading above the entries (a set's name); absent: none. */
    heading?: string
    entries: readonly { id: string; label: string; run(): void }[]
  }[]
}

/** One entry of the page menu's Page submenu (the page row's commands). */
export interface PdfContextMenuPageEntry {
  id: string
  label: string
  separator?: boolean
  destructive?: boolean
  /** Shown, not chosen (a sheet's current revision in its history). */
  disabled?: boolean
  run(): void
}

export interface PdfContextMenuProps {
  /** The app's resolved actions (the menu bar's list); the `context` ones are the entries. */
  actions: readonly (MenuCommand & { surfaces: readonly ActionSurface[] })[]
  target: PdfContextMenuTarget
  /** The Markups List: Go to markup, first in the menu. */
  goTo?: () => void
  /**
   * Not an edge (region symbols S9): with the Edges overlay on, ignores the line under the click;
   * first in the page's menu. Absent: not offered.
   */
  notAnEdge?: () => void
  status?: PdfContextMenuChoice
  layer?: PdfContextMenuChoice
  /** The conditions of the selected takeoff objects' kind; absent: not all are takeoff objects. */
  condition?: PdfContextMenuChoice
  /**
   * Fields ▸ a value by hand per choice field over the selected takeoff objects (was a category
   * set's): the field's name and its choices; absent: none. The app builds them from the Fields
   * rows (`fieldRowsForSelection`) and writes through them.
   */
  categories?: readonly { title: string; choice: PdfContextMenuChoice }[]
  /**
   * Hole › the first holes field's choices and Inherited, over the one selected area's holes: its
   * submenu title (`Hole`, `Holes`) and choice, absent where its family has no holes field and only
   * Fill the opening stands; no entry: none.
   */
  hole?: {
    title: string
    choice?: PdfContextMenuChoice
    /** Fill the opening (VF31): the area conditions to fill one hole with; absent: none. */
    fill?: Pick<PdfContextMenuChoice, 'rows' | 'disabledReason' | 'onChoose'>
  }
  /** Edge tags ▸ over the right-clicked or picked edges (ET8); absent: none. */
  edgeTags?: PdfContextMenuEdgeTags
  /** Select ▸ Same categories and All "<value>" over the selected takeoff objects. */
  select?: PdfContextMenuSelect
  /** The commands of the page under the cursor; absent or empty: no Page submenu. */
  page?: readonly PdfContextMenuPageEntry[]
  /**
   * The page menu's Paste Special submenu: the paste menu's rows, a row with a sub-list as a nested
   * submenu; absent: none.
   */
  pasteSpecial?: {
    rows: readonly RowListRow[]
    onChoose(choice: RowListChoiceMade): void
  }
  /** Opens the command line at the right-click (`/`), first in the menu; absent: none. */
  onCommandLine?: () => void
}

/** One entry of a Paste Special sub-list; a disabled entry names its reason. */
function PasteChoiceItem({ choice, onSelect }: { choice: RowListChoice; onSelect: () => void }) {
  return (
    <ContextMenuItem disabled={!choice.enabled} onSelect={later(onSelect)}>
      <ActionLabel action={{ label: choice.name, disabledReason: choice.reason }} />
      {choice.detail && <ContextMenuShortcut>{choice.detail}</ContextMenuShortcut>}
    </ContextMenuItem>
  )
}

/** Paste Special ▸ with the paste menu's rows; a disabled row names its reason. */
function PasteSpecialSubmenu({ rows, onChoose }: NonNullable<PdfContextMenuProps['pasteSpecial']>) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={!rows.some((row) => row.enabled)}>
        Paste Special
      </ContextMenuSubTrigger>
      <ContextMenuSubContent data-pdf-context-submenu="Paste Special">
        {rows.map((row, index) => (
          <Fragment key={row.id}>
            {/* The level rows' own group. */}
            {index > 0 && row.group !== rows[index - 1].group && <ContextMenuSeparator />}
            {row.branch && row.enabled ? (
              <ContextMenuSub>
                <ContextMenuSubTrigger>
                  {row.label}
                  {row.detail && <ContextMenuShortcut>{row.detail}</ContextMenuShortcut>}
                </ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  {row.branch.choices.map((choice) =>
                    choice.branch && choice.enabled ? (
                      <ContextMenuSub key={choice.id}>
                        <ContextMenuSubTrigger>
                          {choice.name}
                          {choice.detail && (
                            <ContextMenuShortcut>{choice.detail}</ContextMenuShortcut>
                          )}
                        </ContextMenuSubTrigger>
                        <ContextMenuSubContent>
                          {choice.branch.choices.map((view) => (
                            <PasteChoiceItem
                              key={view.id}
                              choice={view}
                              onSelect={() => onChoose({ id: choice.id, ids: [view.id] })}
                            />
                          ))}
                        </ContextMenuSubContent>
                      </ContextMenuSub>
                    ) : (
                      <PasteChoiceItem
                        key={choice.id}
                        choice={choice}
                        onSelect={() => onChoose({ id: row.id, ids: [choice.id] })}
                      />
                    ),
                  )}
                </ContextMenuSubContent>
              </ContextMenuSub>
            ) : (
              <ContextMenuItem
                disabled={!row.enabled}
                onSelect={later(() => onChoose({ id: row.id }))}
              >
                <ActionLabel action={{ label: row.label, disabledReason: row.reason }} />
                {row.detail && <ContextMenuShortcut>{row.detail}</ContextMenuShortcut>}
              </ContextMenuItem>
            )}
          </Fragment>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/** Runs after the menu closed, so a command that opens a dialog or a field keeps the focus. */
const later = (run: () => void) => () => window.setTimeout(run, 0)

function ChoiceSubmenu({
  title,
  choice,
  className,
  children,
}: {
  title: string
  choice: PdfContextMenuChoice
  className?: string
  /** Under the choices and a separator: a further entry of the submenu. */
  children?: ReactNode
}) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={!!choice.disabledReason}>
        <ActionLabel action={{ label: title, disabledReason: choice.disabledReason }} />
      </ContextMenuSubTrigger>
      <ContextMenuSubContent data-pdf-context-submenu={title} className={className}>
        <ContextMenuRadioGroup value={choice.value ?? ''}>
          {choice.rows.map((row) => (
            <ContextMenuRadioItem
              key={row.id}
              value={row.id}
              onSelect={later(() => choice.onChoose(row.id))}
            >
              {row.label}
            </ContextMenuRadioItem>
          ))}
        </ContextMenuRadioGroup>
        {choice.manage && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={later(choice.manage.run)}>
              {choice.manage.label}
            </ContextMenuItem>
          </>
        )}
        {children && <ContextMenuSeparator />}
        {children}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/** Fill the opening ▸ the area conditions (VF31): one click creates the area. */
function FillOpeningSubmenu({
  fill,
}: {
  fill: NonNullable<NonNullable<PdfContextMenuProps['hole']>['fill']>
}) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={!!fill.disabledReason}>
        <ActionLabel action={{ label: 'Fill the opening', disabledReason: fill.disabledReason }} />
      </ContextMenuSubTrigger>
      <ContextMenuSubContent data-pdf-context-submenu="Fill the opening">
        {fill.rows.map((row) => (
          <ContextMenuItem key={row.id} onSelect={later(() => fill.onChoose(row.id))}>
            {row.label}
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/** Edge tags ▸ the values of each edge set as check items, Edit categories… at the foot. */
function EdgeTagsSubmenu({ edgeTags }: { edgeTags: PdfContextMenuEdgeTags }) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={!!edgeTags.disabledReason}>
        <ActionLabel action={{ label: 'Edge tags', disabledReason: edgeTags.disabledReason }} />
      </ContextMenuSubTrigger>
      <ContextMenuSubContent data-pdf-context-submenu="Edge tags">
        {edgeTags.sets.map((set, index) => (
          <Fragment key={set.id}>
            {index > 0 && <ContextMenuSeparator />}
            <ContextMenuLabel className="text-xs font-medium text-muted-foreground">
              {set.title}
            </ContextMenuLabel>
            {set.rows.map((row) => (
              <ContextMenuCheckboxItem
                key={row.id}
                checked={row.checked}
                onSelect={later(() => set.onToggle(row.id))}
              >
                {row.label}
              </ContextMenuCheckboxItem>
            ))}
          </Fragment>
        ))}
        {edgeTags.manage && (
          <>
            {edgeTags.sets.length > 0 && <ContextMenuSeparator />}
            <ContextMenuItem onSelect={later(edgeTags.manage.run)}>
              {edgeTags.manage.label}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/** Select ▸ its sections, a separator between them. */
function SelectSubmenu({ select }: { select: PdfContextMenuSelect }) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>Select</ContextMenuSubTrigger>
      <ContextMenuSubContent data-pdf-context-submenu="Select">
        {select.sections.map((section, index) => (
          <Fragment key={section.heading ?? index}>
            {index > 0 && <ContextMenuSeparator />}
            {section.heading && (
              <ContextMenuLabel className="text-xs font-medium text-muted-foreground">
                {section.heading}
              </ContextMenuLabel>
            )}
            {section.entries.map((entry) => (
              <ContextMenuItem key={entry.id} onSelect={later(entry.run)}>
                {entry.label}
              </ContextMenuItem>
            ))}
          </Fragment>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/** Fields ▸ a submenu per choice field (F19), even for one, so the entry reads the same. */
function CategorySubmenu({
  categories,
}: {
  categories: NonNullable<PdfContextMenuProps['categories']>
}) {
  const reason = categories[0]?.choice.disabledReason
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={!!reason}>
        <ActionLabel action={{ label: 'Fields', disabledReason: reason }} />
      </ContextMenuSubTrigger>
      <ContextMenuSubContent data-pdf-context-submenu="Fields">
        {categories.map((entry) => (
          <ChoiceSubmenu key={entry.title} title={entry.title} choice={entry.choice} />
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/**
 * The menu around `entries`, which runs only while the menu is open: what the entries are given is
 * worked out for the selection, and the app renders this with every render of a pane.
 */
export function PdfContextMenu({
  target,
  entries,
}: {
  target: PdfContextMenuTarget
  entries(): ReactNode
}) {
  return (
    <ContextMenuContent
      data-testid="pdf-context-menu"
      data-pdf-context-menu={target.kind}
      // An entry that put the focus somewhere (Edit text's editor, a dialog) keeps it; otherwise
      // it goes back to where it was, the canvas.
      onCloseAutoFocus={(event) => {
        const doc = ownerDocument(event)
        const focused = doc.activeElement
        if (focused && focused !== doc.body) event.preventDefault()
      }}
    >
      <OpenEntries entries={entries} />
    </ContextMenuContent>
  )
}

/** Rendered by the open menu only. */
const OpenEntries = ({ entries }: { entries(): ReactNode }) => entries()

/** The entries of the menu, a separator between those that have any. */
export function PdfContextMenuEntries({
  actions,
  target,
  goTo,
  notAnEdge,
  status,
  layer,
  condition,
  categories,
  hole,
  edgeTags,
  select,
  page,
  pasteSpecial,
  onCommandLine,
}: PdfContextMenuProps) {
  const structure = pdfContextMenuStructure(actions, target)
  const markups =
    target.kind === 'markups' ||
    target.kind === 'leader' ||
    target.kind === 'node' ||
    target.kind === 'edge'
  const entries = (list: typeof structure.direct) =>
    !!list.length && <ContextMenuEntries entries={plainMenuEntries(list)} />
  // The menu's parts in order, a separator between those that have entries.
  const parts: ReactNode[] = [
    onCommandLine && <ContextMenuCommandLineItem onOpen={onCommandLine} />,
    notAnEdge && (
      <ContextMenuItem onSelect={later(notAnEdge)} data-pdf-not-an-edge="">
        Not an edge
      </ContextMenuItem>
    ),
    (goTo || !!structure.direct.length) && (
      <>
        {goTo && <ContextMenuItem onSelect={later(goTo)}>Go to markup</ContextMenuItem>}
        {entries(structure.direct)}
        {target.kind === 'page' && pasteSpecial && <PasteSpecialSubmenu {...pasteSpecial} />}
      </>
    ),
    entries(structure.specialized),
    !!(structure.groups.length || structure.lock.length || structure.arrange.length) && (
      <>
        {structure.groups.map((group) => (
          <ContextMenuSub key={group.title}>
            <ContextMenuSubTrigger>{group.title}</ContextMenuSubTrigger>
            <ContextMenuSubContent data-pdf-context-submenu={group.title}>
              {group.sections
                ? group.sections.map((section) => (
                    <Fragment key={section.heading}>
                      <ContextMenuLabel className="text-xs font-medium text-muted-foreground">
                        {section.heading}
                      </ContextMenuLabel>
                      {entries(section.actions)}
                    </Fragment>
                  ))
                : entries(group.actions)}
            </ContextMenuSubContent>
          </ContextMenuSub>
        ))}
        {entries(structure.lock)}
        {!!structure.arrange.length && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>Arrange</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuEntries
                entries={structure.arrange.map((action) => ({
                  action,
                  items: [],
                  separator: !!action.separator,
                }))}
              />
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
      </>
    ),
    markups &&
      !!(condition || status || layer || categories?.length || hole || edgeTags || select) && (
        <>
          {condition && (
            <ChoiceSubmenu
              title="Condition"
              choice={condition}
              // A project's conditions can outgrow the screen: the list scrolls.
              className="max-h-[min(28rem,var(--radix-context-menu-content-available-height))] overflow-y-auto"
            />
          )}
          {select && <SelectSubmenu select={select} />}
          {status && <ChoiceSubmenu title="Status" choice={status} />}
          {layer && <ChoiceSubmenu title="Layer" choice={layer} />}
          {!!categories?.length && <CategorySubmenu categories={categories} />}
          {hole?.choice ? (
            <ChoiceSubmenu title={hole.title} choice={hole.choice}>
              {hole.fill && <FillOpeningSubmenu fill={hole.fill} />}
            </ChoiceSubmenu>
          ) : (
            hole?.fill && (
              <ContextMenuSub>
                <ContextMenuSubTrigger>
                  <ActionLabel action={{ label: hole.title }} />
                </ContextMenuSubTrigger>
                <ContextMenuSubContent data-pdf-context-submenu={hole.title}>
                  <FillOpeningSubmenu fill={hole.fill} />
                </ContextMenuSubContent>
              </ContextMenuSub>
            )
          )}
          {edgeTags && <EdgeTagsSubmenu edgeTags={edgeTags} />}
        </>
      ),
    target.kind === 'page' && !!page?.length && (
      <ContextMenuSub>
        <ContextMenuSubTrigger>Page</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {page.map((entry, index) => (
            <Fragment key={entry.id}>
              {entry.separator && index > 0 && <ContextMenuSeparator />}
              <ContextMenuItem
                variant={entry.destructive ? 'destructive' : undefined}
                disabled={entry.disabled}
                onSelect={later(entry.run)}
              >
                {entry.label}
              </ContextMenuItem>
            </Fragment>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
    ),
    entries(structure.last),
  ].filter(Boolean)
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <ContextMenuSeparator />}
      {part}
    </Fragment>
  ))
}
