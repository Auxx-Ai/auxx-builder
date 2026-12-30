import { useEffect, useState } from 'react'
import { onFontMetricsLoaded } from '../../geometry/text-fonts'

/**
 * Counts the font metrics tables loaded since mount: a dependency that draws text laid out before
 * its metrics came again.
 */
export function useFontMetricsVersion(): number {
  const [version, setVersion] = useState(0)
  useEffect(() => onFontMetricsLoaded(() => setVersion((v) => v + 1)), [])
  return version
}
