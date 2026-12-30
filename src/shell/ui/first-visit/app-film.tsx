import { Pause, Play } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { cn } from '../../../ui/lib/utils'
import type { SwitchDocumentKind } from '../app-switcher'
import { Tape } from './parts'
import { APP_PAGES } from './starts'

const FOLDER = '/help/videos/'
/** As `src/help/videos.ts` (the help page's own chunk): the desktop build has only the posters. */
const FILMS: string = import.meta.env.VITE_HELP_VIDEOS || FOLDER
/** How much of a recording plays before the next, seconds. */
const STRETCH = 9

/** The long recordings play from their middle, where there is something to see. */
const startOf = (film: HTMLVideoElement) => (film.duration > 2 * STRETCH ? film.duration / 2 : 0)

const tabClass = (on: boolean) =>
  cn(
    'h-8 rounded-lg px-3 text-[13px] font-medium pointer-coarse:h-11 max-lg:px-2',
    on ? 'bg-white/18 text-white' : 'text-white/65 hover:text-white',
  )

/** One more tab after the recordings, in their place while open (a start page's Getting started). */
export interface FilmGuide {
  label: string
  open: boolean
  onOpenChange: (open: boolean) => void
  content: ReactNode
}

/** What the app does, in its own recordings: one tab per subject, each in turn until paused. */
export function AppFilm({
  app,
  phone,
  still,
  guide,
}: {
  app: SwitchDocumentKind
  phone: boolean
  /** Nothing plays by itself. */
  still: boolean
  guide?: FilmGuide
}) {
  const { films } = APP_PAGES[app]
  const [at, setAt] = useState(0)
  const [playing, setPlaying] = useState(!still)
  const film = films[at]!
  const guided = !!guide?.open
  const next = () => setAt((at + 1) % films.length)
  return (
    <div className={cn('flex min-w-0 flex-col gap-3', !phone && 'flex-1')}>
      <div
        className={cn(
          'overflow-hidden rounded-2xl border border-white/20 shadow-2xl',
          guided ? 'bg-white/8' : 'bg-white',
        )}
      >
        <Tape app={app} />
        {guided ? (
          <div className="flex w-full flex-col sm:aspect-video">{guide.content}</div>
        ) : playing ? (
          <video
            key={film.id}
            src={`${FILMS}${film.id}.mp4`}
            poster={`${FOLDER}${film.id}.jpg`}
            aria-label={film.label}
            autoPlay
            muted
            playsInline
            onLoadedMetadata={({ currentTarget }) => {
              currentTarget.currentTime = startOf(currentTarget)
            }}
            onTimeUpdate={({ currentTarget }) => {
              if (currentTarget.currentTime - startOf(currentTarget) > STRETCH) next()
            }}
            onEnded={next}
            // Going to its middle drops the poster before there is a frame: it stays behind.
            style={{ backgroundImage: `url(${FOLDER}${film.id}.jpg)` }}
            className="block aspect-video w-full bg-cover object-cover"
          />
        ) : (
          <img
            src={`${FOLDER}${film.id}.jpg`}
            alt={film.label}
            className="block aspect-video w-full object-cover"
          />
        )}
      </div>
      <div className={cn('flex flex-wrap gap-1', !phone && 'justify-center')}>
        <button
          type="button"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => setPlaying(!playing)}
          disabled={guided}
          className="disabled:opacity-40 flex size-8 items-center justify-center rounded-lg text-white/65 hover:text-white pointer-coarse:size-11 [&_svg]:size-3.5"
        >
          {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </button>
        {films.map((each, k) => (
          <button
            key={each.id}
            type="button"
            aria-pressed={!guided && k === at}
            onClick={() => {
              setAt(k)
              guide?.onOpenChange(false)
            }}
            className={tabClass(!guided && k === at)}
          >
            {each.label}
          </button>
        ))}
        {guide && (
          <button
            type="button"
            aria-pressed={guided}
            onClick={() => guide.onOpenChange(true)}
            className={tabClass(guided)}
          >
            {guide.label}
          </button>
        )}
      </div>
    </div>
  )
}
