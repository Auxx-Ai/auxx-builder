import type { ReactNode } from 'react'
import { Arrow, c, type Hue, type IconDrawings, R, Sheet, solid } from '../kit'

/**
 * Export: File › Export's page and outgoing arrow, with a plate for the format. The plates differ by
 * hue and motif: a building (Revit), an open cube (IFC), the letters (PDF), a drawn polyline (DXF).
 */
const line = { stroke: c('paper', 0), fill: 'none' }

const big = (hue: Hue, motif: ReactNode) => (
  <>
    <Sheet x={3.5} y={1.5} w={20} h={29} fold={5} />
    <R x={1.5} y={7.5} w={24} h={14} r={1.5} hue={hue} />
    {motif}
    <Arrow from={[9, 25.75]} to={[31, 25.75]} w={3.5} head={7} />
  </>
)
const little = (hue: Hue, motif: ReactNode) => (
  <>
    <Sheet x={1.5} y={0.5} w={10} h={15} fold={3} />
    <R x={0.5} y={3.5} w={12} h={7} r={0.5} hue={hue} />
    {motif}
    <Arrow from={[5, 13]} to={[16, 13]} w={2} head={4} />
  </>
)

export const ICONS: IconDrawings = {
  'export-revit': {
    lg: () =>
      big(
        'blue',
        <>
          <path d="M6 19.5 V12 L12.5 9.25 V19.5 Z" fill={c('blue', 0)} />
          <path d="M14 19.5 V12.5 H21 V19.5 Z" fill={c('blue', 1)} />
          <path
            d="M8 14 H10.5 M8 17 H10.5 M16 15 H19 M16 17.5 H19"
            stroke={c('blue', 3)}
            strokeWidth={1.25}
            strokeLinecap="butt"
          />
        </>,
      ),
    sm: () =>
      little('blue', <path d="M3 10 V6 L6 4.5 V10 Z M7 10 V6.5 H10 V10 Z" fill={c('paper', 0)} />),
  },
  'export-ifc': {
    lg: () =>
      big(
        'teal',
        <path
          {...line}
          strokeWidth={1.75}
          d="M13.5 9.5 L19 12 V17.25 L13.5 19.75 L8 17.25 V12 Z M8 12 L13.5 14.5 L19 12 M13.5 14.5 V19.75"
        />,
      ),
    sm: () =>
      little(
        'teal',
        <>
          <path d="M6.5 4.25 L9.75 5.5 V8.5 L6.5 9.9 L3.25 8.5 V5.5 Z" fill={c('paper', 0)} />
          <path d="M4 5.9 L6.5 6.9 L9 5.9 M6.5 6.9 V9" stroke={c('teal', 3)} />
        </>,
      ),
  },
  'export-pdf': {
    lg: () =>
      big(
        'red',
        <path
          {...line}
          strokeWidth={1.8}
          d="M5 17.5 V11.5 H7 A1.75 1.75 0 0 1 7 15 H5 M11.25 11.5 V17.5 H12.5 A3 3 0 0 0 12.5 11.5 Z M18.75 17.5 V11.5 H22.25 M18.75 14.5 H21.5"
        />,
      ),
    sm: () =>
      little(
        'red',
        <path {...line} strokeWidth={1} strokeLinecap="butt" d="M3 5.5 H10 M3 7.5 H10 M3 9 H7" />,
      ),
  },
  'export-dxf': {
    lg: () =>
      big(
        'magenta',
        <>
          <path {...line} strokeWidth={1.75} d="M6 18 V11 H13.5 L20.5 18 Z" />
          {[
            [6, 18],
            [6, 11],
            [13.5, 11],
            [20.5, 18],
          ].map(([x, y]) => (
            <rect
              key={`${x}-${y}`}
              x={x! - 1.5}
              y={y! - 1.5}
              width={3}
              height={3}
              {...solid('paper', 0)}
              stroke={c('magenta', 'e')}
              strokeWidth={0.8}
            />
          ))}
        </>,
      ),
    sm: () => little('magenta', <path {...line} strokeWidth={1.25} d="M3.25 9 V5 H6 L10 9 Z" />),
  },
}
