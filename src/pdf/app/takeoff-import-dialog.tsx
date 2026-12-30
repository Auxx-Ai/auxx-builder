/**
 * Import takeoff project: File › Import takeoff project…, a takeoff project picked in Import… or
 * dropped on the PDF app. A wizard of three steps:
 *
 * 1. **Project**: the project file read in a worker (`pdf.import-takeoff-read`), what the source
 *    found (OST's backups `…1.mdb`, `…2.mdb` and "Backup of …" named by detection), the bid when a
 *    database holds several, the name of the Set and a summary of the package. A package with no
 *    takeoff (OST's template database) offers Save as PDF template instead.
 * 2. **Drawings** (OI4): every page of the project with its drawing, takeoff and a match cell. The
 *    user adds PDFs (files, or PDFs of the library); pages are pre-matched by file name, numbered
 *    image or sheet number (`match.ts`), a drawing group can be matched to one PDF by page number,
 *    and every page can be chosen by hand. A page left without a match imports onto a blank page of
 *    its paper size. The selected row shows its page small with the takeoff drawn over it.
 * 3. **Report** (OI6): after Import (the files assembled, the documents, the conditions template
 *    and the Set saved, OI5), the counts, what could not be recovered, the warnings and the
 *    reconciliation against the project's totals, flagged rows first, each with Show (its markups)
 *    and the whole as CSV.
 */
