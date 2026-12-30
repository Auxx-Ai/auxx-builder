// The part of troika-three-text's `BatchedText` the per-face text batches use (the package has no
// types; the rest is declared in `src/scene/primitives/troika-three-text.d.ts`).
import 'troika-three-text'

declare module 'troika-three-text' {
  interface Text {
    /** 0 to 1. */
    fillOpacity: number
    /** `[minX, minY, maxX, maxY]` in the text's local frame; null: not clipped. */
    clipRect: [number, number, number, number] | null
  }

  /** Draws its `Text` members in one draw call with its own material (WebGL2). */
  export class BatchedText extends Text {
    addText(text: Text): void
    removeText(text: Text): void
  }
}
