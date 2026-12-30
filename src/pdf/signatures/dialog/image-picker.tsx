/**
 * Image: a photo or scan of a signature, chosen or dropped as a PNG or JPEG. The paper is made
 * transparent by the Threshold, and the result (cropped and scaled down by `cleanSignaturePixels`,
 * encoded by `signaturePng`) is the image mark. The preview shows that mark, the very picture that
 * is saved, on a gray surface, so paper the threshold left behind shows as white.
 *
 * The cleanup's threshold removes more at a lower value; the slider is turned (`sliderThreshold`),
 * so moving it right removes more.
 */
import { ImageUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { usePlatform } from '../../../platform/platform-context'
import { useFileDropTarget } from '../../../shell/ui/file-drop/targets'
import { Button } from '../../../ui/components/button'
import { Slider } from '../../../ui/components/slider'
import {
  cleanSignaturePixels,
  readSignatureImageFile,
  SIGNATURE_IMAGE_THRESHOLD_MAX,
  SIGNATURE_IMAGE_THRESHOLD_MIN,
  type SignaturePixels,
  signaturePng,
} from '../make/image'
import { SignatureMarkPreview } from '../mark-preview'
import type { PdfSignatureMark } from '../model'
import { sliderThreshold } from './model'

type ImageMark = Extract<PdfSignatureMark, { kind: 'image' }>

const IMAGE_ACCEPT = 'image/png,image/jpeg,.png,.jpg,.jpeg'
const NO_INK = 'Nothing is left of the picture at this threshold. Move the slider to the left.'
const NOT_READ = 'The picture could not be read.'

/** How long the slider rests before the picture is cleaned again, ms. */
const CLEAN_DELAY_MS = 60

const messageOf = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : NOT_READ

export function SignatureImagePicker({
  picture,
  threshold,
  mark,
  onPicture,
  onThreshold,
  onMark,
}: {
  /** The chosen picture as read; null until one is chosen (also for a saved mark opened again). */
  picture: SignaturePixels | null
  /** The cleanup's threshold (lower removes more). */
  threshold: number
  mark: ImageMark | null
  onPicture: (picture: SignaturePixels) => void
  onThreshold: (threshold: number) => void
  /** The cleaned picture as a mark, or null when the threshold leaves no ink. */
  onMark: (mark: ImageMark | null) => void
}) {
  const { files } = usePlatform()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // The newest callback, so the cleanup below runs for a new picture or threshold only.
  const report = useRef(onMark)
  report.current = onMark

  useEffect(() => {
    if (!picture) return
    let stopped = false
    const timer = setTimeout(() => {
      const cleaned = cleanSignaturePixels(picture, threshold)
      if (!cleaned) {
        setError(NO_INK)
        setBusy(false)
        report.current(null)
        return
      }
      signaturePng(cleaned).then(
        (png) => {
          if (stopped) return
          setError(null)
          setBusy(false)
          report.current({ kind: 'image', ...png })
        },
        (reason: unknown) => {
          if (stopped) return
          setError(messageOf(reason))
          setBusy(false)
        },
      )
    }, CLEAN_DELAY_MS)
    setBusy(true)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [picture, threshold])

  const read = async (file: Blob | undefined) => {
    if (!file) return
    setError(null)
    try {
      onPicture(await readSignatureImageFile(file))
    } catch (reason) {
      setError(messageOf(reason))
    }
  }
  const choose = async () => read((await files.pickFiles(IMAGE_ACCEPT))[0])
  // A picture dropped on the drop zone: the window's drop layer outlines it and hands the first
  // image over.
  const dropRef = useRef<HTMLDivElement | null>(null)
  useFileDropTarget(dropRef, {
    accepts: ['image'],
    label: 'Use this picture',
    onDrop: (dropped) => void read(dropped[0]),
  })

  const slider = sliderThreshold(threshold)
  const range = SIGNATURE_IMAGE_THRESHOLD_MAX - SIGNATURE_IMAGE_THRESHOLD_MIN
  return (
    <div className="flex flex-col gap-3">
      {/* A drop target only: Choose picture is the keyboard way. */}
      <div
        ref={dropRef}
        data-testid="signature-image-drop"
        className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed bg-neutral-200 p-3"
      >
        {mark ? (
          <SignatureMarkPreview mark={mark} color="#000000" className="min-h-0 w-full flex-1" />
        ) : (
          <p className="text-xs text-neutral-600">Drop a PNG or JPEG picture of the signature.</p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          data-testid="signature-image-choose"
          onClick={() => void choose()}
        >
          <ImageUp />
          {mark || picture ? 'Choose another picture…' : 'Choose picture…'}
        </Button>
        <label className="flex min-w-48 flex-1 items-center gap-2 text-xs text-primary-600">
          Threshold
          <Slider
            aria-label="Threshold"
            aria-valuetext={`${slider}%: higher removes more of the background`}
            fraction={(slider - SIGNATURE_IMAGE_THRESHOLD_MIN) / range}
            bubble={`${slider}%`}
            min={SIGNATURE_IMAGE_THRESHOLD_MIN}
            max={SIGNATURE_IMAGE_THRESHOLD_MAX}
            step={1}
            value={slider}
            disabled={!picture}
            onChange={(event) => onThreshold(sliderThreshold(Number(event.currentTarget.value)))}
          />
        </label>
      </div>
      <p className="muted">
        {picture
          ? 'Move Threshold to the right to remove more of the paper around the ink.'
          : mark
            ? 'Choose the picture again to change how much of the paper is removed.'
            : 'The paper around the ink is made transparent. An image keeps its own colors.'}
        {busy ? ' Cleaning the picture…' : ''}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  )
}
