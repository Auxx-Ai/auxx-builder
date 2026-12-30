/**
 * The last steps of a takeoff import, shared by the Import takeoff dialog and the agent tool
 * `import_takeoff`: the plan built from the package and the matches, the files assembled, the
 * reconciliation (OI6), then the result saved through the caller's library: every document with its
 * file, the shared conditions as a template, and the documents in one Set named after the bid. The
 * caller says how each is saved (the PDF app's session, or the library directly when no PDF is
 * open).
 */
import type { TakeoffPackage } from '../../../import/takeoff-package'
import type { PdfDocument } from '../../model/document'
import type { PdfTemplateDocument } from '../../template/model'
import { assembleTakeoffImport, type TakeoffAssembly } from './assemble'
import { planTakeoffImport, type TakeoffImportOptions, type TakeoffMatches } from './plan'
import { reconcileTakeoffImport, type TakeoffReconciliation } from './reconcile'

export interface TakeoffImportBuild {
  assembly: TakeoffAssembly
  reconciliation: TakeoffReconciliation
}

/** Plan, assemble and reconcile: everything before saving. */
export async function buildTakeoffImport(
  pkg: TakeoffPackage,
  matches: TakeoffMatches,
  sourceBytes: ReadonlyMap<string, Uint8Array>,
  options: TakeoffImportOptions = {},
): Promise<TakeoffImportBuild> {
  const plan = planTakeoffImport(pkg, matches, options)
  const assembly = await assembleTakeoffImport(plan, sourceBytes, {
    ...(options.fileNames ? { fileNames: options.fileNames } : {}),
  })
  return { assembly, reconciliation: reconcileTakeoffImport(pkg, assembly) }
}

/** How the caller saves. */
export interface TakeoffImportSaver {
  /** Saves a new document with its file; resolves to its library id. */
  saveDocument(document: PdfDocument, bytes: Uint8Array): Promise<string>
  /** Saves the template; resolves to its id. */
  saveTemplate(template: PdfTemplateDocument): Promise<string>
  /** A new Set of the documents; resolves to it, or the refusal. */
  createProject(
    name: string,
    documents: readonly { id: string; name: string }[],
  ): Promise<{ id: string; name: string } | string>
}

export interface TakeoffImportSaved {
  /** By the assembly's document key. */
  documents: { key: string; id: string; name: string }[]
  /** Null when the template could not be saved (`problems` says why). */
  templateId: string | null
  /** Null when the Set could not be made. */
  set: { id: string; name: string } | null
  /** What was not saved; the documents are saved first, so they stay. */
  problems: string[]
}

const reason = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/**
 * Saves the documents (a failure stops: nothing after it is saved), then the template and the Set
 * (their failures are reported, the documents stay in the library).
 */
export async function saveTakeoffImport(
  assembly: TakeoffAssembly,
  saver: TakeoffImportSaver,
): Promise<TakeoffImportSaved> {
  const documents: TakeoffImportSaved['documents'] = []
  for (const planned of assembly.documents) {
    const id = await saver.saveDocument(planned.document, planned.bytes)
    documents.push({ key: planned.key, id, name: planned.document.name })
  }
  const problems: string[] = []
  let templateId: string | null = null
  try {
    templateId = await saver.saveTemplate(assembly.template)
  } catch (error) {
    problems.push(`The conditions template was not saved: ${reason(error, 'unknown error')}`)
  }
  let set: TakeoffImportSaved['set'] = null
  if (documents.length) {
    const created = await saver
      .createProject(assembly.name, documents)
      .catch((error: unknown) => reason(error, 'The project could not be created.'))
    if (typeof created === 'string') problems.push(`The Set was not made: ${created}`)
    else set = created
  }
  return { documents, templateId, set, problems }
}

/** The reconciliation as CSV (one row per condition × page × categories × slot), flagged first. */
export function reconciliationCsv(reconciliation: TakeoffReconciliation): string {
  const cell = (value: string | number | null) => {
    const text = value === null ? '' : String(value)
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const lines = [
    [
      'Status',
      'Condition',
      'Page',
      'Categories',
      'Quantity',
      'Measure',
      'OST',
      'Ours',
      'Diff %',
      'Note',
    ],
  ]
  for (const row of sortReconcileRows(reconciliation.rows))
    lines.push([
      row.status,
      row.conditionName,
      row.pageName,
      Object.values(row.categories).join(' / '),
      `Q${row.slot}`,
      row.measure,
      String(row.ost),
      row.ours === null ? '' : String(row.ours),
      row.diffPercent === null ? '' : row.diffPercent.toFixed(2),
      row.reason ?? (row.relation === 'both-faces' ? 'both faces' : ''),
    ])
  return `${lines.map((line) => line.map(cell).join(',')).join('\n')}\n`
}

const STATUS_ORDER = { flag: 0, 'not-comparable': 1, ok: 2 } as const

/** Flagged rows first, then not comparable, then ok; each by condition and page name. */
export function sortReconcileRows<
  R extends { status: keyof typeof STATUS_ORDER; conditionName: string; pageName: string },
>(rows: readonly R[]): R[] {
  return [...rows].sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      a.conditionName.localeCompare(b.conditionName) ||
      a.pageName.localeCompare(b.pageName),
  )
}
