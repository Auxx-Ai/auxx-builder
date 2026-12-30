/**
 * Add to project ("Add to project reads a file store's embedded data into project records"): a
 * library PDF with its markups and takeoff (a `PdfDocument` as the file store holds it) becomes
 * register sheets with its records on them.
 *
 * 1. **The drawing:** the document's drawing copy (`source.drawingAssetId`: the source without the
 *    annotations its markups were imported from, `drawing-copy.ts`), else its source with those
 *    annotations taken off; when the document's pages are not the file's in file order (pages
 *    deleted, reordered or inserted) or a page is turned, a PDF of the document's pages in document
 *    order is written first, so volume page `i` is `document.pages[i]`.
 * 2. **The setup first** (one project step, computed on the project as it is then): the PDF's own
 *    folders, conditions and fields brought in (`bringIntoProject`). Defaults for Add to
 *    project: a condition of the same kind and name **is** the project's (its id mapped onto the
 *    project's, the project's values win, SH10 resolves the style from it) unless the caller chose
 *    Replace or Rename; a field of the same name merges into the project's (`replace`) where it
 *    may (the same kind, not a book's copy).
 * 3. **The records** with the ids mapped (`applyBringToPdf`), measurements stripped of subject and
 *    style (SH10), imported annotation references dropped (they name objects of the library file,
 *    not of a sheet file), records on earlier page versions left out (counted), land on the sheets
 *    through intake (`runIntake` with its `records` hook) instead of intake importing the file's
 *    annotations: register after the files, records after the register.
 * 4. **What reads it follows** (`WB-Z-open`). The project's hand rows and corrections move onto the
 *    project's scope in the register's step, so the sheets and what corrects them land as one undo
 *    step. The PDF becomes the source volume it now is. An estimate reads a project only, through
 *    its work items, so a PDF outside the project fed none; but a PDF that was already a **member**
 *    of the project gave its rows under its own scope (`markup:<pdfId>:<markup>`), and the sheets
 *    give them under the project's: the project's estimates' passes follow (`rekeyEstimateRows`,
 *    WE12) once the register step lands, and go back when it is undone. An estimate of the project
 *    open elsewhere could not follow either way (its tab holds the old passes, and a Frozen bid
 *    would show every row gone and added again), so Add to project itself is refused while one is,
 *    by name, before anything is changed, as its undo is.
 *
 * The document's layers, statuses and custom columns go with its records as the volume's imported
 * setup, which intake merges into the project's `sheetSetup` with the register
 * (`mergeImportedSetup`, project schema 23); also returned as `importedSetup`.
 */
import { degrees, PDFDocument } from 'pdf-lib'
import { normalizeRotation } from '../../integrations/pdf/page-geometry'
import {
  isHiddenMember,
  type ProjectDocument,
  reviseProjectDocument,
} from '../../persistence/project-document'
import { importedAnnotationRefs, writeDrawingCopy } from '../import/drawing-copy'
import { type IntakeDeps, type IntakeInput, type IntakeOutcome, runIntake } from '../intake/intake'
import { documentVolumeRecords, type VolumeRecords } from '../intake/records'
import type { VolumeKind } from '../intake/volume'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { stripSheetMarkup } from '../store/project-content'
import type { TemplateClashChoice } from '../template/apply'
import {
  applyBringToPdf,
  type BringIntoProjectResult,
  bringIntoProject,
  bringIntoProjectClashes,
  projectTakeoffErrors,
  projectTakeoffOf,
  withProjectTakeoff,
  withTakeoffRowsRehomed,
} from './takeoff-setup'

export interface AddToProjectDeps {
  /** Intake's parts (storage, text, the project step, the index queue). */
  intake: IntakeDeps
  /** The bytes of a stored file by asset id (the document's source and drawing copy). */
  assetBytes(assetId: string): Promise<Uint8Array | null>
  /**
   * WE12: the project's estimates' passes reading the PDF's rows follow them onto `to` (or back).
   * What it returns is not read: an estimate open elsewhere refuses the step first (`estimatesOpen`).
   */
  rekeyEstimateRows?(rekey: EstimateRowsRekey): Promise<unknown>
  /** The project's estimates open elsewhere, by name: they cannot follow the step or its undo. */
  estimatesOpen?(projectId: string): Promise<readonly string[]>
}

