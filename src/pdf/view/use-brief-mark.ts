import { useCallback, useEffect, useState } from 'react'

/** A mark shown for `ms`: what it is `of`, and a `key` that a new one restarts it with. */
export function useBriefMark<T>(ms: number) {
  const [mark, setMark] = useState<{ of: T; key: number } | null>(null)
  const show = useCallback(
    (of: T) => setMark((current) => ({ of, key: (current?.key ?? 0) + 1 })),
    [],
  )
  useEffect(() => {
    if (!mark) return
    const timer = setTimeout(() => setMark(null), ms)
    return () => clearTimeout(timer)
  }, [mark, ms])
  return [mark, show] as const
}
