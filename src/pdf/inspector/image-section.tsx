/**
 * The Inspector's Image section for selected image markups: width and height on the page with a
 * ratio lock, the turn, what the picture is (pixels, resolution at its size with a warning when it
 * is low, file type and size, and the name of the file it was placed from), and the image commands
 * as icon buttons (Crop, Flip, Rotate 90°, Replace, Save image as and the three resets). Size and
 * turn are one undoable geometry edit over every unlocked selected image; the commands are the
 * app's (`onCommand`: some open a session, a picker or a download).
 */
import { useEffect, useState } from 'react'
import { PDF_IMAGE } from '../../config/pdf-policy'
import { Checkbox } from '../../ui/components/checkbox'
import { IconButton } from '../../ui/components/icon-button'
import { FieldPanelRow } from '../../ui/field-panel'
import { InspectorSection } from '../../ui/inspector-section'
import { LengthInput } from '../../ui/length-input'
import { PDF_IMAGE_ROWS } from '../app/image-meta'
import { imageCommandReason, type PdfImageCommand, type PdfImageMarkup } from '../commands/image'
import { setMarkupGeometriesMutation } from '../commands/markups'
import { imageEffectivePpi, imageKeptPixels } from '../markups/geometry/image'
import type { PdfDocument } from '../model/document'
import type { PdfImageGeometry } from '../model/stamp'
import { PdfNumberField, PdfOutputRow } from './fields'
import type { PdfFieldState } from './markup-fields'
import type { MeasurementContext } from '../../ui/measurement-field'
import type { PdfRunCommand } from './run-command'

/** What the app gives the section. */
export interface PdfImageSectionPort {
  /** Runs an image command on the selection. */
  onCommand(command: PdfImageCommand): void
  /** The stored file's size, bytes; null when the file is missing. */
  byteLength?(assetId: string): Promise<number | null>
}

/** One value over the images, or Mixed. */
function shared<V>(
  images: readonly PdfImageMarkup[],
  read: (g: PdfImageGeometry) => V,
): PdfFieldState<V> {
  const [first, ...rest] = images.map((image) => read(image.geometry))
  return rest.every((value) => value === first)
    ? { value: first, mixed: false }
    : { value: undefined, mixed: true }
}

const count = (value: number) => value.toLocaleString('en-US')

/** "200 × 100 px", and "of 400 × 200" for a cropped image. */
export function imagePixelsText(geometry: PdfImageGeometry): string {
  const kept = imageKeptPixels(geometry)
  const size = `${count(kept.width)} × ${count(kept.height)} px`
  return geometry.crop
    ? `${size} of ${count(geometry.pixelWidth)} × ${count(geometry.pixelHeight)}`
    : size
}

/** "PNG, 1.2 MB" (the size left out while it is not known). */
export function imageFileText(geometry: PdfImageGeometry, bytes: number | null | undefined) {
  const type = geometry.mediaType === 'image/png' ? 'PNG' : 'JPEG'
  if (bytes === null) return `${type}, file missing`
  if (bytes === undefined) return type
  const size =
    bytes >= 1_000_000
      ? `${(bytes / 1_000_000).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1000))} KB`
  return `${type}, ${size}`
}

/** Whether an image is drawn too coarse to print well (`PDF_IMAGE.lowPpi`). */
export const imageResolutionIsLow = (geometry: PdfImageGeometry): boolean =>
  imageEffectivePpi(geometry) < PDF_IMAGE.lowPpi

