/**
 * The choice behind the **Location** row (`store-in-row.tsx` says what it offers), apart from the
 * row's fields: Home and New › 3D family read it without showing one.
 */
import { useState } from 'react'
import type { LocalDocumentRef } from '../platform/platform'
import { useDocumentFiles } from '../platform/platform-context'
import { PERSONAL_WORKSPACE, useActiveWorkspace } from '../shell/active-workspace'
import { usePreference } from '../shell/preferences/hooks'
import { setPreference } from '../shell/preferences/store'
import { useCloudDocuments } from './cloud-document'
import { useCloudWriteTargets } from './cloud-write-targets'
import { newInProjectTarget } from './project-home/new-in-project'
import { newProjectPlace, rememberedPlace } from './project-saved-in'

const LOCAL = 'local'

export interface StoreIn {
  /** The chosen organization's id; null: this browser (this computer). */
  orgId: string | null
  /** Moves the created document `id` to the chosen organization; resolves with an error or null. */
  create(id: string, kind: LocalDocumentRef['kind']): Promise<string | null>
}

export interface StoreInOptions {
  /**
   * The organization chosen until the person picks (null: this browser). Absent: the place of the
   * project a New dialog was asked from (`newInProjectTarget`), else the active workspace when the
   * person can create there (Personal: the personal organization), else this browser.
   */
  defaultOrgId?: string | null
  /** The row's title; Location by default. */
  title?: string
  /** This browser's option; This browser (This computer on desktop) by default. */
  localLabel?: string
}

/** The Location choice of a dialog creating a document; null when there is only this browser. */
export function useStoreIn(
  kind?: string,
  options: StoreInOptions = {},
): (StoreIn & { row: StoreInRowProps }) | null {
  const host = useCloudDocuments()
  const targets = useCloudWriteTargets(kind)
  const desktop = !!useDocumentFiles()
  const active = useActiveWorkspace()
  /** The person's pick; null until they pick. */
  const [chosen, setChosen] = useState<string | null>(null)
  if (!host || !targets.length) return null
  // L6 first: a project on this device (null) keeps this browser even in a team workspace.
  const projectPlace = projectPlaceOf(host, kind)
  const fallback =
    options.defaultOrgId !== undefined
      ? options.defaultOrgId
      : projectPlace !== undefined
        ? projectPlace
        : active === PERSONAL_WORKSPACE
          ? (targets.find((t) => t.organization.personal)?.organization.id ?? null)
          : active
  const wanted = chosen ?? fallback ?? LOCAL
  // An organization the person left while the dialog was open falls back to this browser.
  const orgId = targets.some((t) => t.organization.id === wanted) ? wanted : null
  return {
    orgId,
    create: async (id, kind) => {
      if (!orgId) return null
      try {
        // A project takes the documents at home in it along.
        await host.moveToOrganization(
          { id, kind },
          orgId,
          kind === 'project' ? { members: 'move' } : undefined,
        )
        return null
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    },
    row: {
      title: options.title ?? 'Location',
      value: orgId ?? LOCAL,
      onChange: setChosen,
      options: [
        {
          value: LOCAL,
          label: options.localLabel ?? (desktop ? 'This computer' : 'This browser'),
        },
        ...targets.map(({ organization }) => ({
          value: organization.id,
          // PP1: the personal workspace always reads Personal.
          label: organization.personal ? 'Personal' : organization.name,
        })),
      ],
    },
  }
}

/**
 * The workspace of the project a New dialog of `kind` was asked from (L6): its organization, null
 * for a project on this device; undefined when the dialog was not asked from a project.
 */
function projectPlaceOf(
  host: { status(id: string): { orgId: string } | null },
  kind: string | undefined,
): string | null | undefined {
  const projectId = newInProjectTarget(kind)
  return projectId ? (host.status(projectId)?.orgId ?? null) : undefined
}

/**
 * New project's **Saved in**: `useStoreIn` for a project, starting on the last place used (the
 * first time Personal when signed in), whose `create` remembers the place. `documents`: a project
 * made from documents, each one's workspace (null: on this device), which then decide the start
 * (`newProjectPlace`). Null where there is only this device.
 */
export function useProjectSavedIn(
  documents?: readonly (string | null)[],
): (StoreIn & { row: StoreInRowProps }) | null {
  const host = useCloudDocuments()
  const targets = useCloudWriteTargets('project')
  const remembered = usePreference('saving.newProjectPlace')
  const active = useActiveWorkspace()
  const defaultOrgId = newProjectPlace({
    active,
    remembered,
    workspaces: targets.map(({ organization }) => ({
      id: organization.id,
      personal: organization.personal,
    })),
    signedIn: !!host && !host.signedOut(),
    ...(documents && { documents }),
  })
  const storeIn = useStoreIn('project', {
    defaultOrgId,
    title: 'Saved in',
    // L1: a project is On this device.
    localLabel: 'On this device',
  })
  if (!storeIn) return null
  return {
    ...storeIn,
    create: async (id, kind) => {
      const refusal = await storeIn.create(id, kind)
      if (!refusal && !documents?.length)
        setPreference('saving.newProjectPlace', rememberedPlace(storeIn.orgId))
      return refusal
    },
  }
}

export interface StoreInRowProps {
  title: string
  value: string
  onChange(value: string): void
  options: readonly { value: string; label: string }[]
}
