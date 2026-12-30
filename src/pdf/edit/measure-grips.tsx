/**
 * Grips of a selected DI measurement (PDF-3 plan, "Editing" > Grips; brief P3-i): Length strings
 * (witness ends, the dimension line of the whole string), Angle (vertex, rays, arc), Radius and
 * Diameter (center, radius) and Arc length (center, radius, ends, dimension arc), drawn by the
 * building editor's `AnnotationGrips` as every markup's grips (`./markup-grips`, which mounts this
 * for the measurement kinds). A drag previews the edited markups (every segment of a string the
 * grip changes) and the release saves one `setMarkupGeometriesMutation` (one undo step). Grip
 * points snap with the tab's point snap (Alt: free) and may lie past the page's edge (decision 22);
 * the dimension line and arc grips take no point snap. A Length's line grip snaps onto a parallel
 * dimension's line or one row beside it (`measureLineGripAlign`, candidates read at the press),
 * with R17's guide, a row's tie and the status label in the viewport cue; Alt keeps it free.
 *
 * Alt also detaches a segment of a Length string, so a detached end is never snapped. Alt is read
 * live: pressing or releasing it during a drag redoes the preview at the last pointer position, and
 * the release reads it again for the commit. While detaching, the viewport shows the builder's
 * detach cue.
 */
import { useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import { listenAppWindows } from '../../app-windows/listen'
import type { Point2 } from '../../geometry/vec2'
import {
  AnnotationGrips,
  type AnnotationGripPointer,
} from '../../scene/primitives/annotation-grips'
import { useDomOverlay } from '../../scene/use-dom-overlay'
import { setMarkupGeometriesMutation } from '../commands/markups'
import type { PdfRunCommand } from '../inspector/run-command'
import { MARKUP_LAYER_Z } from '../markups/render/markup-layer'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfSnapContent } from '../snap/content'
import { type PdfPointSnap, pdfSnapRadius, snapPdfPoint } from '../snap/provider'
import { dimensionAlignmentLabel } from '../tools/measure/dimension/align'
import {
  isDimensionMeasurementMarkup,
  type MeasureGripKey,
  type MeasureLineGripSnap,
  measureDetachNote,
  measureDimensionGripEdit,
  measureDimensionGrips,
  measureLineGripAlign,
  measureLineGripSnapAt,
} from '../tools/measure/dimension/grips'
import type { PageSlot } from '../view/page-layout'
import { pageSketchPlane } from './page-plane'
import { PdfSnapMarks, type PdfSnapMarksState, snapMarksOf } from './snap-marks'

export { isDimensionMeasurementMarkup }

/** Grips placing a dimension line or arc: they follow the cursor and do not snap. */
const UNSNAPPED: ReadonlySet<MeasureGripKey> = new Set(['line', 'arc'])

export interface PdfMeasureGripSetProps {
  markup: PdfMarkup
  slot: PageSlot
  document: PdfDocument
  run: PdfRunCommand
  hiddenLayerIds?: ReadonlySet<string>
  snap?: PdfPointSnap
  /** The tab's snap content: printed dimension lines join the line grip's targets (R17). */
  snapContent?: PdfSnapContent
  onMessage?(message: string | null): void
  /** While dragging: the edited markups to draw (empty: none). */
  onPreview(markups: PdfMarkup[]): void
}

const PREVIEW_Z = MARKUP_LAYER_Z + 1