export function PdfImageSection({
  document,
  images,
  markupIds,
  run,
  context,
  port,
}: {
  document: PdfDocument
  images: readonly PdfImageMarkup[]
  /** The whole selection (the commands read it: Crop needs one image alone). */
  markupIds: readonly string[]
  run: PdfRunCommand
  context: MeasurementContext
  port?: PdfImageSectionPort
}) {
  const [lockRatio, setLockRatio] = useState(true)
  const single = images.length === 1 ? images[0] : null
  const assetId = single?.geometry.assetId ?? null
  const [bytes, setBytes] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    setBytes(undefined)
    if (assetId && port?.byteLength)
      void port.byteLength(assetId).then((length) => {
        if (live) setBytes(length)
      })
    return () => {
      live = false
    }
  }, [assetId, port?.byteLength])
  if (!images.length) return null
  const readOnly = images.every((image) => image.locked)
  const width = shared(images, (geometry) => geometry.box.widthMm)
  const height = shared(images, (geometry) => geometry.box.heightMm)
  const rotation = shared(images, (geometry) => geometry.box.rotationDeg)
  /** One edit over the unlocked images: each box changed by `change`. */
  const writeBoxes = (change: (box: PdfImageGeometry['box']) => Partial<PdfImageGeometry['box']>) =>
    run(
      setMarkupGeometriesMutation(
        images
          .filter((image) => !image.locked)
          .map((image) => ({
            id: image.id,
            geometry: {
              ...structuredClone(image.geometry),
              box: { ...image.geometry.box, ...change(image.geometry.box) },
            },
          })),
      ),
    )
  const low = single ? imageResolutionIsLow(single.geometry) : false
  return (
    <InspectorSection title="Image">
      <LengthInput
        context={context}
        label="Width"
        description="The image's width on the page."
        value={width.value}
        mixed={width.mixed}
        disabled={readOnly}
        apply={(widthMm) =>
          writeBoxes((box) => ({
            widthMm,
            ...(lockRatio ? { heightMm: (box.heightMm * widthMm) / box.widthMm } : {}),
          }))
        }
      />
      <LengthInput
        context={context}
        label="Height"
        description="The image's height on the page."
        value={height.value}
        mixed={height.mixed}
        disabled={readOnly}
        apply={(heightMm) =>
          writeBoxes((box) => ({
            heightMm,
            ...(lockRatio ? { widthMm: (box.widthMm * heightMm) / box.heightMm } : {}),
          }))
        }
      />
      <FieldPanelRow
        title="Lock ratio"
        description="Width and height change together. Reset ratio undoes a stretch."
      >
        <Checkbox
          aria-label="Lock ratio"
          checked={lockRatio}
          onCheckedChange={(checked) => setLockRatio(checked === true)}
        />
      </FieldPanelRow>
      <PdfNumberField
        label="Rotation"
        description="The image's turn about its center, counter-clockwise."
        state={rotation}
        unit="°"
        min={0}
        max={359.99}
        disabled={readOnly}
        onCommit={(rotationDeg) =>
          writeBoxes(() => ({ rotationDeg: ((rotationDeg % 360) + 360) % 360 }))
        }
      />
      {single && (
        <>
          {single.geometry.fileName && (
            <PdfOutputRow
              label="File name"
              value={single.geometry.fileName}
              description="The file the image was placed from."
            />
          )}
          <PdfOutputRow
            label="Pixels"
            value={imagePixelsText(single.geometry)}
            description="The pixels of the part shown."
          />
          <FieldPanelRow
            title="Resolution"
            description="Pixels per inch at the image's size on the page."
            error={
              low
                ? `Below ${PDF_IMAGE.lowPpi} ppi: the image may print coarse. Make it smaller or use a larger file.`
                : null
            }
          >
            <output aria-label="Resolution" className="truncate px-2 text-xs" data-low={low}>
              {Math.round(imageEffectivePpi(single.geometry)).toLocaleString('en-US')} ppi
            </output>
          </FieldPanelRow>
          <PdfOutputRow
            label="File"
            value={imageFileText(single.geometry, bytes)}
            description="The stored file. A converted or turned image is stored as PNG or JPEG."
          />
        </>
      )}
      {port && (
        <FieldPanelRow
          title="Edit"
          description="Crop, flip, turn, replace, save or reset the image."
        >
          <div className="flex flex-wrap items-center gap-0.5 px-1" role="group" aria-label="Image">
            {PDF_IMAGE_ROWS.map((row) => {
              const Icon = row.icon
              return (
                <IconButton
                  key={row.command}
                  size="icon-xs"
                  variant="ghost"
                  wrap
                  label={row.label}
                  {...(row.chord ? { shortcut: [row.chord.toUpperCase()] } : {})}
                  disabledReason={imageCommandReason(document, markupIds, row.command) ?? undefined}
                  data-image-command={row.command}
                  onClick={() => port.onCommand(row.command)}
                >
                  <Icon />
                </IconButton>
              )
            })}
          </div>
        </FieldPanelRow>
      )}
    </InspectorSection>
  )
}
