/**
 * Link import (brief `P5-e`): a `/Link` annotation as a `link` markup on the Links layer. The
 * reader (`readPdfAnnotations`) has already resolved the action or destination (`PdfRawLink`); this
 * maps it onto the document:
 *
 * - `/GoTo` and `/Dest` (explicit or named) → a page action. The target is the document page made
 *   from that source page (pages may have been reordered, inserted or deleted since the file was
 *   opened); a deleted target page leaves the link drawn as part of the page (`invalid`).
 *   **View convention:** `/XYZ left top zoom` with a zoom becomes `view: { centerMm, zoom }` whose
 *   `centerMm` is the file's `(left, top)` point in page mm (a coordinate the file leaves
 *   unchanged is the page's middle on that axis). The file names the point at the window's
 *   upper-left corner, but the pane's size is not known in the file, so following the link
 *   centers that point; export writes `centerMm` back as `left top`, so the round trip is exact.
 *   `/XYZ` without a zoom ("unchanged") and every other fit (`/Fit`, `/FitH` …) give no view:
 *   the page fitted.
 * - `/GoToR` → a document action: `fileName` is the last part of the file specification,
 *   `relativePath` the specification when it names a folder, `pageIndex` the page of an explicit
 *   `/D`; `documentId` comes from `resolveDocument` (the library, matched by file name), else null
 *   (unresolved, L2's Locate file…).
 * - `/URI` → a URL action when it is an http, https or mailto URL; any other scheme stays drawn.
 * - Other actions (JavaScript, named actions, `/Launch` …) stay drawn as today (`unsupported`).
 *
 * **Regions and look**: `/FitR` becomes a region (LK6, no `from`): on a page action its box on the
 * target page, on a document action its box in points of the other file (as export writes it). The
 * look (LK10) comes from `/BS` or `/Border`, `/C` and `/H` (`linkLookOfFile`): a border of width 0,
 * or no `/C`, is Hidden; `/BS /S /U` Underline, any other border Outline with that color, width and
 * pattern; with no visible border, our `/IC` (written beside the appearance stream of a Highlight;
 * no `/Link` key holds a fill) is Highlight at `/FillOpacity`. `/H` `/N` none, `/I` invert,
 * anything else (and none) outline.
 *
 * The hotspot is `/QuadPoints` when the file has them (one quad: that quad; several, as a link
 * over two lines of text: the convex hull of all of them, as one polygon), else the `/Rect` as a
 * rectangle.
 */
import { PDF_LINKS } from '../../config/pdf-policy'
import { convexHull } from '../../geometry/convex-hull'
import type { PdfRawAnnotation, PdfRawLink } from '../../integrations/pdf/annotations'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { PDF_LINE_PATTERNS, type PdfLinePattern } from '../../model/sketch'
import { MM_PER_POINT } from '../../units/paper'
import { markupDashMm } from '../markups/geometry/dash'
import {
  PDF_LINK_LEGACY_LOOK,
  type PdfLinkAction,
  type PdfLinkGeometry,
  type PdfLinkHotspot,
  type PdfLinkHover,
  type PdfLinkLook,
  type PdfLinkRegion,
} from '../model/link'
import {
  defaultMarkupStyle,
  defaultMarkupSubject,
  type PdfMarkupStyle,
  oneOpacity,
} from '../model/markup'
import { isLinkUrl } from '../model/markup-validation'
import { distinctPoints, type MapResult, quadOf } from './markups'

/** A target document for a `/GoToR` file specification. */
export interface LinkDocumentQuery {
  fileName: string
  relativePath?: string
}

/** What the mapping needs of the document and the library. */
export interface LinkImportContext {
  /** The document page made from source page `sourceIndex` (from 0), or null when deleted. */
  pageOf(sourceIndex: number): { id: string; widthMm: number; heightMm: number } | null
  /** The library document a `/GoToR` names, or null (kept unresolved with its file name). */
  resolveDocument?: (query: LinkDocumentQuery) => string | null
}

/** The last part of a file specification (`/` and `\` both separate folders). */
export function fileNameOfSpecification(specification: string): string {
  const parts = specification.split(/[\\/]/).filter((part) => part.trim())
  return parts.at(-1)?.trim() ?? specification.trim()
}

/** A library document a `/GoToR` may name. */
export interface LinkDocumentCandidate {
  id: string
  /** The document's name (its exported file is `<name>.pdf`). */
  name: string
  /** Its source file's name. */
  fileName: string
}

const sameFileName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The library document a `/GoToR` names (L4): the one whose source file has the name, else the one
 * exported under it (`<name>.pdf`); null when none or several match (kept unresolved).
 */
export function matchLinkDocument(
  query: LinkDocumentQuery,
  candidates: readonly LinkDocumentCandidate[],
): string | null {
  const only = (list: readonly LinkDocumentCandidate[]) => (list.length === 1 ? list[0].id : null)
  const bySource = candidates.filter((c) => sameFileName(c.fileName, query.fileName))
  if (bySource.length) return only(bySource)
  return only(candidates.filter((c) => sameFileName(`${c.name.trim()}.pdf`, query.fileName)))
}

/** A `/FitR` box (page mm, or points times `scale`) as a region with no `from` (LK6). */
const regionOf = (box: PdfBox, scale = 1): PdfLinkRegion => ({
  kind: 'region',
  boxMm: {
    minX: box.minX * scale,
    minY: box.minY * scale,
    maxX: box.maxX * scale,
    maxY: box.maxY * scale,
  },
})

