/**
 * The overview's Project card (project overview design; H8, H10, H18): the project's info as
 * Project › General keeps it, set out for reading: the client, the site's address and the bid date
 * (with how far off it is) as lines with an icon, the project type and the pricing location (the
 * tag the Estimator's rate tables match) as tags; then its contacts (`ContactRows`) and, once a
 * bid is won, its job (the job's number when it is not the project's, flagged, `jobNumberDiffers`;
 * its name, the date of its actuals and whether it is complete). The project's number is in the
 * overview's header. Edit opens Project › General, View all Project › Contacts.
 */
import { Briefcase, Building2, CalendarDays, MapPin, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { PDF_ONLY } from '../../config/app-edition'
import type { CompanyDirectoryDocument } from '../../directory'
import type { ProjectDocument } from '../../persistence/project-document'
import { jobNumberDiffers } from '../../persistence/project-records'
import { Button } from '../components/button'
import { CONTACT_ROWS, ContactRows } from './contacts-card'
import { Card, Empty, formatDate } from './parts'

const DAY_MS = 24 * 60 * 60 * 1000

/** How far plain date `iso` ("2026-11-04") is from today, in words; empty when it is not one. */
export function daysFromToday(iso: string, today = new Date()): string {
  const day = new Date(`${iso}T00:00`)
  if (Number.isNaN(day.getTime())) return ''
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const days = Math.round((day.getTime() - start.getTime()) / DAY_MS)
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  return days > 0 ? `in ${days} days` : `${-days} days ago`
}

/** A line of the card: an icon, the text, and a muted line under it. */
const line = (icon: ReactNode, text: ReactNode, under?: ReactNode, attribute?: string) => (
  <div
    className="flex min-w-0 items-start gap-2 px-2 py-1 text-sm [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
    data-project-info={attribute}
  >
    {icon}
    <div className="flex min-w-0 flex-col">
      <span className="truncate">{text}</span>
      {under && <span className="truncate text-xs text-muted-foreground">{under}</span>}
    </div>
  </div>
)

const tag = (text: string, title: string, attribute: string) => (
  <span
    title={title}
    data-project-info={attribute}
    className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
  >
    {text}
  </span>
)

const heading = (title: string, action?: ReactNode) => (
  <div className="flex min-h-7 items-center justify-between gap-2 border-t border-border px-1 pt-2 mt-2">
    <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
    {action}
  </div>
)

export function InfoCard({
  project,
  directory,
  onEdit,
  onContacts,
  className,
}: {
  project: ProjectDocument
  directory: CompanyDirectoryDocument | null
  /** Project › General; absent: no Edit. */
  onEdit?: () => void
  /** Project › Contacts; absent: no View all. */
  onContacts?: () => void
  className?: string
}) {
  const info = project.info
  const job = project.job
  const client = info?.client?.trim()
  const address = info?.address?.trim()
  const bidDate = info?.bidDate?.trim()
  const projectType = info?.projectType?.trim()
  const location = info?.location?.trim()
  const anything = client || address || bidDate || projectType || location
  const contacts = (project.contacts?.length ?? 0) + (project.legacyContacts?.length ?? 0)
  const differs = jobNumberDiffers(project)
  return (
    <Card
      title="Project"
      className={className}
      action={
        onEdit && (
          <Button variant="ghost" size="xs" aria-label="Edit project info" onClick={onEdit}>
            Edit
          </Button>
        )
      }
    >
      <div className="flex flex-col" data-testid="project-overview-info">
        {!anything && <Empty>No client, address or bid date yet.</Empty>}
        {client &&
          line(<Building2 />, <span className="font-medium">{client}</span>, 'Client', 'client')}
        {address && line(<MapPin />, address, 'Site', 'address')}
        {bidDate &&
          line(<CalendarDays />, `Bid ${formatDate(bidDate)}`, daysFromToday(bidDate), 'bid-date')}
        {(projectType || location) && (
          <div className="flex flex-wrap gap-1 px-2 pt-1">
            {projectType && tag(projectType, 'Project type', 'project-type')}
            {location &&
              tag(location, PDF_ONLY ? 'Location' : 'Pricing location (rate tables)', 'location')}
          </div>
        )}
      </div>
      {heading(
        'Contacts',
        onContacts && (
          <Button variant="ghost" size="xs" aria-label="Edit contacts" onClick={onContacts}>
            {contacts > CONTACT_ROWS ? `View all ${contacts}` : 'Edit'}
          </Button>
        ),
      )}
      <ContactRows project={project} directory={directory} onViewAll={onContacts} />
      {job && (
        <>
          {heading('Job')}
          {line(
            <Briefcase />,
            <>
              {job.name || 'Job'}
              {differs && (
                <span className="ml-1.5 text-muted-foreground tabular-nums">
                  {job.number?.trim()}
                </span>
              )}
            </>,
            [
              job.complete ? 'Complete' : 'Open',
              job.asOf && `actuals as of ${formatDate(job.asOf)}`,
            ]
              .filter(Boolean)
              .join(' · '),
            'job',
          )}
        </>
      )}
      {differs && (
        <p
          className="flex items-start gap-1 px-2 pt-1 text-xs text-amber-700 dark:text-amber-400 [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0"
          data-project-job-number-differs
        >
          <TriangleAlert />
          The job's number {job?.number?.trim()} is not the project's number
          {info?.number?.trim() ? ` (${info.number.trim()})` : ''}.
        </p>
      )}
    </Card>
  )
}
