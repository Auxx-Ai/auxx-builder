/**
 * Sets › Export set… (PDF-5 plan): every member of the active set written as a PDF with the PDF
 * export (`runPdfExport`: with annotations or flattened), in set order, then saved together: on
 * desktop into a folder the user picks (`FileHost.saveFolder`), on the web as one `.zip` through
 * `FileHost.saveFile`.
 *
 * - **Names.** Each member is written as `<its file name, else its name>.pdf`, made safe for every
 *   file system and unique in the folder ignoring case (`B.pdf`, `B (2).pdf`).
 * - **Links.** A link from one member to another is written as `/GoToR` to the other's exported
 *   name alone: the files lie beside each other (`linkFilesBeside`). Links to PDFs outside the set
 *   name their exported file as the PDF export does (`linkTargetFileNames`). A flattened export
 *   writes no links (L1).
 * - Members that are not found, cannot be read or have no file are left out and listed.
 *
 * pdf-lib (through `runPdfExport`) and fflate load on first use.
 */
import type { PdfFontSource } from '../../integrations/pdf/fonts'
import type { FileHost, FolderFile } from '../../platform/platform'
import type { PdfExportImageEditor } from '../export/image-editor'
import { runPdfExport } from '../export/run'
import type { FormLinkContext } from '../forms/links'
import type { PdfDocument } from '../model/document'

/** Export set writes markups as annotations (links included) or flattened into the pages. */
export type ExportSetMode = 'annotations' | 'flattened'

/** A member as Export set reads it (`PdfSetMemberView`). */
export interface ExportSetMember {
  /** The library document; null when the member is not found. */
  documentId: string | null
  /** The member's saved file name (shown while it is not found). */
  fileName: string
  /** The document's name, else the file name. */
  name: string
}

/** Characters no file name may hold on macOS or Windows, and control characters. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is replaced.
const UNSAFE = /[\\/:*?"<>|\u0000-\u001f]/g

/** `name` without `.pdf`, safe as a file name on every system; '' when nothing is left. */
function baseName(name: string): string {
  return name
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(UNSAFE, '-')
    .replace(/[. ]+$/, '')
    .trim()
}

/**
 * The file name each found member is exported to, by document id, in set order: the member's file
 * name (else its name, else "Untitled PDF") with `.pdf`, unique ignoring case.
 */
export function exportSetFileNames(members: readonly ExportSetMember[]): Map<string, string> {
  const names = new Map<string, string>()
  const taken = new Set<string>()
  for (const member of members) {
    if (!member.documentId || names.has(member.documentId)) continue
    const base = baseName(member.fileName) || baseName(member.name) || 'Untitled PDF'
    let name = `${base}.pdf`
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n}).pdf`
    taken.add(name.toLowerCase())
    names.set(member.documentId, name)
  }
  return names
}

/** The `.zip` the web saves: `<set name>.zip`. */
export const exportSetZipName = (setName: string): string =>
  `${baseName(setName) || 'Untitled project'}.zip`

export interface ExportSetInput {
  members: readonly ExportSetMember[]
  mode: ExportSetMode
  /** A member's document: open, else read from the library (`PdfSetSession.memberDocument`). */
  document(documentId: string): Promise<PdfDocument | null>
  /** The bytes of a PDF file by asset id (`PdfSession.assetBytes`): sources, stamps, images. */
  assetBytes(assetId: string): Promise<Uint8Array | null>
  /** Writes cropped and flipped images as the picture they show (`PdfMarkupExportOptions`). */
  imageEditor?: PdfExportImageEditor
  fonts: PdfFontSource
  /** Exported names of the other library PDFs (`PdfSession.linkTargetFileNames`). */
  otherFileNames?: ReadonlyMap<string, string>
  signal?: AbortSignal
  /** After each member: members done, total, and the member being written next (or null). */
  onProgress?(done: number, total: number, next: string | null): void
  now?: Date
  /**
   * What the members' form data links read besides today (FA35, FA36): the project and the Set's
   * values, the person.
   */
  formLinkContext?: Omit<FormLinkContext, 'now'>
}

export interface ExportSetResult {
  /** The written files, in set order. */
  files: FolderFile[]
  /** Members left out, with why. */
  skipped: string[]
}

/**
 * Writes every found member; rejects with an `AbortError` when `signal` aborts. A member that
 * cannot be written is listed in `skipped`, the others are still written.
 */
export async function exportSetFiles(input: ExportSetInput): Promise<ExportSetResult> {
  const names = exportSetFileNames(input.members)
  const linkFileNames = new Map(input.otherFileNames ?? [])
  for (const [id, name] of names) linkFileNames.set(id, name)
  const beside = new Set(names.keys())
  const files: FolderFile[] = []
  const skipped: string[] = []
  const total = input.members.length
  const label = (member: ExportSetMember) => member.name || member.fileName
  for (const [index, member] of input.members.entries()) {
    input.signal?.throwIfAborted()
    input.onProgress?.(index, total, label(member))
    const fileName = member.documentId ? names.get(member.documentId) : undefined
    if (!member.documentId || !fileName) {
      skipped.push(`${label(member)}: not found`)
      continue
    }
    const document = await input.document(member.documentId)
    const bytes = document ? await input.assetBytes(document.source.assetId) : null
    if (!document || !bytes) {
      skipped.push(`${label(member)}: ${document ? 'its PDF file is missing' : 'cannot be read'}`)
      continue
    }
    const outcome = await runPdfExport(document, bytes, {
      mode: input.mode,
      fileName,
      fonts: input.fonts,
      assetBytes: input.assetBytes,
      ...(input.imageEditor ? { imageEditor: input.imageEditor } : {}),
      linkFileNames,
      linkFilesBeside: beside,
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.now ? { now: input.now } : {}),
      ...(input.formLinkContext
        ? { formLinkContext: { ...input.formLinkContext, now: input.now ?? new Date() } }
        : {}),
    })
    if (outcome.status === 'cancelled')
      throw new DOMException('The export was canceled.', 'AbortError')
    if (outcome.status === 'failed') skipped.push(`${label(member)}: ${outcome.message}`)
    else files.push({ name: fileName, bytes: outcome.bytes })
  }
  input.onProgress?.(total, total, null)
  return { files, skipped }
}

/** The files as one `.zip`, stored (PDFs are compressed already). */
export async function zipExportedSet(files: readonly FolderFile[]): Promise<Uint8Array> {
  const { zipSync } = await import('fflate')
  return zipSync(
    Object.fromEntries(files.map((file) => [file.name, [file.bytes, { level: 0 }] as const])),
  )
}

/**
 * Saves the written files: into a folder where the platform writes folders (desktop), else as
 * `<set name>.zip`. False when the user cancelled.
 */
export async function saveExportedSet(
  files: Pick<FileHost, 'saveFile' | 'saveFolder'>,
  setName: string,
  written: readonly FolderFile[],
): Promise<boolean> {
  if (files.saveFolder) return (await files.saveFolder(`Export ${setName}`, written)) !== null
  return files.saveFile(await zipExportedSet(written), exportSetZipName(setName), 'application/zip')
}
