/**
 * `import_takeoff`: the Import takeoff dialog's steps for an agent. The files come as base64 (the
 * project, `.mdb`, and drawing PDFs) or as library PDFs (`documentIds`); the project is read by the
 * takeoff sources in the `pdf.import-takeoff-read` job; pages are pre-matched as the dialog does
 * (`preMatchTakeoffPages`: file name, numbered image, sheet number from the PDFs' page labels) and
 * `matches` sets or clears any page. `dryRun` returns the package summary, the questions (the bid),
 * every page with its match and the reconciliation of the plan; otherwise the PDFs are written and
 * saved with their files, the conditions saved as a template and the documents put in a new Set
 * named after the bid (OI5). A package with no takeoff (OST's template database) is saved as a PDF
 * template instead. Registered app-wide with the read tools (`./read-entry.ts`): it edits the
 * library, not the open document.
 *
 * Page labels of PDFs given as base64 are not read here (pdf-lib reads no `/PageLabels`), so sheet
 * numbers pre-match only against library PDFs; file names and image numbers work for both.
 */
import { PDFDocument } from 'pdf-lib'
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import { capList } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { ImportAnswer, ImportFile } from '../../import/contract'
import type { TakeoffPackage } from '../../import/takeoff-package'
import type { AssetStore } from '../../persistence/asset-store'
import { createProjectInLibrary } from '../../persistence/set-members'
import type { LibraryStore } from '../../platform/platform'
import { MM_PER_POINT } from '../../units/paper'
import {
  buildTakeoffImport,
  planTakeoffImport,
  planTakeoffTemplate,
  preMatchTakeoffPages,
  reconcileTakeoffImport,
  saveTakeoffImport,
  sortReconcileRows,
  type TakeoffMatchFile,
  type TakeoffPageChoice,
  takeoffMatchesOf,
  type TakeoffReconciliation,
} from '../import/takeoff'
import { detectTakeoffFiles, readTakeoffFiles } from '../jobs/takeoff-read'
import type { PdfDocument, PdfPageRotation } from '../model/document'
import { pdfDocumentAssetIds } from '../model/assets'
import { readPdfDocument } from '../model/serialization'
import { pdfTemplateStore } from '../template/store'
import { setTool } from './set-tools'
import { base64Bytes } from './tool-helpers'

export interface TakeoffImportToolDeps {
  library: LibraryStore
  assets: Pick<AssetStore, 'put' | 'get'>
}

/** Flagged rows listed in a result at most; the rest are counted. */
const LISTED_ROWS = 50

const fileInput = z.strictObject({
  name: z
    .string()
    .min(1)
    .describe('The file name with its extension: the project (.mdb) or a drawing (.pdf).'),
  data: z.string().min(1).describe('The file’s bytes, base64.'),
})

const matchInput = z
  .strictObject({
    documentId: z.string().min(1).optional().describe('A library PDF given in documentIds.'),
    file: z.string().min(1).optional().describe('A drawing PDF given in files, by its name.'),
    pageIndex: z.number().int().min(0).describe('The page of that PDF, from 0.'),
  })
  .nullable()

const input = z.strictObject({
  files: z
    .array(fileInput)
    .min(1)
    .max(50)
    .describe('The project file (On-Screen Takeoff .mdb) and any drawing PDFs, base64.'),
  documentIds: z
    .array(z.string().min(1))
    .max(AGENT_LIMITS.maxReadIds)
    .optional()
    .describe('Library PDFs to match pages to (list_library_pdfs).'),
  bid: z
    .string()
    .optional()
    .describe(
      'The bid to import when the database holds several (a value from questions of a dryRun).',
    ),
  name: z.string().min(1).max(200).optional().describe('The project’s name; default the bid’s.'),
  matches: z
    .record(z.string(), matchInput)
    .optional()
    .describe(
      'Page key (pages[].key of a dryRun) → its PDF page, or null for a blank page. Pages not named keep the pre-match (file name, image number, sheet number) or are blank.',
    ),
  dryRun: dryRunField,
})

