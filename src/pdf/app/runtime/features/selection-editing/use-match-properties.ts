/**
 * Match properties' React side: the painter's state, the remembered options and the painter's three
 * effects, with the root's dependency arrays and in its order.
 *
 * Effects: `[toolHost.toolId, modifyState.session]` (M, kept as a React effect) and the
 * capture-phase Escape listener `[painter.active, shown]` (R until PA-6g). The painter's end on a
 * tab change is the last `tabChange` cancel step of `tools-sessions`.
 */
import { useEffect } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import { usePersistedPreference } from '../../../../../ui/preference-storage'
import type { PdfMatchOptions } from '../../../../commands/match-properties'
import { pdfFormatPainter, usePdfFormatPainter } from '../../../../edit'
import { readMatchOptions, writeMatchOptions } from '../../../../settings/match-properties'
import { listenAppWindows } from '../../../../../app-windows/listen'
import { pdfKeyIgnored } from '../../../keys'
import type { PdfAppRuntime } from '../../core'
import { type MatchPropertiesFeatureDeps, matchPropertiesFeature } from './match-properties'

/** What the root passes (all declared above the hook). */
export interface MatchPropertiesInput extends Omit<MatchPropertiesFeatureDeps, 'matchOptions'> {
  toolHost: { readonly toolId: string | null }
  modifyState: { readonly session: unknown }
  /** The app is shown (`usePdfKeepAlive`). */
  shown: boolean
}

export function useMatchProperties(runtime: PdfAppRuntime, input: MatchPropertiesInput) {
  const painter = usePdfFormatPainter()
  const [matchOptions, setMatchOptions] = usePersistedPreference<PdfMatchOptions>(
    readMatchOptions,
    writeMatchOptions,
  )
  const { toolHost, modifyState, shown, ...commandDeps } = input
  const api = useRuntimeFeature(runtime, matchPropertiesFeature, { ...commandDeps, matchOptions })
  // The painter ends when a tool or a modify tool starts (and with the tab: `tools-sessions`).
  useEffect(() => {
    if (toolHost.toolId || modifyState.session) pdfFormatPainter().end()
  }, [toolHost.toolId, modifyState.session])
  // Escape steps back in Match properties (before it would clear the selection).
  useEffect(() => {
    if (!painter.active || !shown) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || pdfKeyIgnored(event)) return
      event.preventDefault()
      event.stopPropagation()
      // Escape with a source drops it; a second Escape ends (as Match Type in the builder).
      if (pdfFormatPainter().get().sample) pdfFormatPainter().drop()
      else pdfFormatPainter().end()
    }
    return listenAppWindows('window', 'keydown', onKeyDown, true)
  }, [painter.active, shown])
  return {
    painter,
    matchOptions,
    setMatchOptions,
    startFormatPainter: api.startFormatPainter,
    formatPainterClick: api.formatPainterClick,
    formatPainterMarquee: api.formatPainterMarquee,
  }
}
