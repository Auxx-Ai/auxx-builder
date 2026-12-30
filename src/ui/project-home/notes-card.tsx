/**
 * Home's Notes card (project Home; `PH-4`'s Home side; project overview design): the project's
 * notes, newest first, as the sidebar's rows (`TreeRow compact`): the note, its date and author,
 * and where it is pinned. New adds a row to type in at the top (no field until asked); a click
 * edits a note in place; its ⋯ removes it. Pinning a note (from a sheet region, a condition or an
 * estimate line) is `PH-4`'s.
 */
import { MessageSquareText, Pencil, Pin, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { ProjectDocument } from '../../persistence/project-document'
import { addNote, removeNote, updateNote } from '../../persistence/project-records'
import type { ProjectNotePin } from '../../project-records/records'
import { Button } from '../components/button'
import { TreeRow } from '../components/tree-row'
import { RowMenu, RowMenuItem, RowMenuSeparator } from '../row-menu'
import { InlineText } from './inline-text'
import { Card, Empty, formatDate, type ProjectEdit, ShowAll } from './parts'

/** How many notes the card shows before Show all. */
const NOTE_ROWS = 6

/** Where note pin `pin` is, in words; `names`: documents by id. */
function notePinLabel(pin: ProjectNotePin, names: ReadonlyMap<string, string>): string {
  if ('conditionId' in pin) return 'a condition'
  if ('estimateId' in pin) {
    const name = names.get(pin.estimateId) ?? 'an estimate'
    return pin.lineId ? `a line of ${name}` : name
  }
  const name = names.get(pin.documentId) ?? 'a drawing'
  return pin.region ? `a region of ${name}` : pin.pageId ? `a sheet of ${name}` : name
}

export function NotesCard({
  project,
  names,
  edit,
  className,
}: {
  project: ProjectDocument
  /** Document names by id (pins). */
  names: ReadonlyMap<string, string>
  edit: ProjectEdit
  className?: string
}) {
  const notes = [...(project.notes ?? [])].sort((a, b) => b.at.localeCompare(a.at))
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [all, setAll] = useState(false)
  const shown = all ? notes : notes.slice(0, NOTE_ROWS)
  return (
    <Card
      title="Notes"
      className={className}
      action={
        <Button
          variant="ghost"
          size="xs"
          aria-label="New note"
          onClick={() => {
            setEditing(null)
            setAdding(true)
          }}
        >
          <Plus />
          New
        </Button>
      }
    >
      {adding && (
        <TreeRow
          compact
          connector={false}
          titleContent={
            <InlineText
              value=""
              label="New note"
              placeholder="Write a note about the job…"
              onCommit={(text) => {
                setAdding(false)
                edit('Add note', (current) => addNote(current, { text }))
              }}
              onCancel={() => setAdding(false)}
            />
          }
        />
      )}
      {!notes.length && !adding && <Empty>No notes yet.</Empty>}
      {shown.map((note) => (
        <TreeRow
          key={note.id}
          compact
          connector={false}
          icon={<MessageSquareText />}
          rowProps={{ 'data-project-note': note.id }}
          titleContent={
            editing === note.id ? (
              <InlineText
                value={note.text}
                label="Edit note"
                multiline
                onCommit={(next) => {
                  setEditing(null)
                  edit('Edit note', (current) => updateNote(current, note.id, { text: next }))
                }}
                onCancel={() => setEditing(null)}
              />
            ) : undefined
          }
          label={
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{note.text}</span>
              <span className="flex min-w-0 items-center gap-x-2 text-xs text-muted-foreground [&_svg]:size-3">
                <span className="shrink-0">{formatDate(note.at)}</span>
                {note.author && <span className="truncate">{note.author}</span>}
                {note.pin && (
                  <span className="inline-flex min-w-0 items-center gap-0.5" data-project-note-pin>
                    <Pin />
                    <span className="truncate">{notePinLabel(note.pin, names)}</span>
                  </span>
                )}
              </span>
            </span>
          }
          ariaLabel={note.text}
          description={note.text}
          onRowClick={() => setEditing(note.id)}
          endActions={
            editing !== note.id && (
              <RowMenu label={`Note actions ${note.text}`}>
                <RowMenuItem onSelect={() => setEditing(note.id)}>
                  <Pencil />
                  Edit
                </RowMenuItem>
                <RowMenuSeparator />
                <RowMenuItem
                  variant="destructive"
                  onSelect={() => edit('Remove note', (current) => removeNote(current, note.id))}
                >
                  <Trash2 />
                  Remove note
                </RowMenuItem>
              </RowMenu>
            )
          }
        />
      ))}
      <ShowAll count={notes.length} limit={NOTE_ROWS} all={all} onToggle={() => setAll(!all)} />
    </Card>
  )
}
