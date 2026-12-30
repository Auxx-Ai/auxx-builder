/**
 * The snap guide and marker renderer without its label chip, so the PDF app can draw snap guides
 * with its own labels and no design code (PDF-2 brief, P2-e). The building editor's
 * `SnapGuideLayer` (`snap-guides.tsx`) is this layer with the scene's `Label`.
 */
import type { ReactNode } from 'react'
import { SNAP_GUIDE_STYLE } from '../config/editor-policy'
import { noRaycast } from './primitives/no-raycast'
import { OverlayLine, type OverlayDash } from './primitives/overlay-line'
import { ZoomOffset, ZoomScaled } from './primitives/zoom-scaled'
import { AcquiredMark, SnapGlyphMark } from './primitives/snap-glyph'
import { Lines } from './primitives/lines'
import { MidpointGrip } from './primitives/midpoint-grip'
import { RoundMark } from './primitives/round-mark'
import { type LIGHT_SCENE, useSceneTheme } from './scene-theme'
import type { GuideVec3, SnapGuideLine, SnapMarker, SnapMarkerRole } from './snap-guide-model'
import { SharedMaterial } from './material-registry'

/** Screen-constant dashes of inference guides. */
export const INFERENCE_DASH: OverlayDash = {
  space: 'screen',
  pattern: SNAP_GUIDE_STYLE.inferenceDashPx,
}

/** The colour of a marker of `role` (a snap glyph's is `snapGlyph`, or `warning` when invalid). */
export function snapMarkerColor(palette: typeof LIGHT_SCENE, role: SnapMarkerRole): string {
  switch (role) {
    case 'snapped':
      return palette.snap
    case 'free':
      return palette.freePoint
    case 'invalid':
      return palette.warning
    case 'edit':
      return palette.sketchEdit
    case 'selected':
      return palette.selection
    case 'hover':
      return palette.hover
    case 'selection-hover':
      return palette.selectionHover
    default:
      return palette.pick
  }
}

/**
 * A marker's label offset in CSS pixels along the world axes: up and right of the point in plans
 * (a Section's labels are drawn by the pointer overlay, in its view plane).
 */
const MARKER_LABEL_OFFSET_PX = [16, 16, 0] as const

/** A marker dot: a sphere of this radius in CSS pixels (and its segments), scaled by 1 / zoom. */
export const SNAP_DOT_SPHERE = [5, 16, 12] as const

/** What `SnapGuideLayer` draws. */
export interface SnapGuideLayerProps {
  guides?: readonly SnapGuideLine[]
  markers?: readonly SnapMarker[]
  /**
   * Acquired tracking points (snap tracking) in world positions: a `+` of
   * `SNAP_TRACKING.markerPx` in the snap colour at each. Guides from them start there.
   */
  acquired?: readonly GuideVec3[]
  /** Labels without lighting (Sketch plan style). */
  unlit?: boolean
  labelSize?: number
  /**
   * Colours over the scene theme's: the PDF draws on paper, so it passes the light values of what
   * is drawn on the page (snap glyphs, sketch handles).
   */
  palette?: Partial<typeof LIGHT_SCENE>
  /**
   * The dots' transparent-pass order; absent = 30. A host drawing over markups, whose orders run
   * far above that, passes its own.
   */
  markerRenderOrder?: number
}

/** A guide's or a marker's label. */
export interface SnapGuideLabelProps {
  text: string
  at: GuideVec3
  size: number
  unlit: boolean
}

/**
 * The one snap guide and marker renderer: inference guides, alignment guides, snapped-edge
 * highlights and point markers of every tool (wall drawing, placement, Move, sketch sessions), with
 * the snap glyph around a snapped point and the `+` of each acquired tracking point. Tools describe
 * what to show in world positions (`snap-guide-model.ts`); this draws it the same way in every
 * view.
 */
export function SnapGuideLayerBase({
  label: Label,
  guides = [],
  markers = [],
  unlit = false,
  labelSize = 90,
  acquired = [],
  palette: override,
  markerRenderOrder = 30,
}: SnapGuideLayerProps & {
  /** Draws a label: the building editor's `Label` chip (`snap-guides.tsx`), or the app's own. */
  label: (props: SnapGuideLabelProps) => ReactNode
}) {
  const theme = useSceneTheme()
  const palette = override ? { ...theme, ...override } : theme
  const inference = guides.filter((guide) => guide.style === 'inference')
  return (
    <>
      {inference.length > 0 && (
        <OverlayLine
          positions={inference.flatMap((guide) => [...guide.start, ...guide.end])}
          topology="segments"
          color={palette.snap}
          width={SNAP_GUIDE_STYLE.inferenceWidthPx}
          depth="overlay"
          dash={INFERENCE_DASH}
          opacity={SNAP_GUIDE_STYLE.inferenceOpacity}
          renderOrder={33}
        />
      )}
      {guides.map((guide, i) =>
        guide.style === 'inference' ? null : (
          <group key={`snap-guide:${i}`}>
            <Lines
              points={[guide.start, guide.end]}
              color={palette.snap}
              {...(guide.style === 'alignment'
                ? { opacity: SNAP_GUIDE_STYLE.alignmentOpacity }
                : { overlay: true })}
            />
            {guide.label && (
              <Label unlit={unlit} text={guide.label.text} at={guide.label.at} size={labelSize} />
            )}
          </group>
        ),
      )}
      {acquired.map((at, i) => (
        <group key={`snap-acquired:${i}`} position={at}>
          <AcquiredMark color={palette.snap} />
        </group>
      ))}
      {markers.map((marker, i) => {
        const label = marker.label && (
          <ZoomOffset px={MARKER_LABEL_OFFSET_PX}>
            <Label unlit={unlit} text={marker.label} at={marker.at} size={labelSize} />
          </ZoomOffset>
        )
        // A snapped point shows its glyph (magenta; warning colour when unusable) in place of the
        // dot or handle.
        if (marker.glyph)
          return (
            <group key={`snap-marker:${i}`}>
              <group position={marker.at}>
                <SnapGlyphMark
                  glyph={marker.glyph}
                  color={marker.role === 'invalid' ? palette.warning : palette.snapGlyph}
                />
              </group>
              {label}
            </group>
          )
        if (marker.shape === 'midpoint')
          return (
            <group key={`snap-marker:${i}`} position={marker.at}>
              <MidpointGrip color={snapMarkerColor(palette, marker.role)} />
            </group>
          )
        return marker.shape === 'handle' ? (
          <group key={`snap-marker:${i}`} position={marker.at}>
            <RoundMark color={snapMarkerColor(palette, marker.role)} />
          </group>
        ) : (
          <group key={`snap-marker:${i}`}>
            <ZoomScaled position={marker.at}>
              <mesh renderOrder={markerRenderOrder} raycast={noRaycast}>
                <sphereGeometry args={[...SNAP_DOT_SPHERE]} />
                <SharedMaterial
                  spec={{
                    kind: 'basic',
                    params: {
                      transparent: true,
                      color: snapMarkerColor(palette, marker.role),
                      depthTest: false,
                      depthWrite: false,
                    },
                  }}
                />
              </mesh>
            </ZoomScaled>
            {label}
          </group>
        )
      })}
    </>
  )
}
