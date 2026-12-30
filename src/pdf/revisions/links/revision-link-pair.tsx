/**
 * One pair's drawings in the Revision links dialog's scroll: the older and the newer page side by
 * side, or overlaid in the overlay's tints. Pictures load once the pair has been seen, and an
 * overlay is only drawn while the pair is on screen.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectDocument } from '../../../persistence/project-document'
import { displayedCornersAlignment } from '../../compare/alignment'
import type { PdfSimilarityTransform } from '../../model/page-alignment'
import { overlayDefaultColor } from '../../overlay/overlay-model'
import { revisionTransformBetween } from '../../store/sheet-revisions'
import type { SheetStore } from '../../store/types'
import { type RevisionPageGeometry, titleBlockCandidate } from '../align'
import { isRegisterPair } from './dialog-model'
import { usePreviewPaper } from '../../appearance/use-preview-tone'
import {
  LargePage,
  OverlayCanvas,
  pageOfPicture,
  usePicture,
  useInView,
} from './revision-link-pictures'
import type { RevisionLinkRow } from './rows'

export function RevisionLinkPairPages({
  row,
  project,
  store,
  olderName,
  newerName,
  overlay,
  opacity,
  geometryOfRow,
}: {
  row: RevisionLinkRow
  project: ProjectDocument
  store: Pick<SheetStore, 'indexDocumentOf'>
  olderName: string
  newerName: string
  overlay: boolean
  opacity: number
  geometryOfRow(row: RevisionLinkRow): Promise<{
    older: RevisionPageGeometry
    newer: RevisionPageGeometry
  } | null>
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const { inView, seen } = useInView(box)
  const paper = usePreviewPaper()
  const older = usePicture(row.older, seen)
  const newer = usePicture(row.newer, seen)
  const stored = useMemo(() => {
    if (!isRegisterPair(row)) return null
    const sheet = project.sheets?.find((each) => each.id === row.newer.sheetId)
    return sheet ? revisionTransformBetween(sheet, row.older.pageId, row.newer.pageId) : null
  }, [row, project])
  const olderPage = pageOfPicture(older?.picture, row.older, store)
  const newerPage = pageOfPicture(newer?.picture, row.newer, store)
  // Without an alignment the title-block fit, read only while the overlay shows; until it comes,
  // and where it finds none, the shown pages' corners together.
  const [frameFit, setFrameFit] = useState<{
    rowId: string
    transform: PdfSimilarityTransform | null
  } | null>(null)
  const wantsFrame = overlay && inView && !stored && !!row.older && !!row.newer
  useEffect(() => {
    if (!wantsFrame) return
    let current = true
    void geometryOfRow(row)
      .then((both) => {
        if (!current) return
        const candidate = both ? titleBlockCandidate(both.older, both.newer) : null
        setFrameFit({ rowId: row.id, transform: candidate?.transform ?? null })
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
    // Once per row.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsFrame, row.id])
  const fit = frameFit?.rowId === row.id ? frameFit.transform : null
  const placement = useMemo(() => {
    if (stored) return { transform: stored, by: 'the row’s alignment' }
    if (fit) return { transform: fit, by: 'the title block' }
    if (olderPage && newerPage)
      return {
        transform: displayedCornersAlignment(olderPage, newerPage),
        by: 'the pages’ corners',
      }
    return null
  }, [stored, fit, olderPage, newerPage])
  const canOverlay = !!(older?.picture && newer?.picture && olderPage && newerPage && placement)
  return (
    <div ref={box} className="flex min-h-0 min-w-0 flex-1 gap-1.5" data-revision-link-large>
      {overlay && canOverlay ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex shrink-0 items-center gap-1.5 text-xs">
            <span className="size-2 rounded-full" style={{ background: overlayDefaultColor(0) }} />
            <span className="font-medium">{newerName}</span>
            <span
              className="ml-1 size-2 rounded-full"
              style={{ background: overlayDefaultColor(1) }}
            />
            <span className="font-medium">{olderName}</span>
            <span className="ml-2 truncate text-muted-foreground">Placed by {placement.by}</span>
          </div>
          <div
            className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-sm border border-border bg-white"
            style={paper}
          >
            {inView && (
              <OverlayCanvas
                older={older!.picture!.url}
                newer={newer!.picture!.url}
                olderPage={olderPage!}
                newerPage={newerPage!}
                transform={placement.transform}
                opacity={opacity}
              />
            )}
          </div>
        </div>
      ) : (
        <>
          <LargePage side={row.older} picture={older?.picture} label={olderName} />
          <LargePage side={row.newer} picture={newer?.picture} label={newerName} />
        </>
      )}
    </div>
  )
}
