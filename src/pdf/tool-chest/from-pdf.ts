/**
 * Import tool set from PDF (brief decision 10): every named group (a name other than Bluebeam's
 * default "Group") and every markup with a custom subject (not one of our default subjects or
 * Bluebeam's) becomes a tool. Its scale is the calibration where it lies (a measurement's own scale
 * from the file first), else the scale its name states (`1/8" SCALE`, `1/2" Scale`, `1:50`), else
 * none (paper size). A markup inside a named group comes only with its group. Tools of the same
 * name are taken once (the first, in page and record order), so a legend drawn on many sheets gives
 * one tool each.
 *
 * From a file: the annotations are read and mapped by the PDF import (`importPdfAnnotations`,
 * `P4-c`) into a scratch document, then taken as above; the files of its stamps and images are
 * returned for the asset store.
 */
import type { PdfRawAnnotationFile } from '../../integrations/pdf/annotations'
import { createPdfGroupIndex, type PdfGroupIndex } from '../commands/group-rules'
import { type MarkupCommandOptions, markupCommandId } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import { DEFAULT_MARKUP_GROUP_NAME } from '../model/group'
import {
  defaultMarkupSubject,
  PDF_MARKUP_KINDS,
  PDF_TEXT_MARKUP_VARIANTS,
  type PdfMarkup,
} from '../model/markup'
import { MEASUREMENT_SUBJECTS } from '../model/measurement-type'
import { SIGNATURE_SUBJECTS, SNAPSHOT_SUBJECT, stampAssetId } from '../model/stamp'
import { importPdfAnnotations, type PdfImportAsset, sha256Hex } from '../import'
import { toolFromMarkups } from './capture'
import type { PdfChestTool, PdfToolSet } from './model'

/** Subjects Bluebeam Revu gives its own tools (not custom), as written in its files. */
export const BLUEBEAM_DEFAULT_SUBJECTS: readonly string[] = Object.freeze([
  'Text Box',
  'Typewriter',
  'Callout',
  'Note',
  'Line',
  'Arrow',
  'Dimension',
  'Polyline',
  'Polygon',
  'Rectangle',
  'Ellipse',
  'Circle',
  'Arc',
  'Cloud',
  'Cloud+',
  'Polygon Cloud',
  'Pen',
  'Ink',
  'Highlight',
  'Highlighter',
  'Underline',
  'Strikeout',
  'Squiggly',
  'Replace Text',
  'Insert Text',
  'Caret',
  'Length',
  'Polylength',
  'Area',
  'Perimeter',
  'Volume',
  'Count',
  'Angle',
  'Radius',
  'Diameter',
  'Arc Length',
  'Sketch to Scale',
  'Stamp',
  'Snapshot',
  'Image',
  'Lasso',
  'Group',
  'File Attachment',
  'Sound',
  'Free Text',
  'FreeText',
  'Square',
])

const DEFAULT_SUBJECTS: ReadonlySet<string> = new Set(
  [
    ...BLUEBEAM_DEFAULT_SUBJECTS,
    ...PDF_MARKUP_KINDS.map((kind) => defaultMarkupSubject(kind)),
    ...PDF_TEXT_MARKUP_VARIANTS.map((variant) => defaultMarkupSubject('text-markup', variant)),
    ...Object.values(MEASUREMENT_SUBJECTS),
    SNAPSHOT_SUBJECT,
    ...Object.values(SIGNATURE_SUBJECTS),
  ].map((subject) => subject.toLowerCase()),
)

/** Whether a subject is the user's own (not blank and not a default of ours or Bluebeam's). */
export function isCustomSubject(subject: string): boolean {
  const trimmed = subject.trim()
  return !!trimmed && !DEFAULT_SUBJECTS.has(trimmed.toLowerCase())
}

/** Whether a group name is the user's own (not blank and not Bluebeam's default "Group"). */
export const isNamedGroup = (name: string): boolean => {
  const trimmed = name.trim()
  return !!trimmed && trimmed.toLowerCase() !== DEFAULT_MARKUP_GROUP_NAME.toLowerCase()
}