/** One PDF's rows moved between its scope and its project's (`rekeyEstimateRows`). */
export interface EstimateRowsRekey {
  projectId: string
  from: string
  to: string
  markupIds: readonly string[]
  /** Condition (and zone) id → the id it becomes; absent ids stay. */
  idMap: Readonly<Record<string, string>>
}

/** `rekey` undone: `to` back to `from`, the map reversed. */
export function reverseRowsRekey(rekey: EstimateRowsRekey): EstimateRowsRekey {
  const idMap: Record<string, string> = {}
  for (const [from, to] of Object.entries(rekey.idMap)) if (!(to in idMap)) idMap[to] = from
  return { ...rekey, from: rekey.to, to: rekey.from, idMap }
}

export interface AddToProjectInput {
  projectId: string
  /** The library PDF (the file store's document). */
  document: PdfDocument
  /**
   * Clash choices by `BringClash.key`; absent: a condition is the project's (mapped), a zone set
   * merges (`replace`), a shared section stays the project's (`skip`).
   */
  choices?: ReadonlyMap<string, TemplateClashChoice>
  kind?: VolumeKind
  issue?: IntakeInput['issue']
  signal?: AbortSignal
  onProgress?: IntakeInput['onProgress']
}

export interface AddToProjectResult {
  intake: IntakeOutcome
  /** PDF ids that became project ids (merged folders and zone sets, mapped conditions). */
  idMap: ReadonlyMap<string, string>
  renames: ReadonlyMap<string, string>
  /** Folders, conditions and zone sets brought into the project's setup. */
  brought: number
  /** Conditions of the PDF that are the project's (same kind and name, left as Keep existing). */
  mappedConditions: number
  /** Layers, statuses and custom columns the records name (no home in the project setup yet). */
  importedSetup: VolumeRecords['setup']
  /** Records left out because they lie on earlier page versions. */
  droppedVersionRecords: number
}

/** Why a step the project's estimates must follow is refused while `open` are open elsewhere. */
export const estimatesOpenRefusal = (open: readonly string[]): string | null =>
  open.length
    ? `Close ${open.join(', ')} first: an estimate open elsewhere cannot follow this step.`
    : null

const lower = (name: string) => name.trim().toLowerCase()

/**
 * The project's setup with the PDF's brought in, Add to project's defaults applied (see the file
 * comment); `project` unchanged when nothing is brought, a reason when the result is invalid.
 */
export function addToProjectSetup(
  document: Pick<PdfDocument, 'records' | 'markupStatuses'>,
  project: ProjectDocument,
  choices: ReadonlyMap<string, TemplateClashChoice> = new Map(),
): { project: ProjectDocument | string; bring: BringIntoProjectResult; mappedConditions: number } {
  const clashes = bringIntoProjectClashes(document, project)
  const chosen = new Map(choices)
  for (const clash of clashes)
    if (clash.kind === 'field' && clash.choices.includes('replace') && !chosen.has(clash.key))
      chosen.set(clash.key, 'replace')
  const bring = bringIntoProject(document, project, chosen)
  // A condition clash left as Keep existing: the PDF's condition is the project's.
  let mappedConditions = 0
  const projectConditions = projectTakeoffOf(project).conditions?.conditions ?? []
  for (const clash of clashes) {
    if (clash.kind !== 'condition' || (chosen.get(clash.key) ?? 'skip') !== 'skip') continue
    const pdfId = clash.key.slice('condition:'.length)
    const own = document.records.measurementTypes.find((type) => type.id === pdfId)
    const target = own
      ? projectConditions.find(
          (entry) => entry.kind === own.kind && lower(entry.name) === lower(own.name),
        )
      : undefined
    if (!target) continue
    bring.idMap.set(pdfId, target.id)
    mappedConditions++
  }
  if (!bring.brought) return { project, bring, mappedConditions }
  const next = withProjectTakeoff(project, bring.takeoff)
  const errors = projectTakeoffErrors(projectTakeoffOf(next))
  return { project: errors.length ? errors.join(' ') : next, bring, mappedConditions }
}

