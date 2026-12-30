/**
 * The overview's Team card ("project dashboard should show list of team members (max 5 and rest via
 * show more)"): the people on the project's team as the sidebar's rows (`TreeRow compact`), each
 * with their initials, name and job role, and for a cloud project their role on it; the first
 * `TEAM_CARD_LIMIT`, then Show all (`ShowAll`). Manage opens Project settings › Team. Read only.
 */
import { useState } from 'react'
import { teamInitials } from '../../project-records/team'
import { Button } from '../components/button'
import { TreeRow } from '../components/tree-row'
import { Card, Empty, ShowAll } from './parts'

/** How many people the card shows before Show all. */
export const TEAM_CARD_LIMIT = 5

/** One person as the card shows them. */
export interface TeamCardPerson {
  key: string
  name: string
  email?: string
  jobRole?: string
  /** Their role on a cloud project in words ("Editor"); absent locally. */
  role?: string
}

export function TeamCard({
  people,
  onManage,
  className,
}: {
  people: readonly TeamCardPerson[]
  /** Opens Project settings › Team. */
  onManage: () => void
  className?: string
}) {
  const [all, setAll] = useState(false)
  const shown = all ? people : people.slice(0, TEAM_CARD_LIMIT)
  return (
    <Card
      title="Team"
      className={className}
      action={
        <Button
          variant="ghost"
          size="xs"
          aria-label="Manage team"
          data-testid="project-home-team-manage"
          onClick={onManage}
        >
          Manage
        </Button>
      }
    >
      <div className="flex flex-col" data-testid="project-home-team">
        {people.length === 0 ? (
          <Empty>No one on the team yet.</Empty>
        ) : (
          shown.map((person) => (
            <TreeRow
              key={person.key}
              compact
              connector={false}
              icon={
                <span
                  aria-hidden
                  className="grid size-5 shrink-0 place-items-center rounded-full bg-primary-200 text-[9px] font-medium text-foreground"
                >
                  {teamInitials(person.name, person.email)}
                </span>
              }
              label={person.name}
              secondary={[person.jobRole, person.role].filter(Boolean).join(' · ') || undefined}
              {...(person.email && { description: person.email })}
              rowProps={{ 'data-project-team-member': person.key }}
              onRowClick={onManage}
            />
          ))
        )}
        <ShowAll
          count={people.length}
          limit={TEAM_CARD_LIMIT}
          all={all}
          onToggle={() => setAll((before) => !before)}
        />
      </div>
    </Card>
  )
}
