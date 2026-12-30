/**
 * The Set panel (PDF-5 plan; P5-l): the active set (`src/pdf/project`) at the top of the left
 * panel, shown whether or not a PDF is open. Its members are the Set tree of every app
 * (`src/ui/set-members-tree.tsx`, the same as the builder's and the Estimator's Set section): PDFs,
 * designs and estimates at the top of the set by kind, then each folder; a PDF opens to its sheets
 * (labels and thumbnails, here) and a click on a sheet opens that member at that sheet in a tab; a
 * click on a design or an estimate opens it in its app, which then knows the set it came from. The
 * header's menu opens the Sets dialog on the set (Manage project…, where members are added and the
 * set renamed), sets its phase, switches sets, undoes, saves (desktop) and closes the set. An
 * archived set says so under the header, with Unarchive (SD11). Removing a member never deletes its
 * PDF. Under the header, "Also in" names the other sets holding the active PDF, and the menu's Show
 * set ▸ switches between them (document sets plan).
 *
 * Lazy for large sets: only an expanded member reads its saved document (labels, markups) and,
 * with thumbnails shown, opens a reader on its file (`PdfSetSession.memberReader`, the last few
 * kept); a thumbnail draws once it scrolls into view (`PageThumbnail`).
 */
import {
  ArchiveRestore,
  Box,
  Calculator,
  Check,
  FileText,
  LayoutDashboard,
  Milestone,
  Redo2,
  Save,
  Settings2,
  Undo2,
  X,
} from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { useEffect, useMemo, useState } from 'react'
import { PDF_ONLY } from '../../config/app-edition'
import type { PdfReader } from '../../integrations/pdf'
import { Button } from '../../ui/components/button'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '../../ui/components/dropdown-menu'
import { TreeRow } from '../../ui/components/tree-row'
import { DocumentProjectMenuItems, ProjectReferencesLine } from '../../ui/project-controls'
import { DRAWING_PHASE_LABELS, DRAWING_PHASES } from '../../guides/phase'
import { RowMenuItem } from '../../ui/row-menu'
import { SetMembersTree, splitByDisciplineItem } from '../../ui/set-members-tree'
import { openVolumeSplit } from '../volume-split/host'
import type { SetTreeMemberLookup, SetTreeMemberRow } from '../../ui/set-tree-model'
import { measurementDrawer } from '../markups/render/measurements'
import type { PdfDocument } from '../model/document'
import type { PageContent } from '../store/types'
import { pdfMembers, type ProjectDocument } from '../../persistence/project-document'
import { revisionLabel, sheetOfPage } from '../../persistence/project-register'
import { setSetPhase } from '../project/guide-edits'
import type { PdfSetMemberView, PdfSetSession, PdfSetState } from '../project/session'
import { Count, countText } from './count'
import { PageThumbnail, usePageFormDraws, usePageMarkups } from './page-thumbnail'
import { SectionRow } from './section-row'
import { usePdfSidebarSectionOpen } from './sidebar-sections'
import { prefetchApp } from '../../shell/app-prefetch'

/** Thumbnails of the Set panel show every PDF layer as the file sets it. */
const DEFAULT_LAYERS: Readonly<Record<string, boolean>> = Object.freeze({})

