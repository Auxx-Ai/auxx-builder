import { Bars, c, type Hue, type IconDrawings, R, Sheet, solid, useSmall } from '../kit'
import { Leader, TagLabel } from './05-sketch-annotate-b'

/**
 * Tags and keynotes (CI18): the Tag icon's pale label and leader, and what the command is about:
 * every item with its own tag, the table of default tags, bars led to one tag, a numbered note.
 */

/** One item of Tag all under its own label. */
function Tagged({ x, hue }: { x: number; hue: Hue }) {
  const small = useSmall()
  return small ? (
    <g>
      <R x={x} y={10.5} w={6} h={5} hue={hue} tone={1} />
      <path d={`M${x + 3} 7 V13`} stroke={c('blue', 3)} strokeWidth={1.25} />
      <circle cx={x + 3} cy={13} r={1.25} fill={c('blue', 3)} />
      <rect x={x} y={1.5} width={6} height={5} rx={1} fill={c('blue', 1)} stroke={c('blue', 3)} />
      <path d={`M${x + 2} 4 h2`} stroke={c('blue', 3)} strokeWidth={1.5} strokeLinecap="butt" />
    </g>
  ) : (
    <g>
      <R x={x} y={20.5} w={8} h={10} hue={hue} tone={1} />
      <Leader from={[x + 4, 25.5]} to={`${x + 4} 12`} />
      <rect
        x={x}
        y={2.5}
        width={8}
        height={10}
        rx={2}
        fill={c('blue', 1)}
        stroke={c('blue', 3)}
        strokeWidth={1.5}
      />
      <path
        d={`M${x + 2.25} 7.5 h3.5`}
        stroke={c('blue', 3)}
        strokeWidth={2.5}
        strokeLinecap="butt"
      />
    </g>
  )
}

/** The keynote's boxed number, and the start of its note. */
function Keynote({ note = true }: { note?: boolean }) {
  const small = useSmall()
  return small ? (
    <g>
      <rect x={0} y={0} width={8} height={8} rx={0.75} fill={c('blue', 3)} />
      <path d="M3 3 L4.5 2 V6.25" stroke={c('paper', 1)} strokeWidth={1.5} />
      {note && (
        <Bars
          rows={[
            [9.5, 2.5, 6],
            [9.5, 5.5, 4],
          ]}
        />
      )}
    </g>
  ) : (
    <g>
      <R x={1.5} y={1.5} w={15} h={15} r={1} hue="blue" tone={3} />
      <path d="M6.5 6.5 L9.5 4.75 V13 M6.5 13.25 H12.5" stroke={c('paper', 1)} strokeWidth={2.5} />
      {note && (
        <Bars
          rows={[
            [19.5, 5, 11],
            [19.5, 11, 7],
          ]}
          t={3}
        />
      )}
    </g>
  )
}

