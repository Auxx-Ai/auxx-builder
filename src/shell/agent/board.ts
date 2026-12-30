/**
 * The conversation's board as the panel groups it (agent token budget): an estimate done by a team
 * of sub-agents, its tasks grouped by discipline with counts and cost. Pure, so it is tested
 * without React; `./agent-board-view.tsx` draws it.
 */
import type { AgentBoardRow } from './chat-wire'

export type { AgentBoardRow }

export interface AgentBoardGroup {
  /** The discipline's name as shown ("Concrete"); tasks of no discipline are "Set up". */
  label: string
  rows: readonly AgentBoardRow[]
  done: number
  cost: number
}

const ORDER: Readonly<Record<AgentBoardRow['status'], number>> = {
  running: 0,
  failed: 1,
  stopped: 2,
  planned: 3,
  done: 4,
}

const title = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text)

/** The rows by discipline, in the order each discipline first appears; tasks keep the board's order. */
export function agentBoardGroups(rows: readonly AgentBoardRow[]): AgentBoardGroup[] {
  const groups = new Map<string, AgentBoardRow[]>()
  for (const row of rows) {
    const key = row.discipline ? title(row.discipline) : 'Set up'
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return [...groups].map(([label, list]) => ({
    label,
    rows: list,
    done: list.filter((row) => row.status === 'done').length,
    cost: list.reduce((sum, row) => sum + row.cost, 0),
  }))
}

/** The board's header line: "6 tasks · 2 running · 3 done". */
export function agentBoardHeadline(rows: readonly AgentBoardRow[]): string {
  const count = (status: AgentBoardRow['status']) =>
    rows.filter((row) => row.status === status).length
  const parts = [`${rows.length} task${rows.length === 1 ? '' : 's'}`]
  for (const status of Object.keys(ORDER) as AgentBoardRow['status'][]) {
    const n = count(status)
    if (n && status !== 'planned') parts.push(`${n} ${status}`)
  }
  return parts.join(' · ')
}

/** Approximate dollars the board's tasks spent. */
export function agentBoardCost(rows: readonly AgentBoardRow[]): number {
  return rows.reduce((sum, row) => sum + row.cost, 0)
}

/** Whether the person needs to look: something running, failed or stopped. */
export function agentBoardActive(rows: readonly AgentBoardRow[]): boolean {
  return rows.some((row) => row.status !== 'done' && row.status !== 'planned')
}