/**
 * The bytes drawn for the document: its drawing copy, else its source without the annotations
 * its markups were imported from; null when the file is missing.
 */
async function drawingBytes(
  document: PdfDocument,
  assetBytes: AddToProjectDeps['assetBytes'],
): Promise<Uint8Array | null> {
  const { source } = document
  const drawn = source.drawingAssetId
    ? await assetBytes(source.drawingAssetId).catch(() => null)
    : null
  if (drawn) return drawn
  const original = await assetBytes(source.assetId)
  if (!original) return null
  const refs = importedAnnotationRefs(document.records.markups)
  if (!refs.length) return original
  return (await writeDrawingCopy(original, refs).catch(() => null)) ?? original
}

/**
 * `bytes` as a volume whose page `i` is `document.pages[i]`: unchanged when the document's pages
 * are the file's in order and turned as the file has them; else a PDF of the document's pages in
 * document order, each turned as the document has it.
 */
export async function documentVolumeBytes(
  document: Pick<PdfDocument, 'pages'>,
  bytes: Uint8Array,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  const inOrder =
    document.pages.length === pdf.getPageCount() &&
    document.pages.every((page, index) => page.sourceIndex === index)
  const turn = (target: ReturnType<PDFDocument['getPage']>, rotation: number) => {
    if (normalizeRotation(target.getRotation().angle) === rotation) return false
    target.setRotation(degrees(rotation))
    return true
  }
  if (inOrder) {
    let turned = false
    pdf.getPages().forEach((page, index) => {
      if (turn(page, document.pages[index]!.rotation)) turned = true
    })
    return turned ? pdf.save() : bytes
  }
  const out = await PDFDocument.create({ updateMetadata: false })
  const copied = await out.copyPages(
    pdf,
    document.pages.map((page) => page.sourceIndex),
  )
  copied.forEach((page, index) => {
    turn(page, document.pages[index]!.rotation)
    out.addPage(page)
  })
  return out.save()
}

/** `markup` as a sheet stores it: no imported reference, measurements stripped (SH10). */
function sheetMarkup(markup: PdfMarkup): PdfMarkup {
  const { imported: _imported, ...rest } = markup
  return stripSheetMarkup(rest as PdfMarkup)
}

/**
 * `project` with the PDF a source volume: its takeoff is the sheets' now, so a member it already was
 * must stop giving rows and bids of its own, or a bid prices the same markups twice, once read on
 * each (seen in the app: a Live bid doubled).
 */
function asSourceVolume(project: ProjectDocument, documentId: string): ProjectDocument {
  const member = project.members.find((entry) => entry.documentId === documentId)
  if (!member || member.role === 'source') return project
  return reviseProjectDocument(project, (draft) => {
    for (const entry of draft.members) if (entry.documentId === documentId) entry.role = 'source'
  })
}

