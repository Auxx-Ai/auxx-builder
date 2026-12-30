/**
 * The way to the help center every app reaches through the shell: Help › Help center and the home
 * screen's row call `openHelpCenter`; the router registers the navigation
 * (`src/app/help-center-navigation.ts`), as the way home does (`./home.ts`). Targets without a
 * router (the Shopify embed) register none, so no entry shows there.
 *
 * The articles are the help page's own chunk (`src/help/`): nothing here may import them.
 */

/** The help center's address. */
export const HELP_CENTER_ROUTE = '/help'

/** The products an app can open the help center at (`HelpProduct` in `src/help/model.ts`). */
export type HelpCenterProduct = 'start' | 'builder' | 'pdf' | 'estimator'

let navigator: ((href: string) => void) | null = null

/** The router's navigation to a help address; returns the unregister. */
export function registerHelpCenterNavigator(next: (href: string) => void): () => void {
  navigator = next
  return () => {
    if (navigator === next) navigator = null
  }
}

/** Whether there is a help center to open (a router registered its navigation). */
export const helpCenterAvailable = (): boolean => navigator !== null

/** Opens the help center in place, at `product`'s articles; nothing without a router. */
export function openHelpCenter(product?: HelpCenterProduct): void {
  navigator?.(product ? `${HELP_CENTER_ROUTE}/${product}` : HELP_CENTER_ROUTE)
}
