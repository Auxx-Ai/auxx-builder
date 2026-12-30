/**
 * The Project card's contacts (project Home; `PH-7`'s Home side; project overview design): the
 * project's picks of the Company directory as the sidebar's rows (`TreeRow compact`), each its
 * company, its role and the people on this job, with mail and call buttons for the first one the
 * directory keeps an email or phone for; then schema 14's contacts not yet moved into the
 * directory. Project › Contacts adds, changes and reorders them.
 */
import { Building2, Mail, Phone } from 'lucide-react'
import { companyById, type CompanyDirectoryDocument, personById } from '../../directory'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ContactRole } from '../../project-records/records'
import { Button } from '../components/button'
import { TreeRow } from '../components/tree-row'
import { Empty } from './parts'

export const CONTACT_ROLE_LABELS: Readonly<Record<ContactRole, string>> = {
  client: 'Client',
  gc: 'GC',
  architect: 'Architect',
  engineer: 'Engineer',
  owner: 'Owner',
  subcontractor: 'Subcontractor',
  other: 'Other',
}

/** How many contacts the Project card lists (Project › Contacts has them all). */
export const CONTACT_ROWS = 3

const reach = (kind: 'mail' | 'call', value: string, who: string) => (
  <Button
    asChild
    variant="ghost"
    size="icon-xs"
    aria-label={`${kind === 'mail' ? 'Email' : 'Call'} ${who}`}
    title={value}
  >
    <a href={`${kind === 'mail' ? 'mailto' : 'tel'}:${value}`}>
      {kind === 'mail' ? <Mail /> : <Phone />}
    </a>
  </Button>
)

export function ContactRows({
  project,
  directory,
  onViewAll,
}: {
  project: ProjectDocument
  /** The library's Company directory; null while it is read or when there is none. */
  directory: CompanyDirectoryDocument | null
  /** A row's click: Project › Contacts; absent: no shell's settings dialog listens. */
  onViewAll?: () => void
}) {
  const picks = project.contacts ?? []
  const legacy = project.legacyContacts ?? []
  if (!picks.length && !legacy.length) return <Empty>No contacts yet.</Empty>
  return (
    <div className="flex flex-col">
      {picks.slice(0, CONTACT_ROWS).map((pick) => {
        const company = directory ? companyById(directory, pick.companyId) : undefined
        const name = company?.name ?? (directory ? 'Company not in the directory' : 'Company')
        const people = company
          ? (pick.personIds ?? []).flatMap((id) => personById(company, id) ?? [])
          : []
        const email = people.find((person) => person.email)?.email ?? company?.email
        const phone = people.find((person) => person.phone)?.phone ?? company?.phone
        return (
          <TreeRow
            key={pick.id}
            compact
            connector={false}
            icon={<Building2 />}
            rowProps={{ 'data-project-contact': pick.id }}
            label={
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{name}</span>
                {people.length > 0 && (
                  <span className="truncate text-xs text-muted-foreground">
                    {people.map((person) => person.name).join(', ')}
                  </span>
                )}
              </span>
            }
            ariaLabel={name}
            secondary={CONTACT_ROLE_LABELS[pick.role]}
            onRowClick={onViewAll}
            trailing={
              (email || phone) && (
                <>
                  {email && reach('mail', email, name)}
                  {phone && reach('call', phone, name)}
                </>
              )
            }
          />
        )
      })}
      {legacy.slice(0, Math.max(0, CONTACT_ROWS - picks.length)).map((contact) => (
        <TreeRow
          key={contact.id}
          compact
          connector={false}
          icon={<Building2 />}
          rowProps={{ 'data-project-legacy-contact': contact.id }}
          rowClassName="text-muted-foreground"
          label={contact.person ? `${contact.company} · ${contact.person}` : contact.company}
          secondary={CONTACT_ROLE_LABELS[contact.role]}
          onRowClick={onViewAll}
        />
      ))}
    </div>
  )
}
