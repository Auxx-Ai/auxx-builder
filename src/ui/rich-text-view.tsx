/**
 * Rich text shown, not edited (a takeoff guide entry for a member who reads it, the Guide tile, a
 * design text note's Text section in the Inspector): paragraphs of runs with their list markers and
 * alignment, in the UI's text style. The editing surface is `RichTextField`; this draws the same
 * content without loading ProseMirror.
 *
 * A host whose text has another run kind (the design's parameter references) draws those runs
 * itself (`extraRun`: the builder passes the resolved value), and may give the whole text's
 * emphasis (`defaults`) that runs override.
 */
import { type CSSProperties, type ReactNode, useEffect } from 'react'
import { ANNOTATION_TEXT } from '../config/editor-policy'
import type { TextFamily } from '../geometry/text-fonts'
import {
  isLiteralRun,
  listMarkers,
  type RichEmphasis,
  type RichListLevel,
  type RichText,
} from '../model/rich-text'
import { cn } from './lib/utils'
import { ensureRichTextFaces, richTextSurfaceFontFamily } from './rich-text-faces'

/**
 * The whole text's look that a run's absent value falls back to: emphasis, and (a design note's
 * preview) the resolved family and line spacing, so the preview reads like the canvas.
 */
export type RichTextViewDefaults = Partial<Pick<RichEmphasis, 'bold' | 'italic' | 'underline'>> & {
  /** The bundled family, drawn in its own faces (`rich-text-faces.ts`); absent: the UI font. */
  family?: TextFamily
  /** Line height as a multiple of the font size; absent: the UI's. */
  lineSpacing?: number
}

/**
 * A bullet item's marker drawn as the canvas draws it (`rich-text-layout.ts`): a disc, a circle or
 * a square by level, `ANNOTATION_TEXT.bulletSizeEm` across, not a glyph of whatever font the UI has.
 */
function BulletShape({ level }: { level: RichListLevel }) {
  const size = `${ANNOTATION_TEXT.bulletSizeEm}em`
  const pen = ANNOTATION_TEXT.bulletPenEm / ANNOTATION_TEXT.bulletSizeEm
  return (
    <svg
      aria-hidden="true"
      data-bullet-shape={BULLET_SHAPES[level]}
      viewBox="-0.5 -0.5 1 1"
      style={{ width: size, height: size, verticalAlign: '0.11em', display: 'inline-block' }}
    >
      {level === 0 ? (
        <circle r={0.5} fill="currentColor" />
      ) : level === 1 ? (
        <circle r={0.5 - pen / 2} fill="none" stroke="currentColor" strokeWidth={pen} />
      ) : (
        <rect x={-0.5} y={-0.5} width={1} height={1} fill="currentColor" />
      )}
    </svg>
  )
}

const BULLET_SHAPES = ['disc', 'circle', 'square'] as const

function Emphasis({
  run,
  defaults,
  children,
}: {
  run: RichEmphasis
  defaults: RichTextViewDefaults
  children: ReactNode
}) {
  const className = cn(
    (run.bold ?? defaults.bold) && 'font-semibold',
    (run.italic ?? defaults.italic) && 'italic',
    (run.underline ?? defaults.underline) && 'underline',
    run.strike && 'line-through',
    run.caps && 'uppercase',
    run.script && 'text-[0.7em]',
    run.script === 'super' && 'align-super',
    run.script === 'sub' && 'align-sub',
  )
  return className ? <span className={className}>{children}</span> : <>{children}</>
}

export function RichTextView<R extends object = never>({
  value,
  className,
  defaults = {},
  extraRun,
  'aria-label': label,
}: {
  value: RichText<string, R>
  className?: string
  defaults?: RichTextViewDefaults
  /** How a run of the extra kind reads (absent: nothing). */
  extraRun?: (run: R) => ReactNode
  'aria-label'?: string
}) {
  const markers = listMarkers(value)
  const family = defaults.family
  useEffect(() => {
    if (family) ensureRichTextFaces(document)
  }, [family])
  const look: CSSProperties = {
    ...(family ? { fontFamily: richTextSurfaceFontFamily(family) } : {}),
    ...(defaults.lineSpacing ? { lineHeight: defaults.lineSpacing } : {}),
  }
  return (
    <div className={cn('flex flex-col gap-2 text-sm', className)} style={look} aria-label={label}>
      {value.paragraphs.map((paragraph, index) => {
        const marker = markers[index]
        const runs = paragraph.runs.map((run, at) => (
          <Emphasis key={at} run={run} defaults={defaults}>
            {isLiteralRun(run) ? run.text : extraRun?.(run as R)}
          </Emphasis>
        ))
        const align = paragraph.align ? { textAlign: paragraph.align } : undefined
        return marker ? (
          <div
            key={index}
            className="flex gap-2"
            style={{ paddingInlineStart: `${(paragraph.list?.level ?? 0) * 1.25}rem` }}
          >
            {/* The marker takes the whole text's emphasis, never the first run's (as on the canvas). */}
            <span
              className={cn(
                'w-4 shrink-0 text-right tabular-nums text-muted-foreground',
                defaults.bold && 'font-semibold',
                defaults.italic && 'italic',
              )}
              data-list-marker={marker}
            >
              {paragraph.list?.kind === 'bullet' ? (
                <BulletShape level={paragraph.list.level} />
              ) : (
                marker
              )}
            </span>
            <p className="m-0 min-w-0 flex-1" style={align}>
              {runs}
            </p>
          </div>
        ) : (
          <p key={index} className="m-0 min-h-[1lh]" style={align}>
            {runs}
          </p>
        )
      })}
    </div>
  )
}