/** Runs Add to project (see the file comment). Rejects with the reason, or an `AbortError`. */
export async function addToProject(
  deps: AddToProjectDeps,
  input: AddToProjectInput,
): Promise<AddToProjectResult> {
  const { document } = input
  const drawn = await drawingBytes(document, deps.assetBytes)
  if (!drawn) throw new Error(`The PDF file of ${document.name} is missing.`)
  if (input.signal?.aborted) throw new DOMException('Add to project was canceled.', 'AbortError')
  const bytes = await documentVolumeBytes(document, drawn)

  // WE12: a member PDF's rows feed the project's estimates, which must all follow them; one open
  // elsewhere could not, so the step is refused by name before anything changes (the setup step,
  // the first edit, refuses).
  const followers =
    input.projectId === document.documentId
      ? null
      : estimatesOpenRefusal((await deps.estimatesOpen?.(input.projectId)) ?? [])

  // The setup, before any record names it.
  let bring: BringIntoProjectResult | null = null
  let mappedConditions = 0
  const step = await deps.intake.editProject(
    input.projectId,
    `Add ${document.name} setup`,
    (project) => {
      const member = project.members.some(
        (entry) => entry.documentId === document.documentId && !isHiddenMember(entry),
      )
      if (followers && member) return followers
      const setup = addToProjectSetup(document, project, input.choices)
      bring = setup.bring
      mappedConditions = setup.mappedConditions
      return typeof setup.project === 'string'
        ? setup.project
        : withTakeoffRowsRehomed(setup.project, document.documentId, setup.bring.idMap)
    },
  )
  if (!step.ok) throw new Error(step.reason)
  const brought = bring as BringIntoProjectResult | null
  if (!brought) throw new Error('The project could not be read.')

  // The records, ids mapped onto the project's, on the document's current pages only.
  const candidate = structuredClone({ records: document.records })
  applyBringToPdf(candidate, brought)
  const current = new Set(document.pages.map((page) => page.id))
  const all = candidate.records
  const droppedVersionRecords = [all.markups, all.groups, all.calibrations]
    .flat()
    .filter((record) => !current.has(record.pageId)).length
  const importedSetup: VolumeRecords['setup'] = {
    layers: structuredClone(document.layers),
    markupStatuses: structuredClone(document.markupStatuses),
    customColumns: structuredClone(document.records.markupsList.customColumns ?? []),
    missingConditions: [],
  }
  const records = documentVolumeRecords(
    {
      markups: all.markups.map(sheetMarkup),
      groups: all.groups,
      calibrations: all.calibrations,
    },
    document.pages.map((page) => page.id),
    importedSetup,
  )

  // WE12: set once the register step has turned a member PDF into the sheets.
  let rekey: EstimateRowsRekey | null = null
  const follow = async (redo: boolean) => {
    if (rekey) await deps.rekeyEstimateRows?.(redo ? rekey : reverseRowsRekey(rekey))
  }
  // An estimate that cannot follow would read every row as gone, and a Live one would give it up.
  const guard = async () => {
    if (!rekey) return null
    return estimatesOpenRefusal((await deps.estimatesOpen?.(input.projectId)) ?? [])
  }
  const intake = await runIntake(
    {
      ...deps.intake,
      // The rows land with the sheets: one step, and the estimates follow it both ways.
      editProject: async (projectId, label, change) => {
        let wasMember = false
        const done = await deps.intake.editProject(
          projectId,
          label,
          (project) => {
            const next = change(project)
            if (typeof next === 'string') return next
            // Its rows fed the project's estimates under its own scope (a hidden member's fed none).
            wasMember = project.members.some(
              (entry) => entry.documentId === document.documentId && !isHiddenMember(entry),
            )
            return asSourceVolume(
              withTakeoffRowsRehomed(next, document.documentId, new Map(), projectId),
              document.documentId,
            )
          },
          { restores: ['sheets', 'issues'], follow, guard },
        )
        if (done.ok && wasMember && projectId !== document.documentId) {
          rekey = {
            projectId,
            from: document.documentId,
            to: projectId,
            markupIds: document.records.markups.map((markup) => markup.id),
            idMap: Object.fromEntries(brought.idMap),
          }
          await deps.rekeyEstimateRows?.(rekey)
        }
        return done
      },
    },
    {
      projectId: input.projectId,
      fileName: document.source.fileName || `${document.name}.pdf`,
      bytes,
      records: async () => (records.byPage.size ? records : null),
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.issue ? { issue: input.issue } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.onProgress ? { onProgress: input.onProgress } : {}),
    },
  )
  return {
    intake,
    idMap: brought.idMap,
    renames: brought.renames,
    brought: brought.brought,
    mappedConditions,
    importedSetup,
    droppedVersionRecords,
  }
}