export interface PdfSetPanelProps {
  session: PdfSetSession
  state: PdfSetState
  /** The active tab's document and page (the sheet being read is marked). */
  activeDocumentId: string | null
  activePageId: string | null
  /** A document open in a tab (live pages and markups), or null. */
  openDocument(documentId: string): PdfDocument | null
  /** The reader of a document open in a tab, or null. */
  readerOf(documentId: string): PdfReader | null
  /**
   * What a page of a document open in a tab is drawn from (Seam 2): its thumbnail reads that reader
   * at that index. Absent, or null: `readerOf` at the page's own `sourceIndex`.
   */
  contentOf?(documentId: string, pageId: string): PageContent | null
  /** Opens the member at the sheet (its first sheet for null) in a tab. */
  showSheet(view: PdfSetMemberView, pageId: string | null): void
  /** Locate file… for a member the set cannot find. */
  locate(view: PdfSetMemberView): void
  /** Manage project… (SD8): the Sets dialog on this set, where members are added and the set renamed. */
  manageSet(): void
  /** Unarchive of an archived set (SD11). */
  unarchive(): void
  /** Opens a design member in the design app; absent: designs are listed only. */
  openDesign?: (view: PdfSetMemberView) => void
  /** Opens an estimate member in the Estimator; absent: estimates are listed only. */
  openEstimate?: (view: PdfSetMemberView) => void
  /** Opens a detail board member as a tab; absent: boards are listed only. */
  openBoard?: (view: PdfSetMemberView) => void
  /** Desktop: writes the set's file now. */
  save?: () => void
  /** Tells a refusal (a toast). */
  refused(message: string): void
  /**
   * The takeoff guide edits (the phase) as one undoable step of the set's own history (`SetEditor`,
   * as the checklist, findings and Set-linked form values); absent: through the session at once.
   */
  stepEdit?: (label: string, change: (set: ProjectDocument) => ProjectDocument) => void
  /**
   * The active PDF's projects (document sets plan): its home when the shown project only references
   * it and the other projects referencing it under the header, and Show project ▸ in the ⋯ menu;
   * absent: no PDF tab is active.
   */
  documentSets?: {
    documentId: string
    /** Every project holding the active PDF. */
    sets: readonly { id: string; name: string }[]
    /** Its home, when the shown project only references it. */
    home: { id: string; name: string } | null
    /** The other projects referencing it, by name. */
    referencedIn: readonly { id: string; name: string }[]
    /** Picked from Show project ▸, Belongs to or Referenced in: shown. */
    show(setId: string): void
  }
  /** Undo and Redo of the set's own history (the ⋯ menu); absent: not offered. */
  history?: {
    undoLabel: string | null
    redoLabel: string | null
    undo(): void
    redo(): void
  }
}

const THUMBNAIL_BOX = 'h-12 w-10'

