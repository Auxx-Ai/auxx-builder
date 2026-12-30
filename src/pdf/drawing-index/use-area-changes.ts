/**
 * The level stack's changes inside its area: a thin hook over `./area-changes.ts` for LG-6's stack.
 * It takes the stack's clips (`AreaLevelClip`, one per level and discipline) and gives:
 *
 * - **the timeline** per discipline, read from the drawing index at once (`areaLevelReading`, the
 *   walls only where `linework` gives a page's painted paths);
 * - **the clouds** of the visual diff, on request (`runVisual`): each pair of adjacent levels
 *   diffed by Compare's job (`comparePdfPages`, off the main thread) with each page whited out past
 *   its region, the changed regions as clouds on both levels' cells (`cloudsOf(clip)`, page mm).
 *   A change of the clips cancels a run.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { SetFinding } from '../../persistence/set-findings'
import { comparePdfPages } from '../jobs'
import {
  type AreaCloud,
  type AreaGrid,
  type AreaLevelClip,
  type AreaLevelReading,
  type AreaShape,
  type AreaTimeline,
  areaClipKey,
  areaClouds,
  areaDiffPairs,
  areaLevelPairs,
  areaTimeline,
} from './area-changes'
import { areaLevelReading } from './area-readings'
import { drawingElements } from './elements'
import type { DocumentIndex } from './index-view'
import type { PageFileOf } from './page-file'

export interface AreaChangesInput {
  /** The area (grid mm); null: nothing to read. */
  area: AreaShape | null
  /** LG-6's clips of the area. */
  clips: readonly AreaLevelClip[]
  indexes: readonly DocumentIndex[]
  findings: readonly SetFinding[]
  /** The project grid, to name places ("wall on D"); null: places in metres. */
  grid: AreaGrid | null
  /** A level name's order (the level list's), for the column schedule's level ranges. */
  levelOrder?: (name: string) => number | null
  /** A clip's page linework with painted paths, when loaded: walls are read only with it. */
  linework?: (clip: AreaLevelClip) => PageLinework | null
  /**
   * The file a page is drawn from and its index there (`pageFileOf`: a sheet file's page from the
   * sheet storage): the visual diff needs the bytes.
   */
  pageFile?: PageFileOf | null
}

export type AreaVisualStatus = 'idle' | 'running' | 'done' | 'failed'

export interface AreaChanges {
  timelines: AreaTimeline[]
  readings: AreaLevelReading[]
  clouds: AreaCloud[]
  /** The clouds on one clip's cell (`areaClipKey(clip)`). */
  cloudsOf(clip: AreaLevelClip): AreaCloud[]
  visual: AreaVisualStatus
  /** Why the visual diff failed, or what it skipped. */
  visualNote: string | null
  runVisual(): void
  cancelVisual(): void
}

export function useAreaChanges(input: AreaChangesInput): AreaChanges {
  const { area, clips, indexes, findings, grid, levelOrder, linework } = input
  const readings = useMemo(() => {
    if (!area) return []
    const elements = drawingElements(indexes, findings)
    const byId = new Map(indexes.map((index) => [index.documentId, index]))
    return clips.map((clip) =>
      areaLevelReading(clip, byId.get(clip.view.documentId), {
        elements,
        ...(levelOrder && { levelOrder }),
        linework: linework?.(clip) ?? null,
      }),
    )
  }, [area, clips, indexes, findings, levelOrder, linework])
  const timelines = useMemo(
    () => (area ? areaTimeline(area, readings, grid) : []),
    [area, readings, grid],
  )

  const [clouds, setClouds] = useState<AreaCloud[]>([])
  const [visual, setVisual] = useState<AreaVisualStatus>('idle')
  const [visualNote, setVisualNote] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const cancelVisual = useCallback(() => {
    abort.current?.abort()
    abort.current = null
  }, [])
  // New clips: the clouds were of the old ones.
  useEffect(() => {
    void clips
    cancelVisual()
    setClouds([])
    setVisual('idle')
    setVisualNote(null)
  }, [clips, cancelVisual])
  useEffect(() => cancelVisual, [cancelVisual])

  const { pageFile } = input
  const runVisual = useCallback(() => {
    if (!pageFile) {
      setVisual('failed')
      setVisualNote('The pages cannot be drawn here.')
      return
    }
    cancelVisual()
    const controller = new AbortController()
    abort.current = controller
    setVisual('running')
    setVisualNote(null)
    const pairs = areaDiffPairs(areaLevelPairs(clips))
    void (async () => {
      const out: AreaCloud[] = []
      let skipped = 0
      for (const pair of pairs) {
        // Each page through its content: two revisions of a sheet are two sheet files.
        const older = await pageFile(pair.older.documentId, pair.older.pageId)
        const newer = await pageFile(pair.newer.documentId, pair.newer.pageId)
        const sameFile = !!older && !!newer && older.fileKey === newer.fileKey
        const olderBytes = older ? await older.bytes() : null
        const newerBytes = newer && !sameFile ? await newer.bytes() : null
        if (!older || !newer || !olderBytes || (!sameFile && !newerBytes)) {
          skipped++
          continue
        }
        const olderIndex = older.sourceIndex
        const newerIndex = newer.sourceIndex
        const result = await comparePdfPages(
          olderBytes,
          newerBytes,
          [
            {
              olderPageIndex: olderIndex,
              newerPageIndex: newerIndex,
              transform: pair.transform,
              olderClipMm: pair.olderClipMm,
              newerClipMm: pair.newerClipMm,
            },
          ],
          { signal: controller.signal },
        )
        out.push(...areaClouds(pair.pair, result.pairs[0]?.regions ?? []))
      }
      return { out, skipped }
    })().then(
      ({ out, skipped }) => {
        if (controller.signal.aborted) return
        setClouds(out)
        setVisual('done')
        setVisualNote(skipped ? `${skipped} level pair(s) not drawn: a file is missing.` : null)
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        setVisual('failed')
        setVisualNote(error instanceof Error ? error.message : 'The pages could not be compared.')
      },
    )
  }, [clips, pageFile, cancelVisual])

  const byClip = useMemo(() => {
    const map = new Map<string, AreaCloud[]>()
    for (const cloud of clouds) {
      const list = map.get(cloud.clip)
      if (list) list.push(cloud)
      else map.set(cloud.clip, [cloud])
    }
    return map
  }, [clouds])
  const cloudsOf = useCallback(
    (clip: AreaLevelClip) => byClip.get(areaClipKey(clip)) ?? [],
    [byClip],
  )

  return { timelines, readings, clouds, cloudsOf, visual, visualNote, runVisual, cancelVisual }
}
