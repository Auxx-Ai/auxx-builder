import type { PdfSourceViewport } from '../../integrations/pdf/viewports'

/** Retains completed file reads while notifying only the page or scale list that uses them. */
export function createScaleViewportCache() {
  const data = new Map<string, PdfSourceViewport[][]>()
  let current: string | null = null
  let wanted = false
  let read = new Set<string>()
  return {
    setCurrent(assetId: string | null, isWanted: boolean) {
      if (current !== assetId) read = new Set()
      current = assetId
      wanted = isWanted
    },
    get(assetId: string) {
      read.add(assetId)
      return data.get(assetId)
    },
    complete(assetId: string, value: PdfSourceViewport[][]) {
      data.set(assetId, value)
      return (wanted && current === assetId) || read.has(assetId)
    },
  }
}

/** Run passive work only once the camera has stopped; dispose cancels pending work. */
export function scheduleScaleViewportRead(
  read: () => void,
  subscribe: (listener: () => void) => () => void,
  restMs: number,
): () => void {
  let timer: ReturnType<typeof setTimeout>
  const wait = () => {
    clearTimeout(timer)
    timer = setTimeout(read, restMs)
  }
  wait()
  const unsubscribe = subscribe(wait)
  return () => {
    clearTimeout(timer)
    unsubscribe()
  }
}
