import { createContext, type ReactNode, useContext } from 'react'
import type { AgentClientSetupHost } from './agent-clients'
import type { Platform } from './platform'

const PlatformContext = createContext<Platform | null>(null)

/** Hands the entry's platform (`src/app/main-*.tsx`) to everything below it. */
export function PlatformProvider({
  platform,
  children,
}: {
  platform: Platform
  children?: ReactNode
}) {
  return <PlatformContext.Provider value={platform}>{children}</PlatformContext.Provider>
}

/**
 * The platform's documents as files (desktop only), or undefined: elsewhere and outside a
 * `PlatformProvider` (a dialog rendered on its own), so desktop-only rows need no provider.
 */
export function useDocumentFiles(): Platform['documentFiles'] {
  return useContext(PlatformContext)?.documentFiles
}

/**
 * The desktop app's one-click setup of the AI apps, or undefined: on the web and outside a
 * `PlatformProvider`, so the cloud's Connect MCP needs no provider.
 */
export function useAgentClientSetup(): AgentClientSetupHost | undefined {
  return useContext(PlatformContext)?.agentEndpoint?.clients
}

/**
 * The platform's cloud documents, or undefined: without a cloud and outside a `PlatformProvider`,
 * so a dialog rendered on its own needs no provider.
 */
export function useCloudDocumentsHost(): Platform['cloudDocuments'] {
  return useContext(PlatformContext)?.cloudDocuments
}

/**
 * The platform's cloud backend, or undefined: without a cloud and outside a `PlatformProvider`. The
 * apps use only its types (`Cloud.rooms`), never cloud code.
 */
export function usePlatformCloud(): Platform['cloud'] {
  return useContext(PlatformContext)?.cloud
}

/**
 * This computer's own structural solver (desktop only), or undefined: elsewhere and outside a
 * `PlatformProvider`, where a solve goes over HTTP.
 */
export function useOfflineAnalyticalSolver(): Platform['offlineAnalyticalSolver'] {
  return useContext(PlatformContext)?.offlineAnalyticalSolver
}

/** The platform's library, or undefined outside a `PlatformProvider`. */
export function usePlatformLibrary(): Platform['library'] | undefined {
  return useContext(PlatformContext)?.library
}

/** The platform's project sheets, or undefined outside a `PlatformProvider`. */
export function usePlatformSheets(): Platform['projectSheets'] | undefined {
  return useContext(PlatformContext)?.projectSheets
}

/** The platform of this page; throws outside a `PlatformProvider`. */
export function usePlatform(): Platform {
  const platform = useContext(PlatformContext)
  if (!platform) throw new Error('usePlatform needs a PlatformProvider (src/app/main-*.tsx).')
  return platform
}

/**
 * The platform's project sheet storage, or null outside a `PlatformProvider`: sheet files read for
 * references.
 */
export function useProjectSheetStorage(): Platform['projectSheets'] | null {
  return useContext(PlatformContext)?.projectSheets ?? null
}

/**
 * The platform's project folders, or undefined: on the web, in the embed, in a desktop app whose
 * preload lacks them and outside a `PlatformProvider`.
 */
export function useProjectFolderHost(): Platform['projectFolders'] {
  return useContext(PlatformContext)?.projectFolders
}