export const ICONS: IconDrawings = {
  'tag-all': {
    lg: () => (
      <>
        <Tagged x={1.5} hue="slate" />
        <Tagged x={12} hue="wood" />
        <Tagged x={22.5} hue="steel" />
      </>
    ),
    sm: () => (
      <>
        <Tagged x={0.5} hue="slate" />
        <Tagged x={9.5} hue="wood" />
      </>
    ),
  },
  'loaded-tags': {
    lg: () => (
      <>
        <Sheet x={1.5} y={1.5} w={29} h={29} />
        <path {...solid('blue')} d="M1.5 7.5 V3 Q1.5 1.5 3 1.5 H29 Q30.5 1.5 30.5 3 V7.5 Z" />
        {(['slate', 'wood', 'steel'] as const).map((hue, i) => (
          <g key={hue}>
            <R x={4.5} y={10.5 + i * 6.5} w={5} h={4} hue={hue} />
            <rect
              x={13}
              y={10.5 + i * 6.5}
              width={14.5}
              height={4}
              rx={2}
              fill={c('blue', 1)}
              stroke={c('blue', 3)}
              strokeWidth={1.25}
            />
            <path
              d={`M16.5 ${12.5 + i * 6.5} h7.5`}
              stroke={c('blue', 3)}
              strokeWidth={1.5}
              strokeLinecap="butt"
            />
          </g>
        ))}
      </>
    ),
    sm: () => (
      <>
        <Sheet x={0.5} y={0.5} w={15} h={15} />
        <path {...solid('blue')} d="M0.5 3.5 V1 H15.5 V3.5 Z" />
        <rect x={2} y={6} width={3} height={3} fill={c('slate', 3)} />
        <rect x={2} y={11} width={3} height={3} fill={c('wood')} />
        <rect x={7} y={6} width={7} height={3} rx={1.25} fill={c('blue')} />
        <rect x={7} y={11} width={7} height={3} rx={1.25} fill={c('blue')} />
      </>
    ),
  },
  'multi-rebar': {
    lg: () => (
      <>
        <R x={1.5} y={19.5} w={29} h={11} hue="concrete" tone={1} />
        <path d="M16 12 L7 25 M16 12 V25 M16 12 L25 25" stroke={c('blue', 3)} strokeWidth={1.5} />
        {[7, 16, 25].map((x) => (
          <circle key={x} cx={x} cy={25} r={3} {...solid('rebar')} />
        ))}
        <TagLabel x={6.25} y={2.25} w={19.5} h={10.5} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={10.5} w={15} h={5} hue="concrete" tone={1} />
        <path d="M8 6 L4 12 M8 6 L12 12" stroke={c('blue', 3)} strokeWidth={1.25} />
        <circle cx={4} cy={13} r={1.75} fill={c('rebar')} />
        <circle cx={12} cy={13} r={1.75} fill={c('rebar')} />
        <TagLabel x={2.5} y={1} w={11} h={5.5} />
      </>
    ),
  },
  'keynote-element': {
    lg: () => (
      <>
        <R x={10.5} y={20.5} w={20} h={10} r={1} hue="slate" tone={1} />
        <Leader from={[19, 25.5]} to="13 16" />
        <Keynote />
      </>
    ),
    sm: () => (
      <>
        <R x={4.5} y={10.5} w={11} h={5} hue="slate" tone={1} />
        <Leader from={[9, 13]} to="6 7" />
        <Keynote />
      </>
    ),
  },
  'keynote-material': {
    lg: () => (
      <>
        <R x={10.5} y={20.5} w={6} h={10} hue="brick" />
        <R x={16.5} y={20.5} w={9} h={10} hue="core" tone={1} />
        <R x={25.5} y={20.5} w={5} h={10} hue="plaster" tone={1} />
        <Leader from={[21, 25.5]} to="13 16" />
        <Keynote />
      </>
    ),
    sm: () => (
      <>
        <R x={3.5} y={10.5} w={3} h={5} hue="brick" />
        <R x={6.5} y={10.5} w={6} h={5} hue="core" tone={1} />
        <R x={12.5} y={10.5} w={3} h={5} hue="plaster" tone={1} />
        <Leader from={[9.5, 13]} to="6 7" />
        <Keynote />
      </>
    ),
  },
  'keynote-user': {
    lg: () => (
      <>
        <Sheet x={9.5} y={5.5} w={21} h={25} />
        <rect x={10} y={17} width={20} height={6} fill={c('blue', 1)} />
        <Bars
          rows={[
            [20, 11, 7.5],
            [13, 26.5, 14.5],
          ]}
          t={2.5}
        />
        <Bars rows={[[13, 20, 14.5]]} t={2.5} color={c('blue', 3)} />
        <Keynote note={false} />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={4.5} y={2.5} w={11} h={13} />
        <rect x={5} y={8.5} width={10} height={3} fill={c('blue', 1)} />
        <Bars
          rows={[
            [9.5, 5.5, 4],
            [6.5, 13.5, 7],
          ]}
        />
        <Bars rows={[[6.5, 10, 7]]} color={c('blue', 3)} />
        <Keynote note={false} />
      </>
    ),
  },
}