/** The Set panel of the active set (`state.set` must be present). */
export function PdfSetPanel(props: PdfSetPanelProps) {
  const { session, state } = props
  const set = state.set!
  const [open, setOpen] = usePdfSidebarSectionOpen('set')
  const [thumbnails, setThumbnails] = useState(true)

  const stepEdit = (label: string, change: (set: ProjectDocument) => ProjectDocument) => {
    if (props.stepEdit) props.stepEdit(label, change)
    else
      void session.edit(change).then((refusal) => {
        if (refusal) props.refused(refusal)
      })
  }
  // Every member by its `documentId`: PDFs, designs and estimates.
  const views = useMemo(
    () =>
      new Map(
        [...state.members, ...state.designs, ...state.estimates, ...state.boards].map((view) => [
          view.member.documentId,
          view,
        ]),
      ),
    [state.members, state.designs, state.estimates, state.boards],
  )
  const lookup = useMemo<SetTreeMemberLookup>(
    () => (member) => {
      const view = views.get(member.documentId)
      return {
        name: view?.name || member.fileName || 'Untitled',
        found: !!view && (view.documentId !== null || view.path !== null),
      }
    },
    [views],
  )
  const currentId = props.activeDocumentId
    ? (session.memberOf(props.activeDocumentId)?.member.documentId ?? null)
    : null
  const viewOf = (row: SetTreeMemberRow) => views.get(row.id)
  /** A member's click and Open: a PDF in a tab, a design in the design app, an estimate in the Estimator. */
  const openerOf = (row: SetTreeMemberRow) => {
    const view = viewOf(row)
    if (!view || !row.found) return undefined
    if (row.kind === 'design') return props.openDesign && (() => props.openDesign?.(view))
    if (row.kind === 'estimate') return props.openEstimate && (() => props.openEstimate?.(view))
    if (row.kind === 'board') return props.openBoard && (() => props.openBoard?.(view))
    return () => props.showSheet(view, null)
  }
  const openItems = (row: SetTreeMemberRow) => {
    const open = openerOf(row)
    if (!open) return null
    return (
      <RowMenuItem onSelect={open}>
        {row.kind === 'design' ? (
          <Box />
        ) : row.kind === 'estimate' ? (
          <Calculator />
        ) : row.kind === 'board' ? (
          <LayoutDashboard />
        ) : (
          <FileText />
        )}
        {row.kind === 'design'
          ? 'Open design'
          : row.kind === 'estimate'
            ? 'Open estimate'
            : row.kind === 'board'
              ? 'Open board'
              : 'Open'}
      </RowMenuItem>
    )
  }

  return (
    <div data-testid="pdf-set-panel" className="contents">
      <SectionRow
        sectionId="set"
        label={set.name || 'Untitled project'}
        icon={<SidebarIcon id="doc-project" />}
        open={open}
        onToggle={() => setOpen(!open)}
        description={`The active project: its PDFs and their sheets${PDF_ONLY ? '' : ', and its designs'}`}
        secondary={
          <>
            {set.phase && (
              <span
                className="rounded-sm border px-1 text-[10px] leading-4 text-muted-foreground"
                data-testid="pdf-set-phase"
                title="The project's phase: guide entries for other phases do not apply"
              >
                {DRAWING_PHASE_LABELS[set.phase]}
              </span>
            )}
            <Count
              value={pdfMembers(set).length}
              title={countText(pdfMembers(set).length, 'PDF', 'PDFs')}
            />
          </>
        }
        menu={
          <>
            <DropdownMenuItem onSelect={props.manageSet} data-testid="pdf-set-manage">
              <Settings2 />
              Manage project…
            </DropdownMenuItem>
            {/* How complete the set's drawings are (TG3); a PDF can have its own (its menu › Phase). */}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger data-testid="pdf-set-phase-menu">
                <Milestone />
                Phase
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {[null, ...DRAWING_PHASES].map((phase) => (
                  <DropdownMenuItem
                    key={phase ?? 'none'}
                    data-testid={`pdf-set-phase-${phase ?? 'none'}`}
                    onSelect={() => stepEdit('Set phase', (current) => setSetPhase(current, phase))}
                  >
                    {(set.phase ?? null) === phase ? <Check /> : <span className="size-4" />}
                    {phase ? DRAWING_PHASE_LABELS[phase] : 'Not set'}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={thumbnails}
              onCheckedChange={(checked) => setThumbnails(checked === true)}
              onSelect={(event) => event.preventDefault()}
            >
              Show thumbnails
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DocumentProjectMenuItems
              documentId={props.documentSets?.documentId ?? null}
              projects={props.documentSets?.sets ?? []}
              shownProjectId={set.documentId}
              onShow={(id) => props.documentSets?.show(id)}
            />
            <DropdownMenuSeparator />
            {props.history && (
              <>
                <DropdownMenuItem
                  disabled={!props.history.undoLabel}
                  onSelect={props.history.undo}
                  data-testid="pdf-set-undo"
                >
                  <Undo2 />
                  {props.history.undoLabel ? `Undo ${props.history.undoLabel}` : 'Undo'}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!props.history.redoLabel}
                  onSelect={props.history.redo}
                  data-testid="pdf-set-redo"
                >
                  <Redo2 />
                  {props.history.redoLabel ? `Redo ${props.history.redoLabel}` : 'Redo'}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {props.save && (
              <DropdownMenuItem onSelect={props.save}>
                <Save />
                Save project
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => session.close()}>
              <X />
              Close project
            </DropdownMenuItem>
          </>
        }
      >
        {state.archived && (
          <div
            data-testid="pdf-set-archived"
            className="flex min-w-0 items-center gap-2 px-3 py-1 text-xs text-muted-foreground"
          >
            <span>Archived</span>
            <Button variant="outline" size="xs" onClick={props.unarchive}>
              <ArchiveRestore />
              Unarchive
            </Button>
          </div>
        )}
        {props.documentSets && (
          <ProjectReferencesLine
            home={props.documentSets.home}
            referencedIn={props.documentSets.referencedIn}
            onShow={props.documentSets.show}
          />
        )}
        {(state.conflict || state.error) && (
          <div role="alert" className="notice" data-testid="pdf-set-notice">
            {state.conflict ?? state.error}
            {state.conflict && (
              <div className="row">
                <Button variant="outline" size="sm" onClick={() => void session.reload()}>
                  Reload saved version
                </Button>
              </div>
            )}
          </div>
        )}
        <SetMembersTree
          set={set}
          lookup={lookup}
          currentId={currentId}
          edit={stepEdit}
          openerOf={openerOf}
          openItems={openItems}
          memberItems={(row) =>
            splitByDisciplineItem(row, () => void openVolumeSplit(row.id, set.documentId))
          }
          locate={(row) => {
            const view = viewOf(row)
            if (view) props.locate(view)
          }}
          sheets={(row, depth) => {
            const view = viewOf(row)
            return view?.documentId ? (
              <MemberSheets
                {...props}
                view={view}
                documentId={view.documentId}
                depth={depth}
                thumbnails={thumbnails}
              />
            ) : null
          }}
          sheetCount={(row) => {
            const documentId = viewOf(row)?.documentId
            return documentId ? (session.memberPages(documentId)?.length ?? null) : null
          }}
          onPreviewKind={(kind) =>
            kind !== 'pdf' && prefetchApp(kind === 'design' ? 'design' : 'estimator')
          }
        />
      </SectionRow>
    </div>
  )
}

/** An expanded member's sheets: its open document's, else its saved document's. */
function MemberSheets(
  props: PdfSetPanelProps & {
    view: PdfSetMemberView
    documentId: string
    depth: number
    thumbnails: boolean
  },
) {
  const { session, documentId, thumbnails } = props
  const open = props.openDocument(documentId)
  const [stored, setStored] = useState<PdfDocument | null | undefined>(undefined)
  const [storedReader, setStoredReader] = useState<PdfReader | null>(null)
  useEffect(() => {
    if (open) return
    let live = true
    void session.memberDocument(documentId).then((document) => {
      if (live) setStored(document)
    })
    void session.loadPages(documentId)
    return () => {
      live = false
    }
  }, [open === null, documentId, session])
  useEffect(() => {
    if (open || !thumbnails) return
    let live = true
    void session.memberReader(documentId).then((reader) => {
      if (live) setStoredReader(reader)
    })
    return () => {
      live = false
    }
  }, [open === null, thumbnails, documentId, session])
  const document = open ?? stored
  if (document === undefined) return <p className="panel-empty">Reading the sheets…</p>
  if (document === null) return <p className="panel-empty">This PDF could not be read</p>
  return (
    <SheetRows
      {...props}
      document={document}
      reader={open ? props.readerOf(documentId) : storedReader}
      pageContentOf={
        open && props.contentOf ? (pageId) => props.contentOf!(documentId, pageId) : null
      }
    />
  )
}

function SheetRows({
  document,
  reader,
  pageContentOf,
  view,
  depth,
  thumbnails,
  activeDocumentId,
  activePageId,
  showSheet,
  state,
}: PdfSetPanelProps & {
  view: PdfSetMemberView
  depth: number
  thumbnails: boolean
  document: PdfDocument
  reader: PdfReader | null
  /** A page's content (open documents, when the app gives it); null: `reader` at its index. */
  pageContentOf: ((pageId: string) => PageContent | null) | null
}) {
  const pageMarkups = usePageMarkups(document)
  const pageForms = usePageFormDraws(document)
  const drawMarkup = measurementDrawer(document)
  if (!document.pages.length) return <p className="panel-empty">No sheets</p>
  return (
    <>
      {document.pages.map((page) => {
        const current = activeDocumentId === document.documentId && activePageId === page.id
        const content = thumbnails ? pageContentOf?.(page.id) : null
        return (
          <TreeRow
            key={page.id}
            compact
            depth={depth}
            icon={thumbnails ? undefined : <FileText aria-hidden="true" />}
            active={current}
            ariaLabel={`Sheet ${page.label} of ${view.name}`}
            label={
              <span className="flex items-center gap-2" data-pdf-set-sheet={page.id}>
                {thumbnails && (
                  <PageThumbnail
                    reader={content?.reader ?? reader}
                    {...(content ? { sourceIndex: content.sourceIndex } : {})}
                    page={page}
                    layerVisibility={DEFAULT_LAYERS}
                    markups={pageMarkups.get(page.id)}
                    formDraws={pageForms.get(page.id)}
                    drawMarkup={drawMarkup}
                    current={current}
                    className={THUMBNAIL_BOX}
                  />
                )}
                <span className="truncate">{page.label}</span>
                <RegisterRevision
                  set={state.set}
                  documentId={document.documentId}
                  pageId={page.id}
                />
              </span>
            }
            onRowClick={() => showSheet(view, page.id)}
          />
        )
      })}
    </>
  )
}

/**
 * A sheet's place in the project's drawing register: its revision when it is the current one ("Rev
 * 3"), else "Superseded" (a later revision is in another PDF or this one).
 */
function RegisterRevision({
  set,
  documentId,
  pageId,
}: {
  set: ProjectDocument | null
  documentId: string
  pageId: string
}) {
  const found = sheetOfPage(set?.sheets, documentId, pageId)
  if (!found) return null
  if (!found.current)
    return (
      <span
        className="shrink-0 text-[10px] text-muted-foreground"
        data-register-superseded
        title="A later revision of this sheet is in the register"
      >
        Superseded
      </span>
    )
  if (found.sheet.revisions.length < 2 && !found.sheet.revisions[found.index].revision) return null
  return (
    <span className="shrink-0 rounded-sm border px-1 text-[10px] leading-4 text-muted-foreground">
      {revisionLabel(found.sheet, found.index)}
    </span>
  )
}
