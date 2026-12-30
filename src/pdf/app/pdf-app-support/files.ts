/** File and picture helpers of the PDF app (moved out of `pdf-app.tsx`). */

/**
 * A photo taken now: a file input with `capture`, which a phone or tablet answers with its camera
 * (the platform's picker has no such option). Empty when cancelled.
 */
export const photoFromCamera = (): Promise<File[]> =>
  new Promise((resolve) => {
    const input = Object.assign(globalThis.document.createElement('input'), {
      type: 'file',
      accept: 'image/*',
    })
    input.setAttribute('capture', 'environment')
    input.addEventListener('change', () => resolve([...(input.files ?? [])]), {
      once: true,
    })
    input.addEventListener('cancel', () => resolve([]), { once: true })
    input.click()
  })

/** The pixel size of a stored picture the browser decodes (a stamp's file has none saved). */
export const imageBitmapSize = async (bytes: Uint8Array, mediaType: string) => {
  const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: mediaType }))
  const size = { pixelWidth: bitmap.width, pixelHeight: bitmap.height }
  bitmap.close()
  return size
}

/** A file the PDF app opens: a PDF or an `.auxx` PDF document. */
export const isOpenableFile = (file: File) =>
  /\.(pdf|auxx)$/i.test(file.name) || file.type === 'application/pdf'

/** A canvas drawn out as a PNG (null: the browser could not). */
export const canvasPng = (canvas: Pick<HTMLCanvasElement, 'toBlob'>) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
