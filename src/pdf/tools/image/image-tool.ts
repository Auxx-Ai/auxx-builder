/**
 * The Image tool: places an image markup (PNG or JPEG, already stored with `storeImageFile`) by a
 * click at its paper size (`imageInputSizeMm`, fitted to the page) or by a drag keeping its aspect
 * ratio (`../stamp/placement`). A run holds a queue of one or several images (the picker takes
 * several): each click or drag places the next, Skip leaves one out, Escape ends the run; the tool
 * ends once the last is placed.
 *
 * Chord: `MI` (the app opens a file picker, stores the files and then starts `pdfImageTool`).
 */
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import type { PdfMarkupBox, PdfMarkupStyle } from '../../model/markup'
import {
  applyStyleField,
  markupFromDraft,
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolPreview,
  styleStatusFields,
} from '../common'
import {
  beginPicturePlacement,
  type PicturePlacementState,
  previewBox,
  reducePicturePlacement,
} from '../stamp/placement'
import { imageInputSizeMm, type PdfImageInput } from './image-file'

export const PDF_IMAGE_CHORD = 'MI'

/** The bar switch that leaves the current image of a queue out. */
export const IMAGE_SKIP_FIELD = 'image.skip'

export interface ImageToolState extends PicturePlacementState {
  /** The image the next click places. */
  image: PdfImageInput
  /** Every image of the run, in order, and the place of `image` in it. */
  queue: readonly PdfImageInput[]
  index: number
  style: PdfMarkupStyle
}

/** The state with the queue's next image up, or null after the last. */
function nextInQueue(state: ImageToolState): ImageToolState | null {
  const image = state.queue[state.index + 1]
  if (!image) return null
  return {
    ...state,
    ...beginPicturePlacement(imageInputSizeMm(image)),
    hover: state.hover,
    image: { ...image },
    index: state.index + 1,
  }
}

/** The draft of an image markup of `image` in `box`. */
export function imageDraft(
  state: Pick<ImageToolState, 'image' | 'style'>,
  pageId: string,
  box: PdfMarkupBox,
): PdfMarkupDraft {
  return {
    kind: 'image',
    pageId,
    style: structuredClone(state.style),
    geometry: {
      box: { ...box, center: { ...box.center } },
      assetId: state.image.assetId,
      mediaType: state.image.mediaType,
      pixelWidth: state.image.pixelWidth,
      pixelHeight: state.image.pixelHeight,
      ...(state.image.fileName ? { fileName: state.image.fileName } : {}),
    },
  }
}

/** An Image tool run placing `images` one after another (one image, or a queue of several). */
export function pdfImageTool(
  images: PdfImageInput | readonly PdfImageInput[],
): PdfHostedTool<ImageToolState> {
  const queue = (Array.isArray(images) ? images : [images]) as readonly PdfImageInput[]
  const [image] = queue
  return withTraits(
    {
      id: 'pdf-image',
      kind: 'image',
      label: 'Image',
      begin: (context) => ({
        ...beginPicturePlacement(imageInputSizeMm(image)),
        image: { ...image },
        queue: queue.map((queued) => ({ ...queued })),
        index: 0,
        style: context.styles.read('image'),
      }),
      reduce: (state, event, context) => {
        if (event.type === 'typed' && event.input.field === IMAGE_SKIP_FIELD) {
          const next = nextInQueue(state)
          return next ? { state: next } : { state, done: true }
        }
        if (event.type === 'typed') {
          const style = applyStyleField(state.style, event.input.field, event.input.value)
          return { state: style ? { ...state, style } : state }
        }
        const step = reducePicturePlacement(
          state,
          event,
          context,
          (pageId, box) => imageDraft(state, pageId, box),
          { repeat: state.index + 1 < state.queue.length },
        )
        const next = step.commit ? nextInQueue(state) : null
        return { ...step, state: next ?? { ...state, ...step.state } }
      },
      preview: (state): PdfToolPreview | null => {
        const shown = previewBox(state)
        if (!shown) return null
        const draft = imageDraft(state, shown.pageId, shown.box)
        return {
          pageId: shown.pageId,
          drafts: [markupFromDraft(draft, { id: 'pdf-tool-draft', author: '', now: '' })],
          markers: [],
          guides: [],
          measurements: [],
        }
      },
      busy: (state) => !!state.anchor,
      statusRow: (state) => ({
        label: 'Image tool',
        className: 'pdf-tool-status pdf-image-tool-status',
        slot: 'after',
        title: 'Image',
        keys: PDF_IMAGE_CHORD,
        prompt:
          (state.queue.length > 1 ? `Image ${state.index + 1} of ${state.queue.length}. ` : '') +
          (state.anchor
            ? 'Release to place the image.'
            : 'Click to place the image, or drag its size.'),
        error: state.error || null,
        row: {
          fields: [
            ...styleStatusFields(state.style, { lines: false, stroke: false }),
            ...(state.queue.length > 1
              ? [
                  {
                    kind: 'switch' as const,
                    field: IMAGE_SKIP_FIELD,
                    label: 'Skip',
                    tooltip: 'Leave this image out and go to the next',
                    on: false,
                    focus: true as const,
                  },
                ]
              : []),
          ],
        },
        cancel: { label: 'Cancel image', command: { run: 'host-cancel' } },
      }),
    } satisfies Omit<PdfHostedTool<ImageToolState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}
