/**
 * The overview's Checklist and Findings cards (project overview design; H14): the takeoff
 * checklist's items by status and the findings by kind with the latest ones, as the sidebar's
 * rows (`TreeRow compact`, a status as a Lucide icon in severity colours, counts in tabular
 * figures). Open, and a row, go to the PDF app's Set panel on the Checklist section or the Drawing
 * index (the set's findings). Read only.
 */
import { Circle, CircleCheck, CircleDot, CircleHelp, CircleMinus, Tag } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  CHECKLIST_STATUS_LABELS,
  CHECKLIST_STATUSES,
  type ChecklistStatus,
} from '../../guides/project-state'
import { Button } from '../components/button'
import { TreeRow } from '../components/tree-row'
import { cn } from '../lib/utils'
import type { ProjectOverview } from '../project-workspace'
import { Card, Empty } from './parts'

/** As the PDF sidebar's Checklist shows a status (`ChecklistStatusIcon`), in tokens only. */
const STATUS_ICONS: Record<ChecklistStatus, typeof Circle> = {
  open: Circle,
  found: CircleCheck,
  assumed: CircleDot,
  excluded: CircleMinus,
  rfi: CircleHelp,
}

const STATUS_CLASS: Record<ChecklistStatus, string> = {
  open: 'text-muted-foreground',
  found: 'text-good-600',
  assumed: 'text-[var(--severity-info-fg)]',
  excluded: 'text-muted-foreground',
  rfi: 'text-[var(--severity-warning-fg)]',
}

const openButton = (label: string, onOpen: () => void) => (
  <Button variant="ghost" size="xs" aria-label={`Open ${label}`} onClick={onOpen}>
    Open
  </Button>
)

const count = (value: ReactNode) => <span className="tabular-nums">{value}</span>

export function ChecklistCard({
  overview,
  onOpen,
  className,
}: {
  overview: ProjectOverview
  onOpen: () => void
  className?: string
}) {
  const { counts, total } = overview.takeoff
  const resolved = total - counts.open
  return (
    <Card title="Checklist" action={openButton('checklist', onOpen)} className={className}>
      {!total ? (
        <Empty>No takeoff checklist yet.</Empty>
      ) : (
        <div className="flex flex-col" data-project-checklist>
          <div className="flex flex-col gap-1 px-2 pb-1 text-xs">
            <div className="flex justify-between text-muted-foreground">
              <span>Resolved</span>
              {count(`${resolved} of ${total}`)}
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-info" style={{ width: `${(resolved / total) * 100}%` }} />
            </div>
          </div>
          {CHECKLIST_STATUSES.map((status) => {
            const Icon = STATUS_ICONS[status]
            return (
              <TreeRow
                key={status}
                compact
                connector={false}
                icon={<Icon aria-hidden className={STATUS_CLASS[status]} />}
                label={CHECKLIST_STATUS_LABELS[status]}
                secondary={count(counts[status])}
                rowProps={{ 'data-project-checklist-status': status }}
                onRowClick={onOpen}
              />
            )
          })}
        </div>
      )}
    </Card>
  )
}

export function FindingsCard({
  overview,
  onOpen,
  className,
}: {
  overview: ProjectOverview
  onOpen: () => void
  className?: string
}) {
  return (
    <Card title="Findings" action={openButton('findings', onOpen)} className={className}>
      {!overview.findings.length ? (
        <Empty>No findings recorded.</Empty>
      ) : (
        <div className="flex flex-col">
          {overview.findings.map((group) => (
            <TreeRow
              key={group.kind}
              compact
              connector={false}
              icon={<Tag aria-hidden />}
              label={group.label}
              secondary={count(
                group.confirmed ? `${group.count} · ${group.confirmed} confirmed` : group.count,
              )}
              rowProps={{ 'data-project-finding-kind': group.kind }}
              onRowClick={onOpen}
            />
          ))}
          {overview.latestFindings.length > 0 && (
            <>
              <h3 className="px-2 pt-2 pb-0.5 text-xs font-medium text-muted-foreground">Latest</h3>
              {overview.latestFindings.map((finding) => (
                <TreeRow
                  key={finding.id}
                  compact
                  connector={false}
                  label={finding.text}
                  secondary={finding.label}
                  rowClassName={cn('text-xs', !finding.confirmed && 'text-muted-foreground')}
                  rowProps={{ 'data-project-finding': finding.id }}
                  onRowClick={onOpen}
                />
              ))}
            </>
          )}
        </div>
      )}
    </Card>
  )
}
