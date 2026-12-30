/**
 * Edits of the saved signatures (pure; `store.ts` saves the result). Every function returns a new
 * book and leaves its input unchanged; an unknown signature id leaves the book as it was. Placed
 * signatures are copies in their documents, so no edit here reaches one.
 */
import { newPdfId } from '../model/document'
import type { PdfSignatureMarkRole } from '../model/stamp'
import type { PdfSignature, PdfSignatureBook, PdfSignatureMark } from './model'

/** A new signature's id. */
export const newSignatureId = (): string => newPdfId()

const mapSignature = (
  book: PdfSignatureBook,
  id: string,
  change: (signature: PdfSignature) => PdfSignature,
): PdfSignatureBook => ({
  ...book,
  signatures: book.signatures.map((signature) =>
    signature.id === id ? change(signature) : signature,
  ),
})

/** The signature with `id`, or null. */
export function findSignature(book: PdfSignatureBook, id: string): PdfSignature | null {
  return book.signatures.find((signature) => signature.id === id) ?? null
}

/** `name 2`, else `name 3`…: the first such name no signature has (case-insensitive). */
export function signatureCopyName(book: PdfSignatureBook, name: string): string {
  const taken = new Set(book.signatures.map((signature) => signature.name.trim().toLowerCase()))
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`
}

/** Adds a signature at the end; one whose id the book has takes that one's place instead. */
export function addSignature(book: PdfSignatureBook, signature: PdfSignature): PdfSignatureBook {
  if (findSignature(book, signature.id)) return replaceSignature(book, signature)
  return { ...book, signatures: [...book.signatures, signature] }
}

/** Puts `signature` in the place of the one with its id. */
export function replaceSignature(
  book: PdfSignatureBook,
  signature: PdfSignature,
): PdfSignatureBook {
  return mapSignature(book, signature.id, () => signature)
}

export function removeSignature(book: PdfSignatureBook, id: string): PdfSignatureBook {
  return { ...book, signatures: book.signatures.filter((signature) => signature.id !== id) }
}

/**
 * Copies signature `id` right after it, as `name` (absent: "<name> 2", as a duplicated measurement
 * type); `onAdded` gets the copy's id.
 */
export function duplicateSignature(
  book: PdfSignatureBook,
  id: string,
  options: { name?: string; newId?: () => string; onAdded?: (id: string) => void } = {},
): PdfSignatureBook {
  const index = book.signatures.findIndex((signature) => signature.id === id)
  if (index < 0) return book
  const original = book.signatures[index]
  const copy: PdfSignature = {
    ...structuredClone(original),
    id: (options.newId ?? newSignatureId)(),
    name: options.name?.trim() || signatureCopyName(book, original.name.trim()),
  }
  options.onAdded?.(copy.id)
  const signatures = [...book.signatures]
  signatures.splice(index + 1, 0, copy)
  return { ...book, signatures }
}

/** Renames a signature (the signer's name); a blank name is ignored. */
export function renameSignature(
  book: PdfSignatureBook,
  id: string,
  name: string,
): PdfSignatureBook {
  const trimmed = name.trim()
  if (!trimmed) return book
  return mapSignature(book, id, (signature) => ({ ...signature, name: trimmed }))
}

/** Sets the ink color (`#rrggbb`, any case; saved lowercase); anything else is ignored. */
export function setSignatureColor(
  book: PdfSignatureBook,
  id: string,
  color: string,
): PdfSignatureBook {
  const lower = color.toLowerCase()
  if (!/^#[0-9a-f]{6}$/.test(lower)) return book
  return mapSignature(book, id, (signature) => ({ ...signature, color: lower }))
}

/**
 * Sets a signature's mark by role. Initials may be removed with `null`; a signature always has its
 * signature mark, so `null` for it is ignored.
 */
export function setSignatureMark(
  book: PdfSignatureBook,
  id: string,
  role: PdfSignatureMarkRole,
  mark: PdfSignatureMark | null,
): PdfSignatureBook {
  if (role === 'initials') return mapSignature(book, id, (s) => ({ ...s, initials: mark }))
  if (!mark) return book
  return mapSignature(book, id, (s) => ({ ...s, signature: mark }))
}
