/**
 * The mode a PDF tool was last set to (the keys and buttons of its bar: Line, Rectangle, Fill
 * brush, a Snapshot's shape), so its next run starts there. One value per tool, so all conditions
 * of a kind share it. The app's memory is the view's modify store (`pdfToolModes`), with the modify
 * tools' remembered values: session state, gone on a reload.
 */
export interface PdfToolModeMemory {
  get(tool: string): string | null
  set(tool: string, mode: string): void
}

/** A memory of its own (tests). */
export function memoryToolModes(): PdfToolModeMemory {
  const held = new Map<string, string>()
  return {
    get: (tool) => held.get(tool) ?? null,
    set: (tool, mode) => {
      held.set(tool, mode)
    },
  }
}

/** The mode `tool` was last set to when it is one of `modes`, else null. */
export function rememberedToolMode<M extends string>(
  memory: PdfToolModeMemory | undefined,
  tool: string,
  modes: readonly M[],
): M | null {
  const mode = memory?.get(tool)
  return (modes as readonly (string | null | undefined)[]).includes(mode) ? (mode as M) : null
}
