/**
 * A symbol drawn from its segments (the template's picture, a hit's thumbnail): page mm with Y up,
 * fitted into a square of `sizePx`. Drawn from the vector linework rather than cut from a rendered
 * tile (a deviation from "The template", noted in the as-built notes): it is sharp at any size,
 * needs no tile in view, and shows exactly the lines the matcher kept. The tag is drawn as text
 * where it stands: the Only value, the tag's placeholder (muted) or a hit's mark.
 */
import { posePoint, tagPlaceholder, tagLiteralsOf } from '../tags'
import type { VisualHit, VisualSearchOptions, VisualTemplate } from '../model'

const PAD = 0.08
/** A character's width over the font's height, for fitting text without measuring it. */
const CHAR_WIDTH = 0.62
/** Muted text (a placeholder): the section's muted grey. */
const MUTED = '#868e96'

/** Text in a picture: its centre in the segments' frame (mm, Y up). */
export interface PictureText {
  text: string
  x: number
  y: number
  /** Font height, mm; absent: fitted to the segments. */
  heightMm?: number
  /** Reading direction, radians counterclockwise from +X. */
  angle?: number
  /** A placeholder, drawn muted. */
  muted?: boolean
  /** More tags than the one drawn ("+2" in the corner). */
  more?: number
}

/** `segments` `[ax, ay, bx, by]…` (mm, Y up) as an SVG of `sizePx`, with `text` when given. */
export function SegmentsPicture({
  segments,
  sizePx,
  label,
  color = '#212529',
  className,
  text,
}: {
  segments: readonly number[]
  sizePx: number
  label: string
  color?: string
  className?: string
  text?: PictureText | null
}) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < segments.length; i += 2) {
    minX = Math.min(minX, segments[i])
    maxX = Math.max(maxX, segments[i])
    minY = Math.min(minY, segments[i + 1])
    maxY = Math.max(maxY, segments[i + 1])
  }
  const lines = Number.isFinite(minX) ? Math.max(maxX - minX, maxY - minY) : 0
  let fit: { height: number; deg: number } | null = null
  if (text?.text) {
    const chars = text.text.length
    // Fitted to the lines when its height is not known, and never wider than them.
    let height =
      text.heightMm ?? (lines ? Math.min(lines * 0.3, (lines * 0.8) / (CHAR_WIDTH * chars)) : 2)
    if (lines && CHAR_WIDTH * height * chars > lines * 0.9)
      height = (lines * 0.9) / (CHAR_WIDTH * chars)
    const angle = text.angle ?? 0
    const halfW = (CHAR_WIDTH * height * chars) / 2
    const halfH = height / 2
    const ex = Math.abs(Math.cos(angle)) * halfW + Math.abs(Math.sin(angle)) * halfH
    const ey = Math.abs(Math.sin(angle)) * halfW + Math.abs(Math.cos(angle)) * halfH
    minX = Math.min(minX, text.x - ex)
    maxX = Math.max(maxX, text.x + ex)
    minY = Math.min(minY, text.y - ey)
    maxY = Math.max(maxY, text.y + ey)
    fit = { height, deg: (-angle * 180) / Math.PI }
  }
  const span = Math.max(maxX - minX, maxY - minY, 0.5)
  const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : 0
  const cy = Number.isFinite(minY) ? (minY + maxY) / 2 : 0
  const half = (span * (1 + 2 * PAD)) / 2
  const path: string[] = []
  for (let i = 0; i + 3 < segments.length; i += 4)
    path.push(
      `M${(segments[i] - cx).toFixed(3)} ${(cy - segments[i + 1]).toFixed(3)}L${(segments[i + 2] - cx).toFixed(3)} ${(cy - segments[i + 3]).toFixed(3)}`,
    )
  return (
    <svg
      role="img"
      aria-label={label}
      width={sizePx}
      height={sizePx}
      viewBox={`${-half} ${-half} ${2 * half} ${2 * half}`}
      className={className ?? 'shrink-0 rounded-sm border bg-white'}
    >
      <path
        d={path.join('')}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
        strokeLinecap="round"
      />
      {text && fit && (
        <text
          transform={`translate(${(text.x - cx).toFixed(3)} ${(cy - text.y).toFixed(3)}) rotate(${fit.deg.toFixed(1)})`}
          fontSize={fit.height}
          fontFamily="ui-sans-serif, system-ui, sans-serif"
          fontStyle={text.muted ? 'italic' : undefined}
          textAnchor="middle"
          dominantBaseline="central"
          fill={text.muted ? MUTED : color}
        >
          {text.text}
        </text>
      )}
      {text?.more ? (
        <text
          x={half * 0.94}
          y={-half * 0.94}
          fontSize={half * 0.3}
          fontFamily="ui-sans-serif, system-ui, sans-serif"
          textAnchor="end"
          dominantBaseline="hanging"
          fill={MUTED}
        >
          +{text.more}
        </text>
      ) : null}
    </svg>
  )
}

/**
 * The template's tag as its picture shows it: with the Only switch on, the first tag of its value
 * (and how many more); off, the tag's placeholder, muted. Null without a tag.
 */
export function templatePictureText(
  template: Pick<VisualTemplate, 'tag'>,
  options: Pick<VisualSearchOptions, 'tagLiteral'>,
): PictureText | null {
  const tag = template.tag
  if (!tag) return null
  const only = tagLiteralsOf(options.tagLiteral)
  const at = {
    x: tag.offset.x,
    y: tag.offset.y,
    ...(tag.heightMm !== undefined && { heightMm: tag.heightMm }),
    ...(tag.angle !== undefined && { angle: tag.angle }),
  }
  if (!only.length) return { ...at, text: tagPlaceholder(tag.literal), muted: true }
  return { ...at, text: only[0], ...(only.length > 1 && { more: only.length - 1 }) }
}

/**
 * A hit's mark in its thumbnail: where the template's tag lands under the hit's pose, relative to
 * the pose point as the thumbnails' segments are. Null without a mark.
 */
export function hitPictureText(
  template: Pick<VisualTemplate, 'tag'> | null,
  hit: Pick<VisualHit, 'pose' | 'mark'>,
): PictureText | null {
  const tag = template?.tag
  if (!tag || !hit.mark) return null
  const at = posePoint(hit.pose, tag.offset)
  return {
    text: hit.mark,
    x: at.x - hit.pose.x,
    y: at.y - hit.pose.y,
    ...(tag.heightMm !== undefined && { heightMm: tag.heightMm * hit.pose.scale }),
    angle: readable((tag.angle ?? 0) + hit.pose.rotation),
  }
}

/** An angle turned to read from the left or from below, as drawings keep their text. */
function readable(angle: number): number {
  let a = Math.atan2(Math.sin(angle), Math.cos(angle))
  if (a > Math.PI / 2 + 1e-6) a -= Math.PI
  else if (a <= -Math.PI / 2 + 1e-6) a += Math.PI
  return a
}

/** The template's segments posed as a hit's pose (for a hit with no thumbnail of its own). */
export function posedTemplateSegments(template: VisualTemplate, hit: VisualHit): number[] {
  const { rotation, mirrored, scale } = hit.pose
  const cos = Math.cos(rotation) * scale
  const sin = Math.sin(rotation) * scale
  return template.segments.map((_, i, all) => {
    const x = i % 2 === 0 ? all[i] : all[i - 1]
    const y = i % 2 === 0 ? all[i + 1] : all[i]
    const mx = mirrored ? -x : x
    return i % 2 === 0 ? mx * cos - y * sin : mx * sin + y * cos
  })
}
