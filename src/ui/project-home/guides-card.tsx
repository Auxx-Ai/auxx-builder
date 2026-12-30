/**
 * Home's Takeoff guides card (the look of the Checklist card): one row per guide the project uses,
 * in its order (`TreeRow compact`: the guide's name, its discipline, version and "3 project
 * changes"; an info mark "Workspace guide updated: 2 entries" when the workspace guide changed
 * since the project's changes; a guide the library no longer has shown as missing). Open, and a
 * row, show the guide as the project sees it (PG14, `openProjectGuide`); Remove drops it with its
 * project changes; Add guide… picks one of the workspace's guides, a discipline already listed
 * offering Replace. Every change is one step of the project's history. Reviewers and Viewers read
 * only, with the reason (PG6).
 */
import { LIBRARY_GUIDE_LABEL } from '../../config/app-edition'
import { BookMarked, CircleAlert, Info, PanelRight, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  addProjectGuide,
  type GuideDocument,
  guideDisciplineLabel,
  type ProjectGuideRow,
  projectGuidesUsed,
  removeProjectGuide,
} from '../../guides'
import type { ProjectDocument } from '../../persistence/project-document'
import { Button } from '../components/button'
import { TreeRow, TreeRowButton } from '../components/tree-row'
import { DocumentDialog, DocumentDialogActions, DocumentDialogBody } from '../document-dialog-parts'
import { FieldNote, FieldPanel, FieldPanelRow } from '../field-panel'
import { settingsDialogFieldPanel } from '../field-panel-presets'
import { useConfirm } from '../hooks/use-confirm'
import { RecordPicker } from '../record-picker'
import { Card, Empty, type ProjectEdit } from './parts'
import {
  addGuideOffer,
  changesText,
  withProjectGuideState,
  workspaceUpdatedText,
} from './project-guides'
import { openProjectGuide } from './use-project-guides'

export function GuidesCard({
  project,
  guides,
  offered,
  readOnly,
  edit,
  wide,
  className,
}: {
  project: ProjectDocument
  /** The library's guides (the listed ones are named from them). */
  guides: readonly GuideDocument[]
  /** The workspace's guides Add guide… offers. */
  offered: readonly GuideDocument[]
  /** Why the person cannot change the list (PG6), or null. */
  readOnly: string | null
  edit: ProjectEdit
  wide?: boolean
  className?: string
}) {
  const rows = useMemo(() => projectGuidesUsed(project.guides, guides), [project.guides, guides])
  const [adding, setAdding] = useState(false)
  const [confirm, ConfirmDialog] = useConfirm()
  // A project saved before its list is listed when Home shows it (`migrateProjectGuides`).
  const resolved = !!project.guides?.used || !project.guides?.projectLayers?.length
  const disabled = !!readOnly || !resolved
  const remove = async (row: ProjectGuideRow) => {
    const name = row.guide?.name ?? `${guideDisciplineLabel(row.discipline)} guide`
    const ok = await confirm({
      title: `Remove ${name}?`,
      description: row.changes
        ? `The agent no longer reads it for this project, and its ${changesText(row.changes)} ${row.changes === 1 ? 'is' : 'are'} dropped. Undo brings them back.`
        : 'The agent no longer reads it for this project. Undo brings it back.',
      confirmText: 'Remove',
      destructive: true,
    })
    if (ok !== true) return
    edit(`Remove guide ${name}`, (current) =>
      withProjectGuideState(current, removeProjectGuide(current.guides, row.guideId)),
    )
  }
  return (
    <Card
      title="Takeoff guides"
      wide={wide}
      className={className}
      action={
        <Button
          variant="ghost"
          size="xs"
          data-testid="project-guides-add"
          disabled={disabled}
          title={readOnly ?? undefined}
          onClick={() => setAdding(true)}
        >
          <Plus />
          Add guide…
        </Button>
      }
    >
      {!rows.length ? (
        <Empty>
          No guides in this project. The agent takes off a discipline from the guide added here.
        </Empty>
      ) : (
        <div className="flex flex-col" data-project-guides>
          {rows.map((row) => {
            const updated = workspaceUpdatedText(row)
            const name = row.guide?.name ?? 'Guide not in the library'
            const discipline = guideDisciplineLabel(row.discipline)
            const detail = row.guide
              ? `${discipline} · v${row.guide.version} · ${changesText(row.changes)}`
              : discipline
            return (
              <TreeRow
                key={row.guideId}
                compact
                connector={false}
                icon={
                  row.guide ? (
                    <BookMarked aria-hidden />
                  ) : (
                    <CircleAlert aria-hidden className="text-[var(--severity-warning-fg)]" />
                  )
                }
                label={
                  <span className={row.guide ? 'truncate' : 'truncate text-muted-foreground'}>
                    {name}
                  </span>
                }
                ariaLabel={`Guide ${name}`}
                secondary={<span className="tabular-nums">{detail}</span>}
                description={
                  row.guide
                    ? (updated ?? undefined)
                    : 'The library has no such guide (deleted, or not on this device). Remove it or add another.'
                }
                rowProps={{ 'data-project-guide': row.guideId }}
                onRowClick={
                  row.guide ? () => openProjectGuide(project.documentId, row.guideId) : undefined
                }
                endActions={
                  updated ? (
                    <Info
                      size={14}
                      role="img"
                      aria-label={updated}
                      className="shrink-0 text-[var(--severity-info-fg)]"
                    />
                  ) : undefined
                }
                actions={
                  <>
                    {row.guide && (
                      <TreeRowButton
                        aria-label={`Open ${name}`}
                        tooltipText="Open"
                        onClick={() => openProjectGuide(project.documentId, row.guideId)}
                      >
                        <PanelRight />
                      </TreeRowButton>
                    )}
                    {!disabled && (
                      <TreeRowButton
                        variant="destructive"
                        aria-label={`Remove ${name}`}
                        tooltipText="Remove from project"
                        onClick={() => void remove(row)}
                      >
                        <Trash2 />
                      </TreeRowButton>
                    )}
                  </>
                }
              />
            )
          })}
        </div>
      )}
      {readOnly && <Empty>{readOnly}</Empty>}
      {adding && (
        <AddGuideDialog
          rows={rows}
          offered={offered}
          onCancel={() => setAdding(false)}
          onAdd={(guide, replace) => {
            setAdding(false)
            edit(
              replace ? `Replace guide with ${guide.name}` : `Add guide ${guide.name}`,
              (current) => withProjectGuideState(current, addProjectGuide(current.guides, guide)),
            )
          }}
        />
      )}
      <ConfirmDialog />
    </Card>
  )
}

