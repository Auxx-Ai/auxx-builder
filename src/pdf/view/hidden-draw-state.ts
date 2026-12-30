/**
 * Which pages could not hide their drawing items (the count guard): the last drawing of a page with
 * a hidden mask found a list that did not match the mask's linework, and drew the page whole
 * (`drawWithHidden`). A fact of the drawing, by file and page in it, for the notice on the page:
 * `page-textures.ts` writes it, the app reads it. A later drawing that matches clears it, as does
 * the page's mask going away (`clearHiddenDrawn`).
 */
const unhidden = new Set<string>()
const listeners = new Set<() => void>()

const keyOf = (fileKey: string, sourceIndex: number) => `${fileKey}:${sourceIndex}`

const told = () => {
  for (const listener of [...listeners]) listener()
}

/** Notes how a drawing of the page with a mask went: `applied` false shows the notice. */
export function noteHiddenDrawn(fileKey: string, sourceIndex: number, applied: boolean): void {
  const key = keyOf(fileKey, sourceIndex)
  if (applied !== unhidden.has(key)) return
  if (applied) unhidden.delete(key)
  else unhidden.add(key)
  told()
}

/** Forgets the page: its mask is gone. */
export function clearHiddenDrawn(fileKey: string, sourceIndex: number): void {
  if (unhidden.delete(keyOf(fileKey, sourceIndex))) told()
}

/** Whether the page's last drawing with a mask showed the whole page. */
export function hiddenDrawnWhole(fileKey: string, sourceIndex: number): boolean {
  return unhidden.has(keyOf(fileKey, sourceIndex))
}

/** Calls `listener` when a page's state changes. */
export function subscribeHiddenDrawn(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
