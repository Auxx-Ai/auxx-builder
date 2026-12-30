/**
 * What an entry adds to a Preferences page below its cards: the desktop entry's Files card on
 * Saving & startup (the default PDF app). The shell knows nothing of the platform: the entry hands
 * the nodes to `startApp` (`src/app/app-root.tsx`), which provides them here, as the AI agents
 * setting's extra (`agent-settings-extra.tsx`).
 */
import { createContext, type ReactNode, useContext } from 'react'
import type { PreferencePageId } from '../../preferences'

export type PreferencePageExtras = Partial<Record<PreferencePageId, ReactNode>>

const PreferencePageExtrasContext = createContext<PreferencePageExtras>({})

export function PreferencePageExtrasProvider({
  extras,
  children,
}: {
  extras: PreferencePageExtras
  children?: ReactNode
}) {
  return (
    <PreferencePageExtrasContext.Provider value={extras}>
      {children}
    </PreferencePageExtrasContext.Provider>
  )
}

/** The provided addition to page `id`, or null. */
export function usePreferencePageExtra(id: PreferencePageId): ReactNode {
  return useContext(PreferencePageExtrasContext)[id] ?? null
}
