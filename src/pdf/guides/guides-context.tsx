/**
 * The takeoff guides the PDF app shows (the Guide tile, the Guide section of a markup's Inspector,
 * the condition dialog's Guide entries): the library's company guides merged over their starters
 * (and the starters no company guide covers), read again when the library changes, with the
 * takeoff's project layers merged in. Lent to the Inspector and the condition dialog through a
 * context, so neither needs new props from the app.
 */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react'
import {
  editCompanyGuideEntry,
  type GuideDocument,
  type GuideEntryPatch,
  guideEditRefusal,
  type MergedGuide,
  type MergedGuideEntry,
  mergedLibraryGuides,
  newGuideRefusal,
  type TakeoffGuideState,
} from '../../guides'
import { usePlatform } from '../../platform/platform-context'
import { useCloudDocuments, useOrganizationRoles } from '../../ui/cloud-document'
import { useQuietState } from '../../ui/lib/quiet-state'

/** The company guides of the library (empty until read, and when they cannot be read). */
export function useCompanyGuides(): readonly GuideDocument[] {
  const { library } = usePlatform()
  const [guides, setGuides] = useQuietState<readonly GuideDocument[]>([])
  useEffect(() => {
    let latest = 0
    /** The list as read now. Unchanged (most saves are not guides'): the same array, no render. */
    const read = () => {
      const asked = ++latest
      const take = (list: readonly GuideDocument[]) => {
        if (asked === latest)
          setGuides((current) =>
            JSON.stringify(current) === JSON.stringify(list) ? current : list,
          )
      }
      library.readGuides().then(take, () => take([]))
    }
    read()
    // Another tab's saves, and this tab's (the Guide tile's edits).
    const others = library.subscribe(read)
    const own = library.subscribeOwnWrites(read)
    return () => {
      latest = -1
      others()
      own()
    }
  }, [library])
  return guides
}

/** The merged guides of the library, with `state`'s project layers. */
export function useMergedGuides(state: TakeoffGuideState | undefined): MergedGuide[] {
  const companies = useCompanyGuides()
  return useMemo(() => mergedLibraryGuides(companies, state), [companies, state])
}

/**
 * Why a guide adjustment (a note added for the job, or an entry the project changed) is not edited
 * in the Guide tile.
 */
const PROJECT_NOTE_REFUSAL = 'Guide adjustments are edited in the Project panel.'

export interface GuideEditing {
  /** Why `merged` of `guide` cannot be edited here, or null. */
  refusal(guide: MergedGuide, merged: MergedGuideEntry): string | null
  /** Sets the entry's fields in the company guide, saved as one revision; a refusal, or null. */
  edit(guide: MergedGuide, entryId: string, patch: GuideEntryPatch): Promise<string | null>
}

/**
 * Editing guide entries from the PDF app (the Guide tile): the company guide of the entry's
 * discipline, as the guide editor does, admins only for an organization guide (TG2). A discipline
 * that shows its starter alone gets a company guide on the first edit, as File › New › Guide makes.
 */
export function useGuideEditing(): GuideEditing {
  const { library } = usePlatform()
  const companies = useCompanyGuides()
  const cloud = useCloudDocuments()
  const roles = useOrganizationRoles()
  const subscribe = useCallback(
    (listener: () => void) => (cloud ? cloud.subscribe(listener) : () => {}),
    [cloud],
  )
  // Each company guide's role in its organization (empty: a guide of the local library).
  const roleKey = useSyncExternalStore(subscribe, () =>
    companies.map((guide) => cloud?.status(guide.documentId)?.role ?? '').join('\n'),
  )
  return useMemo(() => {
    const roleOf = new Map(companies.map((guide, at) => [guide, roleKey.split('\n')[at] || null]))
    const companyOf = (guide: MergedGuide) =>
      guide.company && companies.find((each) => each.documentId === guide.company?.documentId)
    const refusalOf = (guide: MergedGuide) => {
      const company = companyOf(guide)
      return company ? guideEditRefusal(roleOf.get(company)) : newGuideRefusal(roles)
    }
    return {
      refusal: (guide, merged) =>
        merged.origin === 'project' || Object.values(merged.fieldSources).includes('project')
          ? PROJECT_NOTE_REFUSAL
          : refusalOf(guide),
      async edit(guide, entryId, patch) {
        const refusal = refusalOf(guide)
        if (refusal) return refusal
        try {
          const { document, base } = editCompanyGuideEntry(guide, companyOf(guide), entryId, patch)
          await library.saveGuide(document, base)
          return null
        } catch (error) {
          return error instanceof Error ? error.message : String(error)
        }
      },
    }
  }, [companies, roleKey, roles, library])
}

export interface PdfGuidesPort {
  /** The merged guides of the active takeoff (project layers merged in). */
  guides: readonly MergedGuide[]
  /** Opens the Guide tile on an entry (the Inspector's Guide section). */
  openEntry(entryId: string): void
}

const PdfGuidesContext = createContext<PdfGuidesPort | null>(null)

export function PdfGuidesProvider({
  value,
  children,
}: {
  value: PdfGuidesPort
  children: ReactNode
}) {
  return <PdfGuidesContext.Provider value={value}>{children}</PdfGuidesContext.Provider>
}

/** The app's guides, or null outside the PDF app (the sections then read the library alone). */
export const usePdfGuides = (): PdfGuidesPort | null => useContext(PdfGuidesContext)
