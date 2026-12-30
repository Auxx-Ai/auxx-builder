/**
 * The system clipboard beside the app's markup clipboard (owner answer Q3: the newest copy wins).
 *
 * - A paste places an image the system clipboard holds (a screenshot, a picture copied in another
 *   program); without one it pastes the app's markup clipboard, as before.
 * - So that markups copied after an image win, Copy and Cut of markups also write to the system
 *   clipboard (a line of text saying what was copied), which replaces the image there.
 * - The Snapshot tool writes a picture of its stamp beside that line, so other programs paste the
 *   picture. The line ends with the copy's marker (`(auxx:<copyId>)`): a paste whose text holds the
 *   marker of the app's markup clipboard is this copy and pastes the markups, the stamp. Anything
 *   copied since in another program replaces the text, so its image wins.
 * - ⌘/Ctrl V reads the `paste` event's data, which every browser gives without asking. Edit › Paste
 *   and the right-click Paste are no key events and read `navigator.clipboard.read()`, which the
 *   browser may refuse or answer with its own prompt.
 */
import { readMarkupClipboard } from './clipboard'

/** What a paste pastes. */
export type PdfPasteSource = 'image' | 'markups' | 'none'

/**
 * The paste rule: an image in the system clipboard first, else the app's markups. The images are
 * those of `foreignImages`: the picture of the app's own copy is not one.
 */
export function pasteSource(input: { images: number; markups: boolean }): PdfPasteSource {
  if (input.images > 0) return 'image'
  return input.markups ? 'markups' : 'none'
}

/** The marker of copy `copyId` at the end of the system clipboard's text. */
export const copyMarker = (copyId: string): string => `(auxx:${copyId})`

/** The copy id the marker in `text` names, or null. */
export function copyMarkerId(text: string | null | undefined): string | null {
  const match = text ? /\(auxx:([0-9a-z-]+)\)\s*$/i.exec(text) : null
  return match ? match[1] : null
}

/** Whether `text` (the system clipboard's) holds the marker of copy `copyId`. */
export const isOwnCopy = (text: string | null | undefined, copyId: string | undefined): boolean =>
  !!copyId && copyMarkerId(text) === copyId

/**
 * The system clipboard's images a paste places: none when its text holds the marker of the app's
 * markup clipboard (`copyId`, by default the stored one), whose own picture they are (a snapshot's).
 */
export function foreignImages<T>(
  images: readonly T[],
  text: string | null | undefined,
  copyId: string | undefined = readMarkupClipboard()?.copyId,
): T[] {
  return isOwnCopy(text, copyId) ? [] : [...images]
}

export const PASTE_REFUSALS = Object.freeze({
  nothing: 'The clipboard holds no image and no markups.',
  blocked:
    'The browser did not allow reading the clipboard. Press ⌘/Ctrl V to paste an image instead.',
})

/** The text written to the system clipboard when `count` markups are copied (with its marker). */
export const markupCopyText = (count: number, copyId?: string): string =>
  `${count} ${count === 1 ? 'markup' : 'markups'} copied in Auxx PDF` +
  (copyId ? ` ${copyMarker(copyId)}` : '')

/** The text written beside a snapshot's picture. */
export const snapshotCopyText = (copyId: string): string =>
  `Snapshot copied in Auxx PDF ${copyMarker(copyId)}`

/** The parts of a `DataTransfer` a paste reads (the `paste` event's `clipboardData`). */
export interface PastedData {
  files: ArrayLike<File>
  getData?(format: string): string
}

/** The plain text of a `paste` event, or '' (the marker is read from it). */
export function pastedText(data: PastedData | null | undefined): string {
  try {
    return data?.getData?.('text/plain') ?? ''
  } catch {
    return ''
  }
}

/** The image files of a `paste` event (a copied picture arrives as a file of an image type). */
export function pastedImageFiles(data: PastedData | null | undefined): File[] {
  if (!data) return []
  return Array.from(data.files).filter((file) => file.type.startsWith('image/'))
}

/** The parts of `navigator.clipboard` the app uses (tests pass a fake). */
export interface SystemClipboard {
  read?(): Promise<ArrayLike<{ types: readonly string[]; getType(type: string): Promise<Blob> }>>
  write?(items: ClipboardItem[]): Promise<void>
  writeText?(text: string): Promise<void>
}

const systemClipboard = (): SystemClipboard | null =>
  typeof navigator === 'undefined' ? null : ((navigator.clipboard as SystemClipboard) ?? null)

/** Whether the browser reads the system clipboard on request at all (it may still refuse). */
export const systemClipboardReadable = (
  clipboard: SystemClipboard | null = systemClipboard(),
): boolean => typeof clipboard?.read === 'function'

const EXTENSIONS: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' }

/**
 * The images of the system clipboard, read on request (a menu's Paste): one file per item that
 * holds an image, its first image type, and the plain text of the first item that has some (its
 * marker). `refused`: the browser has no such reading or denied it.
 */
export async function readClipboardImages(
  clipboard: SystemClipboard | null = systemClipboard(),
): Promise<{ status: 'ok'; files: File[]; text: string } | { status: 'refused' }> {
  if (!clipboard?.read) return { status: 'refused' }
  try {
    const files: File[] = []
    let text = ''
    for (const item of Array.from(await clipboard.read())) {
      if (!text && item.types.includes('text/plain'))
        text = await (await item.getType('text/plain')).text()
      const type = item.types.find((candidate) => candidate.startsWith('image/'))
      if (!type) continue
      const blob = await item.getType(type)
      const extension = EXTENSIONS[type] ?? type.slice('image/'.length)
      files.push(new File([blob], `Pasted image.${extension}`, { type }))
    }
    return { status: 'ok', files, text }
  } catch {
    return { status: 'refused' }
  }
}

/**
 * Tells the system clipboard that markups were copied (see above), with the marker of the copy
 * `copyId` (by default the app clipboard's); a browser that refuses leaves it as it was, and then
 * an older image there still wins a paste.
 */
export function writeMarkupCopy(
  count: number,
  clipboard: SystemClipboard | null = systemClipboard(),
  copyId: string | undefined = readMarkupClipboard()?.copyId,
): void {
  try {
    void clipboard?.writeText?.(markupCopyText(count, copyId)).catch(() => undefined)
  } catch {
    // No clipboard access (an insecure page): the app's own clipboard still holds the markups.
  }
}

/**
 * Writes a snapshot to the system clipboard: its picture (`png`, which may still be drawing: the
 * browser takes a promise, so the write starts while the pointer's release still counts as the
 * user's action) beside the marker line of copy `copyId`. Null when written, else why not (the
 * browser has no such writing, refuses, or the picture failed); then the marker line alone is
 * written, so an older image does not win.
 */
export async function writeSnapshotCopy(
  png: Promise<Blob>,
  copyId: string,
  clipboard: SystemClipboard | null = systemClipboard(),
  item: (parts: Record<string, Blob | Promise<Blob>>) => ClipboardItem = (parts) =>
    new ClipboardItem(parts),
): Promise<string | null> {
  const text = snapshotCopyText(copyId)
  try {
    if (!clipboard?.write) throw new Error('This browser cannot write pictures to the clipboard.')
    await clipboard.write([
      item({ 'image/png': png, 'text/plain': new Blob([text], { type: 'text/plain' }) }),
    ])
    return null
  } catch (error) {
    try {
      await clipboard?.writeText?.(text)
    } catch {
      // No clipboard access: the app's own clipboard still holds the snapshot.
    }
    if (!(error instanceof Error)) return String(error)
    return error.name && error.name !== 'Error' ? `${error.name}: ${error.message}` : error.message
  }
}
