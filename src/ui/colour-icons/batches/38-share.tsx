import { Arrow, c, type IconDrawings, R, solid } from '../kit'
import { Chain } from './04-organize-manage-b'
import { FrontHouse } from './14-sidebar-documents'

/** A browser window: paper under a blue title bar with its three buttons. */
const browser = (
  <>
    <R x={1.5} y={2.5} w={29} h={24} r={2} hue="paper" tone={1} />
    <path
      {...solid('blue', 3)}
      d="M1.5 8.5 V4.5 Q1.5 2.5 3.5 2.5 H28.5 Q30.5 2.5 30.5 4.5 V8.5 Z"
    />
    {[5, 8.5, 12].map((x) => (
      <circle key={x} cx={x} cy={5.5} r={1.1} fill={c('paper', 1)} />
    ))}
  </>
)
const browserS = (
  <>
    <R x={0.5} y={0.5} w={15} h={13} r={1} hue="paper" tone={1} />
    <path d="M1 4 V1.5 Q1 1 1.5 1 H14.5 Q15 1 15 1.5 V4 Z" fill={c('blue', 3)} />
  </>
)

const CLOUD = 'M8.5 24.5 H23.5 A7 7 0 0 0 25 10.7 A9.5 9.5 0 0 0 7.2 11.6 A6.6 6.6 0 0 0 8.5 24.5 Z'
const CLOUD_S =
  'M4.25 12 H11.75 A3.5 3.5 0 0 0 12.5 5.1 A4.75 4.75 0 0 0 3.6 5.6 A3.25 3.25 0 0 0 4.25 12 Z'

/** The steps of the Share dialog. */
export const ICONS: IconDrawings = {
  /** The design in a browser, and its link. */
  'share-link': {
    lg: () => (
      <>
        {browser}
        <FrontHouse cx={11.5} y={10.5} w={16} h={14} />
        <Chain x={22.5} y={22.5} l={19} />
      </>
    ),
    sm: () => (
      <>
        {browserS}
        <FrontHouse cx={5.5} y={5} w={8} h={7} />
        <Chain x={10.75} y={10.75} l={11} />
      </>
    ),
  },
  /** Through an open door. */
  'share-sign-in': {
    lg: () => (
      <>
        <R x={11.5} y={1.5} w={19} h={29} r={1.5} hue="slate" tone={1} />
        <rect x={15.5} y={5.5} width={11} height={25} {...solid('device', 3)} />
        <path {...solid('wood')} d="M26.5 5.5 L19.5 8.5 V30.5 H26.5 Z" />
        <circle cx={21.75} cy={19.5} r={1.1} fill={c('gold', 1)} />
        <Arrow from={[1, 18]} to={[18, 18]} w={5} head={9} />
      </>
    ),
    sm: () => (
      <>
        <R x={5.5} y={0.5} w={10} h={15} r={0.75} hue="slate" tone={1} />
        <rect x={8} y={3} width={5} height={12} fill={c('device', 3)} />
        <path d="M13 3 L10 4.5 V15 H13 Z" fill={c('wood')} />
        <Arrow from={[0.5, 9]} to={[9, 9]} w={2.5} head={4.5} />
      </>
    ),
  },
  /** Up into the cloud. */
  'share-save': {
    lg: () => (
      <>
        <path {...solid('blue', 1)} d={CLOUD} />
        <Arrow from={[16, 30.5]} to={[16, 11.5]} w={5} head={9} />
      </>
    ),
    sm: () => (
      <>
        <path {...solid('blue', 1)} d={CLOUD_S} />
        <Arrow from={[8, 15.5]} to={[8, 5.5]} w={2.5} head={4.5} />
      </>
    ),
  },
}
