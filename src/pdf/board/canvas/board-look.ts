/**
 * The board canvas's look: colours in light and dark, grip sizes and the pointer's thresholds. Read
 * by the painter (`painter.ts`) and the tools (`tools/`); nothing here is saved.
 */
export const BOARD_LOOK = Object.freeze({
  light: {
    background: '#e9eaec',
    paper: '#ffffff',
    outline: '#9aa0a8',
    caption: '#4b5563',
    selection: '#4c8de8',
    hover: '#8ab6f2',
    error: '#d9480f',
  },
  dark: {
    background: '#1d1f23',
    paper: '#ffffff',
    outline: '#5b6270',
    caption: '#c4c9d1',
    selection: '#79b4ff',
    hover: '#b3d3ff',
    error: '#ff8a5c',
  },
  /** Grip squares and the turn grip, CSS px. */
  gripPx: 8,
  turnOffsetPx: 22,
  /** Shift turns in steps of, degrees; without Shift the right angles attract within. */
  turnStepDeg: 15,
  turnAttractDeg: 2,
  /** A press moves this far before it drags, CSS px. */
  dragStartPx: 4,
  captionPx: 11,
})

/** A session's marquee painted on the canvas: the colors of `.marquee-overlay` (`styles.css`). */
export const MARQUEE_LOOK = Object.freeze({
  window: { line: '#347bd7', fill: '#347bd71a', label: '#2761a9', labelFill: '#f7faffed' },
  crossing: { line: '#26946b', fill: '#26946b26', label: '#197350', labelFill: '#f0fff7ed' },
  /** A crossing's dash and gap, CSS px. */
  dash: [4, 3],
})

/** The colours of one theme. */
export type BoardColors = (typeof BOARD_LOOK)['light']

export const boardColors = (dark: boolean): BoardColors =>
  dark ? BOARD_LOOK.dark : BOARD_LOOK.light
