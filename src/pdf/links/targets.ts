/**
 * Where a link goes (PDF-5 plan; P5-d): pure resolution of a link's action against the document it
 * is on and the library, so following, the Inspector and Locate file… agree.
 *
 * - A **page** action opens a page of this document (at its view, or fitted); a page that is no
 *   longer in the document cannot be found.
 * - A **document** action opens another PDF by `documentId` in the library first, then (desktop,
 *   coordination row "File resolution") by `relativePath` from the linking document's file, opened
 *   as Open file opens a file; at its page by `pageLabel`, then by `pageIndex`, else at its current
 *   page. A page or document action with a region fits the region to the pane. A document found
 *   neither way (or an unresolved import without a path) cannot be found: Locate file… rewrites the
 *   target.
 * - A **url** action opens http, https and mailto only (`PDF_LINK_URL_PROTOCOLS`).
 * - **Sheets**: with the project's register (`PdfLinkRegister`), a link to a page that is a
 *   revision of a register sheet opens the sheet's current revision (`followPage`): a page action
 *   (its page in this document, or a page of another file the register names: a sheet file's page
 *   id names its file, `sf-<sha256>-p<n>`), and a document action naming a revision's document (a
 *   library PDF whose pages are known, or a sheet file, its page by index). A link keeps naming the
 *   revision it was made to (no saved change); following it reads the register now. A document
 *   action naming a sheet file opens that file's page by index without a register too (a sheet file
 *   id names the same bytes everywhere).
 */
import type { Point2 } from '../../geometry/vec2'
import { followPage } from '../../persistence/page-ref-resolve'
import type { ProjectSheet } from '../../persistence/project-register'
import { sheetFileOfDocument, sheetFilePageId } from '../../persistence/sheet-file-ref'
import type { PdfDocument, PdfPage } from '../model/document'
import {
  isLinkRegion,
  linkCenterView,
  PDF_LINK_URL_PROTOCOLS,
  type PdfLinkAction,
  type PdfLinkBoxMm,
  type PdfLinkView,
} from '../model/link'
import { currentPageIdOf } from '../model/page-versions'
import { type PageStack, stackToPageMm } from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'

/** What following a link does now. */
export type PdfLinkFollow =
  /** Shows a page of `documentId` (this document, or another one already resolved). */
  | {
      kind: 'page'
      documentId: string
      pageId: string
      view: PdfLinkView | null
      /** A region to fit to the pane (LK6), page mm; absent: `view`, or the page fitted. */
      region?: PdfLinkBoxMm
    }
  /** Opens or switches to `documentId`, then shows its page by label, then index. */
  | {
      kind: 'document'
      documentId: string
      pageLabel?: string
      pageIndex?: number
      region?: PdfLinkBoxMm
    }
  /** Desktop: opens the file at `path` (absolute) as Open file does, then shows the page if it is the target. */
  | {
      kind: 'path'
      path: string
      documentId: string | null
      pageLabel?: string
      pageIndex?: number
      region?: PdfLinkBoxMm
    }
  | { kind: 'url'; url: string }
  /** The target cannot be found; `locate`: Locate file… can repair it (a document target). */
  | { kind: 'missing'; message: string; locate: boolean }

/** The library as resolution reads it: the PDF documents outside Trash by id. */
export interface PdfLinkLibrary {
  has(documentId: string): boolean
}

/**
 * Documents as files (desktop, `platform.documentFiles`): the path of a document's `.auxx` file
 * (`status(id).file`), or null when it has none (the web, or a document never saved to a file).
 */
export interface PdfLinkFiles {
  filePath(documentId: string): string | null
}

/**
 * The project's drawing register as following reads it: links to a revision of a sheet open its
 * current revision.
 */
export interface PdfLinkRegister {
  sheets: readonly ProjectSheet[]
  /**
   * The pages of another library document (an open one), so a document action's page (by label,
   * then index) is known by id and can be followed; absent or null: not known. A sheet file's page
   * is known from its index without it.
   */
  pages?(documentId: string): readonly Pick<PdfPage, 'id' | 'label'>[] | null
}

/** The document a page id names when it is a sheet file's (`sf-<sha256>-p<n>`), else null. */
const sheetFileDocumentOfPage = (pageId: string): string | null => {
  const at = /^(sf-[0-9a-f]{64})-p\d+$/.exec(pageId)
  return at ? at[1] : null
}

/** The document a register revision with page `pageId` is in, else null. */
function revisionDocumentOf(sheets: readonly ProjectSheet[], pageId: string): string | null {
  const file = sheetFileDocumentOfPage(pageId)
  if (file) return file
  for (const sheet of sheets)
    for (const revision of sheet.revisions)
      if (revision.pageId === pageId) return revision.documentId
  return null
}

