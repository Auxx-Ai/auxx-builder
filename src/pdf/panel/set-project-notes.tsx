/**
 * The Set panel's Guide adjustments, formerly Project notes ("Layers" 3, UI table "Project notes";
 * renamed by project-home-and-shared-records.md): the project layer of the set's takeoff guides.
 * Its rows are the notes added for this job and the company guide's entries switched off here; the
 * section header's one button adds a note, the ⋯ menu switches an entry off. Every edit goes
 * through `src/guides/layer-edit.ts` (`../set/guide-edits.ts`) and the Set session's `edit`.
 *
 * Inside the shell, once the project lists its guides, the section is a short link instead: one row
 * per guide the project uses with its project changes, each opening the guide as the project sees
 * it (`openProjectGuide`, the one place for project changes). Without the shell's view (the embed,
 * a test) the editor above stays.
 */
import { EyeOff, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { useMemo, useState } from 'react'
import {
  entriesAcross,
  GUIDE_ENTRY_KIND_LABELS,
  GUIDE_ENTRY_KINDS,
  type GuideEntry,
  type GuideEntryKind,
  guideDisciplineLabel,
  type MergedGuide,
  mergedLibraryGuides,
  projectGuidesUsed,
} from '../../guides'
import type { LibraryStore } from '../../platform/platform'
import { DropdownMenuItem } from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { Textarea } from '../../ui/components/textarea'
import { TreeRow, TreeRowButton } from '../../ui/components/tree-row'
import {
  DocumentDialog,
  DocumentDialogActions,
  DocumentDialogBody,
} from '../../ui/document-dialog-parts'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { settingsDialogFieldPanel } from '../../ui/field-panel-presets'
import { useConfirm } from '../../ui/hooks/use-confirm'
import { RecordPicker } from '../../ui/record-picker'
import { changesText } from '../../ui/project-home/project-guides'
import {
  openProjectGuide,
  useLibraryGuides,
  useProjectGuideViewAvailable,
} from '../../ui/project-home/use-project-guides'
import type { ProjectDocument } from '../../persistence/project-document'
import {
  addProjectNote,
  nextProjectNoteId,
  type ProjectNoteRow,
  projectNoteRows,
  removeProjectNote,
  setProjectEntryOff,
} from '../project/guide-edits'
import type { PdfSetSession } from '../project/session'
import { Count, countText } from './count'
import { SectionRow } from './section-row'
import { usePdfSidebarSectionOpen } from './sidebar-sections'

export function PdfSetProjectNotes({
  session,
  set,
  library,
  refused,
  stepEdit,
}: {
  session: PdfSetSession
  set: ProjectDocument
  library: LibraryStore
  refused(message: string): void
  /** Each edit as one undoable step of the set's own history (`SetEditor`); absent: at once. */
  stepEdit?: (label: string, change: (set: ProjectDocument) => ProjectDocument) => void
}) {
  const [open, setOpen] = usePdfSidebarSectionOpen('setNotes')
  // The library's guides merged without project layers: the project's listed guides when its list
  // is resolved (PG9), else company over starter and starters for the rest; [] while read.
  const companies = useLibraryGuides(library)
  const used = set.guides?.used
  const guides = useMemo(
    () => mergedLibraryGuides(companies, used ? { used } : undefined),
    [companies, used],
  )
  const linked = useProjectGuideViewAvailable() && !!used
  const [adding, setAdding] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [confirm, ConfirmDialog] = useConfirm()
  const rows = projectNoteRows(set)
  const edit = (label: string, change: (current: ProjectDocument) => ProjectDocument) =>
    stepEdit
      ? stepEdit(label, change)
      : void session.edit(change).then((refusal) => {
          if (refusal) refused(refusal)
        })
  const titleOf = (id: string) => entriesAcross(guides, [id])[0]?.merged.entry.title ?? id

  const row = (item: ProjectNoteRow) => {
    const discipline = guideDisciplineLabel(item.discipline)
    if (item.kind === 'note') {
      const { entry } = item
      return (
        <TreeRow
          key={`note-${item.discipline}-${entry.id}`}
          compact
          depth={1}
          icon={<SidebarIcon id="guide-note" />}
          label={<span className="truncate">{entry.title}</span>}
          ariaLabel={`Guide note ${entry.title}`}
          description={`${discipline} · ${GUIDE_ENTRY_KIND_LABELS[entry.kind].one}${entry.summary ? `: ${entry.summary}` : ''}`}
          actions={
            <TreeRowButton
              variant="destructive"
              aria-label={`Remove note ${entry.title}`}
              tooltipText="Remove note"
              onClick={() =>
                void confirm({
                  title: 'Remove guide note?',
                  description: `“${entry.title}” is removed from this project's notes.`,
                  confirmText: 'Remove',
                  destructive: true,
                }).then((answer) => {
                  if (answer === true)
                    edit('Remove guide note', (current) =>
                      removeProjectNote(current, item.discipline, entry.id),
                    )
                })
              }
            >
              <Trash2 />
            </TreeRowButton>
          }
        />
      )
    }
    const title = titleOf(item.entryId)
    return (
      <TreeRow
        key={`off-${item.discipline}-${item.entryId}`}
        compact
        depth={1}
        icon={<EyeOff aria-hidden="true" />}
        label={<span className="truncate text-muted-foreground">{title}</span>}
        ariaLabel={`Switched off ${title}`}
        description={`${item.entryId} of the ${discipline} guide is not served for this project.`}
        secondary="off"
        secondaryPlacement="title"
        actions={
          <TreeRowButton
            aria-label={`Switch ${title} back on`}
            tooltipText="Switch back on"
            onClick={() =>
              edit(`Switch ${item.entryId} back on`, (current) =>
                setProjectEntryOff(current, item.discipline, item.entryId, false),
              )
            }
          >
            <RotateCcw />
          </TreeRowButton>
        }
      />
    )
  }

  if (linked) {
    const usedRows = projectGuidesUsed(set.guides, companies)
    return (
      <SectionRow
        sectionId="setNotes"
        label="Guide adjustments"
        icon={<SidebarIcon id="guide-notes" />}
        open={open}
        onToggle={() => setOpen(!open)}
        description="This project's changes to its takeoff guides: open a guide to change them"
        secondary={
          <Count value={usedRows.length} title={countText(usedRows.length, 'guide', 'guides')} />
        }
      >
        <div role="list" aria-label="Guide adjustments" data-testid="pdf-set-project-notes">
          {usedRows.length ? (
            usedRows.map((row) => {
              const name = row.guide?.name ?? `${guideDisciplineLabel(row.discipline)} guide`
              return (
                <div role="listitem" key={row.guideId}>
                  <TreeRow
                    compact
                    depth={1}
                    icon={<SidebarIcon id="guide-notes" />}
                    label={<span className="truncate">{name}</span>}
                    ariaLabel={`Open ${name} as this project sees it`}
                    secondary={changesText(row.changes)}
                    description={
                      row.guide
                        ? 'Open the guide with this project’s changes'
                        : 'The library has no such guide'
                    }
                    disabled={!row.guide}
                    onRowClick={() => openProjectGuide(set.documentId, row.guideId)}
                  />
                </div>
              )
            })
          ) : (
            <p className="panel-empty">No guides in this project; add them on the project’s Home</p>
          )}
        </div>
      </SectionRow>
    )
  }

  return (
    <>
      <SectionRow
        sectionId="setNotes"
        label="Guide adjustments"
        icon={<SidebarIcon id="guide-notes" />}
        open={open}
        onToggle={() => setOpen(!open)}
        description="Notes and switched-off entries for this job's takeoff guides"
        secondary={<Count value={rows.length} title={countText(rows.length, 'note', 'notes')} />}
        actions={
          <IconButton
            size="icon-xs"
            variant="ghost"
            label="New guide note"
            onClick={() => setAdding(true)}
          >
            <Plus />
          </IconButton>
        }
        menu={
          <DropdownMenuItem onSelect={() => setSwitching(true)}>
            <EyeOff />
            Switch off an entry for this project…
          </DropdownMenuItem>
        }
      >
        <div role="list" aria-label="Guide adjustments" data-testid="pdf-set-project-notes">
          {rows.length ? (
            rows.map((item) => (
              <div
                role="listitem"
                key={`${item.kind}-${item.discipline}-${item.kind === 'note' ? item.entry.id : item.entryId}`}
              >
                {row(item)}
              </div>
            ))
          ) : (
            <p className="panel-empty">No guide adjustments</p>
          )}
        </div>
      </SectionRow>
      {adding && (
        <NewProjectNoteDialog
          guides={guides}
          onCancel={() => setAdding(false)}
          onCreate={(discipline, entry) => {
            setAdding(false)
            edit('Add guide note', (current) => addProjectNote(current, discipline, entry))
          }}
          takenIds={(discipline) => {
            const guide = guides.find((item) => item.discipline === discipline)
            const project = set.guides?.projectLayers?.find((l) => l.discipline === discipline)
            return [
              ...(guide?.entries.map((merged) => merged.entry.id) ?? []),
              ...(project?.added.map((entry) => entry.id) ?? []),
            ]
          }}
        />
      )}
      {switching && (
        <SwitchOffDialog
          guides={guides}
          set={set}
          onCancel={() => setSwitching(false)}
          onSwitch={(discipline, id) => {
            setSwitching(false)
            edit(`Switch ${id} off for this project`, (current) =>
              setProjectEntryOff(current, discipline, id, true),
            )
          }}
        />
      )}
      <ConfirmDialog />
    </>
  )
}

/** New note: discipline, kind, title, summary and body of a project-layer entry. */
function NewProjectNoteDialog({
  guides,
  takenIds,
  onCreate,
  onCancel,
}: {
  guides: readonly MergedGuide[]
  takenIds(discipline: string): string[]
  onCreate(discipline: string, entry: GuideEntry): void
  onCancel(): void
}) {
  const [discipline, setDiscipline] = useState(guides[0]?.discipline ?? 'concrete')
  const [kind, setKind] = useState<GuideEntryKind>('assumption')
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const disciplines = guides.length ? guides.map((guide) => guide.discipline) : [discipline]
  const submit = () => {
    if (!title.trim()) {
      setError('A note needs a title.')
      return
    }
    onCreate(discipline, {
      id: nextProjectNoteId(takenIds(discipline)),
      kind,
      title: title.trim(),
      summary: summary.trim(),
      body,
    })
  }
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onCancel()}
      title="New guide note"
      description="A takeoff guide note for this project only: the agent reads it with the company guide."
      size="md"
    >
      <DocumentDialogBody>
        <FieldPanel {...settingsDialogFieldPanel}>
          <FieldPanelRow title="Discipline">
            <FieldInputAdapter
              kind="select"
              aria-label="Discipline"
              value={discipline}
              onValueChange={setDiscipline}
            >
              {disciplines.map((id) => (
                <option key={id} value={id}>
                  {guideDisciplineLabel(id)}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
          <FieldPanelRow title="Kind">
            <FieldInputAdapter
              kind="select"
              aria-label="Kind"
              value={kind}
              onValueChange={(value) => setKind(value as GuideEntryKind)}
            >
              {GUIDE_ENTRY_KINDS.map((id) => (
                <option key={id} value={id}>
                  {GUIDE_ENTRY_KIND_LABELS[id].one}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
          <FieldPanelRow title="Title" error={error ?? undefined}>
            <FieldInputAdapter
              aria-label="Title"
              value={title}
              autoFocus
              placeholder="GC excludes rebar"
              onChange={(event) => {
                setTitle(event.target.value)
                setError(null)
              }}
            />
          </FieldPanelRow>
          <FieldPanelRow title="Summary">
            <FieldInputAdapter
              aria-label="Summary"
              value={summary}
              placeholder="One line the agent sees in the index"
              onChange={(event) => setSummary(event.target.value)}
            />
          </FieldPanelRow>
        </FieldPanel>
        <Textarea
          aria-label="Body"
          placeholder="What the agent should do differently on this job"
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
      </DocumentDialogBody>
      <DocumentDialogActions
        onCancel={onCancel}
        submitLabel="Add note"
        onSubmit={submit}
        submitDisabled={!title.trim()}
      />
    </DocumentDialog>
  )
}

/** Switch off an entry for this project: a company (or starter) entry not switched off yet. */
function SwitchOffDialog({
  guides,
  set,
  onSwitch,
  onCancel,
}: {
  guides: readonly MergedGuide[]
  set: ProjectDocument
  onSwitch(discipline: string, id: string): void
  onCancel(): void
}) {
  const [value, setValue] = useState('')
  const groups = useMemo(
    () =>
      guides.map((guide) => {
        const off = new Set(
          set.guides?.projectLayers
            ?.find((layer) => layer.discipline === guide.discipline)
            ?.overrides.filter((override) => override.off)
            .map((override) => override.id) ?? [],
        )
        return {
          id: guide.discipline,
          heading: guide.name,
          options: guide.entries
            .filter((merged) => !merged.off && !off.has(merged.entry.id))
            .map((merged) => ({
              value: `${guide.discipline}\u0000${merged.entry.id}`,
              title: merged.entry.title,
              secondary: merged.entry.id,
              keywords: [GUIDE_ENTRY_KIND_LABELS[merged.entry.kind].one, merged.entry.summary],
            })),
        }
      }),
    [guides, set],
  )
  const [discipline, id] = value.split('\u0000')
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onCancel()}
      title="Switch off a guide entry"
      description="The entry is not served for this project's takeoff; the company guide keeps it."
      size="md"
    >
      <DocumentDialogBody>
        <FieldPanel {...settingsDialogFieldPanel}>
          <FieldPanelRow title="Entry">
            <RecordPicker
              aria-label="Guide entry"
              groups={groups}
              value={value}
              onValueChange={setValue}
              placeholder="Choose an entry…"
              emptyText="No entry to switch off"
            />
          </FieldPanelRow>
        </FieldPanel>
      </DocumentDialogBody>
      <DocumentDialogActions
        onCancel={onCancel}
        submitLabel="Switch off"
        onSubmit={() => discipline && id && onSwitch(discipline, id)}
        submitDisabled={!id}
      />
    </DocumentDialog>
  )
}
