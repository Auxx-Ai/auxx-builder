/**
 * Whether the enclosing scene renders off screen (a sheet viewport texture or a PDF raster,
 * `REN-S`). Set by the off-screen view portal around the view's contents; the central guards read
 * it: `useDomOverlay` mounts nothing and `useSceneExport` never renders to the canvas. Pick
 * providers are kept out by the portal's own canvas (`markOffscreenCanvas` in the pick registry).
 */
import { createContext, useContext } from 'react'
import { CSS_PX_PER_PAPER_MM } from '../../units/paper'

export const OffscreenContext = createContext(false)

/** True inside an off-screen view. */
export function useOffscreen(): boolean {
  return useContext(OffscreenContext)
}

/**
 * Pixel widths on paper: texture pixels per CSS pixel at 96 dpi on paper (`paperLineScale`: texture
 * px per paper mm ÷ `CSS_PX_PER_PAPER_MM`). Pixel-width lines multiply by it off screen, so a pen prints at its paper width
 * (the PDF's convention: one CSS pixel is 1/96 in) instead of a hairline of texture pixels. 1 on
 * screen.
 */
export const PaperLineScaleContext = createContext(1)

/**
 * The paper line scale of an off-screen view `widthPx` texture pixels wide that covers
 * `paperWidthMm` of paper: texture px per paper mm over CSS px per paper mm at 96 dpi, so pens keep
 * their paper width; 1 without paper width.
 */
export function paperLineScale(widthPx: number, paperWidthMm: number): number {
  return paperWidthMm > 0 ? widthPx / paperWidthMm / CSS_PX_PER_PAPER_MM : 1
}

export function usePaperLineScale(): number {
  return useContext(PaperLineScaleContext)
}
