/**
 * A guide as the project sees it: the workspace guide's entries with the project's changes on top,
 * in a sidebar + pane dialog over the shell (drawn once by the shell's frame,
 * `ProjectGuideDialogHost`, so Home's Takeoff guides card and the PDF app's Guide adjustments open
 * the same view in every app of the project). The sidebar lists the entries by kind (switched-off
 * ones struck through, the project's own and changed ones marked); the pane shows the selected
 * entry with the guide editor's entry pane and Inspector (`src/ui/guide-editor`, the Estimator's,
 * no second editor) writing the project's layer: an `OverrideDot` on every field the project
 * changed with Reset to workspace guide, Add entry, Switch off for this project, and Remove of an
 * entry the project added. Every write is one step of the project's history (the tab's shared
 * project editor, as Home's cards). Reviewers and Viewers read only, with the reason (PG6); the
 * workspace guide itself is edited in the guide editor by workspace admins (TG2).
 */
import { LIBRARY_GUIDE } from '../../config/app-edition'
import { Check, Eye, EyeOff, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  addProjectGuideEntry,
  editProjectGuideEntry,
  keepProjectGuideEntry,
  GUIDE_ENTRY_KIND_LABELS,
  GUIDE_ENTRY_KINDS,
  type GuideDocument,
  guideDisciplineLabel,
  isProjectEntry,
  type MergedGuideEntry,
  projectGuidesUsed,
  projectGuideView,
  removeProjectGuideEntry,
  resetProjectGuideEntry,
  setProjectGuideEntryKind,
  switchProjectGuideEntry,
  type TakeoffGuideState,
} from '../../guides'
import type { ProjectDocument } from '../../persistence/project-document'
import { usePlatform } from '../../platform/platform-context'
import { IconButton } from '../components/icon-button'
import { toast } from '../components/sonner'
import '../dialog-layout-touch.css'
import { DialogSidebar, DialogSidebarPane } from '../dialog-sidebar'
import { DocumentDialog, DocumentDialogActions } from '../document-dialog-parts'
import { GUIDE_KIND_ICONS, GuideEntryView } from '../guide-editor/guide-entry-view'
import { GuideEntryInspector } from '../guide-editor/guide-inspector'
import { type GuideLayerEditor, renameInputPatch } from '../guide-editor/layer-editor'
import { useProjectData } from '../project-shell'
import { changesText, withProjectGuideState, workspaceUpdatedText } from './project-guides'
import {
  closeProjectGuide,
  registerProjectGuideHost,
  useProjectEdit,
  useProjectGuideRequest,
  useProjectGuides,
} from './use-project-guides'

/** The view while `openProjectGuide` asks for it; drawn once (the shell's frame). */
export function ProjectGuideDialogHost() {
  const request = useProjectGuideRequest()
  useEffect(() => registerProjectGuideHost(), [])
  if (!request.open) return null
  return (
    <ProjectGuideDialog
      key={request.serial}
      projectId={request.projectId}
      guideId={request.guideId}
      entryId={request.entryId}
      onClose={closeProjectGuide}
    />
  )
}

/** What a sidebar row says of an entry (the project's own, changed, switched off). */
function rowSecondary(merged: MergedGuideEntry): string | undefined {
  if (merged.off) return merged.off === 'project' ? 'Off here' : 'Off'
  if (merged.origin === 'project') return 'Project'
  return Object.values(merged.fieldSources).includes('project') ? 'Changed' : undefined
}

