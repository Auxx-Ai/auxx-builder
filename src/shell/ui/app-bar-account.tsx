/**
 * The account menu's place at the right end of the app bar. The shell knows nothing of the cloud:
 * the entry hands the menu to `startApp` (`src/app/app-root.tsx`), which provides it here, and both
 * apps' headers render whatever was provided. Nothing is provided in the Shopify embed and on
 * desktop until CL-4.
 *
 * The app bar has one menu at its end: the account menu when there is one, else the header's own.
 * Its first entries are the app's (Design settings or PDF settings, AI agents), which the header
 * hands to the account menu here (`AppBarMenuItems`), so the account menu shows them whatever the
 * sign-in state.
 */
import { createContext, type ReactNode, useContext } from 'react'

const AppBarAccountContext = createContext<ReactNode>(null)
/** The app's entries for the account menu: Settings first, then the rest, `last` at the end. */
export interface AppBarMenuItems {
  /** Settings. */
  items: ReactNode
  /** After Settings: the agent connection, Help. */
  rest?: ReactNode
  /** Last, above Sign out (or Sign in…), between separators of its own: Dark mode. */
  last?: ReactNode
}

const AppBarMenuItemsContext = createContext<AppBarMenuItems | null>(null)

export function AppBarAccountProvider({
  account,
  children,
}: {
  account: ReactNode
  children?: ReactNode
}) {
  return <AppBarAccountContext.Provider value={account}>{children}</AppBarAccountContext.Provider>
}

/** Whether an account menu was provided (it then holds the app's menu entries). */
export function useHasAppBarAccount(): boolean {
  const account = useContext(AppBarAccountContext)
  return account !== null && account !== undefined && account !== false
}

/**
 * The provided account menu, or nothing; `items` are the app's entries, first in its menu, `rest`
 * the app's entries after them and `last` the entry above Sign out.
 */
export function AppBarAccount({
  items,
  rest,
  last,
}: {
  items?: ReactNode
  rest?: ReactNode
  last?: ReactNode
}) {
  return (
    <AppBarMenuItemsContext.Provider value={items || rest || last ? { items, rest, last } : null}>
      {useContext(AppBarAccountContext)}
    </AppBarMenuItemsContext.Provider>
  )
}

/** The app's entries for the account menu (`DropdownMenuItem`s), or null. */
export function useAppBarMenuItems(): AppBarMenuItems | null {
  return useContext(AppBarMenuItemsContext)
}