type Input = z.output<typeof input>

const rotationOf = (degrees: number): PdfPageRotation =>
  ((((Math.round(degrees / 90) * 90) % 360) + 360) % 360) as PdfPageRotation

/** A drawing PDF's pages for matching (sizes and rotation; no labels, see above). */
async function pdfMatchFile(fileId: string, fileName: string, bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true })
  return {
    fileId,
    fileName,
    pages: pdf.getPages().map((page) => {
      const { width, height } = page.getMediaBox()
      return {
        label: null,
        widthMm: width * MM_PER_POINT,
        heightMm: height * MM_PER_POINT,
        rotation: rotationOf(page.getRotation().angle),
      }
    }),
  }
}

function packageSummary(pkg: TakeoffPackage) {
  return {
    source: pkg.source,
    project: pkg.project,
    pages: pkg.pages.length,
    drawings: pkg.drawings.length,
    conditions: pkg.conditions.length,
    folders: pkg.folders.length,
    areas: pkg.categorySets[0]?.values.length ?? 0,
    markups: pkg.markups.length,
    annotations: pkg.annotations.length,
    statedTotals: pkg.statedTotals.length,
    notRecoverable: pkg.notRecoverable,
    warnings: pkg.warnings.map(({ code, message }) => ({ code, message })),
  }
}

function reconciliationOut(reconciliation: TakeoffReconciliation) {
  const listed = sortReconcileRows(reconciliation.rows).filter((row) => row.status !== 'ok')
  return {
    rows: reconciliation.rows.length,
    ok: reconciliation.ok,
    flagged: reconciliation.flagged,
    notComparable: reconciliation.notComparable,
    okShare: Math.round(reconciliation.okShare * 10000) / 10000,
    notOk: capList(listed, LISTED_ROWS).rows.map((row) => ({
      status: row.status,
      condition: row.conditionName,
      page: row.pageName,
      categories: row.categories,
      slot: row.slot,
      measure: row.measure,
      ost: row.ost,
      ours: row.ours,
      diffPercent: row.diffPercent === null ? null : Math.round(row.diffPercent * 100) / 100,
      ...(row.reason ? { reason: row.reason } : {}),
    })),
    ...(listed.length > LISTED_ROWS ? { moreNotOk: listed.length - LISTED_ROWS } : {}),
  }
}

