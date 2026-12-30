import { STAGE_COLORS } from '../../../ui/stage-colors'
import type { Kind } from './scene-items'

/**
 * How the building stage is painted: the look of Save for older Revit and the welcome screens, dark
 * in both themes.
 */
export interface Look {
  background: string
  /** The ground's lines. */
  grid: string
  shadow: number
  shadowColor: string
  /** How strongly box edges are drawn, 0 to 1, and in which color. */
  edge: number
  edgeColor: string
  model: Record<Kind, string>
  /** The rooms' colors while standing. */
  rooms: readonly string[]
}

/** The drawing's own colors, the same in every look: ink on white paper, rooms as in a takeoff. */
export const SHEET_COLORS: Record<Kind, string> = {
  slab: '#ffffff',
  column: '#1d2530',
  wall: '#2f3a47',
  core: '#1d2530',
  light: '#e5484d',
  room: '#a9cbf5',
}
export const ROOM_COLORS = [
  '#a9cbf5',
  '#c9b6f2',
  '#a8dcc4',
  '#f6cf9a',
  '#f3b8c4',
  '#a9cbf5',
  '#a8dcc4',
] as const

export const NIGHT: Look = {
  background: `radial-gradient(ellipse at 62% 48%, #2d3a49, ${STAGE_COLORS.ground} 45%, ${STAGE_COLORS.deep})`,
  grid: '#9eb8d1',
  shadow: 0.35,
  shadowColor: '#05080c',
  edge: 0.75,
  edgeColor: '#dcebfa',
  model: {
    slab: '#71859a',
    column: '#a7bacd',
    wall: '#8ea6be',
    core: STAGE_COLORS.newer,
    light: '#ffe3a0',
    room: '#5d7187',
  },
  rooms: ['#4f7fc4', '#7b6bb8', '#4f9e8c', '#b98f4c', '#a8677c', '#4f7fc4', '#4f9e8c'],
}
