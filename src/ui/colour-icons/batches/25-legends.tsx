import { Bars, c, type IconDrawings, R, Sheet } from '../kit'
import { TagLabel } from './05-sketch-annotate-b'

/** Legends: a sheet of swatches with their text, and one type's own drawing over its type mark. */
export const ICONS: IconDrawings = {
  'legend-view': {
    lg: () => (
      <>
        <Sheet x={3.5} y={1.5} w={25} h={29} />
        <rect x={7} y={6} width={3} height={8} fill={c('brick')} />
        <rect x={10} y={6} width={3} height={8} fill={c('core', 1)} />
        <rect x={13} y={6} width={3} height={8} fill={c('concrete')} />
        <rect x={6.5} y={5.5} width={9} height={9} stroke={c('slate', 'e')} />
        <R x={6.5} y={18.5} w={9} h={8} hue="wood" tone={1} />
        <Bars
          rows={[
            [18.5, 8, 7],
            [18.5, 12, 5],
            [18.5, 20.5, 7],
            [18.5, 24.5, 5],
          ]}
        />
      </>
    ),
    sm: () => (
      <>
        <Sheet x={1.5} y={0.5} w={13} h={15} />
        <rect x={3} y={3} width={2} height={4} fill={c('brick')} />
        <rect x={5} y={3} width={2} height={4} fill={c('core', 2)} />
        <rect x={3} y={9} width={4} height={4} fill={c('wood')} />
        <Bars
          rows={[
            [8, 4.5, 5],
            [8, 6.5, 3],
            [8, 10.5, 5],
            [8, 12.5, 3],
          ]}
        />
      </>
    ),
  },
  'legend-component': {
    lg: () => (
      <>
        <R x={1.5} y={2.5} w={29} h={6} hue="brick" />
        <R x={1.5} y={8.5} w={29} h={5} hue="core" tone={1} />
        <R x={1.5} y={13.5} w={29} h={3} hue="plaster" tone={1} />
        <TagLabel x={6.75} y={20.25} w={18.5} h={9} />
      </>
    ),
    sm: () => (
      <>
        <R x={0.5} y={1.5} w={15} h={3} hue="brick" />
        <R x={0.5} y={4.5} w={15} h={3} hue="core" tone={1} />
        <TagLabel x={3.5} y={9.5} w={9} h={5} />
      </>
    ),
  },
}
