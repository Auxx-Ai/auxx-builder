/**
 * The entry of Auxx PDF as its own desktop app (`pdf.html`): the PDF app, boards and projects on
 * the desktop platform, with no cloud and no account. Nothing here may reach closed code
 * (`scripts/open-pdf-reach.mjs`).
 *
 * Analytics: a build without `VITE_AUXX_PDF_ANALYTICS_URL` has nothing to turn on and shows no
 * choice; with it, nothing is recorded or sent until the person turns it on in Preferences.
 */
// First: the preference defaults, before any module reads a preference.
import './preference-defaults'
import React, { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { useAgentWebMcp } from '../agent/core/webmcp'
import { useAgentWindowApi } from '../agent/core/window-api'
import { setAnalyticsOffer, startAnalytics } from '../analytics'
import { APP_VERSION } from '../config/app-info'
import { desktopPlatform } from '../platform/desktop/desktop-platform'
import { PlatformProvider, usePlatform } from '../platform/platform-context'
import { PreferencePageExtrasProvider } from '../shell/ui/preferences/page-extras'
import { toast } from '../ui/components/sonner'
import { TooltipProvider } from '../ui/components/tooltip'
import { guardCanvasClicks } from '../ui/lib/covered-press'
import { restoreTheme } from '../ui/lib/theme'
import { AgentEndpoint } from './agent-endpoint'
import { NewVersionSection } from './new-version-section'
import { reportWindow } from './report-window'
import { pdfAppRoutes } from './routes'
import '../ui/theme.css'
import '../app-shell/styles.css'

const analyticsUrl = String(import.meta.env.VITE_AUXX_PDF_ANALYTICS_URL ?? '').trim()
setAnalyticsOffer(analyticsUrl ? 'opt-in' : 'none')
if (analyticsUrl)
  startAnalytics({
    app: 'pdf',
    target: 'desktop',
    endpoint: analyticsUrl,
    buildVersion: APP_VERSION,
  })

function PageHosts() {
  const { library, capabilities } = usePlatform()
  useAgentWindowApi(capabilities.agentApi)
  useAgentWebMcp(capabilities.agentApi)
  // Said once: where the library is kept when that is not where it should be.
  useEffect(() => {
    void library.ready.then(() => {
      if (library.notice)
        toast.warning(library.notice, { id: 'library-notice', duration: Number.POSITIVE_INFINITY })
    })
  }, [library])
  return <AgentEndpoint />
}

const PREFERENCE_EXTRAS = { general: <NewVersionSection /> }

void desktopPlatform().then((platform) => {
  reportWindow(platform)
  document.documentElement.classList.toggle('is-mac', /Mac/.test(navigator.userAgent))
  restoreTheme()
  guardCanvasClicks()
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <PlatformProvider platform={platform}>
        <TooltipProvider delayDuration={300}>
          <PageHosts />
          <PreferencePageExtrasProvider extras={PREFERENCE_EXTRAS}>
            {pdfAppRoutes(platform)}
          </PreferencePageExtrasProvider>
        </TooltipProvider>
      </PlatformProvider>
    </React.StrictMode>,
  )
})
