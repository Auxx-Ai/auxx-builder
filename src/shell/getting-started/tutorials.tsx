/**
 * The tutorial registry: a `TutorialId` names a Guide dialog component
 * (`src/ui/components/guide.tsx`) that an app registers from its own module. One tutorial is open
 * at a time for the page; each app mounts `<TutorialHost app=… />` once, which shows the open
 * tutorial when it is that app's. Opened from the Help menu, the command palette and a step's Learn
 * more (`openTutorial`).
 */
import { type ComponentType, Suspense, useCallback, useSyncExternalStore } from 'react'
import type { GettingStartedApp, TutorialId } from './catalog'

/** What a tutorial component receives: a controlled Guide dialog. */
export interface TutorialProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export interface TutorialDefinition {
  readonly id: TutorialId
  readonly app: GettingStartedApp
  /** The Help menu and palette label: "Walls and openings". */
  readonly title: string
  /** The Guide dialog; may be `lazy(() => import(...))` (the host suspends with nothing shown). */
  readonly component: ComponentType<TutorialProps>
}

const tutorials = new Map<TutorialId, TutorialDefinition>()
let openId: TutorialId | null = null
const listeners = new Set<() => void>()
const notify = () => {
  for (const listener of listeners) listener()
}

/** Registers tutorials (replacing ones of the same id); returns the unregister. */
export function registerTutorials(definitions: readonly TutorialDefinition[]): () => void {
  for (const definition of definitions) {
    if (!definition.id.startsWith(`${definition.app}.`))
      throw new Error(`Tutorial "${definition.id}" must start with "${definition.app}.".`)
    tutorials.set(definition.id, definition)
  }
  notify()
  return () => {
    for (const definition of definitions)
      if (tutorials.get(definition.id) === definition) tutorials.delete(definition.id)
    if (openId && !tutorials.has(openId)) openId = null
    notify()
  }
}

export const findTutorial = (id: TutorialId): TutorialDefinition | undefined => tutorials.get(id)

/** The tutorials of `app` in registration order (for its Help menu actions). */
export const tutorialsFor = (app: GettingStartedApp): TutorialDefinition[] =>
  [...tutorials.values()].filter((definition) => definition.app === app)

/** Opens a tutorial; false (nothing opens) when the id is not registered. */
export function openTutorial(id: TutorialId): boolean {
  if (!tutorials.has(id)) return false
  openId = id
  notify()
  return true
}

export function closeTutorial(): void {
  if (openId === null) return
  openId = null
  notify()
}

/** The open tutorial's id, or null. */
export const openTutorialId = (): TutorialId | null => openId

export function subscribeTutorials(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** `openTutorial` for components (a stable function). */
export function useOpenTutorial(): (id: TutorialId) => boolean {
  return useCallback((id: TutorialId) => openTutorial(id), [])
}

/** Whether a tutorial is registered (re-rendering when the registry changes). */
export function useTutorialRegistered(id: TutorialId | undefined): boolean {
  return useSyncExternalStore(
    subscribeTutorials,
    () => (id ? tutorials.has(id) : false),
    () => (id ? tutorials.has(id) : false),
  )
}

/** Shows the open tutorial when it belongs to `app`. Mount once per app. */
export function TutorialHost({ app }: { app: GettingStartedApp }) {
  const id = useSyncExternalStore(subscribeTutorials, openTutorialId, openTutorialId)
  const definition = id ? tutorials.get(id) : undefined
  if (!definition || definition.app !== app) return null
  const Tutorial = definition.component
  return (
    <Suspense fallback={null}>
      <Tutorial
        open
        onOpenChange={(open) => {
          if (!open) closeTutorial()
        }}
      />
    </Suspense>
  )
}
