/**
 * What a page view needs to know about a page's tone, other than its photos.
 */
import { EDIT_FOCUS_DARK_VEIL, EDIT_FOCUS_LIGHT_VEIL } from '../../config/editor-policy'
import type { PdfEffectiveAppearance } from './appearance'
import type { TilePhotoArrays } from './page-photos'
import { PAGE_TONE_UNIFORMS, type PageToneMode, pagePaperColor } from './tone'

/**
 * What a page shows while the pipette runs: Original, whatever its appearance, since the pipette
 * reads the pixels shown and must sample the source's. A uniform change, no reload. Whatever is
 * drawn over the pages can read the same state through this.
 */
export function pageToneWhileSampling(
  appearance: PdfEffectiveAppearance,
  pipetteRunning: boolean,
): PageToneMode {
  return pipetteRunning ? 'original' : appearance
}

/** The value of `pageToneMode` for a mode. */
export function pageToneModeValue(mode: PageToneMode): 0 | 1 | 2 {
  return mode === 'dim' ? 1 : mode === 'dark' ? 2 : 0
}

/** The uniforms of one tile material, all of fixed size (`withPageTone`), Original until set. */
export function createPageToneUniforms(arrays: TilePhotoArrays) {
  return {
    [PAGE_TONE_UNIFORMS.mode]: { value: 0 as number },
    [PAGE_TONE_UNIFORMS.white]: { value: new Float32Array([1, 1, 1]) },
    [PAGE_TONE_UNIFORMS.photoCount]: { value: 0 },
    [PAGE_TONE_UNIFORMS.photoS]: { value: arrays.s },
    [PAGE_TONE_UNIFORMS.photoT]: { value: arrays.t },
    [PAGE_TONE_UNIFORMS.photoClip]: { value: arrays.clip },
  }
}

/**
 * A sketch session's veil over a page: toward the paper, as it is on white paper in the light theme.
 * Original keeps what it always drew, following the app's theme.
 */
export function sketchVeilColor(mode: PageToneMode, appDark: boolean | undefined): string {
  if (mode !== 'original') return pagePaperColor(mode)
  return appDark ? EDIT_FOCUS_DARK_VEIL : EDIT_FOCUS_LIGHT_VEIL
}