export function ProjectGuideDialog({
  projectId,
  guideId,
  entryId,
  onClose,
}: {
  projectId: string
  guideId: string
  /** The entry selected first (the Agent panel's entry links, PG15). */
  entryId?: string
  onClose(): void
}) {
  const { library, assets, files } = usePlatform()
  const { set: project } = useProjectData(library, projectId)
  const { all, readOnly } = useProjectGuides(library, projectId)
  const edit = useProjectEdit(library, projectId)
  const guide = all.find((item) => item.documentId === guideId)
  const state = project?.guides
  const view = useMemo(() => (guide ? projectGuideView(state, guide) : null), [guide, state])
  const [selected, setSelected] = useState<string | null>(entryId ?? null)
  const current =
    view?.entries.find((merged) => merged.entry.id === selected) ?? view?.entries[0] ?? null

  /**
   * One step of the project: `change` of its guide state, tried on the state shown first so a
   * refusal answers at once (the field shows it), then applied to the project as saved.
   */
  const write = (
    label: string,
    change: (
      state: TakeoffGuideState | undefined,
      guide: GuideDocument,
    ) => TakeoffGuideState | undefined,
  ): string | null => {
    if (readOnly) return readOnly
    if (!guide || !project) return 'The guide is not loaded yet.'
    try {
      change(state, guide)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    edit(label, (saved: ProjectDocument) =>
      withProjectGuideState(saved, change(saved.guides, guide)),
    )
    return null
  }
  const editor: GuideLayerEditor = {
    layer: 'project',
    from: LIBRARY_GUIDE,
    readOnly,
    owns: (id) => !!guide && isProjectEntry(state, guide, id),
    edit: (id, patch, label) =>
      write(label, (from, on) => editProjectGuideEntry(from, on, id, patch)),
    reset: (id, fields, label) =>
      write(label, (from, on) => resetProjectGuideEntry(from, on, id, fields)),
    setKind: (id, kind, label) =>
      write(label, (from, on) => setProjectGuideEntryKind(from, on, id, kind)),
    renameInput: (id, from, to, label) =>
      write(label, (saved, on) => {
        const entry = projectGuideView(saved, on).entries.find((item) => item.entry.id === id)
        if (!entry) throw new Error(`No entry ${id}.`)
        return editProjectGuideEntry(saved, on, id, renameInputPatch(entry.entry, from, to))
      }),
  }
  const refuse = (refusal: string | null) => {
    if (refusal) toast.error(refusal)
  }
  const addEntry = () => {
    if (!guide) return
    let id = ''
    try {
      id = addProjectGuideEntry(state, guide, 'procedure').id
    } catch (error) {
      refuse(error instanceof Error ? error.message : String(error))
      return
    }
    const refusal = write(
      'Add guide entry',
      (from, on) => addProjectGuideEntry(from, on, 'procedure').state,
    )
    refuse(refusal)
    if (!refusal) setSelected(id)
  }

  const row =
    guide && project
      ? projectGuidesUsed(state, [guide]).find((r) => r.guideId === guideId)
      : undefined
  const updated = row ? workspaceUpdatedText(row) : null
  const title = guide ? guide.name : 'Guide not in the library'
  const description = guide
    ? `${guideDisciplineLabel(guide.discipline)} · v${guide.version} · ${changesText(row?.changes ?? 0)}: the ${LIBRARY_GUIDE} with this project's changes on top.`
    : 'The library has no such guide (deleted, or not on this device).'

  const own = current ? editor.owns(current.entry.id) : false
  const changed =
    !!current &&
    !own &&
    (current.off === 'project' || Object.values(current.fieldSources).includes('project'))
  // The workspace guide changed a field the project changed since (merge's `stale`).
  const stale = !!current && current.stale.some((field) => field.layer === 'project')
  const actions = current && (
    <>
      {stale && (
        <IconButton
          size="icon-xs"
          variant="ghost"
          label="Keep this project's text"
          disabledReason={readOnly ?? undefined}
          onClick={() =>
            refuse(
              write("Keep the project's text", (from, on) =>
                keepProjectGuideEntry(from, on, current.entry.id),
              ),
            )
          }
        >
          <Check />
        </IconButton>
      )}
      {changed && (
        <IconButton
          size="icon-xs"
          variant="ghost"
          label={`Reset to ${LIBRARY_GUIDE}`}
          disabledReason={readOnly ?? undefined}
          onClick={() =>
            refuse(
              write(`Reset to ${LIBRARY_GUIDE}`, (from, on) => {
                const reset = resetProjectGuideEntry(from, on, current.entry.id)
                return current.off === 'project'
                  ? switchProjectGuideEntry(reset, on, current.entry.id, false)
                  : reset
              }),
            )
          }
        >
          <RotateCcw />
        </IconButton>
      )}
      {own ? (
        <IconButton
          size="icon-xs"
          variant="ghost"
          label="Remove entry"
          disabledReason={readOnly ?? undefined}
          onClick={() =>
            refuse(
              write('Remove guide entry', (from, on) =>
                removeProjectGuideEntry(from, on, current.entry.id),
              ),
            )
          }
        >
          <Trash2 />
        </IconButton>
      ) : (
        current.off !== 'company' && (
          <IconButton
            size="icon-xs"
            variant="ghost"
            label={current.off ? 'Switch on for this project' : 'Switch off for this project'}
            disabledReason={readOnly ?? undefined}
            onClick={() =>
              refuse(
                write(current.off ? 'Switch entry on' : 'Switch entry off', (from, on) =>
                  switchProjectGuideEntry(from, on, current.entry.id, !current.off),
                ),
              )
            }
          >
            {current.off ? <Eye /> : <EyeOff />}
          </IconButton>
        )
      )}
    </>
  )

  const sidebar = view && (
    <DialogSidebar
      aria-label="Entries"
      items={view.entries.map((merged) => ({
        value: merged.entry.id,
        label: merged.entry.title,
        icon: GUIDE_KIND_ICONS[merged.entry.kind],
        group: merged.entry.kind,
        ...(rowSecondary(merged) && { secondary: rowSecondary(merged) }),
        data: { 'data-project-guide-entry': merged.entry.id },
      }))}
      groups={GUIDE_ENTRY_KINDS.map((kind) => ({
        id: kind,
        label: GUIDE_ENTRY_KIND_LABELS[kind].many,
      }))}
      value={current?.entry.id ?? ''}
      onValueChange={setSelected}
      addAction={{
        label: 'Add entry',
        icon: <Plus />,
        disabled: !!readOnly,
        onClick: addEntry,
        data: { 'data-testid': 'project-guide-add-entry' },
      }}
    />
  )

  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      description={description}
      size="3xl"
    >
      <div data-project-guide-view={guideId} className="flex min-h-0 flex-col">
        {(readOnly || updated) && (
          <p role="note" className="border-b px-3 py-1.5 text-xs text-muted-foreground">
            {[updated && `${updated} since this project's changes.`, readOnly]
              .filter(Boolean)
              .join(' ')}
          </p>
        )}
        {!guide || !view ? (
          <p className="p-4 text-sm text-muted-foreground">{description}</p>
        ) : (
          <DialogSidebarPane
            sidebar={sidebar}
            resizeId="project-guide"
            header={<span className="truncate font-medium">{current?.entry.title ?? title}</span>}
            actions={actions}
            className="h-[min(70vh,40rem)]"
            contentClassName="p-0"
          >
            {current ? (
              <div className="flex min-h-full">
                <div className="flex min-w-0 flex-1 flex-col">
                  <GuideEntryView
                    key={current.entry.id}
                    merged={current}
                    editor={editor}
                    assets={assets}
                    pickImages={() => files.pickFiles('image/*', true)}
                  />
                </div>
                <aside aria-label="Entry properties" className="w-72 shrink-0 border-l">
                  <GuideEntryInspector
                    key={current.entry.id}
                    guide={view}
                    merged={current}
                    editor={editor}
                    onSelect={setSelected}
                  />
                </aside>
              </div>
            ) : (
              <p className="p-4 text-sm text-muted-foreground">
                This guide has no entries yet. Add one for this project with Add entry.
              </p>
            )}
          </DialogSidebarPane>
        )}
      </div>
      <DocumentDialogActions onCancel={onClose} />
    </DocumentDialog>
  )
}