async function run(deps: TakeoffImportToolDeps, request: Input) {
  // The files: projects and PDFs.
  const projects: ImportFile[] = []
  const pdfs: { name: string; bytes: Uint8Array }[] = []
  let total = 0
  for (const file of request.files) {
    const bytes = base64Bytes(file.data)
    if (!bytes) return agentRefusal(`The data of “${file.name}” is not base64.`)
    total += bytes.length
    if (total > AGENT_LIMITS.maxImportBytes)
      return agentRefusal('The files are too large to import.')
    if (/\.pdf$/i.test(file.name)) pdfs.push({ name: file.name, bytes })
    else projects.push({ name: file.name, bytes })
  }
  const detection = await detectTakeoffFiles(projects)
  if (!detection.groups.length)
    return agentRefusal(
      detection.unclaimed.map(({ file, reason }) => `${file.name}: ${reason}`).join(' ') ||
        'Give the project file (an On-Screen Takeoff .mdb).',
    )
  const claimed = detection.groups.flatMap((group) => group.files)
  if (claimed.length > 1) return agentRefusal('Import one project at a time.')
  // The bid.
  const first = await readTakeoffFiles(detection, {})
  const bidQuestion = first.questions.find((question) => question.kind === 'choice')
  let output = first
  if (request.bid !== undefined) {
    if (!bidQuestion || bidQuestion.kind !== 'choice')
      return agentRefusal('The database holds one bid; leave bid out.')
    if (!bidQuestion.options.some((option) => option.value === request.bid))
      return agentRefusal(
        `No bid “${request.bid}”. Bids: ${bidQuestion.options.map((o) => `${o.value} (${o.label})`).join(', ')}.`,
      )
    output = await readTakeoffFiles(detection, { [bidQuestion.id]: request.bid as ImportAnswer })
  }
  const pkg = output.packages[0]
  if (!pkg) return agentRefusal('The project could not be read.')
  const refused = pkg.warnings.find((warning) => warning.kind === 'error')
  if (refused) return agentRefusal(refused.message)
  const questions = output.questions.map((question) =>
    question.kind === 'choice'
      ? {
          id: question.id,
          label: question.label,
          options: question.options,
          default: question.default,
        }
      : { id: question.id, label: question.label },
  )
  const name = request.name?.trim() || pkg.project.name

  // A template database: its conditions as a PDF template.
  if (!pkg.markups.length && !pkg.annotations.length) {
    const { template, setup } = planTakeoffTemplate(pkg, { name })
    const summary = {
      templateOnly: true,
      package: packageSummary(pkg),
      questions,
      template: {
        name: template.name,
        conditions: setup.conditions.length,
        folders: setup.folders.length,
        layers: setup.layers.length,
      },
    }
    if (request.dryRun) return agentOk({ dryRun: true, ...summary })
    const saved = await pdfTemplateStore(deps.library).create({
      name: template.name,
      ...(template.description ? { description: template.description } : {}),
      sections: template.sections,
    })
    return agentOk({ ...summary, templateId: saved.documentId })
  }

  // The drawings: base64 PDFs, then library PDFs.
  const added: (TakeoffMatchFile & { bytes: Uint8Array; documentId?: string })[] = []
  for (const [index, pdf] of pdfs.entries()) {
    try {
      added.push({
        ...(await pdfMatchFile(`file:${index}`, pdf.name, pdf.bytes)),
        bytes: pdf.bytes,
      })
    } catch {
      return agentRefusal(`“${pdf.name}” could not be read as a PDF.`)
    }
  }
  for (const id of request.documentIds ?? []) {
    const read = readPdfDocument(await deps.library.readPdf(id).catch(() => null))
    if (read.status === 'refused') return agentRefusal(`“${id}” is not a PDF of the library.`)
    const document: PdfDocument = read.document
    const blob = await deps.assets.get(document.source.assetId).catch(() => null)
    if (!blob) return agentRefusal(`The file of “${document.name}” is not in this browser.`)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const file = await pdfMatchFile(
      `library:${id}`,
      document.source.fileName || `${document.name}.pdf`,
      bytes,
    )
    const labels = new Map(document.pages.map((page) => [page.sourceIndex, page.label ?? null]))
    added.push({
      ...file,
      pages: file.pages.map((page, index) => ({ ...page, label: labels.get(index) ?? null })),
      bytes,
      documentId: id,
    })
  }

  // The matches: the pre-match, then the agent's.
  const choices = new Map<string, TakeoffPageChoice | null>(preMatchTakeoffPages(pkg, added))
  const pageKeys = new Set(pkg.pages.map((page) => page.key))
  for (const [pageKey, match] of Object.entries(request.matches ?? {})) {
    if (!pageKeys.has(pageKey))
      return agentRefusal(`No page “${pageKey}” (pages[].key of a dryRun).`)
    if (match === null) {
      choices.set(pageKey, null)
      continue
    }
    const file = match.documentId
      ? added.find((entry) => entry.documentId === match.documentId)
      : match.file
        ? added.find((entry) => entry.fileName === match.file)
        : undefined
    if (!file)
      return agentRefusal(
        `The match of “${pageKey}” names no given PDF (documentId of documentIds, or file of files).`,
      )
    if (match.pageIndex >= file.pages.length)
      return agentRefusal(
        `“${file.fileName}” has no page ${match.pageIndex + 1} (it has ${file.pages.length}).`,
      )
    choices.set(pageKey, { fileId: file.fileId, pageIndex: match.pageIndex, reason: 'by-hand' })
  }
  const matches = takeoffMatchesOf(choices, added)
  const fileNames = new Map(added.map((file) => [file.fileId, file.fileName]))
  const drawings = new Map(pkg.drawings.map((drawing) => [drawing.key, drawing.fileName]))
  const pages = pkg.pages.map((page) => {
    const choice = choices.get(page.key) ?? null
    return {
      key: page.key,
      name: page.name,
      drawing: page.drawingKey ? (drawings.get(page.drawingKey) ?? null) : null,
      match: choice
        ? { file: fileNames.get(choice.fileId), pageIndex: choice.pageIndex, by: choice.reason }
        : null,
    }
  })

  if (request.dryRun) {
    const plan = planTakeoffImport(pkg, matches, { name, fileNames })
    return agentOk({
      dryRun: true,
      package: packageSummary(pkg),
      questions,
      pages,
      wouldCreate: {
        set: plan.name,
        documents: plan.documents.map((document) => document.document.name),
        counts: plan.report.counts,
      },
      warnings: plan.report.warnings.map(({ code, message }) => ({ code, message })),
      reconciliation: reconciliationOut(reconcileTakeoffImport(pkg, plan)),
    })
  }

  const build = await buildTakeoffImport(
    pkg,
    matches,
    new Map(added.map((file) => [file.fileId, file.bytes])),
    { name, fileNames },
  )
  const saved = await saveTakeoffImport(build.assembly, {
    saveDocument: async (document, bytes) => {
      await deps.assets.put(bytes, 'application/pdf')
      await deps.library.savePdf(document, null, false, undefined, pdfDocumentAssetIds(document))
      return document.documentId
    },
    saveTemplate: async (template) =>
      (
        await pdfTemplateStore(deps.library).create({
          name: template.name,
          ...(template.description ? { description: template.description } : {}),
          sections: template.sections,
        })
      ).documentId,
    createProject: async (setName, documents) => {
      const created = await createProjectInLibrary(
        deps.library,
        setName,
        documents.map((document) => ({ ...document, kind: 'pdf' as const })),
      )
      return typeof created === 'string' ? created : { id: created.documentId, name: created.name }
    },
  })
  return agentOk({
    package: packageSummary(pkg),
    pages,
    setId: saved.set?.id ?? null,
    documents: saved.documents.map(({ id, name: documentName }) => ({ id, name: documentName })),
    templateId: saved.templateId,
    ...(saved.problems.length ? { problems: saved.problems } : {}),
    counts: build.assembly.report.counts,
    warnings: build.assembly.report.warnings.map(({ code, message }) => ({ code, message })),
    reconciliation: reconciliationOut(build.reconciliation),
  })
}

export function createTakeoffImportTools(deps: TakeoffImportToolDeps): AnyAgentTool[] {
  return [
    setTool({
      name: 'import_takeoff',
      title: 'Import takeoff project',
      description:
        'Imports an On-Screen Takeoff project (.mdb, base64) as a project of PDFs: one PDF per drawing file with the pages the project uses, calibrated, its conditions (in folders by condition type), takeoff as Linear, Area and Count markups, the OST areas as the category set "Area", texts and dimensions on "OST annotations", and the conditions as a template. Give the drawing PDFs in files (base64) or documentIds (library PDFs); pages are pre-matched by file name, image number ("Plans(3).tif" is page 3 of Plans.pdf) and sheet number, and matches sets any page (null: a blank page of OST\'s size). Run dryRun first: it lists the bids (questions), every page with its match and the reconciliation against OST\'s own totals (flagged past 0.5%). A database with no takeoff becomes a PDF template.',
      effect: 'edit',
      input,
      run: (_host, request) => run(deps, request),
    }),
  ]
}
