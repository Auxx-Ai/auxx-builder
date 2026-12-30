/**
 * Images from agents: `place_image` from base64 data, a path in a folder the user granted on this
 * device, a URL the server fetched, or an asset already in the document; `import_images` for a
 * contact sheet of many in one call and one undo step; and `find_assets`, which says which files
 * the document already holds.
 *
 * Every source goes through `importImageFile`, as a drop does: the formats a drop converts (HEIC,
 * WebP and so on), EXIF orientation, the file's density and the pixel limit apply to agents too,
 * and the file's base name is kept on the markup.
 *
 * - **Paths** are read only by the device app, inside the folders the user granted in Settings ›
 *   AI agents (`PdfAgentServices.readImagePath`, the desktop app's main process). A host without it
 *   (the web, the cloud) refuses paths and suggests `url` or `data`.
 * - **URLs** are fetched by the server before the call reaches the device (`server/agent/
 *   image-urls.ts`), which stores the image in the workspace's blobs and hands it on as
 *   `blob: { orgId, sha256 }` with its `fileName` (a tool without `blob`, or a person who may not
 *   store files there, gets it as `data`). The host downloads a `blob` through its own session
 *   (`PdfAgentServices.cloudImage`), and the bytes must hash to its `sha256`. A `url` that reaches
 *   the device itself (a connection that does not go through the Auxx cloud) is refused.
 * - **`assetId`** places an asset the document's store already has, with no new asset.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { HistoryMutation } from '../../shell/history/document-history'
import { groupMarkupsMutation } from '../commands/groups'
import { addMarkupsMutation } from '../commands/markups'
import { newPdfId, type PdfDocument } from '../model/document'
import {
  defaultMarkupStyle,
  type PdfMarkup,
  type PdfMarkupBox,
  plainTextFrame,
} from '../model/markup'
import { imageFileBaseName } from '../model/stamp'
import { createImagesPdf } from '../session/image-pdf'
import { DEFAULT_IMAGE_PAGES_OPTIONS } from '../session/image-pages'
import { markupFromDraft, type PdfMarkupDraft } from '../tools/common'
import { imagePixelSize, type PdfImageInput } from '../tools/image/image-file'
import { imageDraft } from '../tools/image/image-tool'
import { storedImageSizeMm } from '../tools/image/import-image'
import {
  blobRef,
  NO_URLS_TEXT,
  oneSource,
  readImageSources,
  readSource,
  SHA256,
  sourceFields,
  type StoredAgentImage,
  storeAgentImage,
} from './image-ingest'
import { definePdfTool, ptToMm, type PdfEditTool } from './define'
import { pdfAgentStepLabel, type PdfAgentHost } from './host'
import { pictureBox, placed, placeInput } from './page-tools'
import type { PdfAgentServices } from './services'
import { markupSummaries } from './format-tools'
import { definePdfAsyncEditTool, pageRef, resolvePage, servicesOf } from './tool-helpers'

// The shared ingest (`image-ingest.ts`); these were exported from here before.
export { NO_PATHS_TEXT, NO_URLS_TEXT, photoDate } from './image-ingest'

// ── place_image ────────────────────────────────────────────────────────────────────────────────

/** The image of an asset the store already has, ready to place (no new asset; PIA03). */
async function storedAsset(
  services: PdfAgentServices,
  document: PdfDocument,
  assetId: string,
  fileName: string | undefined,
): Promise<PdfImageInput | string> {
  const bytes = services.assetBytes ? await services.assetBytes(assetId) : null
  if (!bytes)
    return `This document holds no file with asset id ${assetId} (find_assets says which it has). Place it once with data or a path.`
  const pixels = imagePixelSize(bytes)
  if (!pixels) return `The file ${assetId} is not a PNG or JPEG image.`
  // Its file name: the one given, else that of an image of the same file.
  const known = document.records.markups.find(
    (markup) =>
      markup.kind === 'image' && markup.geometry.assetId === assetId && markup.geometry.fileName,
  )
  const name =
    imageFileBaseName(fileName) ??
    (known?.kind === 'image' ? (known.geometry.fileName ?? null) : null)
  return {
    assetId,
    ...pixels,
    sizeMm: storedImageSizeMm(bytes, pixels),
    ...(name ? { fileName: name } : {}),
  }
}

