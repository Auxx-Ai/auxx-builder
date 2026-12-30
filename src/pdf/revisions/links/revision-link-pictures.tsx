/**
 * The pictures of the Revision links dialog: a sheet's stored picture (`sheetPreviewStore`), the
 * thumbnail, the page at size and the two pages overlaid.
 */
import { FileWarning } from 'lucide-react'
import { createContext, type RefObject, useContext, useEffect, useRef, useState } from 'react'
import { normalizeRotation } from '../../../integrations/pdf'
import { sheetFileOfPage } from '../../../persistence/sheet-file-ref'
import { sheetPreviewStore } from '../../../persistence/sheet-preview-store'
import { cn } from '../../../ui/lib/utils'
import { tonePreviewRows } from '../../appearance/preview-tone'
import {
  forgetTonedPreview,
  TonedPreviewImage,
  usePreviewAppearance,
  usePreviewPaper,
} from '../../appearance/use-preview-tone'
import type { PdfSimilarityTransform } from '../../model/page-alignment'
import { overlayDefaultColor } from '../../overlay/overlay-model'
import { drawnSheetPreview } from '../../view/sheet-previews'
import type { SheetStore } from '../../store/types'
import { type OverlayPage, overlayImageAffine } from './dialog-model'
import type { RevisionLinkSide } from './rows'

/** Whether `box` is on screen now, and whether it ever was (pictures load once seen). */
export function useInView(box: RefObject<HTMLElement | null>) {
  const [inView, setInView] = useState(false)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const element = box.current
    if (!element) return
    const View = element.ownerDocument.defaultView?.IntersectionObserver
    if (!View) {
      setInView(true)
      setSeen(true)
      return
    }
    const observer = new View(
      (entries) => {
        const showing = entries.some((entry) => entry.isIntersecting)
        setInView(showing)
        if (showing) setSeen(true)
      },
      { rootMargin: '200px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [box])
  return { inView, seen }
}

export interface SheetPicture {
  url: string
  page: OverlayPage | null
}

const PICTURES_KEPT = 400
const pictures = new Map<string, Promise<SheetPicture | null>>()
/** Those of `pictures` already read, so a pair scrolled back into view does not flash. */
const readPictures = new Map<string, SheetPicture>()

const pictureKey = (file: { sha256: string; sourceIndex: number }) =>
  `${file.sha256}|${file.sourceIndex}`

/** A picture read before, at once; undefined: not yet. */
function readPictureOf(side: Pick<RevisionLinkSide, 'documentId' | 'pageId'>) {
  const file = sheetFileOfPage(side.documentId, side.pageId)
  return file ? readPictures.get(pictureKey(file)) : undefined
}

/**
 * A sheet file's bytes, for a sheet with no stored picture (PW20: a device that never ran intake).
 * Null where no one supplies it: a sheet with no picture then shows that it has none.
 */
export const RevisionLinkSheetFile = createContext<
  ((sha256: string) => Promise<Blob | null>) | null
>(null)

/**
 * A sheet file page's stored picture (`sheetPreviewStore`), or one drawn from the file on a miss
 * (`drawnSheetPreview`), kept as an object URL.
 */
function pictureOf(
  side: Pick<RevisionLinkSide, 'documentId' | 'pageId'>,
  sheetFile: ((sha256: string) => Promise<Blob | null>) | null,
) {
  const file = sheetFileOfPage(side.documentId, side.pageId)
  if (!file) return Promise.resolve(null)
  const key = pictureKey(file)
  const known = pictures.get(key)
  if (known) return known
  const read = sheetPreviewStore()
    .get(file.sha256, file.sourceIndex)
    .then(
      (preview) =>
        preview ??
        (sheetFile
          ? drawnSheetPreview(file.sha256, file.sourceIndex, () => sheetFile(file.sha256))
          : null),
    )
    .then((preview): SheetPicture | null => {
      // A miss is asked again next time: intake may still be drawing it.
      if (!preview) {
        pictures.delete(key)
        return null
      }
      const picture: SheetPicture = {
        url: URL.createObjectURL(preview.blob),
        page: preview.page
          ? { ...preview.page, rotation: normalizeRotation(preview.page.rotation) }
          : null,
      }
      if (pictures.get(key) === read) readPictures.set(key, picture)
      return picture
    })
  pictures.set(key, read)
  while (pictures.size > PICTURES_KEPT) {
    const [oldest, picture] = pictures.entries().next().value as [
      string,
      Promise<SheetPicture | null>,
    ]
    pictures.delete(oldest)
    readPictures.delete(oldest)
    void picture.then((each) => {
      if (!each) return
      forgetTonedPreview(each.url)
      URL.revokeObjectURL(each.url)
    })
  }
  return read
}

export function usePicture(
  side: Pick<RevisionLinkSide, 'documentId' | 'pageId'> | null,
  wanted = true,
) {
  const [picture, setPicture] = useState<{ pageId: string; picture: SheetPicture | null } | null>(
    null,
  )
  const pageId = side?.pageId ?? null
  const documentId = side?.documentId ?? null
  const known = pageId && documentId ? readPictureOf({ documentId, pageId }) : undefined
  const sheetFile = useContext(RevisionLinkSheetFile)
  useEffect(() => {
    if (!pageId || !documentId || !wanted) return
    let current = true
    void pictureOf({ documentId, pageId }, sheetFile).then((read) => {
      if (current) setPicture({ pageId, picture: read })
    })
    return () => {
      current = false
    }
  }, [documentId, pageId, wanted, sheetFile])
  if (known) return { read: true, picture: known }
  return picture && picture.pageId === pageId ? { read: true, picture: picture.picture } : null
}

/** A sheet's thumbnail; a gap is an empty dashed slot, never another sheet (the plan's Gaps). */
export function Thumbnail({
  side,
  className = 'h-8 w-12',
}: {
  side: Pick<RevisionLinkSide, 'documentId' | 'pageId' | 'number'> | null
  className?: string
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const { seen } = useInView(box)
  const shown = usePicture(side, seen)
  const paper = usePreviewPaper()
  if (!side)
    return (
      <div
        className={cn('shrink-0 rounded-sm border border-dashed border-border', className)}
        data-revision-link-gap
      />
    )
  return (
    <div
      ref={box}
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-sm border border-border bg-white',
        className,
      )}
      style={paper}
    >
      {shown?.picture ? (
        <TonedPreviewImage
          src={shown.picture.url}
          alt={side.number}
          className="max-h-full max-w-full object-contain"
          draggable={false}
        />
      ) : shown?.read ? (
        <FileWarning className="size-3.5 text-neutral-500" />
      ) : null}
    </div>
  )
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('The picture could not be read.'))
    image.src = url
  })
}