/** The page of `documentId` a document action names by label then index, when it can be known. */
function documentTargetPageId(
  documentId: string,
  target: { pageLabel?: string; pageIndex?: number },
  register: PdfLinkRegister | null | undefined,
): string | null {
  const sha256 = sheetFileOfDocument(documentId)
  if (!sha256) {
    const pages = register?.pages?.(documentId)
    return pages ? linkTargetPage(pages, target) : null
  }
  // A sheet file's pages are its file's, in order: the page by index (the first without one).
  const index = target.pageIndex ?? 0
  return Number.isInteger(index) && index >= 0 && index <= 999_999
    ? sheetFilePageId(sha256, index)
    : null
}

export const LINK_PAGE_MISSING_MESSAGE = 'The page this link opens is no longer in this PDF.'
export const LINK_URL_REFUSED_MESSAGE =
  'This link’s address cannot be opened: only http, https and mailto addresses are.'
export const linkDocumentMissingMessage = (fileName: string): string =>
  `${fileName || 'The linked PDF'} was not found in the library.`

/**
 * The address a URL action may open, normalized, or null: http, https and mailto only. A bare
 * host ("www.example.com") is taken as https, as Bluebeam does.
 */
export function safeLinkUrl(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return null
  }
  if (!(PDF_LINK_URL_PROTOCOLS as readonly string[]).includes(url.protocol)) return null
  if (url.protocol !== 'mailto:' && !url.hostname) return null
  return url.href
}

/**
 * The page of `pages` a document target names: by label (exact, then ignoring case and outer
 * spaces), then by index from 0; null when neither finds one.
 */
export function linkTargetPage(
  pages: readonly Pick<PdfPage, 'id' | 'label'>[],
  target: { pageLabel?: string; pageIndex?: number },
): string | null {
  const label = target.pageLabel
  if (label !== undefined && label !== '') {
    const exact = pages.find((page) => page.label === label)
    if (exact) return exact.id
    const folded = label.trim().toLowerCase()
    const loose = pages.find((page) => page.label.trim().toLowerCase() === folded)
    if (loose) return loose.id
  }
  const index = target.pageIndex
  if (index !== undefined && Number.isInteger(index) && index >= 0 && index < pages.length)
    return pages[index].id
  return null
}

/**
 * What following `action` on `document` does, with `library` for document targets and, on
 * desktop, `files` for their relative paths: the library by id first, then the file at the
 * relative path from this document's file. With `register`, a link to a revision of a register
 * sheet opens its current revision (see the file comment).
 */
