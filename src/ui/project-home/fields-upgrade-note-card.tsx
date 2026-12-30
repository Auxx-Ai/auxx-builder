/**
 * The project's "What changed on upgrade" note on Home: what project schema 43
 * (`upgrade-project-v42.ts`) dropped or merged when the project's takeoff became fields, one line
 * each, heading the page as the Next step card does. Dismiss removes `fieldsUpgradeNote` from the
 * project (one edit), so it shows once. The PDF's own note is
 * `src/pdf/app/fields-upgrade-note.tsx`.
 */
import { X } from 'lucide-react'
import type { ProjectDocument } from '../../persistence/project-document'
import { IconButton } from '../components/icon-button'
import type { ProjectEdit } from './parts'

/** The sentence under the title, of a project's note and an open PDF's alike. */
export const FIELDS_UPGRADE_NOTE_SUMMARY =
  'Categories, inputs, properties and Formulas are now fields. This is what could not move as it was.'

/** `project` without its upgrade note. */
export function withoutFieldsUpgradeNote(project: ProjectDocument): ProjectDocument {
  const { fieldsUpgradeNote: _note, ...rest } = project
  return rest
}

export function FieldsUpgradeNoteCard({
  project,
  edit,
}: {
  project: ProjectDocument
  edit: ProjectEdit
}) {
  const lines = project.fieldsUpgradeNote
  if (!lines?.length) return null
  return (
    <section
      aria-label="What changed on upgrade"
      data-testid="project-fields-upgrade-note"
      className="mx-auto mt-0! mb-3 flex max-w-6xl flex-col gap-1.5 rounded-xl border border-border bg-background p-3 shadow-xs"
    >
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 truncate text-sm font-medium">What changed on upgrade</h2>
        <IconButton
          label="Dismiss"
          size="icon-xs"
          className="ml-auto"
          data-testid="project-fields-upgrade-note-dismiss"
          onClick={() => edit('Dismiss the upgrade note', withoutFieldsUpgradeNote)}
        >
          <X />
        </IconButton>
      </div>
      <p className="text-xs text-muted-foreground">{FIELDS_UPGRADE_NOTE_SUMMARY}</p>
      <ul className="flex max-h-48 list-disc flex-col gap-1 overflow-y-auto pl-5 text-sm">
        {lines.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
    </section>
  )
}