const placeImage = definePdfAsyncEditTool({
  name: 'place_image',
  title: 'Place image',
  description:
    'Places an image on a page as an image markup, as a drop does (HEIC, WebP, GIF, BMP, AVIF and SVG converted, a phone photo set upright, a very large one reduced): at its paper size fitted to the page and centered on `at` (default the page center), or `widthPt` wide, or in `box`. One source: data (base64), path (an absolute path on the device, read only inside a folder the user granted in Settings › AI agents; desktop app), url (http or https, fetched by the server, public addresses only, at most 50 MB) or assetId (an image already in this document; find_assets tells which; no new file is stored). The file name is kept on the markup (fileName overrides). Returns the image markup.',
  input: z.strictObject({
    ...placeInput,
    ...sourceFields,
    subject: z.string().max(200).optional(),
  }),
  async prepare(host, input) {
    const services = servicesOf(host)
    if ('refusal' in services) return services.refusal
    const document = host.document()
    const pageId = resolvePage(document, input.pageId)
    if (typeof pageId !== 'string') return pageId.refusal
    const source = oneSource(input)
    if (!source) return 'Give one of data, path, url or assetId.'
    let image: PdfImageInput
    if (source === 'assetId') {
      const found = await storedAsset(services, document, input.assetId!, input.fileName)
      if (typeof found === 'string') return found
      image = found
    } else {
      const file = await readSource(services, source, input)
      if (typeof file === 'string') return file
      const stored = await storeAgentImage(services, file)
      if ('reason' in stored) return stored.reason
      image = stored.image
    }
    const page = document.pages.find((item) => item.id === pageId)!
    const box = pictureBox(page, image.sizeMm ?? { widthMm: 100, heightMm: 100 }, input)
    const draft = imageDraft({ image, style: defaultMarkupStyle('image') }, pageId, box)
    const markup = markupFromDraft(
      { ...draft, ...(input.subject ? { subject: input.subject } : {}) },
      { id: newPdfId(), author: host.author(), now: new Date().toISOString() },
    )
    return {
      label: 'Place image',
      mutate: addMarkupsMutation([markup]),
      result: (after) => placed(after, markup.id),
    }
  },
})

// ── import_images ──────────────────────────────────────────────────────────────────────────────

export const IMPORT_IMAGE_LAYOUTS = ['grid', 'column', 'pages'] as const
type ImportLayout = (typeof IMPORT_IMAGE_LAYOUTS)[number]

/** Layout constants (paper sizes; none changes saved data). */
export const IMPORT_IMAGES = Object.freeze({
  /** The page margin a sheet is laid out inside, mm (0.5 in). */
  marginMm: 12.7,
  /** The gap between cells, mm (0.25 in). */
  gapMm: 6.35,
  /** A grid's columns when none is given. */
  columns: 4,
  /** A grid cell's height as a share of its width (a 4:3 landscape photo fills it). */
  cellAspect: 0.75,
  /** A caption's height under its image and its text size, mm. */
  captionMm: 6,
  captionTextPt: 8,
})

/** One image's place: its page (index into the page list: 0 the start page, 1… new pages) and box. */
interface Placement {
  sheet: number
  box: PdfMarkupBox
  caption: PdfMarkupBox | null
}

/**
 * Where each image goes, in order, on pages of `size` (`grid`: cells of `columns` from the top
 * left; `column`: one per row at the content width), each fitted to its cell at its aspect with a
 * caption row under it when `captions`. A sheet holds as many rows as fit; the next continue on the
 * next sheet. Pure.
 */
