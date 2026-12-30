import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { Spinner } from '../../ui/components/spinner'
import { DocumentIcon } from '../../ui/document-icon'
import { FAMILY_DOCUMENT_LABEL } from '../../ui/family-document-icon'
import { cn } from '../../ui/lib/utils'
import { RecentKindIcon } from '../../ui/recent-kind-icon'
import type { GettingStartedApp } from '../getting-started/catalog'
import {
  endSampleOpening,
  sampleOpening,
  subscribeSampleOpening,
  takePendingGettingStarted,
} from '../getting-started/store'
import { APPS, type SwitchDocumentKind } from './app-switcher'
import { NIGHT } from './building-stage/scene-looks'
import { PDF_ONLY } from '../../config/app-edition'
import { AppFilm } from './first-visit/app-film'
import { doorOf } from './first-visit/data'
import { Headline, startCardClass, Tape } from './first-visit/parts'
import { APP_PAGES } from './first-visit/starts'
import { useGettingStarted } from './getting-started'
import { useReducedMotion } from './first-visit/window-state'
import './first-visit/first-visit.css'
import './welcome-touch.css'

/**
 * Full-width welcome action, a glass card as the first visit's ways to start: icon, title and a
 * description. Other props go to the button, so it can be a menu's trigger.
 */
export function WelcomeAction({
  icon,
  title,
  description,
  variant = 'outline',
  className,
  ...button
}: {
  icon: ReactNode
  title: string
  /** Text, or a line with icons. */
  description: ReactNode
  /** `default`: the one most people want. */
  variant?: 'default' | 'outline'
} & Omit<ComponentProps<'button'>, 'title' | 'children'>) {
  const descriptionId = useId()
  return (
    <button
      type="button"
      {...button}
      aria-describedby={descriptionId}
      className={cn(startCardClass(variant === 'default'), 'w-full [&>svg]:size-6', className)}
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-base font-bold tracking-[-0.015em]">{title}</span>
        <span id={descriptionId} className="text-[13px] text-white/70">
          {description}
        </span>
      </span>
    </button>
  )
}

/**
 * A row of `WelcomeRecent`: what `useRecentDocuments` gives (src/ui/recent-documents.ts), or the
 * Estimator's estimates and cost books (`useEstimatorRecents`).
 */
export interface WelcomeRecentDocument {
  key: string
  name: string
  kind: 'design' | 'pdf' | 'estimate' | 'cost-book'
  /** Where it is (desktop: its folder); absent on the web. */
  detail?: string
  /** The library document, whose cloud status puts the cloud badge on its icon; absent: a file. */
  libraryId?: string
  /** A family document: the family icon, "3D family" under its name. */
  role?: 'family'
  /** Its open runs: a spinner in place of the icon. */
  opening?: boolean
  open(): void
}

/**
 * The recent documents column of a welcome card (`WelcomeCard`'s `aside`): compact rows, newest
 * first, each opening its document; `onShowAll` adds a last row to the library. Shown with no
 * documents too (a line saying so), so the card keeps its two columns and does not shift.
 */
