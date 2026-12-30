/**
 * The Agent activity tile (row "Agent activity"): a follower tile in the PDF app's bottom strip (as
 * the Cost tile) listing what an agent did this session with the takeoff guides: the indexes and
 * entries it read, the entries shown in tool results, the checklist items it resolved, its
 * suggestions and phase changes, newest first, with the time. Shows whether the agent followed the
 * guide. Built from house components only: the tile toolbar, `TreeRow`/`TreeRowList`, `IconButton`,
 * `Count` and the theme's tokens.
 */
import {
  BookMarked,
  BookOpen,
  Eraser,
  FileText,
  Layers,
  ListChecks,
  MessageSquarePlus,
} from 'lucide-react'
import { type ReactNode, useSyncExternalStore } from 'react'
import {
  agentActivity,
  clearAgentActivity,
  subscribeAgentActivity,
} from '../../agent/core/activity'
import { Count, countText } from '../../ui/components/count'
import { IconButton } from '../../ui/components/icon-button'
import { TileToolbar, TileToolbarTitle } from '../../ui/components/tile-toolbar'
import { TreeRow } from '../../ui/components/tree-row'
import { useExpandScope, useExpandState } from '../../ui/lib/expand/scope'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { type AgentActivityRowKind, agentActivityRows } from './activity-rows'

const ICONS: Record<AgentActivityRowKind, ReactNode> = {
  'guide-index': <BookOpen aria-hidden="true" />,
  'guide-entries': <FileText aria-hidden="true" />,
  'guide-block': <BookMarked aria-hidden="true" />,
  'checklist-resolved': <ListChecks aria-hidden="true" />,
  'guide-suggestion': <MessageSquarePlus aria-hidden="true" />,
  'phase-set': <Layers aria-hidden="true" />,
}

const useAgentActivity = () =>
  useSyncExternalStore(subscribeAgentActivity, agentActivity, agentActivity)

export function AgentActivityPanel() {
  const events = useAgentActivity()
  const rows = agentActivityRows(
    events,
    typeof navigator === 'undefined' ? undefined : navigator.language,
  )
  const open = useExpandState('open')
  const toggle = open.toggle
  const expandScope = useExpandScope({
    nodes: () =>
      rows.map((row) => ({
        id: row.id,
        parentId: null,
        hasChildren: row.entries.length > 0,
        open: open.isOpen(row.id),
      })),
    apply: open.apply,
  })
  return (
    <div className="flex h-full min-h-0 flex-col text-xs" data-pdf-agent-activity="">
      <TileToolbar>
        <TileToolbarTitle>
          Agent activity
          <span className="ml-2 font-normal text-muted-foreground tabular-nums">
            <Count
              value={rows.length}
              title={countText(rows.length, 'event', 'events')}
              testId="agent-activity-count"
            />
          </span>
        </TileToolbarTitle>
        <span aria-hidden className="flex-1" />
        <IconButton
          label="Clear agent activity"
          disabledReason={rows.length ? undefined : 'Nothing to clear'}
          onClick={() => clearAgentActivity()}
        >
          <Eraser />
        </IconButton>
      </TileToolbar>
      {rows.length ? (
        <div className="min-h-0 flex-1 overflow-auto p-1 pb-12" {...expandScope}>
          <TreeRowList
            items={rows}
            getKey={(row) => row.id}
            renderRow={(row) => (
              <TreeRow
                compact
                icon={ICONS[row.kind]}
                title={row.title}
                description={`${row.title} · ${row.at}`}
                secondary={<span className="tabular-nums">{row.time}</span>}
                rowProps={{ 'data-agent-activity-row': row.kind }}
                expandable={row.entries.length > 0}
                expandId={row.entries.length > 0 ? row.id : undefined}
                isOpen={open.isOpen(row.id)}
                onToggleOpen={() => toggle(row.id)}
                onRowClick={row.entries.length ? () => toggle(row.id) : undefined}
              >
                {row.entries.map((entry) => (
                  <TreeRow
                    key={entry.id}
                    compact
                    depth={1}
                    icon={<FileText aria-hidden="true" />}
                    title={entry.title}
                    secondary={entry.id}
                    rowProps={{ 'data-agent-activity-entry': entry.id }}
                  />
                ))}
              </TreeRow>
            )}
          />
        </div>
      ) : (
        <p className="m-0 px-3 py-2 text-muted-foreground" data-agent-activity-empty="">
          No agent activity yet. When an AI agent reads the takeoff guides or resolves checklist
          items in this window, it shows here.
        </p>
      )}
    </div>
  )
}
