import { createContext, type ReactNode, useContext, useMemo } from 'react'
import {
  type InspectorSectionsStore,
  inspectorSectionsStore,
} from '../inspector-sections-preference'

/**
 * Where collapsible `Section`s remember their open state (panel state plan): an Inspector host
 * wraps its body in a scope (`builder.inspector`, `pdf.inspector`, `estimator.inspector`); a
 * section inside it saves under `<scope>/<id>`. Outside a scope, and in dialogs and popovers opened
 * from an Inspector (their content resets the scope, since a portal keeps the React tree's
 * context), sections behave as before and save nothing.
 */
export interface SectionStateScopeValue {
  name: string
  store: InspectorSectionsStore
}

const SectionStateScopeContext = createContext<SectionStateScopeValue | null>(null)

export function SectionStateScope({
  name,
  store,
  children,
}: {
  name: string
  /** Default: the browser tab's shared store. */
  store?: InspectorSectionsStore
  children?: ReactNode
}) {
  const resolved = store ?? inspectorSectionsStore()
  const value = useMemo(() => ({ name, store: resolved }), [name, resolved])
  return (
    <SectionStateScopeContext.Provider value={value}>{children}</SectionStateScopeContext.Provider>
  )
}

/** Content that never remembers sections (dialogs, popovers), even when opened in a scope. */
export function NoSectionStateScope({ children }: { children?: ReactNode }) {
  return (
    <SectionStateScopeContext.Provider value={null}>{children}</SectionStateScopeContext.Provider>
  )
}

export function useSectionStateScope(): SectionStateScopeValue | null {
  return useContext(SectionStateScopeContext)
}

/**
 * The key a section saves under: `<scope>/<stateId ?? title>` for a collapsible, uncontrolled
 * section in a scope; none for a controlled one, one that cannot collapse, one outside a scope, or
 * one with neither a `stateId` nor a string title.
 */
export function sectionStateKey(
  scope: string | undefined,
  section: { stateId?: string; title?: ReactNode; collapsible: boolean; controlled: boolean },
): string | undefined {
  if (!scope || !section.collapsible || section.controlled) return undefined
  const id = section.stateId ?? (typeof section.title === 'string' ? section.title : undefined)
  return id ? `${scope}/${id}` : undefined
}

/**
 * A remembered section's open state: an open for this mount (`session`: `reveal` while true, the
 * open on enabling its switch; never saved), else the saved choice, else the default.
 */
export function resolveSectionOpen({
  session,
  saved,
  defaultOpen,
}: {
  session: boolean | undefined
  saved: boolean | undefined
  defaultOpen: boolean
}): boolean {
  return session ?? saved ?? defaultOpen
}
