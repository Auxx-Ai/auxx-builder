/**
 * What Detect follows and where it stops: the options of the Detect split button. Named by what
 * Detect does, never by trade (DO12). The walk reads the option from its page
 * (`LineFollowPage.option`); the button and the memory keep the last one used (DO7).
 */

export const DETECT_FOLLOW_OPTIONS = ['line', 'outline', 'shapes', 'junction'] as const

export type DetectFollowOption = (typeof DETECT_FOLLOW_OPTIONS)[number]

/** DO8: today's behaviour until a real hand has used the others. */
export const DEFAULT_DETECT_FOLLOW_OPTION: DetectFollowOption = 'line'

export const DETECT_FOLLOW_OPTION_LABELS: Readonly<Record<DetectFollowOption, string>> =
  Object.freeze({
    line: 'Follow line',
    outline: 'Outline',
    shapes: 'Between shapes',
    junction: 'Every junction',
  })

/** The ▾ menu's second line (DO4). */
export const DETECT_FOLLOW_OPTION_DESCRIPTIONS: Readonly<Record<DetectFollowOption, string>> =
  Object.freeze({
    line: 'Along the drawn line to its corner or end',
    outline: 'Around the edge of a filled or hatched shape',
    shapes: 'Along a line or beam to the next shape that meets it',
    junction: 'To the next line that meets or crosses it',
  })

export const isDetectFollowOption = (value: unknown): value is DetectFollowOption =>
  typeof value === 'string' && (DETECT_FOLLOW_OPTIONS as readonly string[]).includes(value)