/** The newer picture tinted, and the older on it through the placement, in the overlay's colors. */
export function OverlayCanvas({
  older,
  newer,
  olderPage,
  newerPage,
  transform,
  opacity,
}: {
  older: string
  newer: string
  olderPage: OverlayPage
  newerPage: OverlayPage
  transform: PdfSimilarityTransform
  opacity: number
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const look = usePreviewAppearance()
  useEffect(() => {
    let current = true
    void Promise.all([loadImage(older), loadImage(newer)]).then(([olderImage, newerImage]) => {
      const element = canvas.current
      const ctx = element?.getContext('2d')
      if (!current || !element || !ctx) return
      const { naturalWidth: width, naturalHeight: height } = newerImage
      element.width = width
      element.height = height
      const layer = element.ownerDocument.createElement('canvas')
      layer.width = width
      layer.height = height
      const layerCtx = layer.getContext('2d')!
      /** The picture drawn on white, its black ink in `color`, white staying white. */
      const tinted = (draw: () => void, color: string) => {
        layerCtx.setTransform(1, 0, 0, 1, 0, 0)
        layerCtx.globalCompositeOperation = 'source-over'
        layerCtx.fillStyle = '#ffffff'
        layerCtx.fillRect(0, 0, width, height)
        draw()
        layerCtx.setTransform(1, 0, 0, 1, 0, 0)
        layerCtx.globalCompositeOperation = 'lighten'
        layerCtx.fillStyle = color
        layerCtx.fillRect(0, 0, width, height)
      }
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
      ctx.globalCompositeOperation = 'multiply'
      tinted(() => layerCtx.drawImage(newerImage, 0, 0), overlayDefaultColor(0))
      ctx.drawImage(layer, 0, 0)
      const affine = overlayImageAffine(
        olderPage,
        olderImage.naturalWidth,
        newerPage,
        width,
        transform,
      )
      tinted(() => {
        layerCtx.setTransform(...affine)
        layerCtx.drawImage(olderImage, 0, 0)
      }, overlayDefaultColor(1))
      ctx.globalAlpha = opacity
      ctx.drawImage(layer, 0, 0)
      // The finished picture, as a page's pixels: its paper and two inks take the look's rules.
      if (look !== 'original') {
        ctx.globalCompositeOperation = 'source-over'
        ctx.globalAlpha = 1
        const pixels = ctx.getImageData(0, 0, width, height)
        tonePreviewRows(pixels.data, width, 0, height, look)
        ctx.putImageData(pixels, 0, 0)
      }
    })
    return () => {
      current = false
    }
  }, [older, newer, olderPage, newerPage, transform, opacity, look])
  return (
    <canvas
      ref={canvas}
      className="max-h-full max-w-full object-contain"
      data-revision-link-overlay
    />
  )
}

/** A page at the size it is given, under a line naming its issue, number and title. */
export function LargePage({
  side,
  picture,
  label,
}: {
  side: Pick<RevisionLinkSide, 'number' | 'title'> | null
  picture: SheetPicture | null | undefined
  label: string
}) {
  const paper = usePreviewPaper()
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-0.5">
      <div className="flex min-w-0 shrink-0 items-baseline gap-1.5 text-xs">
        <span className="font-medium">{label}</span>
        {side && (
          <span className="min-w-0 truncate text-muted-foreground">
            {side.number}
            {side.title ? ` · ${side.title}` : ''}
          </span>
        )}
      </div>
      <div
        className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-sm border border-border bg-white"
        style={paper}
      >
        {picture ? (
          <TonedPreviewImage
            src={picture.url}
            alt={side?.number ?? ''}
            className="max-h-full max-w-full object-contain"
            draggable={false}
          />
        ) : (
          <span className="text-xs text-neutral-500">
            {side ? 'No picture of this sheet yet' : `Not in ${label}`}
          </span>
        )}
      </div>
    </div>
  )
}

export function pageOfPicture(
  picture: SheetPicture | null | undefined,
  side: RevisionLinkSide | null,
  store: Pick<SheetStore, 'indexDocumentOf'>,
): OverlayPage | null {
  if (picture?.page) return picture.page
  if (!side) return null
  const page = store.indexDocumentOf(side)?.pages.find((each) => each.id === side.pageId)
  return page
    ? { widthMm: page.widthMm, heightMm: page.heightMm, rotation: normalizeRotation(page.rotation) }
    : null
}