export function importLayout(
  aspects: readonly number[],
  size: { widthMm: number; heightMm: number },
  options: { layout: 'grid' | 'column'; columns: number; gapMm: number; captions: boolean },
): Placement[] {
  const margin = IMPORT_IMAGES.marginMm
  const contentW = Math.max(1, size.widthMm - 2 * margin)
  const contentH = Math.max(1, size.heightMm - 2 * margin)
  const columns = options.layout === 'column' ? 1 : Math.max(1, Math.round(options.columns))
  const gap = options.gapMm
  const cellW = Math.max(1, (contentW - (columns - 1) * gap) / columns)
  const captionH = options.captions ? IMPORT_IMAGES.captionMm : 0
  const out: Placement[] = []
  let sheet = 0
  let top = size.heightMm - margin
  let column = 0
  let rowH = 0
  const nextRow = () => {
    top -= rowH + gap
    column = 0
    rowH = 0
  }
  for (const aspect of aspects) {
    // A cell's picture height: a grid's fixed row, a column's the image at the content width.
    const cellH =
      options.layout === 'column'
        ? Math.min(contentH - captionH, cellW * aspect)
        : Math.min(contentH - captionH, cellW * IMPORT_IMAGES.cellAspect)
    const needed = cellH + captionH
    if (column === 0 && top - needed < margin - 1e-6 && top < size.heightMm - margin - 1e-6) {
      sheet++
      top = size.heightMm - margin
    }
    // Fitted to the cell at its aspect, centered in it.
    const width = Math.min(cellW, cellH / aspect)
    const height = width * aspect
    const left = margin + column * (cellW + gap)
    const centerX = left + cellW / 2
    const imageTop = top
    const box: PdfMarkupBox = {
      center: { x: centerX, y: imageTop - cellH / 2 },
      widthMm: width,
      heightMm: height,
      rotationDeg: 0,
    }
    const caption: PdfMarkupBox | null = options.captions
      ? {
          center: { x: centerX, y: imageTop - cellH - captionH / 2 },
          widthMm: cellW,
          heightMm: captionH,
          rotationDeg: 0,
        }
      : null
    out.push({ sheet, box, caption })
    rowH = Math.max(rowH, needed)
    column++
    if (column >= columns) nextRow()
  }
  return out
}

/** A caption text box: the file name, small, centered under its image. */
function captionMarkup(
  host: PdfAgentHost,
  pageId: string,
  box: PdfMarkupBox,
  text: string,
  now: string,
): PdfMarkup {
  const style = defaultMarkupStyle('text-box')
  const draft: PdfMarkupDraft = {
    kind: 'text-box',
    pageId,
    style: {
      ...style,
      ...(style.font
        ? { font: { ...style.font, sizePt: IMPORT_IMAGES.captionTextPt, align: 'center' as const } }
        : {}),
    },
    geometry: { box, ...plainTextFrame(text), leaders: [] },
    subject: 'Caption',
  }
  return markupFromDraft(draft, { id: newPdfId(), author: host.author(), now })
}

