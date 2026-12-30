/**
 * Home's Scope card (project Home; `PH-3`'s Home side; project overview design): the project's
 * scope items under their kind (inclusions, exclusions, qualifications, clarifications), as the
 * sidebar's sections (`SectionRow`, the kind's count) and rows (`TreeRow compact`), each edited in
 * place (a click, or Edit in its ⋯ menu), moved among its kind (by its grip, or from its ⋯ menu) or
 * removed. New › a kind adds a row to type in, last in that kind. An item a checklist item keeps in
 * step says so. Every change is one step of the project's history.
 */
import {
  ChevronDown,
  CircleAlert,
  CircleMinus,
  CirclePlus,
  Info,
  ListChecks,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { useState } from 'react'
import { PDF_ONLY } from '../../config/app-edition'
import type { ProjectDocument } from '../../persistence/project-document'
import {
  addScopeItem,
  removeScopeItem,
  reorderScopeItems,
  updateScopeItem,
} from '../../persistence/project-records'
import { SCOPE_KINDS, type ScopeKind } from '../../project-records/records'
import { Button } from '../components/button'
import { DragCard } from '../components/drag-ghost'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/dropdown-menu'
import { ReorderList } from '../components/reorder-list'
import { SectionRow } from '../components/section-row'
import { TreeRow, TreeRowGrip } from '../components/tree-row'
import { reorderIds } from '../hooks/reorder'
import { moveMenuEntries, RowMenu, RowMenuItem, RowMenuSeparator } from '../row-menu'
import { InlineText } from './inline-text'
import { Card, Empty, type ProjectEdit } from './parts'

const SCOPE_KIND_LABELS: Readonly<Record<ScopeKind, [string, string]>> = {
  inclusion: ['Inclusion', 'Inclusions'],
  exclusion: ['Exclusion', 'Exclusions'],
  qualification: ['Qualification', 'Qualifications'],
  clarification: ['Clarification', 'Clarifications'],
}

const SCOPE_KIND_ICONS: Readonly<Record<ScopeKind, typeof Info>> = {
  inclusion: CirclePlus,
  exclusion: CircleMinus,
  qualification: CircleAlert,
  clarification: Info,
}

/**
 * The ids of `items` (in order) with the items of `kind` put in the order of `kindIds` (their ids
 * after a move among their kind), in the places that kind holds, so other kinds keep theirs.
 */
export function scopeOrder(
  items: readonly { id: string; kind: ScopeKind; order: number }[],
  kind: ScopeKind,
  kindIds: readonly string[],
): string[] {
  const queue = [...kindIds]
  return [...items]
    .sort((a, b) => a.order - b.order)
    .map((item) => (item.kind === kind ? (queue.shift() ?? item.id) : item.id))
}

export function ScopeCard({
  project,
  edit,
  className,
}: {
  project: ProjectDocument
  edit: ProjectEdit
  className?: string
}) {
  const items = [...(project.scope ?? [])].sort((a, b) => a.order - b.order)
  const [editing, setEditing] = useState<string | null>(null)
  /** The kind a new item is being typed in (New › a kind). */
  const [adding, setAdding] = useState<ScopeKind | null>(null)
  const [closed, setClosed] = useState<ReadonlySet<ScopeKind>>(new Set())
  const toggle = (kind: ScopeKind) =>
    setClosed((before) => {
      const next = new Set(before)
      if (!next.delete(kind)) next.add(kind)
      return next
    })
  const startAdding = (kind: ScopeKind) => {
    setEditing(null)
    setAdding(kind)
    setClosed((before) => {
      const next = new Set(before)
      next.delete(kind)
      return next
    })
  }
  /** Item `id` to `toIndex` among the items of its kind, `kindIds` (RO3). */
  const move = (kindIds: readonly string[], id: string, toIndex: number) => {
    const kind = items.find((item) => item.id === id)?.kind
    if (!kind) return
    const ids = scopeOrder(items, kind, reorderIds(kindIds, [id], toIndex))
    edit('Move scope item', (current) => reorderScopeItems(current, ids))
  }
  const newMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="xs" aria-label="New scope item">
          <Plus />
          New
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {SCOPE_KINDS.map((kind) => {
          const Icon = SCOPE_KIND_ICONS[kind]
          return (
            <DropdownMenuItem key={kind} onSelect={() => startAdding(kind)}>
              <Icon />
              {SCOPE_KIND_LABELS[kind][0]}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <Card title="Scope" action={newMenu} className={className}>
      {!items.length && !adding && (
        <Empty>No scope items yet{PDF_ONLY ? '.' : ': every bid of the project shows them.'}</Empty>
      )}
      {SCOPE_KINDS.map((group) => {
        const rows = items.filter((item) => item.kind === group)
        if (!rows.length && adding !== group) return null
        const rowIds = rows.map((item) => item.id)
        const Icon = SCOPE_KIND_ICONS[group]
        const noun = SCOPE_KIND_LABELS[group][0].toLowerCase()
        return (
          <div key={group} data-project-scope-kind={group}>
            <SectionRow
              label={SCOPE_KIND_LABELS[group][1]}
              icon={<Icon />}
              secondary={<span className="tabular-nums">{rows.length}</span>}
              open={!closed.has(group)}
              onToggle={() => toggle(group)}
              nested
            >
              <ReorderList
                ids={rowIds}
                disabled={editing !== null || adding !== null}
                onMove={([id], toIndex) => move(rowIds, id, toIndex)}
                renderGhost={(id) => (
                  <DragCard
                    key={id}
                    icon={<ListChecks />}
                    name={rows.find((item) => item.id === id)?.text ?? ''}
                  />
                )}
                className="flex flex-col"
              >
                {rows.map((item, index) => (
                  <TreeRow
                    key={item.id}
                    compact
                    depth={1}
                    connector={false}
                    icon={<TreeRowGrip label={`Reorder ${item.text}`} />}
                    rowProps={{
                      'data-project-scope-item': item.id,
                      'data-list-drag-row': item.id,
                    }}
                    titleContent={
                      editing === item.id ? (
                        <InlineText
                          value={item.text}
                          label={`Edit ${noun}`}
                          multiline
                          onCommit={(next) => {
                            setEditing(null)
                            edit('Edit scope item', (current) =>
                              updateScopeItem(current, item.id, { text: next }),
                            )
                          }}
                          onCancel={() => setEditing(null)}
                        />
                      ) : undefined
                    }
                    label={item.text}
                    description={item.text}
                    secondary={item.source ? 'From checklist' : undefined}
                    onRowClick={() => setEditing(item.id)}
                    endActions={
                      editing !== item.id && (
                        <RowMenu
                          label={`Scope item actions ${item.text}`}
                          entries={moveMenuEntries({
                            index,
                            count: rows.length,
                            onMove: (toIndex) => move(rowIds, item.id, toIndex),
                          })}
                        >
                          <RowMenuItem onSelect={() => setEditing(item.id)}>
                            <Pencil />
                            Edit
                          </RowMenuItem>
                          <RowMenuSeparator />
                          <RowMenuItem
                            variant="destructive"
                            onSelect={() =>
                              edit('Remove scope item', (current) =>
                                removeScopeItem(current, item.id),
                              )
                            }
                          >
                            <Trash2 />
                            Remove scope item
                          </RowMenuItem>
                        </RowMenu>
                      )
                    }
                  />
                ))}
              </ReorderList>
              {adding === group && (
                <TreeRow
                  compact
                  depth={1}
                  connector={false}
                  titleContent={
                    <InlineText
                      value=""
                      label={`New ${noun}`}
                      placeholder={`Add ${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}…`}
                      onCommit={(text) => {
                        setAdding(null)
                        edit('Add scope item', (current) =>
                          addScopeItem(current, { kind: group, text }),
                        )
                      }}
                      onCancel={() => setAdding(null)}
                    />
                  }
                />
              )}
            </SectionRow>
          </div>
        )
      })}
    </Card>
  )
}
