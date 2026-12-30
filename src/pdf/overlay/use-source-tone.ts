/**
 * The tone of a page drawn from its source's tiles into another page (the live overlay's sources, a
 * stitched plan's neighbours): the same photo store and uniforms as the page view's tiles
 * (`usePagePhotos`, `withPageTone`), so no tile is drawn again and nothing is uploaded when the
 * look changes. The store reads a page once per reader, only while not in Original.
 */
import { useMemo, useReducer, useState } from 'react'
import type { Texture } from 'three'
import { layerVisibilityKey } from '../../integrations/pdf/layers'
import {
  createTilePhotoArrays,
  type PagePhoto,
  tileFrame,
  writeTilePhotos,
} from '../appearance/page-photos'
import { createPageToneUniforms, pageToneModeValue } from '../appearance/page-tone-state'
import { PAGE_TONE_UNIFORMS, type PageToneMode, type Rgb } from '../appearance/tone'
import {
  type PagePhotoRequest,
  type PageTone,
  type PreviewImage,
  usePagePhotos,
} from '../appearance/use-page-photos'
import type { PageSlot } from '../view/page-layout'
import type { TileJob } from '../view/tile-schedule'

/**
 * What the source page shows in `mode`; `preview` is its low-resolution job, `previewTexture` that
 * job's image once drawn. `onChange` draws again when an answer comes or a hold ends, never for a
 * camera move.
 */
export function useSourcePageTone(
  mode: PageToneMode,
  preview: TileJob | null,
  previewTexture: Texture | null,
  onChange: () => void,
): PageTone {
  const requests: PagePhotoRequest[] = []
  if (mode !== 'original' && preview) {
    const image = previewTexture?.image as PreviewImage | undefined
    requests.push({
      pageId: preview.pageId,
      mode,
      reader: preview.reader,
      sourceIndex: preview.sourceIndex,
      layerKey: layerVisibilityKey(preview.layerVisibility),
      preview: image ? { image, rotation: preview.rotation } : null,
    })
  }
  const [, photosChanged] = useReducer((n: number) => n + 1, 0)
  return usePagePhotos(requests, () => {
    photosChanged()
    onChange()
  })(preview?.pageId ?? '')
}

const NO_WHITE: Rgb = [1, 1, 1]

/** One tile's `withPageTone` uniforms, of fixed size and written in place: a change compiles nothing. */
export function useTileToneUniforms(input: {
  mode: PageToneMode
  photos: readonly PagePhoto[]
  white: Rgb | undefined
  job: TileJob
  slot: PageSlot
}) {
  const { mode, photos, job, slot } = input
  const [tone] = useState(() => {
    const arrays = createTilePhotoArrays()
    return { arrays, uniforms: createPageToneUniforms(arrays) }
  })
  const { uniforms } = tone
  uniforms[PAGE_TONE_UNIFORMS.mode].value = pageToneModeValue(mode)
  uniforms[PAGE_TONE_UNIFORMS.white].value.set(input.white ?? NO_WHITE)
  const { rect, rotation } = job
  useMemo(() => {
    uniforms[PAGE_TONE_UNIFORMS.photoCount].value = writeTilePhotos(
      tone.arrays,
      photos,
      tileFrame(rect, slot),
      rotation,
    )
  }, [tone, photos, rotation, rect, slot])
  return uniforms
}
