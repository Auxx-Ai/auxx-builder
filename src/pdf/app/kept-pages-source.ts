import type { PdfPageOperations, PdfPageScaleOperations, PdfPagesSource } from './ports'

/** Keep callbacks' identities while always invoking the latest render's implementation. */
function keptMethods<T extends object>(valueFunctions: readonly string[] = []) {
  let latest: T | undefined
  let kept: T | undefined
  const methods = new Map<string, (...args: unknown[]) => unknown>()
  return (next: T | undefined): T | undefined => {
    latest = next
    if (!next) return (kept = undefined)
    const values = Object.fromEntries(
      Object.entries(next).map(([key, value]) => {
        if (typeof value !== 'function' || valueFunctions.includes(key)) return [key, value]
        let method = methods.get(key)
        if (!method) {
          method = (...args) => {
            const current = latest as Record<string, unknown> | undefined
            const run = current?.[key]
            return typeof run === 'function' ? run.apply(current, args) : undefined
          }
          methods.set(key, method)
        }
        return [key, method]
      }),
    ) as T
    if (
      !kept ||
      Object.keys(kept).length !== Object.keys(values).length ||
      Object.entries(values).some(
        ([key, value]) => !Object.is((kept as Record<string, unknown>)[key], value),
      )
    )
      kept = values
    return kept
  }
}

const SOURCE_FIELDS = [
  'document',
  'presentation',
  'reader',
  'contentOf',
  'goToPage',
  'runCommand',
  'pages',
  'revealPage',
  'scales',
  'activeConditionId',
  'projectSheets',
  'capabilities',
  'browserState',
  'reading',
] as const satisfies readonly (keyof PdfPagesSource)[]

/**
 * A memo boundary for one Pages/Sheets browser. Camera pan/zoom is not a browser input; page,
 * rotation, layer visibility, document data and every other displayed value still are.
 * Handlers and nested page/scale operations forward to the latest source, including after a
 * change of active tile, so keeping a row mounted never keeps an old command closure.
 */
export function createPagesBrowserSourceKeeper() {
  // contentOf's identity is a content-version key for thumbnails, not just an event handler.
  const keepSource = keptMethods<PdfPagesSource>(['contentOf'])
  const keepPages = keptMethods<PdfPageOperations>()
  const keepScales = keptMethods<PdfPageScaleOperations>()
  const keepReveal = keptMethods<NonNullable<PdfPagesSource['revealPage']>>()
  let presentation: PdfPagesSource['presentation'] | undefined
  return (source: PdfPagesSource): PdfPagesSource => {
    if (
      !presentation ||
      Object.keys(presentation).length !== Object.keys(source.presentation).length ||
      Object.entries(source.presentation).some(
        ([key, value]) =>
          key !== 'camera' &&
          !Object.is((presentation as unknown as Record<string, unknown>)[key], value),
      )
    )
      presentation = source.presentation
    const next = Object.fromEntries(
      SOURCE_FIELDS.filter((key) => key in source).map((key) => [key, source[key]]),
    ) as unknown as PdfPagesSource
    next.presentation = presentation
    next.pages = keepPages(source.pages)
    next.scales = keepScales(source.scales)
    next.revealPage = keepReveal(source.revealPage)
    return keepSource(next)!
  }
}
