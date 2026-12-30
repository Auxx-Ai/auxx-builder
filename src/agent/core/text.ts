/** Small text helpers shared by the agent tools' messages. */

/** `count` and its noun: `1 level`, `3 levels` (`many` for an irregular plural). */
export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`