export function PdfMeasureGripSet(props: PdfMeasureGripSetProps) {
  const { markup, slot } = props
  const plane = useMemo(() => pageSketchPlane(slot, PREVIEW_Z), [slot])
  const latest = useRef(props)
  latest.current = props
  const except = useMemo(() => new Set([markup.id]), [markup.id])
  const [marks, setMarks] = useState<PdfSnapMarksState | null>(null)
  const [note, setNote] = useState<{ kind: 'detach' | 'snap'; text: string } | null>(null)
  /** The line grip's snap targets, read at the press; null outside a line drag. */
  const lineSnap = useRef<MeasureLineGripSnap | null>(null)
  const { gl } = useThree()
  /** The running drag's last `edit` call; null outside a drag. */
  const dragAt = useRef<{
    key: MeasureGripKey
    raw: Point2
    pointer: AnnotationGripPointer
  } | null>(null)
  /** `AnnotationGrips` calls `onPreview` right after `edit`; any other call ends the drag. */
  const fromEdit = useRef(false)

  const editAt = (key: MeasureGripKey, raw: Point2, pointer: AnnotationGripPointer) => {
    const l = latest.current
    let point: Point2 = raw
    let snapLabel: string | null = null
    if (key === 'line' && lineSnap.current && !pointer.altKey) {
      const aligned = measureLineGripAlign(l.document, l.markup, raw, lineSnap.current, {
        toleranceMm: pdfSnapRadius({ mmPerPixel: pointer.mmPerPixel }),
      })
      if (aligned) {
        point = aligned.point
        snapLabel = dimensionAlignmentLabel(aligned.alignment)
        const { guide, tie } = aligned.alignment
        setMarks({ point, glyph: null, guides: tie ? [tie, guide] : [guide] })
      } else setMarks(null)
    }
    if (!UNSNAPPED.has(key)) {
      const snapped = (l.snap ?? snapPdfPoint)({
        document: l.document,
        pageId: l.markup.pageId,
        point,
        mmPerPixel: pointer.mmPerPixel,
        exceptIds: except,
        hiddenLayerIds: l.hiddenLayerIds,
        free: pointer.altKey,
      })
      point = snapped.point
      setMarks(snapMarksOf(snapped))
    }
    const edited = measureDimensionGripEdit(l.document, l.markup, key, point, {
      detach: pointer.altKey,
    })
    const detachNote =
      edited && pointer.altKey ? measureDetachNote(l.document, l.markup, key) : null
    setNote(
      detachNote
        ? { kind: 'detach', text: detachNote }
        : edited && snapLabel
          ? { kind: 'snap', text: snapLabel }
          : null,
    )
    return edited
  }
  const preview = (edited: PdfMarkup[] | null) => {
    if (!edited) setMarks(null)
    latest.current.onPreview(edited ?? [])
  }
  const live = useRef({ editAt, preview })
  live.current = { editAt, preview }

  useEffect(() => {
    const altChanged = (event: KeyboardEvent) => {
      const drag = dragAt.current
      if (event.key !== 'Alt' || !drag || drag.pointer.altKey === event.altKey) return
      drag.pointer = { ...drag.pointer, altKey: event.altKey }
      live.current.preview(live.current.editAt(drag.key, drag.raw, drag.pointer))
    }
    const stopDown = listenAppWindows('window', 'keydown', altChanged)
    const stopUp = listenAppWindows('window', 'keyup', altChanged)
    return () => {
      stopDown()
      stopUp()
    }
  }, [])

  useDomOverlay(
    gl.domElement.parentElement,
    note ? (
      <div
        role="status"
        data-pdf-measure-note={note.kind}
        // As the wall and DI detach cue of the builder's viewport.
        className="endpoint-detached-cue"
        style={{
          position: 'absolute',
          left: 12,
          top: 'calc(12px + var(--editor-action-bar-height, 0px))',
          padding: '4px 8px',
          background: '#eef6ff',
          color: '#285587',
          borderRadius: 4,
        }}
      >
        {note.text}
      </div>
    ) : null,
    { keep: true },
  )

  return (
    <>
      <AnnotationGrips<MeasureGripKey, PdfMarkup[]>
        id={markup.id}
        hook="pdf-measure"
        plane={plane}
        grips={() => measureDimensionGrips(latest.current.document, latest.current.markup)}
        edit={(key, raw, pointer) => {
          if (!dragAt.current) {
            // A press: the line grip reads its snap targets once for the whole drag (DLS10).
            const l = latest.current
            lineSnap.current =
              key === 'line'
                ? measureLineGripSnapAt(
                    {
                      document: l.document,
                      pageId: l.markup.pageId,
                      ...(l.hiddenLayerIds ? { hiddenLayerIds: l.hiddenLayerIds } : {}),
                      ...(l.snapContent ? { content: l.snapContent } : {}),
                      mmPerPixel: pointer.mmPerPixel,
                    },
                    l.markup,
                  )
                : null
          }
          dragAt.current = { key, raw, pointer }
          fromEdit.current = true
          return editAt(key, raw, pointer)
        }}
        onPreview={(edited) => {
          if (!fromEdit.current) {
            dragAt.current = null
            lineSnap.current = null
            setNote(null)
          }
          fromEdit.current = false
          preview(edited)
        }}
        onCommit={(edited) => {
          const l = latest.current
          const refusal = l.run(
            setMarkupGeometriesMutation(edited.map((m) => ({ id: m.id, geometry: m.geometry }))),
          )
          l.onMessage?.(refusal)
        }}
      />
      <PdfSnapMarks slot={slot} marks={marks} />
    </>
  )
}
