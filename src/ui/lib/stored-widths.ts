/**
 * The column widths saved as `text` (stored JSON, numbers by column key): every finite number is
 * kept and anything else is dropped, so a missing, broken or foreign record reads as no widths.
 */
export function parseStoredWidths(text: string | null): Record<string, number> {
  try {
    const stored: unknown = JSON.parse(text ?? '{}')
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
    const widths: Record<string, number> = {}
    for (const [key, width] of Object.entries(stored))
      if (typeof width === 'number' && Number.isFinite(width)) widths[key] = width
    return widths
  } catch {
    return {}
  }
}
