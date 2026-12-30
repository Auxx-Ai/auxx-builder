/**
 * The pictures of stamps and images: a custom stamp, a snapshot and an image markup draw their file
 * (`model/stamp.ts`, an asset store id) as a textured quad over their box, in page mm inside the
 * page's markup group (`MarkupLayer`). Standard stamps, borders, halos and picking go through the
 * batch drawing (`geometry/stamp.ts`); this layer only adds the picture.
 *
 * - The files come from a `PdfMarkupPictureSource` given by the app through
 *   `PdfMarkupPicturesProvider` (the session's `assetBytes`); without one, or while a file loads,
 *   or when it is missing or unreadable, a light gray placeholder fills the box.
 * - A PNG or JPEG is decoded by the browser, made smaller when it holds more than
 *   `PDF_IMAGE.maxTexturePixels` (a large photo does not take GPU memory at full size); a PDF
 *   (custom stamps, snapshots) is drawn from its first page by pdf.js (`PICTURES.pdfPxPerMm`,
 *   capped at `PICTURES.maxPixels`).
 * - Textures are kept per source and asset id while the source lives (a document names few
 *   distinct files).
 * - A cropped or flipped image draws the kept part of its texture over its box: the quad's texture
 *   coordinates are `imageCornerUvs`.
 * - A snapshot with a color mode draws its processed picture (`processedPicture`, the same bytes
 *   the export embeds), or the Colors… dialog's preview.
 * - Each picture draws at its place in the page's draw order: the batch drawing writes it as a
 *   `picture` primitive, which gets a render order among the batches (`PageBatches.pictures`), so
 *   a later vector markup draws over an earlier picture and a later picture over earlier markups.
 */
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'
import { useThree } from '@react-three/fiber'
import {
  CanvasTexture,
  Float32BufferAttribute,
  LinearMipmapLinearFilter,
  PlaneGeometry,
  SRGBColorSpace,
  Texture,
} from 'three'
import { PDF_IMAGE } from '../../../config/pdf-policy'
import { processedPicture } from '../../color-processing/cache'
import { type PdfPictureColors, pictureColorsSignature } from '../../color-processing/colors'
import type { PdfMarkup } from '../../model/markup'
import { useSnapshotColorsPreview } from '../../snapshot-colors/preview'
import { imageCornerUvs } from '../geometry/image'
import { markupPicture, markupPictureColors } from './picture'

export { markupPicture }

/** Where pictures come from: the bytes and media type of an asset, or null when missing. */
export interface PdfMarkupPictureSource {
  bytes(assetId: string): Promise<Uint8Array | null>
  /** Told when a file may have arrived (a sheet's named files come behind it); the unsubscribe. */
  subscribe?(listener: () => void): () => void
}

export const PICTURES = Object.freeze({
  /** Pixels per paper mm a PDF stamp is drawn at (about 300 dpi). */
  pdfPxPerMm: 12,
  /** The largest picture drawn from a PDF, pixels. */
  maxPixels: 4096 * 4096,
  /** The placeholder's color and opacity. */
  placeholderColor: '#9ca3af',
  placeholderOpacity: 0.25,
})

const PicturesContext = createContext<PdfMarkupPictureSource | null>(null)

/** Gives the page layers inside it the files of stamps and images. */
export function PdfMarkupPicturesProvider(props: {
  source: PdfMarkupPictureSource | null
  children: ReactNode
}) {
  return <PicturesContext.Provider value={props.source}>{props.children}</PicturesContext.Provider>
}

/**
 * A PDF's first page drawn into a canvas (pdf.js, loaded on first use). No background by default:
 * what the PDF does not paint stays transparent, as its embedded form is on export, so a snapshot
 * or a PDF custom stamp shows what is under it. The PNG put on the system clipboard asks for white
 * (Q2): other programs show transparency badly.
 */