export function resolveLinkAction(
  document: Pick<PdfDocument, 'documentId' | 'pages' | 'pageVersions'>,
  action: PdfLinkAction,
  library: PdfLinkLibrary,
  files?: PdfLinkFiles | null,
  register?: PdfLinkRegister | null,
): PdfLinkFollow {
  const sheets = register?.sheets
  /** The sheet's current revision when `pageId` of `documentId` is a revision of one; else null. */
  const followed = (documentId: string, pageId: string) => {
    if (!sheets?.length) return null
    const ref = followPage(documentId, pageId, sheets)
    return ref.sheetId === undefined ? null : ref
  }
  switch (action.kind) {
    case 'page': {
      // A link to a sheet a slip sheet replaced goes to its current version.
      const pageId = currentPageIdOf(document, action.pageId)
      const fromDocument = pageId
        ? document.documentId
        : sheets && revisionDocumentOf(sheets, action.pageId)
      const sheet = fromDocument ? followed(fromDocument, pageId ?? action.pageId) : null
      if (sheet)
        return {
          kind: 'page',
          documentId: sheet.documentId,
          pageId: sheet.pageId,
          view: structuredClone(linkCenterView(action.view)) ?? null,
          ...(action.view && isLinkRegion(action.view) ? { region: { ...action.view.boxMm } } : {}),
        }
      return pageId
        ? {
            kind: 'page',
            documentId: document.documentId,
            pageId,
            view: structuredClone(linkCenterView(action.view)) ?? null,
            // A region (LK6) is fitted to the pane.
            ...(action.view && isLinkRegion(action.view)
              ? { region: { ...action.view.boxMm } }
              : {}),
          }
        : { kind: 'missing', message: LINK_PAGE_MISSING_MESSAGE, locate: false }
    }
    case 'document': {
      const target = {
        ...(action.pageLabel !== undefined ? { pageLabel: action.pageLabel } : {}),
        ...(action.pageIndex !== undefined ? { pageIndex: action.pageIndex } : {}),
        ...(action.region ? { region: { ...action.region.boxMm } } : {}),
      }
      // A revision of a register sheet: its current revision.
      const named =
        action.documentId && action.documentId !== document.documentId
          ? documentTargetPageId(action.documentId, target, register)
          : null
      const sheet = named && action.documentId ? followed(action.documentId, named) : null
      if (sheet)
        return {
          kind: 'page',
          documentId: sheet.documentId,
          pageId: sheet.pageId,
          view: null,
          ...(target.region ? { region: target.region } : {}),
        }
      if (action.documentId === document.documentId) {
        const pageId = linkTargetPage(document.pages, target)
        return pageId
          ? {
              kind: 'page',
              documentId: document.documentId,
              pageId,
              view: null,
              ...(target.region ? { region: target.region } : {}),
            }
          : { kind: 'missing', message: LINK_PAGE_MISSING_MESSAGE, locate: false }
      }
      if (action.documentId && library.has(action.documentId))
        return { kind: 'document', documentId: action.documentId, ...target }
      // A sheet file is no library PDF: its page by index, from the project's sheet storage.
      if (named && action.documentId && sheetFileOfDocument(action.documentId))
        return {
          kind: 'page',
          documentId: action.documentId,
          pageId: named,
          view: null,
          ...(target.region ? { region: target.region } : {}),
        }
      const from = action.relativePath ? files?.filePath(document.documentId) : null
      if (from && action.relativePath)
        return {
          kind: 'path',
          path: absoluteLinkPath(from, action.relativePath),
          documentId: action.documentId,
          ...target,
        }
      return {
        kind: 'missing',
        message: linkDocumentMissingMessage(action.fileName),
        locate: true,
      }
    }
    case 'url': {
      const url = safeLinkUrl(action.url)
      return url
        ? { kind: 'url', url }
        : { kind: 'missing', message: LINK_URL_REFUSED_MESSAGE, locate: false }
    }
  }
}

/**
 * The document action pointing at `entry` instead (Locate file…): the page label and index are
 * kept, the relative path dropped (the web has none; desktop records it again when saved).
 */
export function relocatedLinkAction(
  action: Extract<PdfLinkAction, { kind: 'document' }>,
  entry: { id: string; name: string },
): Extract<PdfLinkAction, { kind: 'document' }> {
  return {
    kind: 'document',
    documentId: entry.id,
    fileName: linkFileName(entry.name),
    ...(action.pageLabel !== undefined ? { pageLabel: action.pageLabel } : {}),
    ...(action.pageIndex !== undefined ? { pageIndex: action.pageIndex } : {}),
  }
}

// ── Relative paths (desktop; coordination row "File resolution") ─────────────────────────────

/** A path's parts, `/` and `\` both separators; a POSIX path starts with '' (the root). */
const pathParts = (path: string): string[] => path.split(/[\\/]+/)
/** Windows paths (a drive letter or backslashes) compare without case. */
const windowsPath = (path: string): boolean => /^[a-z]:/i.test(path) || path.includes('\\')
const isAbsolutePath = (path: string): boolean => /^([a-z]:)?[\\/]/i.test(path)

/**
 * The path of `toFile` relative to the folder of `fromFile`, with `/` separators (as a PDF's
 * `/GoToR` file specification writes it): `B.auxx`, `sub/B.auxx`, `../other/B.auxx`. Null when
 * the two have no root in common (another drive) or either is not an absolute path.
 */
export function relativeLinkPath(fromFile: string, toFile: string): string | null {
  if (!isAbsolutePath(fromFile) || !isAbsolutePath(toFile)) return null
  const fold = windowsPath(fromFile) || windowsPath(toFile)
  const same = (a: string, b: string) => (fold ? a.toLowerCase() === b.toLowerCase() : a === b)
  const from = pathParts(fromFile).slice(0, -1)
  const to = pathParts(toFile)
  if (!from.length || to.length < 2 || !same(from[0], to[0])) return null
  let common = 0
  while (common < from.length && common < to.length - 1 && same(from[common], to[common])) common++
  return [...Array<string>(from.length - common).fill('..'), ...to.slice(common)].join('/')
}

/**
 * The absolute path `relative` names from the folder of `fromFile`, with `fromFile`'s separator;
 * `.` and `..` resolved. An absolute `relative` is returned as it is.
 */
