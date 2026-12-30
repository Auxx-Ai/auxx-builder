/**
 * A link from an app's settings page to a Preferences page: the PDF's General page names where the
 * author name and Drawing tags went. Inside the shell only; outside it (the Shopify embed, UP18)
 * there is no Preferences section and it draws nothing.
 */
import type { ReactNode } from 'react'
import { Button } from '../../../ui/components/button'
import type { PreferencePageId } from '../../preferences'
import { useShellSlotsStore } from '../../shell-slots'

export function PreferencesLink({
  page,
  children,
}: {
  page: PreferencePageId
  children: ReactNode
}) {
  const store = useShellSlotsStore()
  if (!store) return null
  return (
    <Button
      variant="link"
      size="sm"
      className="h-auto p-0 text-xs"
      data-testid={`preferences-link-${page}`}
      onClick={() => store.settings.set({ section: 'preferences', preferencesPage: page })}
    >
      {children}
    </Button>
  )
}