const importImages = definePdfAsyncEditTool({
  name: 'import_images',
  title: 'Import images',
  description: `Places many images in one call and one undo step, through the same import as a drop (formats converted, phone photos upright): from folder (every image directly in a folder the user granted to agents on this device, desktop app), paths (absolute paths in granted folders), urls (fetched by the server) or files ([{ data: base64, fileName }]); at most ${AGENT_LIMITS.maxImportImages}. layout grid (default; columns, default ${IMPORT_IMAGES.columns}) fills the page from the top left inside 0.5 in margins, each image fitted to its cell at its aspect; column puts one per row at the page width; pages puts one image per new page (as Insert pages from images). pageId is the page to start on (default the page on screen); when it is full, newPages: true continues on new pages of the same size after it, else it stops and says how many were not placed. captions: "file-name" adds the file name under each image, grouped with it. sort: name (default) or date (the photo's EXIF date, else the file's time). gapPt: the gap between cells (default 18). Returns { file, markupId, pageId } per image placed and the refusals per file (unreadable, too big, not an image).`,
  input: z.strictObject({
    pageId: pageRef.optional(),
    newPages: z.boolean().optional(),
    folder: z.string().min(1).max(4096).optional(),
    paths: z.array(z.string().min(1).max(4096)).min(1).max(AGENT_LIMITS.maxImportImages).optional(),
    urls: z.array(z.string().min(1).max(4096)).min(1).max(AGENT_LIMITS.maxImportImages).optional(),
    files: z
      .array(
        z.strictObject({
          data: z.string().min(8).optional(),
          blob: blobRef.optional(),
          fileName: z.string().max(1000).optional(),
        }),
      )
      .min(1)
      .max(AGENT_LIMITS.maxImportImages)
      .optional(),
    layout: z.enum(IMPORT_IMAGE_LAYOUTS).optional(),
    columns: z.number().int().min(1).max(12).optional(),
    gapPt: z.number().min(0).max(144).optional(),
    captions: z.enum(['file-name', 'none']).optional(),
    sort: z.enum(['name', 'date']).optional(),
  }),
  async prepare(host, input, { dryRun }) {
    const services = servicesOf(host)
    if ('refusal' in services) return services.refusal
    const document = host.document()
    const given = (['folder', 'paths', 'urls', 'files'] as const).filter(
      (key) => input[key] !== undefined,
    )
    if (given.length !== 1) return 'Give one of folder, paths, urls or files.'
    if (input.urls) return NO_URLS_TEXT
    const layout: ImportLayout = input.layout ?? 'grid'
    const captions = input.captions === 'file-name'
    if (layout === 'pages' && captions)
      return 'Captions go with the grid and column layouts; pages puts one image per page.'
    const startId = resolvePage(document, input.pageId ?? host.activePageId() ?? '1')
    if (typeof startId !== 'string') return startId.refusal
    // The files, read in order (the shared ingest, `readImageSources`).
    const read = await readImageSources(services, input)
    if (typeof read === 'string') return read
    const { files, refused } = read
    if (input.sort === 'date') files.sort((a, b) => (a.date ?? '￿').localeCompare(b.date ?? '￿'))
    else if (input.folder === undefined)
      files.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    // Each imported as a drop is (stored only for a real run).
    const images: StoredAgentImage[] = []
    for (const file of files) {
      const stored = await storeAgentImage(services, file, !dryRun)
      if ('reason' in stored) refused.push(stored)
      else images.push(stored)
    }
    if (!images.length)
      return `No image could be imported: ${refused.map((r) => `${r.file}: ${r.reason}`).join(' ')}`
    const start = document.pages.find((page) => page.id === startId)!
    const label = pdfAgentStepLabel(
      images.length === 1 ? 'Import image' : `Import ${images.length} images`,
    )
    const now = new Date().toISOString()
    // One image per new page (PIM-3's images as pages).
    if (layout === 'pages') {
      if (dryRun)
        return agentOk({ changed: true, dryRun: true, wouldInsert: images.length, refused })
      const bytes = await createImagesPdf(
        images.map((stored) => stored.imported!),
        DEFAULT_IMAGE_PAGES_OPTIONS,
        'Images',
      )
      const index = document.pages.indexOf(start) + 1
      const outcome = await services.addPages({
        additions: images.map((_, sourceIndex) => ({ kind: 'copy', from: bytes, sourceIndex })),
        labels: images.map(() => null),
        index,
        label,
      })
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk(
        {
          changed: true,
          placed: images.map((stored, i) => ({ file: stored.file, pageId: outcome.pageIds[i] })),
          refused,
        },
        label,
      )
    }
    const placements = importLayout(
      images.map((stored) => stored.image.pixelHeight / stored.image.pixelWidth),
      start,
      {
        layout,
        columns: input.columns ?? (layout === 'grid' ? IMPORT_IMAGES.columns : 1),
        gapMm: input.gapPt !== undefined ? ptToMm(input.gapPt) : IMPORT_IMAGES.gapMm,
        captions,
      },
    )
    const sheets = Math.max(...placements.map((placement) => placement.sheet)) + 1
    const placeable = input.newPages
      ? placements.length
      : placements.filter((placement) => placement.sheet === 0).length
    const notPlaced = images.length - placeable
    /** The markups and groups on pages `pageIds` (index 0: the start page). */
    const placedOn = (pageIds: readonly string[]) => {
      const markups: PdfMarkup[] = []
      const pairs: string[][] = []
      const rows: { file: string; markupId: string; pageId: string }[] = []
      // The images that fit (the rest are reported as notPlaced, never cut silently).
      for (const [i, placement] of placements.entries()) {
        if (i >= placeable) break
        const stored = images[i]
        const pageId = pageIds[placement.sheet]
        const markup = markupFromDraft(
          imageDraft(
            { image: stored.image, style: defaultMarkupStyle('image') },
            pageId,
            placement.box,
          ),
          { id: newPdfId(), author: host.author(), now },
        )
        markups.push(markup)
        rows.push({ file: stored.file, markupId: markup.id, pageId })
        if (placement.caption) {
          const caption = captionMarkup(
            host,
            pageId,
            placement.caption,
            stored.image.fileName ?? stored.file,
            now,
          )
          markups.push(caption)
          pairs.push([markup.id, caption.id])
        }
      }
      const mutate: HistoryMutation<PdfDocument> = (candidate, base) => {
        addMarkupsMutation(markups)(candidate, base)
        for (const pair of pairs) groupMarkupsMutation(pair, { name: 'Photo' })(candidate, base)
      }
      return { mutate, rows, ids: markups.map((markup) => markup.id) }
    }
    const answer = (
      after: PdfDocument,
      rows: { file: string; markupId: string; pageId: string }[],
    ) => ({
      placed: rows,
      ...(notPlaced
        ? {
            notPlaced,
            note: `${notPlaced} image${notPlaced === 1 ? ' does' : 's do'} not fit on the page: call again with newPages: true to continue on new pages, or on another page.`,
          }
        : {}),
      refused,
      markups: markupSummaries(
        after,
        rows.map((row) => row.markupId),
      ),
    })
    if (!input.newPages || sheets === 1) {
      const { mutate, rows } = placedOn([startId])
      return {
        label: images.length === 1 ? 'Import image' : `Import ${images.length} images`,
        mutate,
        result: (after) => answer(after, rows),
      }
    }
    // New pages of the start page's size after it, the images on them, in one step.
    if (dryRun)
      return agentOk({
        changed: true,
        dryRun: true,
        wouldPlace: placeable,
        wouldInsertPages: sheets - 1,
        refused,
      })
    let rows: { file: string; markupId: string; pageId: string }[] = []
    const outcome = await services.addPages({
      additions: Array.from({ length: sheets - 1 }, () => ({
        kind: 'blank' as const,
        widthMm: start.widthMm,
        heightMm: start.heightMm,
      })),
      labels: Array.from({ length: sheets - 1 }, () => null),
      index: document.pages.indexOf(start) + 1,
      label,
      andThen: (pageIds) => {
        const made = placedOn([startId, ...pageIds])
        rows = made.rows
        return made.mutate
      },
    })
    if (!outcome.ok) return agentRefusal(outcome.reason)
    return agentOk(
      { changed: true, pageIds: outcome.pageIds, ...answer(host.document(), rows) },
      label,
    )
  },
})

