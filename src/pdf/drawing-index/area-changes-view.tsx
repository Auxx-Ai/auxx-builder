/**
 * What the level stack shows of an area's changes, for LG-6's stack to place: `AreaTimelineList`,
 * the timeline of each discipline with its steps as buttons that go to their level, and
 * `AreaCloudsLayer`, the visual diff's clouds of one cell drawn over it as an SVG through the
 * cell's page-mm-to-pixel map.
 */
import type { Point2 } from '../../geometry/vec2'
import { Button } from '../../ui/components/button'
import type { AreaCloud, AreaGoTo, AreaTimeline } from './area-changes'
import type { AreaVisualStatus } from './use-area-changes'

/** Bumps along a cloud's edge, as Compare's cloud markups are drawn: one per `arcPx` or so. */
export function cloudPath(points: readonly Point2[], arcPx: number): string {
  // Bumps outward: clockwise on screen (Y down, a positive shoelace sum) sweeps clockwise.
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  const sweep = sum > 0 ? 1 : 0
  let d = ''
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const bumps = Math.max(1, Math.round(length / arcPx))
    if (i === 0) d += `M${a.x.toFixed(1)} ${a.y.toFixed(1)}`
    const r = length / bumps / 2
    for (let k = 1; k <= bumps; k++) {
      const x = a.x + ((b.x - a.x) * k) / bumps
      const y = a.y + ((b.y - a.y) * k) / bumps
      d += `A${r.toFixed(1)} ${r.toFixed(1)} 0 0 ${sweep} ${x.toFixed(1)} ${y.toFixed(1)}`
    }
  }
  return `${d}Z`
}

/** The clouds of one stack cell (`cloudsOf(clip)`), drawn through `toScreen` (page mm → px). */
export function AreaCloudsLayer(props: {
  clouds: readonly AreaCloud[]
  toScreen: (pageMm: Point2) => Point2
  width: number
  height: number
  /** A bump's length on screen, px. */
  arcPx?: number
}) {
  const arc = props.arcPx ?? 10
  return (
    <svg
      aria-hidden="true"
      data-pdf-area-clouds=""
      className="pointer-events-none absolute inset-0"
      width={props.width}
      height={props.height}
    >
      {props.clouds.map((cloud, i) => (
        <path
          // Clouds have no ids of their own: their order is the diff's.
          key={i}
          d={cloudPath(cloud.loopMm.map(props.toScreen), arc)}
          fill="none"
          stroke={cloud.color}
          strokeWidth={1.5}
          data-change={cloud.change}
        />
      ))}
    </svg>
  )
}

const VISUAL_LABEL: Record<AreaVisualStatus, string> = {
  idle: 'Show changed linework',
  running: 'Comparing levels…',
  done: 'Compare again',
  failed: 'Compare again',
}

/** The timelines of an area, each step a button to its level (`onGoTo`). */
export function AreaTimelineList(props: {
  timelines: readonly AreaTimeline[]
  onGoTo(goTo: AreaGoTo): void
  /** The visual diff's state and its run (`useAreaChanges`); absent: no button. */
  visual?: AreaVisualStatus
  visualNote?: string | null
  onRunVisual?(): void
}) {
  return (
    <section aria-label="Changes between levels" className="flex flex-col gap-2 text-xs">
      {props.onRunVisual && (
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={props.visual === 'running'}
            onClick={props.onRunVisual}
          >
            {VISUAL_LABEL[props.visual ?? 'idle']}
          </Button>
          {props.visualNote && <span className="text-muted-foreground">{props.visualNote}</span>}
        </div>
      )}
      {!props.timelines.length && (
        <p className="text-muted-foreground">No level of the area to compare.</p>
      )}
      {props.timelines.map((timeline) => (
        <div key={timeline.discipline} data-discipline={timeline.discipline}>
          <h3 className="font-medium capitalize">{timeline.discipline}</h3>
          <ol className="flex flex-col">
            {timeline.steps.map((step, i) => (
              <li key={i} data-step={step.kind}>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-auto justify-start whitespace-normal py-0.5 text-left"
                  disabled={!step.goTo}
                  onClick={() => step.goTo && props.onGoTo(step.goTo)}
                >
                  <span className="w-14 shrink-0 font-medium">{step.level.name}</span>
                  <span>{step.text}</span>
                </Button>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  )
}
