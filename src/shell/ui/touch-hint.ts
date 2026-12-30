/** A key a finger cannot press, as the tools' prompts name them. */
const KEY =
  /\b(?:Esc|Escape|Enter|Shift|Tab|Space|Spacebar|Alt|Option|Ctrl|Backspace|Delete)\b|[⌘⌥⇧↵]/

/** Draw wall's first prompt: a finger may also draw the whole wall in one stroke. */
const WALL_START = /^Choose the first wall start\.(?: Negative coordinates are allowed\.)?/
/**
 * A tool's prompt for a finger (phone and tablet layout, PT8): "Click" reads "Tap", and the parts
 * that only say what a key does ("· Space: rotate a quarter turn", "Escape cancels.") go, since the
 * bar shows those keys as buttons. A prompt that is nothing but keys stays as it is.
 */
export function touchHint(prompt: string): string {
  const taps = prompt
    .replace(WALL_START, 'Tap or drag to draw a wall.')
    .replace(/,? or press Enter to skip\b/g, ', or tap Finish to skip')
    .replace(/\bpress (?:Enter|Escape to finish)\b/gi, 'tap Finish')
    .replace(/,? (?:or )?(?:press )?Escape to cancel\b/g, '')
    .replace(/\bPoint at (.+?), then click to\b/g, 'Tap $1 to')
    .replace(/\bPoint at\b/g, 'Tap')
    .replace(/\bClick\b/g, 'Tap')
    .replace(/\bclick(s?)\b/g, 'tap$1')
  const kept = taps
    .split(' · ')
    .map((part) =>
      part
        .split(/(?<=\.)\s+/)
        .filter((sentence) => !KEY.test(sentence))
        .join(' '),
    )
    .filter(Boolean)
    .join(' · ')
  return kept || taps
}