export async function pdfCanvas(
  bytes: Uint8Array,
  background: string | null = null,
): Promise<HTMLCanvasElement> {
  const { openPdf } = await import('../../../integrations/pdf')
  const reader = await openPdf(bytes.slice())
  try {
    const [page] = await reader.pages()
    if (!page) throw new Error('The stamp PDF has no page.')
    const area = page.widthMm * page.heightMm * PICTURES.pdfPxPerMm ** 2
    const pxPerMm =
      area > PICTURES.maxPixels
        ? PICTURES.pdfPxPerMm * Math.sqrt(PICTURES.maxPixels / area)
        : PICTURES.pdfPxPerMm
    return await reader.renderTile({ pageIndex: 0, pxPerMm, background })
  } finally {
    reader.close()
  }
}

// Pictures are drawn at about 300 dpi and shown smaller at most zooms: mipmaps keep thin lines.
/**
 * The size a decoded picture of `width` × `height` pixels is drawn at: made smaller, keeping its
 * shape, when it holds more than `maxPixels`; null when it fits.
 */
export function cappedTextureSize(
  width: number,
  height: number,
  maxPixels: number = PDF_IMAGE.maxTexturePixels,
): { width: number; height: number } | null {
  if (!(width > 0) || !(height > 0) || width * height <= maxPixels) return null
  const factor = Math.sqrt(maxPixels / (width * height))
  return {
    width: Math.max(1, Math.floor(width * factor)),
    height: Math.max(1, Math.floor(height * factor)),
  }
}

async function loadTexture(bytes: Uint8Array, mediaType: string): Promise<Texture> {
  if (mediaType === 'application/pdf') {
    // Unpainted pixels upload as clear black, so a dark line's filtered edge gets no light fringe.
    const texture = new CanvasTexture(await pdfCanvas(bytes))
    texture.colorSpace = SRGBColorSpace
    texture.minFilter = LinearMipmapLinearFilter
    return texture
  }
  let bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: mediaType }), {
    imageOrientation: 'flipY',
  })
  const capped = cappedTextureSize(bitmap.width, bitmap.height)
  if (capped) {
    const full = bitmap
    bitmap = await createImageBitmap(full, {
      resizeWidth: capped.width,
      resizeHeight: capped.height,
      resizeQuality: 'high',
    })
    full.close()
  }
  const texture = new Texture(bitmap)
  texture.flipY = false
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearMipmapLinearFilter
  texture.needsUpdate = true
  return texture
}

const textures = new WeakMap<PdfMarkupPictureSource, Map<string, Promise<Texture | null>>>()

/**
 * The texture of an asset from `source`, through `colors` when given, loaded once per source; null
 * when missing.
 */
export function pictureTexture(
  source: PdfMarkupPictureSource,
  assetId: string,
  mediaType: string,
  colors?: PdfPictureColors | null,
): Promise<Texture | null> {
  let bySource = textures.get(source)
  if (!bySource) {
    bySource = new Map()
    textures.set(source, bySource)
  }
  const key = colors ? `${assetId}|${pictureColorsSignature(colors)}` : assetId
  let texture = bySource.get(key)
  if (!texture) {
    texture = processedPicture({
      assetId,
      mediaType,
      colors,
      bytesOf: (id) => source.bytes(id),
    })
      .then((picture) => (picture ? loadTexture(picture.bytes, picture.mediaType) : null))
      .catch(() => null)
    bySource.set(key, texture)
    // A missing file may arrive later (an import, another tab): ask again next time.
    void texture.then((loaded) => {
      if (!loaded) bySource.delete(key)
    })
  }
  return texture
}

