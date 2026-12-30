/**
 * The typed factor of the badge: a plain positive decimal with a decimal point (`2`, `0.5`, `.5`),
 * or a percentage (`150%`), with surrounding spaces ignored. Null for everything else: zero, a
 * negative or non-finite value, a decimal comma (as `parseDegrees` and `parseLength`), exponents,
 * arithmetic and empty text.
 */
export function parseScaleFactor(text: string): number | null {
  const match = /^\+?(\d+(?:\.\d*)?|\.\d+)\s*(%?)$/.exec(text.trim())
  if (!match) return null
  const factor = match[2] ? Number(match[1]) / 100 : Number(match[1])
  return Number.isFinite(factor) && factor > 0 ? factor : null
}
