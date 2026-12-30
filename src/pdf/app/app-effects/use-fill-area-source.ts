/**
 * Fill area's source, moved from `pdf-app.tsx`: its pages read once per document and page and their
 * face maps from the `pdf.face-map` worker job; an arrival tells the running session to read again.
 * The Paint bucket reads the same pages and maps. One source for the app's life: it reads the
 * latest `load`, `hidden` and `ready` through refs set on every render, as the root did.
 */
import { useRef, useState } from 'react'
import type { FaceMapPageData } from '../../jobs/face-map'
import { createFillAreaSource } from '../../tools/fill'
import type {
  FillAreaSourceController,
  FillAreaSourceOptions,
} from '../../tools/fill/fill-area-source'

export interface FillAreaSourceInput {
  /** A page's data for the face map, or null when it cannot be read (the root's `fillLoad`). */
  load(documentId: string, pageId: string): Promise<FaceMapPageData | null>
  /** What the tab hides of its sheets is no edge (`hiddenDrawing.edgesHidden`). */
  hidden: NonNullable<FillAreaSourceOptions['hidden']>
  /** A page or a map arrived: tells the running Fill area or Paint bucket (the root's `fillReady`). */
  ready(): void
}

export function useFillAreaSource({
  load,
  hidden,
  ready,
}: FillAreaSourceInput): FillAreaSourceController {
  const fillReady = useRef<() => void>(() => {})
  fillReady.current = ready
  const fillLoad = useRef<(documentId: string, pageId: string) => Promise<FaceMapPageData | null>>(
    async () => null,
  )
  fillLoad.current = load
  const fillHidden = useRef(hidden)
  fillHidden.current = hidden
  const [fillSource] = useState(() =>
    createFillAreaSource({
      load: (documentId, pageId) => fillLoad.current(documentId, pageId),
      hidden: (pageId) => fillHidden.current(pageId),
      ready: () => fillReady.current(),
    }),
  )
  return fillSource
}
