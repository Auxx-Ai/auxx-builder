/**
 * Connect (`J`) and Merge points ▾ (`⇧J`) in a sketch session's bar: beside Simplify, as the
 * ribbon's Edit sketch tab offers them. Greyed with their reasons; hovering one previews it on the
 * sketch plane. The ▾ of Merge points offers Merge at center.
 */
import { Merge, Spline } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { ActionBarSplitButton } from '../shell/ui/action-bar-split-button'
import { ActionBarButton } from '../shell/ui/editor-action-status'

/** Where Merge points puts the merged point. */
export type SketchPointsMergeAt = 'first' | 'center'

/** What the bar's Connect and Merge points show and run (`useSketchSessionPoints`). */
export interface SketchPointsCommand {
  reasons: { connect: string | null; merge: string | null }
  connect(): void
  merge(at: SketchPointsMergeAt): void
  /** Hover of a button: its preview on the sketch plane; null clears. */
  preview(kind: 'connect' | SketchPointsMergeAt | null): void
}

/** The keys as the bar writes them (SCM2, SCM13). */
export const SKETCH_CONNECT_KEY = 'J'
export const SKETCH_MERGE_KEY = '⇧J'

export function SketchPointsButtons({ points }: { points: SketchPointsCommand }) {
  // The preview goes with the buttons (the bar changed under the pointer).
  const preview = useRef(points.preview)
  preview.current = points.preview
  useEffect(() => () => preview.current(null), [])
  const { reasons } = points
  return (
    <>
      <ActionBarButton
        label="Connect"
        text="Connect"
        icon={<Spline />}
        barKey={SKETCH_CONNECT_KEY}
        disabledReason={reasons.connect ?? undefined}
        side="bottom"
        data-selection-command="sketch-connect"
        onPointerEnter={() => points.preview(reasons.connect ? null : 'connect')}
        onPointerLeave={() => points.preview(null)}
        onFocus={() => points.preview(reasons.connect ? null : 'connect')}
        onBlur={() => points.preview(null)}
        onClick={() => {
          points.preview(null)
          points.connect()
        }}
      />
      <ActionBarSplitButton
        label="Merge points"
        icon={<Merge />}
        barKey={SKETCH_MERGE_KEY}
        commandId="sketch-merge-points"
        menuLabel="Ways to merge"
        onRun={() => points.merge('first')}
        onHoverChange={(on) => points.preview(on && !reasons.merge ? 'first' : null)}
        disabledReason={reasons.merge ?? undefined}
        entries={[
          {
            id: 'sketch-merge-points',
            label: 'Merge points',
            description: 'At the first point selected',
            shortcut: SKETCH_MERGE_KEY,
            disabledReason: reasons.merge,
            run: () => points.merge('first'),
          },
          {
            id: 'sketch-merge-center',
            label: 'Merge at center',
            description: 'Halfway between the two points',
            disabledReason: reasons.merge,
            run: () => points.merge('center'),
          },
        ]}
      />
    </>
  )
}
