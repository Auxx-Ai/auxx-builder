/**
 * Side slope on the sheet, while one area is selected: the generated outer edge and its miters, and
 * a badge on each edge with its slope, typed over for that edge alone. Blank goes back to the
 * object's value. `PdfSelectedAreaBadges` places the badges and holds what is open; a badge that
 * doesn't fit is a tick.
 */
import type { Point2 } from '../../geometry/vec2'
import { SIDE_SLOPE_FIELD_ID } from '../../project-records/fixed-fields'
import { setFieldValueMutation } from '../commands/fields'
import type { PdfFormScene } from '../forms/form-layer'
import type { PdfRunCommand } from '../inspector/run-command'
import {
  formatSideSlope,
  parseSideSlope,
  type SideSlopeEdge,
  type SideSlopeSurface,
} from '../measure/side-slope'
import type { PdfMeasurementMarkup } from '../model/markup'
import { pageToStack, stackToScreen } from '../view/page-layout'
import { PdfEdgeBadge, PdfEdgeBadgeEditor, PdfEdgeBadgeTicks } from './edge-badge'
import { type EdgeBadgeTick, sideSlopeBadgeKey } from './edge-badge-inputs'
import type { ArrangedEdgeBadge } from './edge-badge-layout'

export const SIDE_SLOPE_NOT_READ = 'Type a slope such as 1:2, or Vertical.'

export function PdfSideSlopeOverlay(props: {
  markup: PdfMeasurementMarkup
  scene: PdfFormScene
  run: PdfRunCommand
  /** Badges take typed values (the Select tool, not locked). */
  editable: boolean
  edges: readonly SideSlopeEdge[]
  surface: SideSlopeSurface | null
  /** The open editor's key (`sideSlopeBadgeKey`). */
  openKey: string | null
  setOpenKey(key: string | null): void
  /** Where the shared pass stands each badge. */
  arranged: ReadonlyMap<string, ArrangedEdgeBadge>
  /** Drawn here only where the varying overlay is not mounted. */
  ticks: readonly EdgeBadgeTick[]
  /** An editor opened or closed (the pane hides the T and Fields buttons meanwhile). */
  onEditing?(open: boolean): void
}) {
  const { markup, scene, edges, surface, openKey, setOpenKey, arranged, ticks } = props
  const slot = scene.stack.byId.get(markup.pageId)
  if (!slot || !edges.length) return null
  const toPane = (point: Point2) =>
    stackToScreen(scene.camera, scene.size, pageToStack(slot, point))
  /** The message to show under the editor, or null once it is saved. */
  const commit = (edge: SideSlopeEdge, text: string): string | null => {
    const blank = !text.trim()
    const run = blank ? null : parseSideSlope(text)
    if (!blank && run === null) return SIDE_SLOPE_NOT_READ
    const target = {
      kind: 'edges' as const,
      markupId: markup.id,
      edges: [{ loop: edge.loop, index: edge.index }],
    }
    return props.run(setFieldValueMutation(target, SIDE_SLOPE_FIELD_ID, run))
  }
  return (
    <div
      // Above a peek while it holds the open editor (`PdfEdgeBadgePeeks`).
      className={`pointer-events-none absolute inset-0 ${openKey && props.editable ? 'z-[7]' : 'z-[4]'} overflow-hidden`}
      data-side-slope={markup.id}
    >
      {(surface || ticks.length > 0) && (
        <svg className="absolute inset-0 h-full w-full text-primary" aria-hidden>
          {surface?.lines.map((line, index) => {
            const [a, b] = [toPane(line.a), toPane(line.b)]
            return (
              <line
                key={index}
                data-side-slope-line={line.kind}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="currentColor"
                strokeWidth={line.kind === 'outer' ? 1.5 : 1}
              />
            )
          })}
          <PdfEdgeBadgeTicks ticks={ticks} />
        </svg>
      )}
      {edges.map((edge) => {
        const key = sideSlopeBadgeKey(markup.id, edge)
        const place = arranged.get(key)
        if (!place || place.state === 'tick') return null
        const text = formatSideSlope(edge.run)
        return key === openKey && props.editable ? (
          <PdfEdgeBadgeEditor
            key={key}
            label="Side slope of this edge"
            text={text}
            at={place.at}
            canvas={scene.canvas}
            attributes={{ 'data-side-slope-editor': '' }}
            commit={(typed) => commit(edge, typed)}
            onClose={() => setOpenKey(null)}
            onEditing={props.onEditing}
          />
        ) : (
          <PdfEdgeBadge
            key={key}
            text={text}
            at={place.at}
            label="Side slope of this edge"
            onOpen={props.editable ? () => setOpenKey(key) : undefined}
            attributes={{ 'data-side-slope-badge': '' }}
          />
        )
      })}
    </div>
  )
}
