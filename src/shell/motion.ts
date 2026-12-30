/**
 * The shell's motion (project routes plan): a fade plus a small slide of about 150 ms for what
 * belongs to the shown app, nothing for what belongs to the shell. Every duration, easing and
 * distance is here, so the app bar, the tab bar, the layout's toolbar and status outlets and the
 * rail's panel move alike.
 *
 * Every animation is interruptible (a second tab switch takes over from where the first is). Under
 * `prefers-reduced-motion` the shell's `MotionConfig reducedMotion="user"` drops the slides and the
 * tab indicator's travel; the crossfades stay.
 */
import type { Transition, Variants } from 'motion/react'

/** The shell's easing: a quick start that settles (Material's standard curve). */
export const SHELL_EASE = [0.2, 0, 0, 1] as const

/** How long an app part fades and slides, in seconds. */
export const SHELL_DURATION = 0.15

/** How long the toolbar row and the status bar crossfade, in milliseconds (WAAPI). */
export const OUTLET_FADE_MS = 120

/** The CSS easing of `SHELL_EASE` (the outlets' WAAPI crossfade). */
export const SHELL_EASE_CSS = `cubic-bezier(${SHELL_EASE.join(', ')})`

/** The default transition of the shell's animations. */
export const shellTransition: Transition = { duration: SHELL_DURATION, ease: SHELL_EASE }

/** How far an app's menu slides (out to the left, in from the right), in px. */
const MENU_SLIDE = 6
/** The delay between two menus of the app, in seconds. */
const MENU_STAGGER = 0.02
/** How far the document's name and save state slide (vertically), in px. */
const TITLE_SLIDE = 4
/** How far the rail's panel slides in from under the rail, in px. */
const RAIL_PANEL_SLIDE = -8

/**
 * How the leaving app's menus and document title go: at once. They are laid over their old place
 * (`popLayout`) while the shell's own menus and the new title already sit in theirs, so any fade
 * out showed two menu bars and two titles stacked for its length (fix/menu-bar-overlap).
 */
const LEAVE_AT_ONCE = { opacity: 0, transition: { duration: 0 } } as const

/**
 * The menu bar: the app's menus between the shell's (File, Project, Window, Help never move),
 * one variant per menu with its index as `custom` for the stagger. Labels: `enter`, `shown`,
 * `exit`. They fade in; the leaving app's go at once (`LEAVE_AT_ONCE`).
 */
export const appMenu: Variants = {
  enter: { opacity: 0, x: MENU_SLIDE },
  shown: (index: number) => ({
    opacity: 1,
    x: 0,
    transition: { ...shellTransition, delay: index * MENU_STAGGER },
  }),
  exit: LEAVE_AT_ONCE,
}

/** The document's name and save state: a fade in with a small vertical slide; the old one goes at once. */
export const documentTitle: Variants = {
  enter: { opacity: 0, y: TITLE_SLIDE },
  shown: { opacity: 1, y: 0, transition: shellTransition },
  exit: LEAVE_AT_ONCE,
}

/** A plain crossfade. */
export const crossfade: Variants = {
  enter: { opacity: 0 },
  shown: { opacity: 1, transition: shellTransition },
  exit: { opacity: 0, transition: shellTransition },
}

/**
 * The rail section's panel (animated when the panel lands): it slides in from under the rail and
 * out the same way. Swapping sections crossfades the content only (`crossfade`).
 */
export const railPanel: Variants = {
  enter: { opacity: 0, x: RAIL_PANEL_SLIDE },
  shown: { opacity: 1, x: 0, transition: shellTransition },
  exit: { opacity: 0, x: RAIL_PANEL_SLIDE, transition: shellTransition },
}

/** The variant labels of the shell's presence animations (`initial`, `animate`, `exit`). */
export const PRESENCE = { initial: 'enter', animate: 'shown', exit: 'exit' } as const

/** The tab bar's active indicator (`layoutId`): it slides to the new tab. */
export const tabIndicatorTransition: Transition = shellTransition

/** The brand stripes' colours tween to the new app's ramp. */
export const rampTransition: Transition = shellTransition
