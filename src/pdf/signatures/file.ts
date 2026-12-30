/**
 * The signatures file (`.auxxsign`, G10): saved signatures carried between browsers until accounts
 * exist. A JSON document `{ format: "auxx-signatures", version: 1, signatures }`; an image mark
 * holds its PNG inline as base64, so the file needs no other parts. Import checks every signature
 * (atomically: one invalid signature refuses the file). Import adds; a signature whose id the book
 * already has is replaced only after the dialog asked (`importConflicts`,
 * `mergeImportedSignatures`).
 *
 * The file is not protected in any way: whoever has it can place the signatures. The Export button
 * says so (`SIGNATURES_FILE_EXPORT_NOTE`).
 */
import { type PdfSignature, type PdfSignatureBook, signatureListErrors } from './model'

export const PDF_SIGNATURES_FILE_FORMAT = 'auxx-signatures'
export const PDF_SIGNATURES_FILE_VERSION = 1
export const SIGNATURES_FILE_EXTENSION = '.auxxsign'
export const PDF_SIGNATURES_FILE_MIME = 'application/json'

/** The file name Export offers when no single signature names the file. */
export const SIGNATURES_FILE_DEFAULT_NAME = `Signatures${SIGNATURES_FILE_EXTENSION}`

/** What the Export button states about the file. */
export const SIGNATURES_FILE_EXPORT_NOTE =
  'The file holds your signatures unprotected: anyone who has it can place them.'

export const SIGNATURES_FILE_REFUSALS = Object.freeze({
  notJson: 'This file is not an .auxxsign signatures file.',
  version: 'This .auxxsign file was written by a newer version.',
  invalid: 'This .auxxsign file holds an invalid signature.',
  empty: 'This .auxxsign file holds no signatures.',
})

interface SignaturesFile {
  format: typeof PDF_SIGNATURES_FILE_FORMAT
  version: typeof PDF_SIGNATURES_FILE_VERSION
  signatures: PdfSignature[]
}

/**
 * A safe file name for an export: one signature's name with characters file systems refuse
 * replaced, else `SIGNATURES_FILE_DEFAULT_NAME`.
 */
export function signaturesFileName(signatures: readonly PdfSignature[]): string {
  const base =
    signatures.length === 1 ? signatures[0].name.replace(/[\\/:*?"<>|]+/g, '-').trim() : ''
  return base ? `${base}${SIGNATURES_FILE_EXTENSION}` : SIGNATURES_FILE_DEFAULT_NAME
}

/** The `.auxxsign` text of `signatures` (chosen ones or all). */
export function signaturesFileText(signatures: readonly PdfSignature[]): string {
  const file: SignaturesFile = {
    format: PDF_SIGNATURES_FILE_FORMAT,
    version: PDF_SIGNATURES_FILE_VERSION,
    signatures: structuredClone([...signatures]),
  }
  return JSON.stringify(file)
}

export type ParseSignaturesFileResult = { signatures: PdfSignature[] } | { refusal: string }

/** The signatures of an `.auxxsign` text, or why it is refused (nothing is taken then). */
export function parseSignaturesFile(text: string): ParseSignaturesFileResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { refusal: SIGNATURES_FILE_REFUSALS.notJson }
  }
  const file = value as Partial<Record<keyof SignaturesFile, unknown>> | null
  if (!file || typeof file !== 'object' || file.format !== PDF_SIGNATURES_FILE_FORMAT)
    return { refusal: SIGNATURES_FILE_REFUSALS.notJson }
  if (typeof file.version === 'number' && file.version > PDF_SIGNATURES_FILE_VERSION)
    return { refusal: SIGNATURES_FILE_REFUSALS.version }
  if (file.version !== PDF_SIGNATURES_FILE_VERSION || !Array.isArray(file.signatures))
    return { refusal: SIGNATURES_FILE_REFUSALS.invalid }
  if (!file.signatures.length) return { refusal: SIGNATURES_FILE_REFUSALS.empty }
  if (signatureListErrors(file.signatures).length)
    return { refusal: SIGNATURES_FILE_REFUSALS.invalid }
  return { signatures: file.signatures as PdfSignature[] }
}

/**
 * The imported signatures the dialog must ask about: their id is in the book and they differ from
 * the saved one (the same signature imported again changes nothing and needs no question).
 */
export function importConflicts(
  book: PdfSignatureBook,
  imported: readonly PdfSignature[],
): PdfSignature[] {
  const saved = new Map(book.signatures.map((signature) => [signature.id, signature]))
  return imported.filter((signature) => {
    const own = saved.get(signature.id)
    return own !== undefined && JSON.stringify(own) !== JSON.stringify(signature)
  })
}

/**
 * The book with `imported` taken in: a signature with a new id is added at the end; one whose id
 * the book has takes the saved one's place when `replaceIds` names it (the user said yes), and is
 * left out otherwise (the saved one stays).
 */
export function mergeImportedSignatures(
  book: PdfSignatureBook,
  imported: readonly PdfSignature[],
  replaceIds: Iterable<string> = [],
): PdfSignatureBook {
  const replace = new Set(replaceIds)
  const signatures = [...book.signatures]
  for (const signature of imported) {
    const index = signatures.findIndex((own) => own.id === signature.id)
    if (index < 0) signatures.push(structuredClone(signature))
    else if (replace.has(signature.id)) signatures[index] = structuredClone(signature)
  }
  return { ...book, signatures }
}
