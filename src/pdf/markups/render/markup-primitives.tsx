/**
 * The two drawing primitives of markups: a line whose width is page mm (re-read from the camera's
 * zoom before every draw, so zooming re-renders and rebuilds nothing) and a flat filled area. Both
 * draw in the transparent pass in `renderOrder`, ignore depth and never take part in raycasts
 * (picking is `markupHitsAt`). `multiply` blends as a highlighter: the page shows through, tinted.
 *
 * A narrower copy of the scene's `OverlayLine` for page-mm pens (plan audit fallback): the shared
 * line takes CSS-pixel widths and rebuilds on every zoom step, which a page of 2,000 markups cannot
 * afford.
 */
import { useEffect, useMemo } from 'react'
import {
  CustomBlending,
  DstColorFactor,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  type Object3D,
  OneMinusSrcAlphaFactor,
  Shape,
  ShapeGeometry,
  Vector2,
} from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import type { Point2 } from '../../../geometry/vec2'
import { cameraZoom } from '../../../scene/primitives/zoom-scaled'
import { dashSegments } from './dash-segments'

const noRaycast = () => {}

/** Highlighter blending: destination × lerp(1, colour, alpha) (the shader premultiplies). */
function setBlending(material: LineMaterial | MeshBasicMaterial, multiply: boolean) {
  if (!multiply) {
    material.blending = NormalBlending
    return
  }
  material.premultipliedAlpha = true
  material.blending = CustomBlending
  material.blendSrc = DstColorFactor
  material.blendDst = OneMinusSrcAlphaFactor
}

export interface MarkupLineProps {
  points: readonly Point2[]
  closed: boolean
  /** Pen width, page mm (drawn at the camera's zoom). */
  widthMm: number
  /** Added to the drawn width, CSS px (halos). */
  extraPx?: number
  /** The drawn width never falls below this, CSS px. */
  minPx?: number
  /** `[on, off, …]` in page mm; null or absent: solid. */
  dash?: readonly number[] | null
  color: string
  opacity: number
  multiply?: boolean
  renderOrder: number
}

export function MarkupLine(props: MarkupLineProps) {
  const {
    points,
    closed,
    widthMm,
    extraPx = 0,
    minPx = 0.75,
    dash,
    color,
    opacity,
    multiply = false,
    renderOrder,
  } = props
  const dashKey = dash?.join(',') ?? ''
  const line = useMemo(() => {
    const material = new LineMaterial({
      color,
      linewidth: 1,
      worldUnits: false,
      transparent: true,
      opacity,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
    setBlending(material, multiply)
    let object: Line2 | LineSegments2
    // The dash by value: callers build a new array every render.
    const pattern = dashKey ? dashKey.split(',').map(Number) : null
    if (pattern) {
      const geometry = new LineSegmentsGeometry()
      geometry.setPositions(dashSegments(points, closed, pattern).flatMap((p) => [p.x, p.y, 0]))
      object = new LineSegments2(geometry, material)
    } else {
      const geometry = new LineGeometry()
      const path = closed && points.length > 2 ? [...points, points[0]] : points
      geometry.setPositions(path.flatMap((p) => [p.x, p.y, 0]))
      object = new Line2(geometry, material)
    }
    const target = object as Object3D
    const base = target.onBeforeRender
    // Zoom is CSS px per stack mm (the page view's camera); page mm are stack mm.
    target.onBeforeRender = (...args) => {
      base.apply(object, args)
      material.linewidth = Math.max(minPx, widthMm * cameraZoom(args[2])) + extraPx
    }
    object.raycast = noRaycast
    object.renderOrder = renderOrder
    object.frustumCulled = false
    return object
  }, [points, closed, widthMm, extraPx, minPx, dashKey, color, opacity, multiply, renderOrder])
  useEffect(
    () => () => {
      line.geometry.dispose()
      line.material.dispose()
    },
    [line],
  )
  if (points.length < 2) return null
  return <primitive object={line} dispose={null} />
}

export interface MarkupFillProps {
  /** Closed rings (no repeated first point), page mm; each filled on its own. */
  rings: readonly (readonly Point2[])[]
  color: string
  opacity: number
  multiply?: boolean
  renderOrder: number
}

export function MarkupFill({
  rings,
  color,
  opacity,
  multiply = false,
  renderOrder,
}: MarkupFillProps) {
  const mesh = useMemo(() => {
    const shapes = rings
      .filter((ring) => ring.length >= 3)
      .map((ring) => new Shape(ring.map((p) => new Vector2(p.x, p.y))))
    const material = new MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
    setBlending(material, multiply)
    const object = new Mesh(new ShapeGeometry(shapes), material)
    object.raycast = noRaycast
    object.renderOrder = renderOrder
    object.frustumCulled = false
    return object
  }, [rings, color, opacity, multiply, renderOrder])
  useEffect(
    () => () => {
      mesh.geometry.dispose()
      mesh.material.dispose()
    },
    [mesh],
  )
  if (!rings.length) return null
  return <primitive object={mesh} dispose={null} />
}
