/**
 * The tiles a view of another page draws from (and the stitched neighbours of pdf-stitch-view.md):
 * the source page's low-resolution image at once, then its tiles at `level`, only those of `part`,
 * held while shown. What each layer does with them, and where it puts them, is its own
 * (`overlayStackAffine`).
 */
import { useEffect, useMemo } from 'react'
import type { BoardBox } from '../../board/model'
import { clipSlot, clipTileJobs } from '../board/clip-tiles'
import { findPdfPage } from '../model/page-versions'
import { previewJob, type TileJob } from '../view/tile-schedule'
import type { LiveOverlaySources } from './live-overlay-sources'

/** No layers turned off: the file's own visibility, as a board clip draws. */
const FILE_LAYERS: Readonly<Record<string, boolean>> = Object.freeze({})

/** `jobs[0]` is the low-resolution image, the rest the tiles of `part`. */
export function useSourceTiles(
  sources: LiveOverlaySources,
  documentId: string,
  pageId: string,
  /** The part of the source page in view, page mm; null: none. */
  part: BoardBox | null,
  /** The tile level (`overlayTileLevel`); null: the low-resolution image suffices. */
  level: number | null,
) {
  const pdf = sources.pdf(documentId)
  const ready = pdf && typeof pdf !== 'string' ? pdf : null
  const page = ready ? findPdfPage(ready.document, pageId) : null
  const content = page && ready ? ready.contentOf(page.id) : null
  const sourceSlot = useMemo(() => (page ? clipSlot(page) : null), [page])
  const jobs = useMemo<TileJob[]>(() => {
    if (!sourceSlot || !content || !part) return []
    const tiles = level === null ? [] : clipTileJobs(sourceSlot, content, part, part, level)
    return [previewJob(sourceSlot, content, FILE_LAYERS), ...tiles]
  }, [
    sourceSlot,
    content?.reader,
    content?.fileKey,
    content?.sourceIndex,
    part?.x,
    part?.y,
    part?.width,
    part?.height,
    level,
  ])
  const cache = ready?.cache ?? null
  const client = useMemo(() => cache?.client() ?? null, [cache])
  useEffect(() => () => client?.dispose(), [client])
  useEffect(() => {
    client?.hold(jobs)
  }, [client, jobs])
  return { sourceSlot, cache, jobs, document: ready?.document ?? null }
}
