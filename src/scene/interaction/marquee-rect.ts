/** The selection box in canvas pixels. `crossing`: what it touches counts, not only what it holds. */
export interface MarqueeRect {
  left: number
  top: number
  right: number
  bottom: number
  crossing: boolean
}
