import { Bars, c, type IconDrawings, R, Sheet, useSmall } from '../kit'

/**
 * Revisions in a design: the red cloud around what changed and the blue delta (the triangle tag
 * with the revision's number) that names the issue.
 */

const CLOUD_LG =
  'M8 22 A5.5 5.5 0 0 1 4.5 12.5 A6 6 0 0 1 11 6 A7 7 0 0 1 22 6 A6 6 0 0 1 28 13 A5 5 0 0 1 25 22 A6 6 0 0 1 16.5 24 A6 6 0 0 1 8 22 Z'

/** The delta tag: apex at (x, y), `h` tall, with a 1 in the large one. */
function Delta({ x, y, h, one = true }: { x: number; y: number; h: number; one?: boolean }) {
  const small = useSmall()
  const w = h * 0.6
  return (
    <g>
      <path
        d={`M${x} ${y} L${x + w} ${y + h} H${x - w} Z`}
        fill={c('blue', 3)}
        stroke={small ? c('blue', 3) : c('blue', 'e')}
      />
      {one && (
        <path
          d={
            small
              ? `M${x} ${y + h * 0.4} V${y + h - 0.75}`
              : `M${x - 1.75} ${y + h * 0.5} L${x + 0.25} ${y + h * 0.38} V${y + h - 2.25}`
          }
          stroke="#fff"
          strokeWidth={small ? 1.25 : 2}
          strokeLinecap="butt"
        />
      )}
    </g>
  )
}

export const ICONS: IconDrawings = {
  'revision-cloud': {
    lg: () => (
      <>
        <path d={CLOUD_LG} fill={c('red', 0)} stroke={c('red')} strokeWidth={2.25} />
        <Delta x={21.5} y={14.5} h={15.5} />
      </>
    ),
    sm: () => (
      <>
        <path
          d="M3.5 11 A2.75 2.75 0 0 1 2 6.25 A3 3 0 0 1 5.5 3 A3.5 3.5 0 0 1 11 3 A3 3 0 0 1 13.75 7 A2.75 2.75 0 0 1 12 11.5 A3 3 0 0 1 8 12 A3 3 0 0 1 3.5 11 Z"
          fill={c('red', 0)}
          stroke={c('red')}
          strokeWidth={1.5}
        />
        <Delta x={11} y={7.5} h={7.75} />
      </>
    ),
  },
  'sheet-revisions': {
    lg: () => (
      <>
        <Sheet x={1.5} y={3.5} w={29} h={24} />
        <rect x={23} y={4} width={7} height={23} fill={c('slate', 2)} />
        <Bars
          t={1.75}
          color={c('slate', 'e')}
          rows={[
            [24.5, 8, 4],
            [24.5, 12, 4],
            [24.5, 23, 4],
          ]}
        />
        <g transform="translate(2.5 4.5) scale(0.62)">
          <path d={CLOUD_LG} fill={c('red', 0)} stroke={c('red')} strokeWidth={3} />
        </g>
        <Delta x={10.5} y={16} h={14.5} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={1.5} w={15} h={12} />
        <rect x={12} y={2} width={3} height={11} fill={c('slate', 3)} />
        <rect
          x={4.75}
          y={3.75}
          width={5}
          height={4}
          rx={1.5}
          fill={c('red', 0)}
          stroke={c('red')}
          strokeWidth={1.25}
        />
        <Delta x={5.25} y={7.5} h={7.75} />
      </>
    ),
  },
  'revision-schedule': {
    lg: () => (
      <>
        <R x={1.5} y={3.5} w={29} h={25} r={1} hue="paper" tone={1} />
        <rect x={2} y={4} width={28} height={6} fill={c('slate', 3)} />
        <path d="M2 19.5 H30 M12.5 10 V28" stroke={c('paper', 3)} strokeLinecap="butt" />
        <Delta x={7.25} y={11.5} h={6} one={false} />
        <Delta x={7.25} y={21} h={6} one={false} />
        <Bars
          t={2.25}
          rows={[
            [15.5, 15, 12],
            [15.5, 24.25, 9],
          ]}
        />
        <Bars
          t={2}
          color="#fff"
          rows={[
            [4.5, 7, 5.5],
            [15.5, 7, 9],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={1.5} w={15} h={13} hue="paper" tone={1} />
        <rect x={1} y={2} width={14} height={3} fill={c('slate', 3)} />
        <path d="M4 6 L6.25 9.5 H1.75 Z M4 10.5 L6.25 14 H1.75 Z" fill={c('blue', 3)} />
        <Bars
          t={1.5}
          rows={[
            [8, 8.25, 6],
            [8, 12.25, 5],
          ]}
        />
      </>
    ),
  },
}
