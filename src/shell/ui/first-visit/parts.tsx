import { ArrowLeft, ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '../../../ui/components/button'
import { cn } from '../../../ui/lib/utils'
import { type AppSwitcherCurrent, BrandMark, RAMPS } from '../app-switcher'

/** A way to start, as a glass card; `main`: the one most people want. */
export const startCardClass = (main: boolean) =>
  cn(
    'group flex min-w-0 items-center gap-3.5 rounded-2xl border px-4 py-2.5 text-left transition-colors hover:border-white/45 hover:bg-white/22 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:pointer-events-none disabled:opacity-50 [&>svg]:shrink-0',
    main ? 'border-white/45 bg-white/18' : 'border-white/15 bg-white/8',
  )

/** The app's tape stripes, as under the welcome card's title. */
export function Tape({ app, className }: { app: AppSwitcherCurrent; className?: string }) {
  return (
    <span aria-hidden className={cn('flex flex-col overflow-hidden', className)}>
      {RAMPS[app].map((color) => (
        <span key={color} className="h-0.5" style={{ backgroundColor: color }} />
      ))}
    </span>
  )
}

/** A project's own stripe: one color of each app's ramp, in the doors' order (H25). */
const PROJECT_STRIPE = [RAMPS.pdf[2]!, RAMPS.design[2]!, RAMPS.estimate[2]!]
export function ProjectStripe({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn('flex h-1 overflow-hidden', className)}>
      {PROJECT_STRIPE.map((color) => (
        <span key={color} className="flex-1" style={{ backgroundColor: color }} />
      ))}
    </span>
  )
}

/** What the top bar offers; an absent action has no button. */
export interface BarActions {
  onBack?: () => void
  onSkip?: () => void
  onSignIn?: () => void
}

/**
 * A screen over the stage: the bar with the mark (a first visit has no app bar) and, under it, the
 * content, which fills the rest and scrolls where the window is too low for it.
 */
export function Screen({
  bar,
  phone,
  className,
  children,
}: {
  bar: BarActions
  phone: boolean
  /** The content's column. */
  className?: string
  children: ReactNode
}) {
  const button = cn(
    'text-inherit hover:bg-white/15 hover:text-inherit pointer-coarse:h-11 pointer-coarse:px-3',
    phone && 'h-11 px-3',
  )
  return (
    <div className="absolute inset-0 z-10 flex flex-col pr-(--safe-right) pl-(--safe-left)">
      <div
        className={cn(
          'flex shrink-0 items-center gap-2 pt-[calc(var(--safe-top)+var(--bar-pad))]',
          phone ? 'px-3 pb-1 [--bar-pad:0.5rem]' : 'p-5 [--bar-pad:1.25rem]',
        )}
      >
        {bar.onBack && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Back"
            onClick={bar.onBack}
            className={cn(
              'text-inherit hover:bg-white/15 hover:text-inherit pointer-coarse:size-11',
              phone && 'size-11',
            )}
          >
            <ArrowLeft />
          </Button>
        )}
        <BrandMark kind="home" />
        <span className="text-sm font-semibold">Auxx</span>
        <span className="flex-1" />
        {bar.onSkip && (
          <Button
            variant="ghost"
            size="sm"
            onClick={bar.onSkip}
            className={cn(button, 'opacity-75 hover:opacity-100')}
          >
            Go to Home
          </Button>
        )}
        {bar.onSignIn && (
          <Button variant="ghost" size="sm" onClick={bar.onSignIn} className={button}>
            Sign in
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div
          className={cn(
            'flex min-h-full flex-col',
            phone ? 'px-5 pt-3 pb-[calc(var(--safe-bottom)+1.25rem)]' : 'px-12 pb-6',
            className,
          )}
        >
          {children}
        </div>
      </div>
    </div>
  )
}

/**
 * A try-it screen beside the stage: text and controls in one column, in the middle of the window's
 * height; on a phone the text at the top and the controls at the bottom, the stage between them.
 */
export function TryScreen({
  bar,
  phone,
  text,
  children,
}: {
  bar: BarActions
  phone: boolean
  text: ReactNode
  children: ReactNode
}) {
  return (
    <Screen bar={bar} phone={phone} className={phone ? undefined : 'justify-center gap-5 pb-17'}>
      <div className={cn('flex flex-col', phone ? 'gap-3' : 'w-80 gap-5 max-lg:w-72')}>{text}</div>
      {phone && <div className="min-h-44 flex-1" />}
      <div className={cn('flex flex-col', phone ? 'gap-3' : 'w-80 gap-5 max-lg:w-72')}>
        {children}
      </div>
    </Screen>
  )
}

/** A screen's one h1. Not an `h1` element: the app's own unlayered `h1` rules would win. */
export function Heading({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      role="heading"
      aria-level={1}
      tabIndex={-1}
      className={cn(
        'm-0 leading-[1.02] font-extrabold tracking-[-0.045em] outline-none',
        className,
      )}
    >
      {children}
    </div>
  )
}

/** Moves focus to the heading of the first visit, or of Home's app page, `within` belongs to. */
export const focusHeading = (within: Element) =>
  within
    .closest('[data-first-visit], [data-home-page]')
    ?.querySelector<HTMLElement>('[role="heading"]')
    ?.focus({ preventScroll: true })

/**
 * The large two-line headline of the films: the second line quieter. `name`: what a screen reader
 * hears instead, where the lines change by themselves.
 */
export function Headline({
  lines,
  name,
  className = 'text-5xl',
}: {
  lines: readonly [string, string]
  name?: string
  className?: string
}) {
  return (
    <Heading className={className}>
      {name && <span className="sr-only">{name}</span>}
      {/* Keyed inside the heading, so new lines rise without the heading losing focus. */}
      <span key={lines.join()} aria-hidden={!!name} className="first-visit-rise block">
        <span className="block">{lines[0]} </span>
        <span className="block opacity-65">{lines[1]}</span>
      </span>
    </Heading>
  )
}

/** The main action over a stage: white, so it reads on every stage color. */
export function StageButton({
  children,
  onClick,
  quiet = false,
  phone,
}: {
  children: ReactNode
  onClick: () => void
  quiet?: boolean
  phone: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold whitespace-nowrap transition-colors max-lg:px-3 pointer-coarse:h-11 [&_svg]:size-4 [&_svg]:shrink-0',
        phone && 'h-11 flex-auto',
        quiet
          ? 'border border-current/30 hover:bg-white/10'
          : 'bg-white text-[#16202b] shadow-lg hover:bg-white/90',
      )}
    >
      {children}
    </button>
  )
}

export function Go({ children }: { children: ReactNode }) {
  return (
    <>
      {children} <ArrowRight />
    </>
  )
}

/** A slider over the stage, with its name above it. */
export function StageSlider({
  label,
  shown,
  phone,
  onChange,
  ...input
}: {
  label: string
  /** The value at the label's right. */
  shown?: string
  phone: boolean
  min: number
  max: number
  step: number
  value: number
  'aria-valuetext': string
  onChange: (value: number) => void
}) {
  return (
    <label className={cn('flex flex-col text-sm pointer-coarse:gap-0', !phone && 'gap-2')}>
      <span className="flex justify-between">
        {label} {shown && <b className="tabular-nums">{shown}</b>}
      </span>
      <input
        type="range"
        {...input}
        onChange={(event) => onChange(Number(event.target.value))}
        className={cn('w-full accent-[#f2c14e] pointer-coarse:h-11', phone && 'h-11')}
      />
    </label>
  )
}