export function WelcomeRecent({
  documents,
  onShowAll,
}: {
  documents: readonly WelcomeRecentDocument[]
  onShowAll?: () => void
}) {
  const headingId = useId()
  return (
    <section className="welcome-recent" aria-labelledby={headingId}>
      <h3 id={headingId}>Recent</h3>
      {documents.length === 0 ? (
        <p className="welcome-recent-empty">No recent documents</p>
      ) : (
        <ul>
          {documents.map((document) => (
            <li key={document.key}>
              <button
                type="button"
                className="welcome-recent-row"
                title={document.detail}
                aria-busy={document.opening || undefined}
                onClick={() => document.open()}
              >
                {document.opening ? (
                  <Spinner aria-label="Opening" />
                ) : (
                  <DocumentIcon id={document.libraryId}>
                    <RecentKindIcon kind={document.kind} role={document.role} />
                  </DocumentIcon>
                )}
                <span className="welcome-recent-text">
                  <span className="welcome-recent-name">{document.name}</span>
                  {(document.detail || document.role === 'family') && (
                    <span className="welcome-recent-detail">
                      {document.detail ?? FAMILY_DOCUMENT_LABEL}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {onShowAll && (
        <button type="button" className="welcome-recent-all" onClick={onShowAll}>
          Show all in Library →
        </button>
      )}
    </section>
  )
}

/**
 * The backdrop grid of a `.welcome-screen`: zooming slowly toward the centre, split into colour
 * fringes (one copy per channel; see `.welcome-grid` in src/app/styles.css).
 */
export function WelcomeGrid() {
  return (
    <div className="welcome-grid" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  )
}

/** How long the start page waits for a sample before it shows itself after all, ms. */
const SAMPLE_WAIT_MS = 20_000

/** Whether `app`'s sample is on its way; over once this page goes. */
function useSampleOpening(app: GettingStartedApp): boolean {
  const opening = useSyncExternalStore(subscribeSampleOpening, () => sampleOpening(app))
  const shown = useRef(false)
  useEffect(() => {
    shown.current = true
    return () => {
      shown.current = false
      // Not StrictMode's second mount.
      queueMicrotask(() => {
        if (!shown.current) endSampleOpening(app)
      })
    }
  }, [app])
  useEffect(() => {
    if (!opening) return
    const timer = setTimeout(() => endSampleOpening(app), SAMPLE_WAIT_MS)
    return () => clearTimeout(timer)
  }, [opening, app])
  return opening
}

/**
 * The start page of an app with nothing open, drawn as the app's page of the first visit, dark in
 * both themes: the app's headline and the `WelcomeAction`s, beside its recordings (`film`), with
 * Getting started (`GettingStartedColumn`) as their last tab, and the recent documents (`aside`).
 * While the app's sample is on its way it says so instead. Other props (a drop target) go to the
 * backdrop.
 */
export function WelcomeCard({
  app,
  text,
  children,
  aside,
  gettingStarted,
  film = !PDF_ONLY,
  className,
  ...backdrop
}: {
  app: SwitchDocumentKind
  /** In place of the app's own line (a failure). */
  text?: string
  children: ReactNode
  aside?: ReactNode
  gettingStarted?: ReactNode
  /** The app's recordings; off where they are not served (the embed, Auxx PDF as its own app). */
  film?: boolean
} & Omit<ComponentProps<'div'>, 'title'>) {
  const page = APP_PAGES[app]
  const still = useReducedMotion()
  const guideApp = doorOf(app).sample
  const opening = useSampleOpening(guideApp)
  const list = useGettingStarted()
  const [guideOpen, setGuideOpen] = useState(false)
  const listed = !!gettingStarted && !!list?.visible
  // The list the home screen asked for shows here: the chip of a document opened later does not
  // open it again.
  useEffect(() => {
    if (listed && takePendingGettingStarted(guideApp)) setGuideOpen(true)
  }, [listed, guideApp])
  return (
    <div
      className={cn('welcome-screen dark text-white', className)}
      style={{ background: NIGHT.background }}
      {...backdrop}
    >
      {opening ? (
        <div role="status" className="flex flex-col items-center gap-3 text-sm font-semibold">
          <span className="flex items-center gap-2">
            <Spinner decorative className="size-4" /> Opening the sample
          </span>
          <span className="w-64 overflow-hidden rounded-sm bg-white/10">
            <Tape app={app} className="first-visit-turn [--turn:2.4s]" />
          </span>
        </div>
      ) : (
        <div className="welcome-page">
          <div className="flex min-w-0 flex-col gap-5">
            <div>
              <div className="mb-2 text-[13px] font-medium text-white/65">{APPS[app]}</div>
              <Headline
                lines={page.headline}
                className="text-[42px]/[1.05] @max-[1000px]:text-4xl"
              />
              <p className="mt-3 mb-0 text-[15px] text-white/75">{text ?? page.text}</p>
            </div>
            <div className="welcome-actions">{children}</div>
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            {film && (
              <div className="flex w-full max-w-[84cqh] flex-col @max-[1000px]:order-last">
                <AppFilm
                  app={app}
                  phone={false}
                  still={still}
                  guide={
                    listed
                      ? {
                          label: `${list.title} ${list.done}/${list.total}`,
                          open: guideOpen,
                          onOpenChange: setGuideOpen,
                          content: gettingStarted,
                        }
                      : undefined
                  }
                />
              </div>
            )}
            {aside}
            {!film && gettingStarted}
          </div>
        </div>
      )}
    </div>
  )
}
