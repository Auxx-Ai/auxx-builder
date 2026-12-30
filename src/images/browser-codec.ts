/**
 * The browser's `PdfImageCodec`: decoding, scaling and encoding through the platform's
 * `ImportHost.encodeImage` (a worker where the browser can, the desktop's native path later), and
 * an SVG drawn by an `<img>` on a canvas (an SVG in an image runs no script and loads nothing from
 * outside).
 */
import type { ImportHost } from '../platform/platform'
import type { PdfImageCodec } from './import-image'

/** Loads `url` as an image element. */
const loaded = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('The SVG could not be drawn.'))
    image.src = url
  })

export function browserImageCodec(imports: Pick<ImportHost, 'encodeImage'>): PdfImageCodec {
  return {
    encodeImage: (image, encoding) => imports.encodeImage(image, encoding),
    async rasterizeSvg(svg, size) {
      const url = URL.createObjectURL(new Blob([svg.slice()], { type: 'image/svg+xml' }))
      try {
        const image = await loaded(url)
        const canvas = globalThis.document.createElement('canvas')
        canvas.width = size.widthPx
        canvas.height = size.heightPx
        const context = canvas.getContext('2d')
        if (!context) throw new Error('The SVG could not be drawn.')
        context.drawImage(image, 0, 0, size.widthPx, size.heightPx)
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/png'),
        )
        canvas.width = 0
        canvas.height = 0
        if (!blob) throw new Error('The SVG could not be drawn.')
        return new Uint8Array(await blob.arrayBuffer())
      } finally {
        URL.revokeObjectURL(url)
      }
    },
  }
}