/** The tools of a document's named groups and custom-subject markups (see the module note). */
export function toolsFromDocument(
  document: PdfDocument,
  options: MarkupCommandOptions = {},
): PdfChestTool[] {
  const index = createPdfGroupIndex(document.records)
  const pageOrder = new Map(document.pages.map((page, i) => [page.id, i]))
  const markups = [...document.records.markups].sort(
    (a, b) => (pageOrder.get(a.pageId) ?? 0) - (pageOrder.get(b.pageId) ?? 0),
  )
  const tools: PdfChestTool[] = []
  const names = new Set<string>()
  const doneGroups = new Set<string>()
  const add = (ids: readonly string[], name: string) => {
    const key = name.trim().toLowerCase()
    if (names.has(key)) return
    const tool = toolFromMarkups(document, ids, { ...options, name })
    if ('refusal' in tool) return
    names.add(key)
    tools.push(tool)
  }
  for (const markup of markups) {
    const named = namedGroupOf(index, markup)
    if (named) {
      if (doneGroups.has(named.id)) continue
      doneGroups.add(named.id)
      add(index.markupIds(named.id), named.name.trim())
    } else if (isCustomSubject(markup.subject)) add([markup.id], markup.subject.trim())
  }
  return tools
}

/** The outermost named group a markup is in, or null. */
function namedGroupOf(
  index: PdfGroupIndex,
  markup: PdfMarkup,
): { id: string; name: string } | null {
  if (!markup.groupId) return null
  const chain = index.ancestry(markup.groupId)
  for (let i = chain.length - 1; i >= 0; i--) {
    const group = index.groups.get(chain[i])
    if (group && isNamedGroup(group.name)) return { id: group.id, name: group.name }
  }
  return null
}

/** A tool set of a document (`toolsFromDocument`), named after it unless `name` is given. */
export function toolSetFromDocument(
  document: PdfDocument,
  options: MarkupCommandOptions & { name?: string } = {},
): PdfToolSet {
  return {
    id: markupCommandId(options),
    name: options.name?.trim() || document.name,
    tools: toolsFromDocument(document, options),
  }
}

export interface ToolSetFromPdfFile {
  set: PdfToolSet
  /** The files its stamps and images name: put them in the asset store. */
  assets: PdfImportAsset[]
}

/**
 * A tool set from a PDF file's annotations (`bytes` is not kept): read with `readAnnotations`
 * (the app passes `readPdfAnnotationsInWorker` with a copy of the bytes), mapped by the import,
 * then taken by `toolsFromDocument`. Throws when the file cannot be read.
 */
export async function toolSetFromPdfFile(
  bytes: Uint8Array,
  fileName: string,
  readAnnotations: (bytes: Uint8Array) => Promise<PdfRawAnnotationFile>,
  options: MarkupCommandOptions & { name?: string } = {},
): Promise<ToolSetFromPdfFile> {
  const raw = await readAnnotations(bytes.slice())
  const scratch = createPdfDocument({
    assetId: await sha256Hex(bytes),
    fileName,
    byteLength: bytes.byteLength,
    pageCount: Math.max(1, raw.pageCount),
    pages: raw.pages.map((page) => ({
      sourceIndex: page.pageIndex,
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      rotation: page.rotation,
    })),
  })
  const outcome = await importPdfAnnotations(scratch, bytes, raw, {
    ...(options.now ? { now: new Date(options.now) } : {}),
    ...(options.newId ? { newId: options.newId } : {}),
  })
  const set = toolSetFromDocument(outcome.document, options)
  const used = new Set(set.tools.flatMap(toolAssetIds))
  return { set, assets: outcome.assets.filter((asset) => used.has(asset.assetId)) }
}

/**
 * The asset store files a tool's stamps, images and form field button pictures name (a standard
 * stamp and a signature of vector art name none).
 */
export function toolAssetIds(tool: PdfChestTool): string[] {
  const ids: string[] = []
  for (const markup of tool.markups) {
    if (markup.kind === 'image') ids.push(markup.geometry.assetId)
    else if (markup.kind === 'stamp') {
      const id = stampAssetId(markup.geometry.source)
      if (id) ids.push(id)
    }
  }
  // A form fields tool's button pictures (FA28, FA37).
  for (const field of tool.formFields ?? [])
    if (field.button?.imageAssetId) ids.push(field.button.imageAssetId)
  return ids
}
