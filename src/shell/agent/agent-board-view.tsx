/**
 * The conversation's board in the Agent panel (agent token budget): an estimate done by a team of
 * sub-agents, its tasks grouped by discipline with role, scope, status and cost. It sits above the
 * messages and doubles as the progress report; it is drawn like the sub-agent cards (`SubAgentCard`
 * in `./agent-panel-view.tsx`). Open while something runs, folded to its headline otherwise; the
 * toggle remembers the person's choice.
 */
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  CirclePause,
  LayoutList,
} from 'lucide-react'
import { useState } from 'react'
import { formatAgentCost } from './agent-panel-view'
import {
  type AgentBoardRow,
  agentBoardActive,
  agentBoardCost,
  agentBoardGroups,
  agentBoardHeadline,
} from './board'

function StatusIcon({ status }: { status: AgentBoardRow['status'] }) {
  if (status === 'running') {
    return (
      <span
        className="agent-panel-spin size-3 shrink-0 rounded-full border-2 border-info border-r-transparent"
        aria-label="Running"
      />
    )
  }
  if (status === 'done')
    return <Check className="shrink-0 text-[rgb(var(--good-600))]" aria-label="Done" />
  if (status === 'failed')
    return <CircleAlert className="shrink-0 text-destructive" aria-label="Failed" />
  if (status === 'stopped')
    return <CirclePause className="shrink-0 text-warning" aria-label="Stopped" />
  return <CircleDashed className="shrink-0 text-muted-foreground" aria-label="Planned" />
}

const ROLE_LABELS: Readonly<Record<string, string>> = {
  indexer: 'Index',
  takeoff: 'Takeoff',
  'takeoff-simple': 'Takeoff',
  checker: 'Check',
  'spec-reader': 'Specs',
  pricer: 'Price',
}

function TaskRow({ row }: { row: AgentBoardRow }) {
  return (
    <li
      className="flex min-w-0 items-center gap-1.5"
      data-agent-board-task={row.id}
      data-status={row.status}
      title={`${row.id} · ${row.status}${row.steps ? ` · ${row.steps} steps` : ''}`}
    >
      <StatusIcon status={row.status} />
      <span className="shrink-0 rounded bg-muted px-1 text-[11px] text-muted-foreground">
        {ROLE_LABELS[row.role] ?? row.role}
      </span>
      <span className="truncate">{row.title}</span>
      {row.scope && <span className="truncate text-muted-foreground">{row.scope}</span>}
      <span className="ml-auto shrink-0 text-muted-foreground">
        {row.cost > 0 ? formatAgentCost(row.cost) : ''}
      </span>
    </li>
  )
}

export function AgentBoard({ rows }: { rows: readonly AgentBoardRow[] | undefined }) {
  const [open, setOpen] = useState<boolean | null>(null)
  if (!rows?.length) return null
  const shown = open ?? agentBoardActive(rows)
  const cost = agentBoardCost(rows)
  const bodyId = 'agent-board-body'
  return (
    <section
      className="mx-3 mt-2 flex shrink-0 flex-col gap-1 rounded-md border border-border bg-background px-2 py-1.5 text-xs [&_svg]:size-3.5"
      aria-label="Board"
      data-agent-board={agentBoardActive(rows) ? 'active' : 'idle'}
    >
      <button
        type="button"
        className="flex min-w-0 items-center gap-1.5 text-left"
        aria-expanded={shown}
        aria-controls={bodyId}
        onClick={() => setOpen(!shown)}
      >
        {shown ? <ChevronDown /> : <ChevronRight />}
        <LayoutList className="text-info" />
        <span className="font-medium">Board</span>
        <span className="truncate text-muted-foreground" data-agent-board-headline="">
          {agentBoardHeadline(rows)}
        </span>
        <span className="ml-auto shrink-0 text-muted-foreground">
          {cost > 0 ? formatAgentCost(cost) : ''}
        </span>
      </button>
      {shown && (
        <div id={bodyId} className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
          {agentBoardGroups(rows).map((group) => (
            <div key={group.label} data-agent-board-group={group.label}>
              <p className="flex items-center gap-1 font-medium">
                {group.label}
                <span className="font-normal text-muted-foreground">
                  {group.done}/{group.rows.length}
                  {group.cost > 0 ? ` · ${formatAgentCost(group.cost)}` : ''}
                </span>
              </p>
              <ul className="flex flex-col gap-0.5 pl-1">
                {group.rows.map((row) => (
                  <TaskRow key={row.id} row={row} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