export function absoluteLinkPath(fromFile: string, relative: string): string {
  if (isAbsolutePath(relative)) return relative
  const separator = fromFile.includes('\\') && !fromFile.includes('/') ? '\\' : '/'
  const parts = pathParts(fromFile).slice(0, -1)
  for (const part of pathParts(relative)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.length > 1) parts.pop()
    } else parts.push(part)
  }
  return parts.join(separator)
}

/**
 * `action` with the relative path of its target recorded (L1): when it is a document action and
 * both the linking document (`fromDocumentId`) and the target have files. Otherwise the path of
 * `previous` is kept while the target is the same document, else none is saved.
 */
export function withLinkRelativePath(
  action: PdfLinkAction,
  fromDocumentId: string,
  files: PdfLinkFiles | null | undefined,
  previous?: PdfLinkAction | null,
): PdfLinkAction {
  if (action.kind !== 'document') return action
  const { relativePath: _old, ...rest } = action
  const from = files?.filePath(fromDocumentId)
  const to = action.documentId ? files?.filePath(action.documentId) : null
  const computed = from && to ? relativeLinkPath(from, to) : null
  if (computed) return { ...rest, relativePath: computed }
  const kept =
    previous?.kind === 'document' && previous.documentId === action.documentId
      ? previous.relativePath
      : undefined
  return kept ? { ...rest, relativePath: kept } : rest
}

/** The name of a document opened from the file `fileName` (Locate file… on desktop): no `.auxx`. */
export const linkLocatedName = (fileName: string): string => fileName.replace(/\.auxx$/i, '')

/** The file name a document target records for a library PDF named `name`. */
export const linkFileName = (name: string): string => {
  const trimmed = name.trim() || 'Untitled'
  return /\.pdf$/i.test(trimmed) ? trimmed : `${trimmed}.pdf`
}

/**
 * The view at the pane's centre as a link saves it: the page point at the camera's pan on
 * `pageId` (past its edge too) and the zoom; null when the page is not laid out in `stack`.
 */
export function linkViewAt(
  stack: Pick<PageStack, 'byId'>,
  pageId: string,
  camera: PdfCamera,
): PdfLinkView | null {
  const slot = stack.byId.get(pageId)
  if (!slot) return null
  const centerMm: Point2 = stackToPageMm(slot, camera.pan)
  return { centerMm: { x: centerMm.x, y: centerMm.y }, zoom: camera.zoom }
}

/** A page's name in link texts: its label, with its number when the label is not the number. */
export function linkPageName(pages: readonly Pick<PdfPage, 'id' | 'label'>[], pageId: string) {
  const index = pages.findIndex((page) => page.id === pageId)
  if (index < 0) return null
  const label = pages[index].label
  return label === String(index + 1) ? `page ${label}` : `page ${label} (${index + 1})`
}

/**
 * The text Copy link target puts on the clipboard: a URL as it is; a page of this document as
 * "Page A-101 (3)"; another document as its relative path (else its file name) and the page,
 * "../Sheets/B.auxx, page A-101". Readable rather than a URI: the app has no link URI scheme.
 */
export function linkTargetText(
  document: Pick<PdfDocument, 'pages'>,
  action: PdfLinkAction,
): string {
  switch (action.kind) {
    case 'url':
      return action.url
    case 'page': {
      const page = linkPageName(document.pages, action.pageId)
      return page ? page.charAt(0).toUpperCase() + page.slice(1) : 'A removed page'
    }
    case 'document': {
      const file = action.relativePath || action.fileName || 'Another PDF'
      const page =
        action.pageLabel !== undefined && action.pageLabel !== ''
          ? `, page ${action.pageLabel}`
          : action.pageIndex !== undefined
            ? `, page ${action.pageIndex + 1}`
            : ''
      return `${file}${page}`
    }
  }
}

/** One line saying where a link goes (Inspector, Markups List tooltips). */
export function describeLinkAction(
  document: Pick<PdfDocument, 'documentId' | 'pages'>,
  action: PdfLinkAction,
): string {
  switch (action.kind) {
    case 'page': {
      const page = linkPageName(document.pages, action.pageId) ?? 'a removed page'
      const center = linkCenterView(action.view)
      const view = center
        ? ` at ${Math.round(center.zoom * 100)} %`
        : action.view
          ? ' at a region'
          : ''
      return `Go to ${page}${view}`
    }
    case 'document': {
      const page =
        action.pageLabel !== undefined && action.pageLabel !== ''
          ? `, page ${action.pageLabel}`
          : action.pageIndex !== undefined
            ? `, page ${action.pageIndex + 1}`
            : ''
      return `Open ${action.fileName || 'another PDF'}${page}`
    }
    case 'url':
      return `Open ${action.url}`
  }
}