/** Add guide…: one of the workspace's guides by discipline; a listed discipline is replaced (PG9). */
function AddGuideDialog({
  rows,
  offered,
  onAdd,
  onCancel,
}: {
  rows: readonly ProjectGuideRow[]
  offered: readonly GuideDocument[]
  onAdd(guide: GuideDocument, replace: boolean): void
  onCancel(): void
}) {
  const [value, setValue] = useState('')
  const groups = useMemo(() => {
    const disciplines = [...new Set(offered.map((guide) => guide.discipline))]
    return disciplines
      .map((discipline) => ({
        id: discipline,
        heading: guideDisciplineLabel(discipline),
        options: offered
          .filter((guide) => guide.discipline === discipline)
          .filter((guide) => addGuideOffer(rows, guide).kind !== 'listed')
          .map((guide) => ({
            value: guide.documentId,
            title: guide.name,
            secondary: `v${guide.version}${guide.default ? ' · default' : ''}`,
            keywords: [guideDisciplineLabel(discipline)],
          })),
      }))
      .filter((group) => group.options.length)
  }, [offered, rows])
  const guide = offered.find((item) => item.documentId === value)
  const offer = guide ? addGuideOffer(rows, guide) : null
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onCancel()}
      title="Add guide"
      description="A guide of the workspace the agent reads for this project's takeoff, with the project's changes on top."
      size="md"
    >
      <DocumentDialogBody>
        <FieldPanel {...settingsDialogFieldPanel}>
          <FieldPanelRow title="Guide">
            <RecordPicker
              aria-label={LIBRARY_GUIDE_LABEL}
              groups={groups}
              value={value}
              onValueChange={setValue}
              placeholder="Choose a guide…"
              emptyText="No other guide in this workspace"
            />
          </FieldPanelRow>
          {offer?.kind === 'replace' && <FieldNote>{offer.text}</FieldNote>}
        </FieldPanel>
      </DocumentDialogBody>
      <DocumentDialogActions
        onCancel={onCancel}
        submitLabel={offer?.kind === 'replace' ? 'Replace' : 'Add'}
        onSubmit={() => guide && onAdd(guide, offer?.kind === 'replace')}
        submitDisabled={!guide}
      />
    </DocumentDialog>
  )
}