function MarkupPicture(props: {
  markup: PdfMarkup
  picture: { assetId: string; mediaType: string }
  source: PdfMarkupPictureSource | null
  renderOrder: number
}) {
  const { markup, picture, source } = props
  const invalidate = useThree((state) => state.invalidate)
  const [texture, setTexture] = useState<Texture | null>(null)
  // The Colors… dialog's preview, else the saved color mode.
  const preview = useSnapshotColorsPreview(markup.id)
  const colors = preview !== undefined ? preview : markupPictureColors(markup)
  const colorsKey = colors ? pictureColorsSignature(colors) : ''
  useEffect(() => {
    let live = true
    let off: (() => void) | undefined
    if (!source) {
      setTexture(null)
      return
    }
    // The texture shown stays until the next one is ready, so a preview does not flicker.
    const load = () =>
      void pictureTexture(source, picture.assetId, picture.mediaType, colors).then((loaded) => {
        if (!live) return
        setTexture(loaded)
        invalidate()
        // Missing: it may come down behind its sheet.
        if (loaded) off?.()
        else off ??= source.subscribe?.(load)
      })
    load()
    return () => {
      live = false
      off?.()
    }
  }, [source, picture.assetId, picture.mediaType, colorsKey, invalidate])
  const box = markup.kind === 'image' || markup.kind === 'stamp' ? markup.geometry.box : null
  // The unit quad showing the kept part of an image's texture, mirrored when it is flipped.
  const shown = markup.kind === 'image' ? markup.geometry : null
  const crop = shown?.crop
  const quad = useMemo(() => {
    const geometry = new PlaneGeometry(1, 1)
    if (crop || shown?.flipX || shown?.flipY) {
      const [lowerLeft, lowerRight, upperLeft, upperRight] = imageCornerUvs({
        ...(crop ? { crop } : {}),
        ...(shown?.flipX ? { flipX: true } : {}),
        ...(shown?.flipY ? { flipY: true } : {}),
      })
      // A plane's vertices run upper left, upper right, lower left, lower right.
      geometry.setAttribute(
        'uv',
        new Float32BufferAttribute([...upperLeft, ...upperRight, ...lowerLeft, ...lowerRight], 2),
      )
    }
    return geometry
  }, [crop?.x, crop?.y, crop?.width, crop?.height, shown?.flipX, shown?.flipY])
  useEffect(() => () => quad.dispose(), [quad])
  if (!box) return null
  return (
    <mesh
      position={[box.center.x, box.center.y, 0]}
      rotation={[0, 0, (box.rotationDeg * Math.PI) / 180]}
      scale={[box.widthMm, box.heightMm, 1]}
      renderOrder={props.renderOrder}
      name={`pdf-markup-picture:${markup.id}`}
      geometry={quad}
    >
      {/* Keyed: a material that gains a map after its first draw keeps its program without one. */}
      {texture ? (
        <meshBasicMaterial
          key="picture"
          map={texture}
          transparent
          opacity={markup.style.opacity}
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      ) : (
        <meshBasicMaterial
          key="placeholder"
          color={PICTURES.placeholderColor}
          transparent
          opacity={PICTURES.placeholderOpacity * markup.style.opacity}
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      )}
    </mesh>
  )
}

export interface MarkupPicturesProps {
  /** The page's markups to draw, in draw order (hidden layers already left out). */
  markups: readonly PdfMarkup[]
  /** Render order of each picture by markup id; a markup without one draws at `renderOrder`. */
  orders?: ReadonlyMap<string, number>
  /** The layer's first render order: added to `orders`, or used alone. */
  renderOrder: number
}

/** The pictures among `markups`; rendered inside the page's markup group (page mm). */
export function MarkupPictures(props: MarkupPicturesProps) {
  const source = useContext(PicturesContext)
  const pictures = useMemo(
    () =>
      props.markups.flatMap((markup) => {
        const picture = markupPicture(markup)
        return picture ? [{ markup, picture }] : []
      }),
    [props.markups],
  )
  if (!pictures.length) return null
  return (
    <>
      {pictures.map(({ markup, picture }) => (
        <MarkupPicture
          key={markup.id}
          markup={markup}
          picture={picture}
          source={source}
          renderOrder={props.renderOrder + (props.orders?.get(markup.id) ?? 0)}
        />
      ))}
    </>
  )
}