/** The saved pattern whose dash (`markupDashMm`) the file's is, else dashed. */
function patternOfDash(dashMm: readonly number[], widthMm: number): PdfLinePattern {
  const near = (a: readonly number[], b: readonly number[]) =>
    a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 0.01 + 1e-3 * Math.abs(b[i]))
  for (const pattern of PDF_LINE_PATTERNS) {
    const dash = markupDashMm(pattern, widthMm)
    if (dash && near(dashMm, dash)) return pattern
  }
  return 'dashed'
}

/** `/H` as a link's hover (LK10): `/N` none, `/I` invert, else outline (the app's hover). */
function hoverOfFile(raw: PdfRawAnnotation): PdfLinkHover {
  const h = raw.serialized.H?.trim()
  return h === '/N' ? 'none' : h === '/I' ? 'invert' : 'outline'
}

/** A `/Link`'s look and style from `/BS` or `/Border`, `/C`, `/IC`, `/FillOpacity` and `/H`. */
export function linkLookOfFile(raw: PdfRawAnnotation): {
  look: PdfLinkLook
  style: PdfMarkupStyle
} {
  const hover = hoverOfFile(raw)
  const base: PdfMarkupStyle = { ...defaultMarkupStyle('link'), fillColor: null, ...oneOpacity(1) }
  const border = raw.border
  if (border && border.widthMm > 0 && raw.strokeColor) {
    const dashed = border.style === 'D' && border.dashMm?.length
    return {
      look: { appearance: border.style === 'U' ? 'underline' : 'outline', hover },
      style: {
        ...base,
        strokeColor: raw.strokeColor,
        lineWidthMm: border.widthMm,
        linePattern: dashed ? patternOfDash(border.dashMm ?? [], border.widthMm) : 'solid',
      },
    }
  }
  if (raw.interiorColor)
    return {
      look: { appearance: 'highlight', hover },
      style: {
        ...base,
        fillColor: raw.interiorColor,
        fillOpacity: raw.fillOpacity ?? PDF_LINKS.defaultHighlightOpacity,
      },
    }
  return { look: { appearance: PDF_LINK_LEGACY_LOOK.appearance, hover }, style: base }
}

/** The link's action, or the reason it stays drawn. */
function linkAction(
  link: PdfRawLink,
  context: LinkImportContext,
): { action: PdfLinkAction } | { kept: 'unsupported' | 'invalid' } {
  switch (link.kind) {
    case 'page': {
      const page = context.pageOf(link.pageIndex)
      if (!page) return { kept: 'invalid' }
      const { view } = link
      if (view.fit === 'FitR' && view.boxMm)
        return { action: { kind: 'page', pageId: page.id, view: regionOf(view.boxMm) } }
      if (view.fit !== 'XYZ' || view.zoom === null)
        return { action: { kind: 'page', pageId: page.id } }
      return {
        action: {
          kind: 'page',
          pageId: page.id,
          view: {
            centerMm: { x: view.leftMm ?? page.widthMm / 2, y: view.topMm ?? page.heightMm / 2 },
            zoom: view.zoom,
          },
        },
      }
    }
    case 'remote': {
      const specification = link.file.trim()
      const fileName = fileNameOfSpecification(specification)
      if (!fileName) return { kept: 'invalid' }
      const query: LinkDocumentQuery = {
        fileName,
        ...(specification !== fileName ? { relativePath: specification } : {}),
      }
      return {
        action: {
          kind: 'document',
          documentId: context.resolveDocument?.(query) ?? null,
          ...query,
          ...(link.pageIndex !== null ? { pageIndex: link.pageIndex } : {}),
          ...(link.fitRPt && link.pageIndex !== null
            ? { region: regionOf(link.fitRPt, MM_PER_POINT) }
            : {}),
        },
      }
    }
    case 'uri':
      return isLinkUrl(link.uri)
        ? { action: { kind: 'url', url: link.uri } }
        : { kept: 'unsupported' }
    case 'other':
      return { kept: 'unsupported' }
  }
}

/** The hotspot: the quads (one, or the hull of several), else `/Rect`; null when neither. */
function linkHotspot(raw: PdfRawAnnotation): PdfLinkHotspot | null {
  const quads = (raw.quadPoints ?? []).filter((quad) => quad.length === 4)
  if (quads.length === 1) {
    // A triangle written as a quad repeats a corner.
    const points = distinctPoints(quadOf(quads[0]), true)
    if (points.length >= 3) return { shape: 'polygon', points }
  }
  if (quads.length > 1) {
    const points = convexHull(quads.flat())
    if (points.length >= 3) return { shape: 'polygon', points }
  }
  const rect = raw.rect
  if (!rect) return null
  const widthMm = rect.maxX - rect.minX
  const heightMm = rect.maxY - rect.minY
  if (!(widthMm > 0 && heightMm > 0)) return null
  return {
    shape: 'rectangle',
    box: {
      center: { x: (rect.minX + rect.maxX) / 2, y: (rect.minY + rect.maxY) / 2 },
      widthMm,
      heightMm,
      rotationDeg: 0,
    },
  }
}

/**
 * One `/Link` as a link markup's kind, geometry (its look read from the file), subject and style,
 * or why it stays drawn.
 */
export function mapLink(raw: PdfRawAnnotation, context: LinkImportContext): MapResult {
  if (!raw.link) return { kept: 'unsupported' }
  const action = linkAction(raw.link, context)
  if ('kept' in action) return action
  const hotspot = linkHotspot(raw)
  if (!hotspot) return { kept: 'invalid' }
  const { look, style } = linkLookOfFile(raw)
  const geometry: PdfLinkGeometry = { ...hotspot, action: action.action, ...look }
  return {
    mapped: {
      kind: 'link',
      geometry,
      subject: raw.subject ?? defaultMarkupSubject('link'),
      style,
    },
  }
}