// ── find_assets ────────────────────────────────────────────────────────────────────────────────

const findAssets = definePdfTool({
  name: 'find_assets',
  title: 'Find assets',
  description:
    'Which files this document already holds, by SHA-256 (64 lowercase hex digits, as place_image { assetId } takes): hash an image locally and place it by assetId instead of sending it again. A converted or turned image is stored as its PNG or JPEG, so its hash is that of the stored file, not of the original; the image markups list the stored ids (assetId) and file names.',
  effect: 'read',
  input: z.strictObject({
    sha256: z
      .array(z.string().regex(SHA256, 'A SHA-256 is 64 lowercase hex digits.'))
      .min(1)
      .max(500),
  }),
  async run(host, input) {
    const services = servicesOf(host)
    if ('refusal' in services) return agentRefusal(services.refusal)
    if (!services.assetBytes) return agentRefusal('The files of this document cannot be read here.')
    const present: string[] = []
    const missing: string[] = []
    for (const id of [...new Set(input.sha256)]) {
      if (await services.assetBytes(id)) present.push(id)
      else missing.push(id)
    }
    const document = host.document()
    const images = document.records.markups.flatMap((markup) =>
      markup.kind === 'image' && present.includes(markup.geometry.assetId)
        ? [
            {
              assetId: markup.geometry.assetId,
              markupId: markup.id,
              fileName: markup.geometry.fileName ?? null,
            },
          ]
        : [],
    )
    return agentOk({ present, missing, images })
  },
})

/** Place_image, import_images (async edits) and find_assets (a read). */
export const PDF_IMAGE_ASYNC_TOOLS = [placeImage, importImages] as unknown as PdfEditTool[]
export const PDF_IMAGE_READ_TOOLS = [findAssets]
