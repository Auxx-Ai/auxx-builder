/**
 * The builder's part of the document library: New › Design and 3D family, the design template rows,
 * and Revit and AutoCAD files dropped on the list. The library is open code and Auxx PDF loads it,
 * so it imports none of them: the full app registers a loader (`src/app/closed-parts/library.ts`)
 * before it renders. With nothing registered the library lists no designs, families or design
 * templates.
 */
import { type ReactNode, useEffect, useState } from 'react'
import type { DocumentKind, LibraryEntry } from '../../persistence/library-entry'
import type { CloudOrganizationListing, Platform } from '../../platform/platform'
import type { WorkspaceId } from '../../shell/active-workspace'
import type { FileDropTarget } from '../../shell/ui/file-drop/targets'
import type { LibraryPlace } from '../library-places'

/** What the library hands its design template rows. */
export interface LibraryTemplateRowsContext {
  platform: Platform
  entries: readonly LibraryEntry[]
  organizations: readonly CloudOrganizationListing[]
  perform: (action: () => Promise<boolean>, close?: boolean) => Promise<void>
  onOpen: (id: string, kind: DocumentKind) => Promise<boolean>
  rename: (id: string, name: string) => void
  moveSubmenu: (entry: LibraryEntry) => ReactNode
  trash: (targets: readonly LibraryEntry[]) => void
  rowsDisabled: boolean
}

export interface LibraryBuilderContext extends LibraryTemplateRowsContext {
  /** The place shown, its organization, and the window's workspace. */
  place: LibraryPlace
  orgId: string | null
  workspace: WorkspaceId
  /** Closes the library. */
  close: () => void
}

export interface LibraryBuilder {
  /** New › 3D family: makes the family document in the place shown and opens it. */
  newFamily: () => Promise<void>
  /** The CAD files the list takes. */
  drop: FileDropTarget
  templateRows: {
    /** A design template's row menu. */
    entryMenu: (entry: LibraryEntry, disabled: boolean, running?: string) => ReactNode
    isAppliedDefault: (id: string) => boolean
    /** A row's secondary text after the Default badge. */
    withDefaultChip: (id: string, text: ReactNode) => ReactNode
    /** The built-in templates' rows heading Design Templates, those matching `query`. */
    builtins: (query: string, shown: boolean) => ReactNode[]
  }
}

/** The builder's part as a hook of the library; null where there is no builder. */
export type UseLibraryBuilder = (context: LibraryBuilderContext) => LibraryBuilder | null

/** The library without the builder. */
export const useNoLibraryBuilder: UseLibraryBuilder = () => null

/** The builder is registered but its code did not load: its documents are still listed. */
const useUnavailableLibraryBuilder: UseLibraryBuilder = () => null

let load: (() => Promise<UseLibraryBuilder>) | null = null
let loaded: UseLibraryBuilder | null = null

/** Registers the loader of the builder's part, before anything renders; null: none. */
export function registerLibraryBuilder(loader: (() => Promise<UseLibraryBuilder>) | null): void {
  load = loader
  loaded = null
}

/** The builder's part now: null while it is registered but not loaded yet. */
export const libraryBuilderNow = (): UseLibraryBuilder | null =>
  load ? loaded : useNoLibraryBuilder

/**
 * Loads the builder's part once. Should its code fail to load, the library lists the builder's
 * documents without these actions, and the next library mounted tries again.
 */
export async function loadLibraryBuilder(): Promise<UseLibraryBuilder> {
  if (!load) return useNoLibraryBuilder
  try {
    return (loaded ??= await load())
  } catch {
    return useUnavailableLibraryBuilder
  }
}

/**
 * The builder's part for a library being mounted, null until it is there. It loads with the closed
 * library already (every app keeps its library mounted), and never changes afterwards.
 */
export function useLibraryBuilderParts(): UseLibraryBuilder | null {
  const [builder, setBuilder] = useState(libraryBuilderNow)
  useEffect(() => {
    if (builder) return
    let current = true
    void loadLibraryBuilder().then((next) => {
      if (current) setBuilder(() => next)
    })
    return () => {
      current = false
    }
  }, [builder])
  return builder
}
