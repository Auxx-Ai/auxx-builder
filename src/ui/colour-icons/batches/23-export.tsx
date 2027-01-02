import type { ReactNode } from 'react'
import {
  Arrow,
  Box,
  c,
  Face,
  type Hue,
  type IconDrawings,
  isoFit,
  Path3,
  R,
  rect,
  Sheet,
  solid,
} from '../kit'

/**
 * Export: File › Export's page and outgoing arrow, with a plate for the format. The plates differ
 * by hue and motif: a building (Revit), an open cube (IFC), the letters (PDF), a drawn polyline
 * (DXF), "3D" (3D model). The 3D formats show what each file is for.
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

const cubeFit = isoFit([0, 0, 0, 10, 10, 10])
const cubeFitS = isoFit([0, 0, 0, 10, 10, 10], 16)

/** A projection with its drawing shrunk and moved, for a motif inside a plate. */
const placed = (x: number, y: number, k: number, children: ReactNode) => (
  <g transform={`translate(${x} ${y}) scale(${k})`}>{children}</g>
)

/** GLB: a cube whose faces carry different materials. */
const glb = (small: boolean) => {
  const p = small ? cubeFitS : cubeFit
  return (
    <>
      <Box p={p} b={[0, 0, 0, 10, 10, 10]} hue="blue" top="gold" />
      <Face
        p={p}
        at={{ x: 10 }}
        points={rect(0, 0, 10, 10)}
        fill={c('brick', 2)}
        stroke={c('brick', 'e')}
      />
      {!small && (
        <>
          <Path3
            p={p}
            v={[
              [10, 0, 3.3],
              [10, 10, 3.3],
            ]}
            stroke={c('brick', 0)}
            strokeWidth={0.9}
          />
          <Path3
            p={p}
            v={[
              [10, 0, 6.6],
              [10, 10, 6.6],
            ]}
            stroke={c('brick', 0)}
            strokeWidth={0.9}
          />
          <Path3
            p={p}
            v={[
              [10, 5, 0],
              [10, 5, 3.3],
            ]}
            stroke={c('brick', 0)}
            strokeWidth={0.9}
          />
          <Path3
            p={p}
            v={[
              [10, 3, 3.3],
              [10, 3, 6.6],
            ]}
            stroke={c('brick', 0)}
            strokeWidth={0.9}
          />
          <Path3
            p={p}
            v={[
              [10, 7, 6.6],
              [10, 7, 10],
            ]}
            stroke={c('brick', 0)}
            strokeWidth={0.9}
          />
        </>
      )}
    </>
  )
}
/** USDZ: a cube between the corner marks of a camera looking at a room. */
const usdz = (small: boolean) => {
  const g = small ? 16 : 32
  const a = small ? 1 : 2
  const n = small ? 3.5 : 7
  const b = g - a
  return (
    <>
      {placed(
        g * 0.16,
        g * 0.16,
        0.68,
        <Box p={small ? cubeFitS : cubeFit} b={[0, 0, 0, 10, 10, 10]} hue="teal" />,
      )}
      <path
        d={`M${a} ${a + n} V${a} H${a + n} M${b - n} ${a} H${b} V${a + n} M${b} ${b - n} V${b} H${b - n} M${a + n} ${b} H${a} V${b - n}`}
        stroke={c('slate', 3)}
        strokeWidth={small ? 1.5 : 2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </>
  )
}
/** STL: a printer's nozzle over a half-printed cube of layers. */
const stl = (small: boolean) => {
  const p = small ? isoFit([0, 0, 0, 10, 10, 5], 16) : isoFit([0, 0, 0, 10, 10, 5])
  const layers = small ? [0, 2] : [0, 1.3, 2.6]
  const t = small ? 2 : 1.3
  return (
    <>
      <g transform={small ? 'translate(0 2)' : 'translate(0 4)'}>
        {layers.map((z) => (
          <Box key={z} p={p} b={[0, 0, z, 10, 10, z + t]} hue="orange" shine={false} />
        ))}
      </g>
      {small ? (
        <path
          d="M5.5 0.5 H10.5 V4 L8.75 6.5 H7.25 L5.5 4 Z"
          fill={c('slate', 2)}
          stroke={c('slate', 'e')}
        />
      ) : (
        <>
          <path
            d="M11.5 1 H20.5 V8 L17.5 13 H14.5 L11.5 8 Z"
            fill={c('slate', 2)}
            stroke={c('slate', 'e')}
          />
          <path d="M11.5 4.5 H20.5" stroke={c('slate', 0)} strokeWidth={1} />
        </>
      )}
    </>
  )
}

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
  'export-3d': {
    lg: () =>
      big(
        'violet',
        <path
          {...line}
          strokeWidth={2}
          strokeLinecap="butt"
          d="M6.5 11 H11.5 V18 H6.5 M7.5 14.5 H11.5 M15.5 18 V11 H17.5 A3.5 3.5 0 0 1 17.5 18 Z"
        />,
      ),
    sm: () =>
      little(
        'violet',
        <path
          {...line}
          strokeWidth={1.1}
          strokeLinecap="butt"
          d="M2.5 5 H5.5 V9 H2.5 M3.25 7 H5.5 M7.5 9 V5 H8.5 A2 2 0 0 1 8.5 9 Z"
        />,
      ),
  },
  'format-glb': { lg: () => glb(false), sm: () => glb(true) },
  'format-usdz': { lg: () => usdz(false), sm: () => usdz(true) },
  'format-stl': { lg: () => stl(false), sm: () => stl(true) },
}