import { TonedPreviewImage, usePreviewPaper } from '../appearance/use-preview-tone'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ImportAnswer, ImportFile, ImportQuestion } from '../../import/contract'
import type { SourceDetection } from '../../import/registry'
import type { TakeoffPackage } from '../../import/takeoff-package'
import { shownSizeMm } from '../../integrations/pdf/page-geometry'
import { useLibraryEntries } from '../../shell/library-store'
import { createProjectInLibrary } from '../../persistence/set-members'
import { FileDropDiv, useFileDropTarget } from '../../shell/ui/file-drop/targets'
import type { LibraryStore } from '../../platform/platform'
import { Button } from '../../ui/components/button'
import { DialogNavPage } from '../../ui/components/dialog-nav'
import { Section, SECTION_BLEED } from '../../ui/components/section'
import { toast } from '../../ui/components/sonner'
import {
  DATA_TABLE_LABEL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from '../../ui/data-table'
import { SelectCell } from '../../ui/data-table-cells'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { cn } from '../../ui/lib/utils'
import {
  buildTakeoffImport,
  matchDrawingGroup,
  planTakeoffTemplate,
  preMatchTakeoffPages,
  reconciliationCsv,
  saveTakeoffImport,
  sortReconcileRows,
  TAKEOFF_MATCH_REASON_LABELS,
  type TakeoffImportBuild,
  type TakeoffImportSaved,
  type TakeoffMatchFile,
  type TakeoffPageChoice,
  takeoffDrawingGroups,
  takeoffMatchesOf,
  takeoffPageContent,
  takeoffPageTransform,
} from '../import/takeoff'
import { detectTakeoffFiles, readTakeoffFiles } from '../jobs/takeoff-read'
import type { PdfPageRotation } from '../model/document'
import type { PdfReaderHandle, PdfSession } from '../session/pdf-session'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import type { PdfTemplateStore } from '../template/store'
import {
  TAKEOFF_IMPORT_DROP_LABELS,
  takeoffImportDropAccepts,
  takeoffImportDropRefusal,
} from './takeoff-import-drop'

/** What opens the dialog: the project files (none: the dialog asks), or the last report again. */
export interface TakeoffImportRequest {
  files: readonly File[]
  /** Show the dialog as it was left (the Report after Show). */
  resume?: boolean
}

export interface TakeoffImportDialogProps {
  request: TakeoffImportRequest | null
  onClose(): void
  session: PdfSession
  library: LibraryStore
  templates: PdfTemplateStore
  pickFiles(accept: string, multiple?: boolean): Promise<File[]>
  /** The accept list of the project picker (the takeoff sources' extensions). */
  projectAccept: string
  /** The import is saved: open its Set and first document. */
  onImported(result: { setId: string | null; documentIds: string[] }): void
  /** Show a report row's markups (the dialog closes; `resume` brings the report back). */
  onShowMarkups(documentId: string, markupIds: readonly string[]): void
}

type Step = 'project' | 'drawings' | 'report'
const STEPS: readonly { id: Step; label: string }[] = [
  { id: 'project', label: 'Project' },
  { id: 'drawings', label: 'Drawings' },
  { id: 'report', label: 'Report' },
]

/** An added PDF: its pages for matching, and its bytes for the import. */
interface AddedPdf extends TakeoffMatchFile {
  bytes: Uint8Array
  /** The library document it is, when added from the library. */
  libraryId?: string
}

/** Rows of the reconciliation drawn; the rest are in the CSV. */
const REPORT_ROWS = 400
/** Takeoff items drawn over a preview at most. */
const PREVIEW_ITEMS = 4000
const BLANK = '__blank__'

const number = (value: number | null) =>
  value === null ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: 2 })
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`
const failureOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

const toImportFile = async (file: File): Promise<ImportFile> => ({
  name: file.name,
  bytes: new Uint8Array(await file.arrayBuffer()),
  lastModified: file.lastModified,
})

const rotationOf = (value: number): PdfPageRotation =>
  ((((Math.round(value / 90) * 90) % 360) + 360) % 360) as PdfPageRotation

export function TakeoffImportDialog(props: TakeoffImportDialogProps) {
  const { request, onClose, session, library, templates } = props
  const [step, setStep] = useState<Step>('project')
  const [files, setFiles] = useState<ImportFile[]>([])
  const [detection, setDetection] = useState<SourceDetection | null>(null)
  const [questions, setQuestions] = useState<ImportQuestion[]>([])
  const [answers, setAnswers] = useState<Record<string, ImportAnswer>>({})
  const [pkg, setPkg] = useState<TakeoffPackage | null>(null)
  const [name, setName] = useState('')
  const [reading, setReading] = useState(false)
  const [added, setAdded] = useState<AddedPdf[]>([])
  const [choices, setChoices] = useState<Map<string, TakeoffPageChoice | null>>(new Map())
  const [selectedPage, setSelectedPage] = useState<string | null>(null)
  const [result, setResult] = useState<{
    build: TakeoffImportBuild
    saved: TakeoffImportSaved
  } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const readers = useRef(new Map<string, Promise<PdfReaderHandle>>())
  const fileCount = useRef(0)

  const closeReaders = () => {
    for (const reader of readers.current.values())
      void reader.then((r) => r.close()).catch(() => {})
    readers.current.clear()
  }
  useEffect(() => closeReaders, [])

  // A new request starts over (reset while rendering, so no stale step shows), unless it resumes.
  const [seen, setSeen] = useState<TakeoffImportRequest | null>(null)
  if (request !== seen) {
    setSeen(request)
    if (request && !request.resume) {
      closeReaders()
      setStep('project')
      setFiles([])
      setDetection(null)
      setQuestions([])
      setAnswers({})
      setPkg(null)
      setName('')
      setReading(false)
      setAdded([])
      setChoices(new Map())
      setSelectedPage(null)
      setResult(null)
      setFailure(null)
      setBusy(false)
    }
  }
  const open = !!request
  const startFiles = request && !request.resume ? request.files : null
  useEffect(() => {
    if (startFiles?.length) void take(startFiles)
    // Once per request.
  }, [startFiles])

  /** Reads the project's files with `withAnswers` (in a worker). */
  const read = async (found: SourceDetection, withAnswers: Record<string, ImportAnswer>) => {
    setReading(true)
    setFailure(null)
    try {
      const output = await readTakeoffFiles(found, withAnswers)
      setQuestions(output.questions)
      const first = output.packages[0] ?? null
      setPkg(first)
      setName((before) => before || first?.project.name || '')
      setChoices(first ? new Map(preMatchTakeoffPages(first, added)) : new Map())
      setSelectedPage(first?.pages[0]?.key ?? null)
    } catch (error) {
      setFailure(failureOf(error, 'The project could not be read.'))
    } finally {
      setReading(false)
    }
  }

  /** Picked or dropped project files: detected, then read. */
  const take = async (picked: readonly File[]) => {
    if (!picked.length) return
    setFailure(null)
    try {
      const next = await Promise.all(picked.map(toImportFile))
      const found = await detectTakeoffFiles(next)
      setFiles(found.files)
      setDetection(found)
      setAnswers({})
      setPkg(null)
      setName('')
      if (found.groups.length) await read(found, {})
    } catch (error) {
      setFailure(failureOf(error, 'The files could not be read.'))
    }
  }

  const refusal = pkg?.warnings.find((warning) => warning.kind === 'error') ?? null
  const templateOnly = !!pkg && !refusal && !pkg.markups.length && !pkg.annotations.length
  // Groups of one page are matched in their row.
  const groups = useMemo(
    () => (pkg ? takeoffDrawingGroups(pkg).filter((group) => group.pages.length > 1) : []),
    [pkg],
  )
  const content = useMemo(() => (pkg ? takeoffPageContent(pkg) : new Map()), [pkg])

  /** A reader of an added PDF, opened once. */
  const readerOf = (file: AddedPdf) => {
    let reader = readers.current.get(file.fileId)
    if (!reader) {
      reader = session.openBytesReader(file.bytes)
      readers.current.set(file.fileId, reader)
    }
    return reader
  }

  /** PDFs added: their pages read, then every page not chosen by hand pre-matched again. */
  const addPdfs = async (
    next: readonly Omit<AddedPdf, 'pages' | 'fileId'>[],
    labels?: (string | null)[][],
  ) => {
    const read: AddedPdf[] = []
    for (const [index, entry] of next.entries()) {
      const file: AddedPdf = { ...entry, fileId: `pdf:${++fileCount.current}`, pages: [] }
      const pages = await (await readerOf(file)).pages()
      file.pages = pages.map((page, pageIndex) => ({
        label: labels?.[index]?.[pageIndex] ?? page.label ?? null,
        widthMm: page.widthMm,
        heightMm: page.heightMm,
        rotation: rotationOf(page.rotation),
      }))
      read.push(file)
    }
    const all = [...added, ...read]
    setAdded(all)
    if (pkg)
      setChoices((before) => {
        const after = new Map<string, TakeoffPageChoice | null>(preMatchTakeoffPages(pkg, all))
        for (const [key, choice] of before)
          if (!choice || choice.reason === 'by-hand') after.set(key, choice)
        return after
      })
  }

  /** Picked or dropped PDFs added as drawings. */
  const addPdfFiles = async (files: readonly File[]) => {
    setFailure(null)
    try {
      const picked = files.filter(
        (file) => /\.pdf$/i.test(file.name) || file.type === 'application/pdf',
      )
      if (!picked.length) return
      await addPdfs(
        await Promise.all(
          picked.map(async (file) => ({
            fileName: file.name,
            bytes: new Uint8Array(await file.arrayBuffer()),
          })),
        ),
      )
    } catch (error) {
      setFailure(failureOf(error, 'The PDFs could not be read.'))
    }
  }
  const pickPdfs = async () => addPdfFiles(await props.pickFiles('.pdf,application/pdf', true))

  const libraryPdfs = useLibraryEntries(open ? library : null).entries.filter(
    (entry) =>
      entry.kind === 'pdf' && !entry.trashed && !added.some((file) => file.libraryId === entry.id),
  )
  const addLibraryPdf = async (id: string) => {
    setFailure(null)
    try {
      const read = await session.readLibraryDocument(id)
      if ('refusal' in read) throw new Error(read.refusal)
      const bytes = await session.assetBytes(read.document.source.assetId)
      if (!bytes) throw new Error(`The file of “${read.document.name}” is not in this browser.`)
      const labels: (string | null)[] = []
      for (const page of read.document.pages) labels[page.sourceIndex] = page.label ?? null
      await addPdfs(
        [
          {
            fileName: read.document.source.fileName || `${read.document.name}.pdf`,
            bytes,
            libraryId: id,
          },
        ],
        [labels],
      )
    } catch (error) {
      setFailure(failureOf(error, 'The PDF could not be read.'))
    }
  }

  const choose = (pageKey: string, value: string) =>
    setChoices((before) => {
      const after = new Map(before)
      if (value === BLANK) after.set(pageKey, null)
      else {
        const [fileId, page] = value.split('#')
        after.set(pageKey, { fileId, pageIndex: Number(page), reason: 'by-hand' })
      }
      return after
    })
  const matchGroup = (groupKey: string, fileId: string) => {
    const group = groups.find((entry) => entry.key === groupKey)
    const file = added.find((entry) => entry.fileId === fileId)
    if (!group || !file) return
    setChoices((before) => new Map([...before, ...matchDrawingGroup(group, file)]))
  }

  const saveTemplate = async () => {
    if (!pkg) return
    setBusy(true)
    setFailure(null)
    try {
      const { template } = planTakeoffTemplate(pkg, { name: name.trim() || pkg.project.name })
      await templates.create({
        name: template.name,
        ...(template.description ? { description: template.description } : {}),
        sections: template.sections,
      })
      toast.success(`Template ${template.name} added to the library`)
      onClose()
    } catch (error) {
      setFailure(failureOf(error, 'The template could not be saved.'))
    } finally {
      setBusy(false)
    }
  }

  const runImport = async () => {
    if (!pkg) return
    setBusy(true)
    setFailure(null)
    try {
      const fileNames = new Map(added.map((file) => [file.fileId, file.fileName]))
      const build = await buildTakeoffImport(
        pkg,
        takeoffMatchesOf(choices, added),
        new Map(added.map((file) => [file.fileId, file.bytes])),
        { name: name.trim() || pkg.project.name, fileNames },
      )
      const saved = await saveTakeoffImport(build.assembly, {
        saveDocument: async (document, bytes) => {
          const outcome = await session.addBuiltDocument(document, bytes, { close: true })
          if (outcome.status === 'refused') throw new Error(outcome.message)
          return outcome.documentId
        },
        saveTemplate: async (template) =>
          (
            await templates.create({
              name: template.name,
              ...(template.description ? { description: template.description } : {}),
              sections: template.sections,
            })
          ).documentId,
        createProject: async (setName, documents) => {
          const created = await createProjectInLibrary(
            library,
            setName,
            documents.map((document) => ({ ...document, kind: 'pdf' as const })),
          )
          return typeof created === 'string'
            ? created
            : { id: created.documentId, name: created.name }
        },
      })
      setResult({ build, saved })
      setStep('report')
      props.onImported({
        setId: saved.set?.id ?? null,
        documentIds: saved.documents.map((document) => document.id),
      })
    } catch (error) {
      setFailure(failureOf(error, 'The project could not be imported.'))
    } finally {
      setBusy(false)
    }
  }

  const index = STEPS.findIndex((entry) => entry.id === step)
  const go = (next: Step) => {
    setFailure(null)
    setStep(next)
  }
  const canNext = !!pkg && !refusal && !reading && !templateOnly

  // While open the dialog is the window's drop target: a project on the Project step, PDFs on the
  // Drawings step, every other drop refused with its reason.
  const dropState = { step, busy: busy || reading }
  // The card in state: Radix mounts its portal a render after the dialog, so a plain ref would
  // still be empty when the target registers.
  const [card, setCard] = useState<HTMLDivElement | null>(null)
  const cardRef = useMemo(() => ({ current: card }), [card])
  useFileDropTarget(
    cardRef,
    open && {
      accepts: takeoffImportDropAccepts(dropState),
      label:
        step === 'drawings'
          ? TAKEOFF_IMPORT_DROP_LABELS.drawings
          : TAKEOFF_IMPORT_DROP_LABELS.project,
      onDrop: (dropped) => void (step === 'drawings' ? addPdfFiles(dropped) : take(dropped)),
      refusal: (guess) => takeoffImportDropRefusal(dropState, guess),
    },
  )
  const footer =
    step === 'project' ? (
      <PdfDialogActions
        error={failure}
        onCancel={onClose}
        submitLabel={templateOnly ? 'Save as PDF template' : 'Next'}
        submitDisabled={templateOnly ? busy : !canNext}
        busy={busy || reading}
        onSubmit={() => void (templateOnly ? saveTemplate() : go('drawings'))}
      />
    ) : step === 'drawings' ? (
      <PdfDialogActions
        error={failure}
        onCancel={onClose}
        submitLabel="Import"
        submitDisabled={!pkg || busy}
        busy={busy}
        onSubmit={() => void runImport()}
      />
    ) : (
      <PdfDialogActions error={failure} cancelLabel="Done" onCancel={onClose} />
    )

  return (
    <PdfDialog
      contentRef={setCard}
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="Import takeoff project"
      description="Import an On-Screen Takeoff project (.mdb) as a project of PDFs with its conditions and takeoff."
      heading="Import takeoff project"
      crumbs={STEPS.map((entry, at) => ({
        label: entry.label,
        active: at === index,
        onClick: at < index && step !== 'report' ? () => go(entry.id) : undefined,
      }))}
      onBack={index > 0 && step !== 'report' ? () => go(STEPS[index - 1].id) : undefined}
      backDisabled={busy}
      navActions={
        <span className="text-xs text-muted-foreground" data-testid="dialog-step-count">
          Step {index + 1} of {STEPS.length}
        </span>
      }
      page={step}
      dismissable={!busy}
    >
      <DialogNavPage value="project" size="lg">
        <PdfDialogBody className="gap-0 p-0 text-sm">
          <ProjectStep
            files={files}
            detection={detection}
            questions={questions}
            answers={answers}
            pkg={pkg}
            name={name}
            reading={reading}
            templateOnly={templateOnly}
            onName={setName}
            onPick={async () => void take(await props.pickFiles(props.projectAccept, false))}
            onAnswer={(id, value) => {
              const next = { ...answers, [id]: value }
              setAnswers(next)
              setName('')
              if (detection) void read(detection, next)
            }}
          />
        </PdfDialogBody>
        {footer}
      </DialogNavPage>
      <DialogNavPage value="drawings" size="3xl">
        <PdfDialogBody className="gap-0 p-0 text-sm">
          {pkg && (
            <DrawingsStep
              pkg={pkg}
              added={added}
              groups={groups}
              choices={choices}
              content={content}
              selectedPage={selectedPage}
              libraryPdfs={libraryPdfs}
              readerOf={readerOf}
              onSelectPage={setSelectedPage}
              onAddPdfs={() => void pickPdfs()}
              onDropPdfs={busy ? null : (dropped) => void addPdfFiles(dropped)}
              onAddLibraryPdf={(id) => void addLibraryPdf(id)}
              onChoose={choose}
              onMatchGroup={matchGroup}
            />
          )}
        </PdfDialogBody>
        {footer}
      </DialogNavPage>
      <DialogNavPage value="report" size="3xl">
        <PdfDialogBody className="gap-0 p-0 text-sm">
          {result && (
            <ReportStep
              build={result.build}
              saved={result.saved}
              onShow={(documentKey, markupIds) => {
                const id = result.saved.documents.find((entry) => entry.key === documentKey)?.id
                if (id) props.onShowMarkups(id, markupIds)
              }}
            />
          )}
        </PdfDialogBody>
        {footer}
      </DialogNavPage>
    </PdfDialog>
  )
}

// ── Project ──────────────────────────────────────────────────────────────────────────────────

function ProjectStep(props: {
  files: readonly ImportFile[]
  detection: SourceDetection | null
  questions: readonly ImportQuestion[]
  answers: Record<string, ImportAnswer>
  pkg: TakeoffPackage | null
  name: string
  reading: boolean
  templateOnly: boolean
  onName(name: string): void
  onPick(): void
  onAnswer(id: string, value: string): void
}) {
  const { detection, pkg } = props
  const refusal = pkg?.warnings.find((warning) => warning.kind === 'error')
  const choices = props.questions.filter(
    (question): question is Extract<ImportQuestion, { kind: 'choice' }> =>
      question.kind === 'choice',
  )
  return (
    <>
      <Section
        title="Project file"
        collapsible={false}
        actions={
          <Button variant="outline" size="sm" onClick={props.onPick} disabled={props.reading}>
            Choose file…
          </Button>
        }
      >
        {!props.files.length && (
          <div
            data-testid="takeoff-import-project-drop"
            className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground"
          >
            Drop an On-Screen Takeoff project (.mdb) here or choose a file.
          </div>
        )}
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs" aria-label="Project files">
          {detection?.groups.map((group) =>
            group.files.map((file) => (
              <li key={file.name} className="flex flex-col">
                <span className="font-medium">{file.name}</span>
                <span className="text-muted-foreground">
                  {group.source.label}
                  {group.summary ? ` · ${group.summary}` : ''}
                </span>
              </li>
            )),
          )}
          {detection?.unclaimed.map(({ file, reason }) => (
            <li key={file.name} className="flex flex-col text-muted-foreground">
              <span>{file.name}</span>
              <span role="alert" className="error">
                {reason}
              </span>
            </li>
          ))}
        </ul>
        {detection?.groups.some((group) => /backup/i.test(group.summary ?? '')) && (
          <p className="m-0 mt-2 text-xs text-warning" role="note">
            This looks like one of OST's automatic backups; import the database itself unless you
            mean to recover from a backup.
          </p>
        )}
        {props.reading && (
          <p
            className="m-0 mt-2 text-xs text-muted-foreground"
            data-testid="takeoff-import-reading"
          >
            Reading the project…
          </p>
        )}
      </Section>
      {(choices.length > 0 || pkg) && (
        <Section title="Import" collapsible={false}>
          <FieldPanel orientation="horizontal" defaultLabelWidth={90} className="px-1.5 py-0.5">
            {choices.map((question) => (
              <FieldPanelRow key={question.id} title="Bid">
                <FieldInputAdapter
                  kind="select"
                  aria-label={question.label}
                  value={String(props.answers[question.id] ?? question.default)}
                  disabled={props.reading}
                  onValueChange={(value) => props.onAnswer(question.id, value)}
                >
                  {question.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </FieldInputAdapter>
              </FieldPanelRow>
            ))}
            {pkg && !refusal && (
              <FieldPanelRow title={props.templateOnly ? 'Template' : 'Project'}>
                <FieldInputAdapter
                  kind="text"
                  aria-label={props.templateOnly ? 'Template name' : 'Project name'}
                  value={props.name}
                  onChange={(event) => props.onName(event.target.value)}
                />
              </FieldPanelRow>
            )}
          </FieldPanel>
        </Section>
      )}
      {pkg && (
        <Section
          title="Contents"
          collapsible={false}
          className="[&>[data-slot=section]]:border-b-0"
        >
          {refusal ? (
            <p role="alert" className="error m-0">
              {refusal.message}
            </p>
          ) : (
            <ul
              className="m-0 flex list-none flex-col gap-0.5 p-0 text-xs"
              data-testid="takeoff-import-summary"
            >
              <li>
                {pkg.source.vendor} {pkg.source.version ? `(${pkg.source.version})` : ''} ·{' '}
                {pkg.project.name}
              </li>
              <li>
                {plural(pkg.pages.length, 'page')}, {plural(pkg.drawings.length, 'drawing')}
              </li>
              <li>
                {plural(pkg.conditions.length, 'condition')} in{' '}
                {plural(pkg.folders.length, 'family', 'families')},{' '}
                {plural(pkg.categorySets[0]?.values.length ?? 0, 'area')}
              </li>
              <li>
                {plural(pkg.markups.length, 'takeoff item')},{' '}
                {plural(pkg.annotations.length, 'annotation')},{' '}
                {plural(pkg.statedTotals.length, 'stated total')}
              </li>
              {props.templateOnly && (
                <li className="text-muted-foreground">
                  No takeoff: this database is a template. Save its conditions, families, areas and
                  layers as a PDF template.
                </li>
              )}
            </ul>
          )}
        </Section>
      )}
    </>
  )
}

// ── Drawings ─────────────────────────────────────────────────────────────────────────────────

function DrawingsStep(props: {
  pkg: TakeoffPackage
  added: readonly AddedPdf[]
  groups: ReturnType<typeof takeoffDrawingGroups>
  choices: ReadonlyMap<string, TakeoffPageChoice | null>
  content: ReadonlyMap<string, { markups: number; annotations: number }>
  selectedPage: string | null
  libraryPdfs: readonly { id: string; name: string }[]
  readerOf(file: AddedPdf): Promise<PdfReaderHandle>
  onSelectPage(key: string): void
  onAddPdfs(): void
  /** PDFs dropped on the list of added PDFs (null: not now). */
  onDropPdfs: ((files: File[]) => void) | null
  onAddLibraryPdf(id: string): void
  onChoose(pageKey: string, value: string): void
  onMatchGroup(groupKey: string, fileId: string): void
}) {
  const { pkg, added, choices } = props
  const drawings = new Map(pkg.drawings.map((drawing) => [drawing.key, drawing]))
  const fileName = new Map(added.map((file) => [file.fileId, file.fileName]))
  const matched = pkg.pages.filter((page) => choices.get(page.key)).length
  const selected = pkg.pages.find((page) => page.key === props.selectedPage) ?? null
  const options = added.flatMap((file) =>
    file.pages.map((page, pageIndex) => ({
      value: `${file.fileId}#${pageIndex}`,
      label: `${file.fileName} · p. ${pageIndex + 1}${page.label && page.label !== String(pageIndex + 1) ? ` (${page.label})` : ''}`,
    })),
  )
  return (
    <>
      <Section
        title="PDFs"
        collapsible={false}
        actions={
          <div className="flex items-center gap-2">
            {props.libraryPdfs.length > 0 && (
              <FieldInputAdapter
                kind="select"
                aria-label="Add a PDF of the library"
                value=""
                onValueChange={(id) => id && props.onAddLibraryPdf(id)}
              >
                <option value="" disabled>
                  From the library…
                </option>
                {props.libraryPdfs.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </FieldInputAdapter>
            )}
            <Button variant="outline" size="sm" onClick={props.onAddPdfs}>
              Add PDFs…
            </Button>
          </div>
        }
      >
        <FileDropDiv
          data-testid="takeoff-import-pdfs-drop"
          fileDrop={
            props.onDropPdfs && {
              accepts: ['pdf'],
              label: TAKEOFF_IMPORT_DROP_LABELS.drawings,
              onDrop: props.onDropPdfs,
            }
          }
        >
          {added.length ? (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-xs" aria-label="Added PDFs">
              {added.map((file) => (
                <li key={file.fileId}>
                  {file.fileName} · {plural(file.pages.length, 'page')}
                  {file.libraryId ? ' · library' : ''}
                </li>
              ))}
            </ul>
          ) : (
            <p className="panel-empty">
              Add or drop the drawings the project was taken off on. Pages are matched by file name,
              image number or sheet number; the rest you choose. A page without a match imports onto
              a blank page.
            </p>
          )}
        </FileDropDiv>
        {added.length > 0 && props.groups.length > 0 && (
          <FieldPanel
            orientation="horizontal"
            defaultLabelWidth={200}
            className="mt-2 px-1.5 py-0.5"
          >
            {props.groups.map((group) => (
              <FieldPanelRow
                key={group.key}
                title={`${group.label} (${plural(group.pages.length, 'page')})`}
              >
                <FieldInputAdapter
                  kind="select"
                  aria-label={`Match ${group.label} to`}
                  value=""
                  onValueChange={(fileId) => fileId && props.onMatchGroup(group.key, fileId)}
                >
                  <option value="" disabled>
                    Match by page number to…
                  </option>
                  {added.map((file) => (
                    <option key={file.fileId} value={file.fileId}>
                      {file.fileName}
                    </option>
                  ))}
                </FieldInputAdapter>
              </FieldPanelRow>
            ))}
          </FieldPanel>
        )}
      </Section>
      <Section
        title={`Pages (${matched} of ${pkg.pages.length} matched)`}
        collapsible={false}
        className={SECTION_BLEED}
      >
        <div className="flex gap-3">
          <DataTable
            label="Project pages"
            className="min-w-0 flex-1"
            storageKey="auxx.pdf.takeoff-import.pages"
            scrollClassName="max-h-[42dvh]"
            columns={[
              { key: 'page', heading: 'Page', width: 130 },
              { key: 'drawing', heading: 'Drawing', width: 170 },
              { key: 'takeoff', heading: 'Takeoff', width: 64 },
              { key: 'match', heading: 'Match', width: 220 },
            ]}
            last={{ heading: 'By', minWidth: 90 }}
          >
            <tbody>
              {pkg.pages.map((page) => {
                const drawing = page.drawingKey ? drawings.get(page.drawingKey) : undefined
                const choice = choices.get(page.key) ?? null
                const items = props.content.get(page.key)
                return (
                  <DataTableRow
                    key={page.key}
                    selected={page.key === props.selectedPage}
                    onClick={() => props.onSelectPage(page.key)}
                    data-testid="takeoff-import-page"
                  >
                    <DataTableRowLabel>
                      <span className={DATA_TABLE_LABEL_CLASS}>
                        <span className="truncate">{page.name}</span>
                      </span>
                    </DataTableRowLabel>
                    <DataTableCell>
                      <span className={cn(DATA_TABLE_TEXT_CLASS, 'text-muted-foreground')}>
                        <span className="truncate" title={drawing?.path}>
                          {drawing
                            ? `${drawing.fileName}${page.drawingPageIndex ? ` · p. ${page.drawingPageIndex + 1}` : ''}`
                            : '—'}
                        </span>
                      </span>
                    </DataTableCell>
                    <DataTableCell>
                      <span className={DATA_TABLE_TEXT_CLASS}>{items?.markups ?? 0}</span>
                    </DataTableCell>
                    <DataTableCell>
                      <SelectCell
                        label={`Match of ${page.name}`}
                        value={choice ? `${choice.fileId}#${choice.pageIndex}` : BLANK}
                        onValueChange={(value) => props.onChoose(page.key, value)}
                      >
                        <option value={BLANK}>Blank page</option>
                        {options.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </SelectCell>
                    </DataTableCell>
                    <DataTableLastCell>
                      <span
                        className={cn(DATA_TABLE_TEXT_CLASS, 'justify-end text-muted-foreground')}
                      >
                        {choice ? TAKEOFF_MATCH_REASON_LABELS[choice.reason] : ''}
                      </span>
                    </DataTableLastCell>
                  </DataTableRow>
                )
              })}
            </tbody>
          </DataTable>
          {selected && (
            <PagePreview
              key={`${selected.key}:${choices.get(selected.key)?.fileId ?? ''}:${choices.get(selected.key)?.pageIndex ?? ''}`}
              pkg={pkg}
              pageKey={selected.key}
              choice={choices.get(selected.key) ?? null}
              file={added.find((file) => file.fileId === choices.get(selected.key)?.fileId) ?? null}
              fileName={fileName}
              readerOf={props.readerOf}
            />
          )}
        </div>
      </Section>
    </>
  )
}

/** The selected page small (its match, or a blank page) with its takeoff drawn over it. */
function PagePreview(props: {
  pkg: TakeoffPackage
  pageKey: string
  choice: TakeoffPageChoice | null
  file: AddedPdf | null
  fileName: ReadonlyMap<string, string>
  readerOf(file: AddedPdf): Promise<PdfReaderHandle>
}) {
  const { pkg, choice, file } = props
  const page = pkg.pages.find((entry) => entry.key === props.pageKey)
  const target = file && choice ? file.pages[choice.pageIndex] : null
  const [picture, setPicture] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const paper = usePreviewPaper()
  useEffect(() => {
    if (!file || !choice) return
    const controller = new AbortController()
    void props
      .readerOf(file)
      .then((reader) =>
        reader.renderPreview({
          pageIndex: choice.pageIndex,
          longEdgePx: 520,
          signal: controller.signal,
        }),
      )
      .then((canvas) => {
        if (controller.signal.aborted) return
        setPicture(canvas.toDataURL('image/png'))
      })
      .catch(() => !controller.signal.aborted && setFailed(true))
    return () => controller.abort()
  }, [file, choice])
  if (!page) return null
  const geometry = target ?? {
    widthMm: page.sizeIn.width * 25.4,
    heightMm: page.sizeIn.height * 25.4,
    rotation: 0 as PdfPageRotation,
  }
  const shown = shownSizeMm(geometry, geometry.rotation)
  const transform = takeoffPageTransform(page, geometry)
  const toShown = ([x, y]: readonly [number, number]) =>
    `${x * 25.4 * transform.scale},${y * 25.4 * transform.scale}`
  const items = pkg.markups.filter((markup) => markup.pageKey === page.key)
  const colors = new Map(pkg.conditions.map((condition) => [condition.key, condition.color]))
  const stroke = Math.max(shown.widthMm, shown.heightMm) / 300
  return (
    <figure className="m-0 flex w-64 shrink-0 flex-col gap-1" data-testid="takeoff-import-preview">
      <div
        className="relative w-full overflow-hidden rounded-sm border bg-white"
        style={{ ...paper, aspectRatio: `${shown.widthMm} / ${shown.heightMm}` }}
      >
        {picture && (
          <TonedPreviewImage src={picture} alt="" className="absolute inset-0 block size-full" />
        )}
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox={`0 0 ${shown.widthMm} ${shown.heightMm}`}
          aria-hidden
        >
          {items.slice(0, PREVIEW_ITEMS).map((markup) => {
            const color = colors.get(markup.conditionKey) ?? '#e11d48'
            const geometryOf = markup.geometry
            if (geometryOf.kind === 'polyline')
              return (
                <polyline
                  key={markup.key}
                  points={geometryOf.points.map(toShown).join(' ')}
                  fill="none"
                  stroke={color}
                  strokeWidth={stroke}
                />
              )
            if (geometryOf.kind === 'polygon')
              return (
                <path
                  key={markup.key}
                  d={geometryOf.loops.map((loop) => `M${loop.map(toShown).join('L')}Z`).join('')}
                  fill={color}
                  fillOpacity={0.25}
                  stroke={color}
                  strokeWidth={stroke}
                  fillRule="evenodd"
                />
              )
            const [cx, cy] = toShown(geometryOf.at).split(',').map(Number)
            return <circle key={markup.key} cx={cx} cy={cy} r={stroke * 3} fill={color} />
          })}
        </svg>
      </div>
      <figcaption className="text-xs text-muted-foreground">
        {page.name}:{' '}
        {choice && file
          ? `${props.fileName.get(choice.fileId) ?? ''} p. ${choice.pageIndex + 1}`
          : 'blank page'}{' '}
        · {plural(items.length, 'item')}
        {failed ? ' · the page could not be drawn' : ''}
        {transform.aspectOff ? ' · the page has another shape than the project page' : ''}
      </figcaption>
    </figure>
  )
}

// ── Report ───────────────────────────────────────────────────────────────────────────────────

function ReportStep(props: {
  build: TakeoffImportBuild
  saved: TakeoffImportSaved
  onShow(documentKey: string, markupIds: string[]): void
}) {
  const { assembly, reconciliation } = props.build
  const report = assembly.report
  const counts = report.counts
  const rows = useMemo(() => sortReconcileRows(reconciliation.rows), [reconciliation])
  const copyCsv = async () => {
    try {
      await navigator.clipboard.writeText(reconciliationCsv(reconciliation))
      toast.success('Reconciliation copied as CSV')
    } catch {
      toast.error('The clipboard is not available.')
    }
  }
  return (
    <>
      <Section title="Imported" collapsible={false}>
        <ul
          className="m-0 flex list-none flex-col gap-0.5 p-0 text-xs"
          data-testid="takeoff-import-counts"
        >
          <li>
            {props.saved.set ? `Project “${props.saved.set.name}”: ` : ''}
            {plural(counts.documents, 'PDF')}, {plural(counts.pages, 'page')} ({counts.matchedPages}{' '}
            on drawings, {counts.blankPages} blank)
          </li>
          <li>
            {plural(counts.conditions, 'condition')}, {plural(counts.folders, 'family', 'families')}
            , {plural(counts.categoryValues, 'area')}, {plural(counts.layers, 'layer')}
          </li>
          <li>
            {plural(counts.linears, 'Linear')}, {plural(counts.areas, 'Area')},{' '}
            {plural(counts.counts, 'Count')} ({plural(counts.countPoints, 'point')}),{' '}
            {plural(counts.texts, 'text')}, {plural(counts.dimensions, 'dimension')}
          </li>
          {props.saved.problems.map((problem) => (
            <li key={problem} role="alert" className="error">
              {problem}
            </li>
          ))}
        </ul>
      </Section>
      {(report.notRecoverable.length > 0 ||
        report.warnings.length > 0 ||
        report.dropped.length > 0) && (
        <Section title="Not imported and warnings" collapsible={false}>
          <ul className="m-0 flex list-disc flex-col gap-0.5 ps-4 text-xs">
            {report.notRecoverable.map((item) => (
              <li key={`n:${item}`}>Not recoverable: {item}</li>
            ))}
            {report.warnings.map((warning, at) => (
              <li key={`w:${warning.code}:${at}`} title={warning.detail}>
                {warning.message}
              </li>
            ))}
            {report.dropped.map((item) => (
              <li key={`d:${item.keys.join(',')}`}>
                Left out: {item.what} ({item.reason})
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section
        title={`Reconciliation: ${reconciliation.ok} of ${reconciliation.rows.length} ok (${(reconciliation.okShare * 100).toFixed(1)}%), ${reconciliation.flagged} flagged, ${reconciliation.notComparable} not comparable`}
        collapsible={false}
        className={cn('[&>[data-slot=section]]:border-b-0', SECTION_BLEED)}
        actions={
          <Button variant="outline" size="sm" onClick={() => void copyCsv()}>
            Copy CSV
          </Button>
        }
      >
        <DataTable
          label="Reconciliation"
          storageKey="auxx.pdf.takeoff-import.reconciliation"
          scrollClassName="max-h-[40dvh]"
          columns={[
            { key: 'condition', heading: 'Condition', width: 180 },
            { key: 'page', heading: 'Page', width: 90 },
            { key: 'area', heading: 'Area', width: 90 },
            { key: 'quantity', heading: 'Quantity', width: 110 },
            { key: 'ost', heading: 'OST', width: 100 },
            { key: 'ours', heading: 'Ours', width: 100 },
            { key: 'diff', heading: 'Diff %', width: 70 },
          ]}
          last={{ heading: 'Status', minWidth: 120 }}
        >
          <tbody>
            {rows.slice(0, REPORT_ROWS).map((row, at) => (
              <DataTableRow
                key={`${row.conditionKey}:${row.pageKey}:${Object.values(row.categories).join('/')}:${row.slot}:${at}`}
                data-status={row.status}
                data-testid="takeoff-import-reconcile-row"
              >
                <DataTableRowLabel>
                  <span className={DATA_TABLE_LABEL_CLASS}>
                    <span className="truncate" title={row.conditionName}>
                      {row.conditionName}
                    </span>
                  </span>
                </DataTableRowLabel>
                <DataTableCell>
                  <span className={DATA_TABLE_TEXT_CLASS}>{row.pageName}</span>
                </DataTableCell>
                <DataTableCell>
                  <span className={DATA_TABLE_TEXT_CLASS}>
                    {Object.values(row.categories).join(' / ')}
                  </span>
                </DataTableCell>
                <DataTableCell>
                  <span className={DATA_TABLE_TEXT_CLASS} title={row.reason}>
                    Q{row.slot} {row.measure}
                    {row.relation === 'both-faces' ? ' (×2)' : ''}
                  </span>
                </DataTableCell>
                <DataTableCell>
                  <span className={cn(DATA_TABLE_TEXT_CLASS, 'justify-end tabular-nums')}>
                    {number(row.ost)}
                  </span>
                </DataTableCell>
                <DataTableCell>
                  <span className={cn(DATA_TABLE_TEXT_CLASS, 'justify-end tabular-nums')}>
                    {number(row.ours)}
                  </span>
                </DataTableCell>
                <DataTableCell>
                  <span
                    className={cn(
                      DATA_TABLE_TEXT_CLASS,
                      'justify-end tabular-nums',
                      row.status === 'flag' && 'text-destructive',
                    )}
                  >
                    {row.diffPercent === null ? '—' : row.diffPercent.toFixed(2)}
                  </span>
                </DataTableCell>
                <DataTableLastCell>
                  <span className={cn(DATA_TABLE_TEXT_CLASS, 'justify-end gap-2')}>
                    <span className={cn(row.status === 'flag' && 'text-destructive')}>
                      {row.status === 'flag'
                        ? 'Flagged'
                        : row.status === 'ok'
                          ? 'OK'
                          : 'Not comparable'}
                    </span>
                    {row.documentKey && row.markupIds.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5"
                        onClick={() => props.onShow(row.documentKey as string, row.markupIds)}
                      >
                        Show
                      </Button>
                    )}
                  </span>
                </DataTableLastCell>
              </DataTableRow>
            ))}
          </tbody>
        </DataTable>
        {rows.length > REPORT_ROWS && (
          <p className="m-0 px-3 pt-2 text-xs text-muted-foreground">
            {plural(rows.length - REPORT_ROWS, 'more row')} in the CSV.
          </p>
        )}
      </Section>
    </>
  )
}
