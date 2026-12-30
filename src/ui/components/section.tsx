// packages/ui/src/components/section.tsx

'use client'

import {
  AnimatedCollapsibleContent,
  Collapsible,
  CollapsibleChevron,
  CollapsibleTrigger,
} from './collapsible'
import { Spinner } from './spinner'
import { Switch } from './switch'
import { resolveSectionOpen, sectionStateKey, useSectionStateScope } from './section-state-scope'
import { TooltipExplanation } from './tooltip'
import { cn } from '../lib/utils'
import { cva, type VariantProps } from 'class-variance-authority'
import { ChevronRight } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useSectionStore } from '../section-state'

/*
 * Padding: the header pads its top and sides (`px-3 py-1.5`, the bottom also the gap before the body), so a closed or
 * header-only section is the header alone; the body pads its own sides and bottom (`px-2 pb-4`)
 * inside the collapsing element, whose height animates to 0 without a padding floor.
 */
const HEADER = '[&>[data-slot=section]>[data-slot=section-header]]'
const BODY = '[&>[data-slot=section]>[data-slot=section-content]>[data-slot=section-body]]'

/** Pass as a `Section`'s `className` to cancel its body's sides so a chart or list runs edge to edge. */
export const SECTION_BLEED = `${BODY}:px-0`

/**
 * Pass as a `Section`'s `className` inside a padded dialog page (a `DialogSidebarPane`'s page): the
 * heading with no padding or rule of its own, as in Edit view and the settings dialog's pages.
 */
export const SECTION_FLAT = `[&>[data-slot=section]]:border-b-0 ${HEADER}:px-0 ${HEADER}:pt-0 ${BODY}:px-0 ${BODY}:pb-0`

/** Pass as a `Section`'s `className`, or on a container for every section inside, to widen the right padding to 20px. */
export const SECTION_WIDE_END =
  '[&_[data-slot=section-header]]:pr-5 [&_[data-slot=section-body]]:pr-5'

const SectionsReadOnlyContext = createContext(false)

/**
 * The sections inside show their values with their bodies and actions disabled, but still collapse: a
 * `<fieldset disabled>` around them would disable the collapse triggers too, as they are buttons.
 */
export function SectionsReadOnly({ children }: { children?: React.ReactNode }) {
  return <SectionsReadOnlyContext.Provider value>{children}</SectionsReadOnlyContext.Provider>
}

/** `children`, disabled under `SectionsReadOnly`. */
function SectionControls({ children }: { children?: React.ReactNode }) {
  return useContext(SectionsReadOnlyContext) ? (
    <fieldset disabled className="contents">
      {children}
    </fieldset>
  ) : (
    children
  )
}

/**
 * Props for Section component
 */
export interface SectionProps {
  className?: string
  /** Icon to display before the title */
  icon?: React.ReactNode
  title: React.ReactNode
  titleClassName?: string
  /** Custom className for the CollapsibleContent wrapper */
  description?: string
  /**
   * Secondary text rendered to the right of the description — same slot as
   * `TreeRow`'s `secondary` (muted, truncating, not uppercased).
   */
  secondary?: React.ReactNode
  isRequired?: boolean
  children?: React.ReactNode
  actions?: React.ReactNode
  showEnable?: boolean
  onEnableChange?: (checked: boolean) => void
  enabled?: boolean
  /**
   * When true, the enable switch renders disabled (e.g. the selected model
   * doesn't support this feature). The stored `enabled` value is untouched —
   * the switch just can't be toggled while disabled.
   */
  enableDisabled?: boolean
  /** Muted hint shown next to the disabled enable switch (e.g. "Not supported by DeepSeek Chat"). */
  enableDisabledHint?: string
  /** Accessible name of the enable switch (e.g. "Crop view"). */
  enableLabel?: string
  /** Controlled mode: external control of open state */
  open?: boolean
  /** Uncontrolled mode: initial open state (default: true) */
  initialOpen?: boolean
  /**
   * Uncontrolled mode: the section opens while this is true at mount and whenever it turns true
   * (for example a crop section whose box or region the user just selected on the canvas).
   */
  reveal?: boolean
  /**
   * The id this section's open state is remembered under inside a `SectionStateScope` (an
   * Inspector); default: the title when it is a string. Give one when the title changes with the
   * data ("3 walls"). Outside a scope, or with `open` passed, nothing is remembered.
   */
  stateId?: string
  /** Controls whether the section can be collapsed (default: true) */
  collapsible?: boolean
  /**
   * Renders the title as plain text instead of the (disabled) collapse trigger of a section that
   * cannot collapse, so the title is no button competing with an action of the same name.
   */
  plainTitle?: boolean
  /** Callback when section is opened/closed */
  onOpenChange?: (open: boolean) => void
  /** When true, disables interactive elements like the enable switch */
  isReadOnly?: boolean
  /**
   * `inline`: a section inside a small card: one 26px header line, chevron first, the title in
   * sentence case, `secondary` at the line's end, and no padding around the body.
   */
  variant?: 'default' | 'inline'
}

/**
 * Collapsible section with title, description, and optional required indicator.
 * Supports both controlled and uncontrolled modes.
 */
export function Section({
  className,
  icon,
  title,
  titleClassName,
  description,
  secondary,
  isRequired = false,
  children,
  showEnable = false,
  actions,
  onEnableChange,
  enabled,
  enableDisabled = false,
  enableDisabledHint,
  enableLabel,
  open,
  initialOpen = true,
  reveal = false,
  stateId,
  collapsible = true,
  plainTitle = false,
  onOpenChange,
  isReadOnly = false,
  variant = 'default',
}: SectionProps) {
  // Determine if component is in controlled mode
  const isControlled = open !== undefined

  // Inside a `SectionStateScope` (an Inspector), a collapsible uncontrolled section remembers the
  // user's choice (panel state plan); it subscribes to its own key only.
  const scope = useSectionStateScope()
  const stateKey = sectionStateKey(scope?.name, {
    stateId,
    title,
    collapsible,
    controlled: isControlled,
  })
  const store = stateKey ? scope?.store : undefined
  const saved = useSectionStore(store, (value) => (stateKey ? value?.[stateKey] : undefined))
  // A remembered section's open for this mount, never saved: `reveal` while true, enabling its
  // switch. A click by the user clears it and saves the choice.
  const [session, setSession] = useState<boolean | undefined>(reveal ? true : undefined)

  // Internal state for uncontrolled mode
  const [internalOpen, setInternalOpen] = useState(initialOpen || reveal)

  // Use controlled value if provided, otherwise the remembered or the internal state
  const currentOpen = isControlled
    ? open
    : store
      ? resolveSectionOpen({ session, saved, defaultOpen: initialOpen })
      : internalOpen

  // Track previous enabled value to detect transitions
  const prevEnabledRef = useRef(enabled)

  // Auto-open when enabled changes from false to true (only in uncontrolled mode)
  useEffect(() => {
    if (!isControlled && showEnable && enabled && prevEnabledRef.current === false) {
      setInternalOpen(true)
      setSession(true)
    }
    prevEnabledRef.current = enabled
  }, [isControlled, showEnable, enabled])

  // Open when `reveal` turns true (uncontrolled mode); turning false leaves the internal state as
  // it is, and gives a remembered section back its saved choice or default.
  const prevRevealRef = useRef(reveal)
  useEffect(() => {
    if (!isControlled && reveal) {
      setInternalOpen(true)
      setSession(true)
    } else if (!reveal && prevRevealRef.current) setSession(undefined)
    prevRevealRef.current = reveal
  }, [isControlled, reveal])

  // Determine if we should show the collapse trigger
  const showCollapseTrigger = collapsible && (!showEnable || enabled)

  // Handle open state changes
  const handleOpenChange = (newOpen: boolean) => {
    if (store && stateKey) {
      setSession(undefined)
      store.choose(stateKey, newOpen, initialOpen)
    } else if (!isControlled) {
      setInternalOpen(newOpen)
    }
    onOpenChange?.(newOpen)
  }

  const contentOpen = !collapsible || (currentOpen && (!showEnable || enabled))
  // Header-only sections (a title with actions, no body) are spaced like a collapsed section.
  const hasBody = children !== undefined && children !== null && children !== false

  if (variant === 'inline')
    return (
      <Collapsible
        data-slot="section-wrapper"
        open={!!contentOpen}
        onOpenChange={handleOpenChange}
        className={cn('group border-t', className)}
      >
        <CollapsibleTrigger
          data-slot="section-title"
          className={cn(
            'flex h-6.5 w-full cursor-pointer items-center gap-1.5 px-2.5 text-[11px] font-medium hover:bg-accent',
            titleClassName,
          )}
        >
          <CollapsibleChevron
            open={!!contentOpen}
            direction="right"
            className="size-3 text-muted-foreground"
          />
          <span className="truncate">{title}</span>
          {secondary && (
            <span
              data-slot="section-secondary"
              className="ml-auto flex min-w-0 items-center gap-1 truncate font-normal text-muted-foreground"
            >
              {secondary}
            </span>
          )}
        </CollapsibleTrigger>
        <AnimatedCollapsibleContent open={!!contentOpen && hasBody}>
          <div data-slot="section-content">
            <SectionControls>{children}</SectionControls>
          </div>
        </AnimatedCollapsibleContent>
      </Collapsible>
    )

  return (
    <Collapsible
      data-slot="section-wrapper"
      open={!collapsible || (currentOpen && (typeof enabled === 'boolean' ? enabled : true))}
      onOpenChange={handleOpenChange}
      className={cn('group', className)}
    >
      <div data-slot="section" className="flex min-h-0 flex-col border-b">
        <div data-slot="section-header" className="flex items-center justify-between px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-1">
            <div
              data-slot="section-title"
              className={cn(
                titleClassName,
                'flex min-w-0 items-center text-xs font-medium uppercase',
              )}
            >
              {icon && <span className="mr-1">{icon}</span>}
              {plainTitle && !showCollapseTrigger ? (
                // As the trigger draws it: a button does not inherit the title's `uppercase`.
                <span className="mr-1 normal-case">{title}</span>
              ) : (
                <CollapsibleTrigger
                  disabled={!showCollapseTrigger}
                  className={cn(showCollapseTrigger && 'cursor-pointer')}
                >
                  <span className="mr-1">{title}</span>
                </CollapsibleTrigger>
              )}
              {isRequired && <span className="mr-1 text-xs font-semibold text-[#D92D20]">*</span>}
              {description && (
                <TooltipExplanation text={description} className="text-primary-400 shrink-0" />
              )}
              {secondary && (
                <span
                  data-slot="section-secondary"
                  className="ml-1 min-w-0 truncate font-normal text-primary-400 normal-case"
                >
                  {secondary}
                </span>
              )}
            </div>
            <CollapsibleTrigger
              disabled={!showCollapseTrigger}
              aria-label={currentOpen ? 'Collapse section' : 'Expand section'}
              className={cn(
                'p-1 rounded hover:bg-muted transition-colors flex items-center',
                showCollapseTrigger && 'cursor-pointer',
                !showCollapseTrigger && 'invisible',
              )}
            >
              <motion.span
                animate={{ rotate: currentOpen && (!showEnable || enabled) ? 90 : 0 }}
                transition={{ type: 'spring', stiffness: 300, damping: 20 }}
              >
                <ChevronRight className="size-4" />
              </motion.span>
            </CollapsibleTrigger>
          </div>
          <div className="flex items-center gap-2">
            <SectionControls>
              {actions || null}
              {showEnable && enableDisabled && enableDisabledHint && (
                <span className="text-xs text-muted-foreground">{enableDisabledHint}</span>
              )}
              {showEnable && (
                <Switch
                  aria-label={enableLabel}
                  checked={enabled}
                  disabled={isReadOnly || enableDisabled}
                  onCheckedChange={onEnableChange}
                />
              )}
            </SectionControls>
          </div>
        </div>
        <AnimatePresence initial={false}>
          {contentOpen && hasBody && (
            <motion.div
              data-slot="section-content"
              initial={{ height: 0, opacity: 0, filter: 'blur(3px)', overflow: 'hidden' }}
              animate={{
                height: 'auto',
                opacity: 1,
                filter: 'blur(0px)',
                overflow: 'hidden',
                transitionEnd: { overflow: 'visible' },
              }}
              exit={{ height: 0, opacity: 0, filter: 'blur(3px)', overflow: 'hidden' }}
              transition={{ type: 'spring', stiffness: 300, damping: 30 }}
              className="flex min-h-0 flex-col"
            >
              <div data-slot="section-body" className="flex min-h-0 flex-col px-2 pb-4">
                <SectionControls>{children}</SectionControls>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Collapsible>
  )
}

/**
 * Props for Field component
 */
export interface FieldProps {
  className?: string
  wrapperClassName?: string
  title: string
  description?: string
  isRequired?: boolean
  children?: React.ReactNode
  actions?: React.ReactNode
}

/**
 * A non-collapsible section component for grouping related UI elements.
 * Similar to Section but without collapse functionality.
 */
export function Field({
  className,
  wrapperClassName,
  title,
  description,
  isRequired = false,
  children,
  actions,
}: FieldProps) {
  return (
    <div className={cn(className)}>
      <div className="flex items-center justify-between">
        <div className="flex h-6 items-center gap-1">
          <div className="flex items-center gap-1 uppercase font-semibold text-primary-600 text-xs">
            <span>{title}</span>
            {isRequired && <span className="mr-1 text-xs font-semibold text-[#D92D20]">*</span>}
            {description && <TooltipExplanation text={description} className="text-primary-400" />}
          </div>
        </div>
        <div className="flex flex-row gap-1">{actions && actions}</div>
      </div>
      {children && <div className={cn('mt-1 flex flex-col', wrapperClassName)}>{children}</div>}
    </div>
  )
}

const emptySectionVariants = cva(
  'flex rounded-lg border bg-muted/30 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      orientation: {
        vertical:
          'h-24 flex-col items-center justify-center px-6 text-center [&_[data-slot=empty-section-icon]]:mb-2',
        horizontal: 'min-h-7 flex-row items-center justify-start gap-2 px-3 text-left',
      },
    },
    defaultVariants: { orientation: 'vertical' },
  },
)

/**
 * Props for EmptySection component.
 *
 * Discriminated on `loading`: a loading placeholder renders only a spinner, so
 * it needs no `title`; every other state requires one.
 */
export type EmptySectionProps = VariantProps<typeof emptySectionVariants> & {
  className?: string
  /** Icon rendered before (horizontal) or above (vertical) the title */
  icon?: React.ReactNode
  description?: React.ReactNode
  /**
   * What to do about the emptiness, usually one or two `sm` buttons ("New estimate"): under the
   * text when vertical, at the row's end when horizontal. Not shown while `loading`.
   */
  action?: React.ReactNode
} & ({ loading: true; title?: React.ReactNode } | { loading?: false; title: React.ReactNode })

/**
 * Empty state placeholder for a Section's body inside a muted card. The
 * `vertical` orientation (default) stacks a centered icon, title, and
 * description; `horizontal` lays them out on a single `TreeRow`-height row so
 * swapping between empty and populated states causes no layout shift. Pass
 * `action` for the buttons that fill it, and `loading` to show a spinner instead of the empty
 * content.
 */
export function EmptySection({
  className,
  icon,
  title,
  description,
  orientation,
  action,
  loading = false,
}: EmptySectionProps) {
  const vertical = orientation !== 'horizontal'
  const acting = !loading && !!action
  return (
    <div
      data-slot="empty-section"
      className={cn(
        emptySectionVariants({ orientation }),
        // Buttons need more than the fixed vertical height; grow with them instead.
        acting && vertical && 'h-auto min-h-24 py-5',
        className,
      )}
    >
      {loading ? (
        <Spinner data-slot="empty-section-spinner" className="size-5 text-muted-foreground" />
      ) : (
        <>
          {icon && (
            <div data-slot="empty-section-icon" className="text-primary-400">
              {icon}
            </div>
          )}
          <p data-slot="empty-section-title" className="text-sm text-primary-500">
            {title}
          </p>
          {description && (
            <p data-slot="empty-section-description" className="text-xs text-primary-400">
              {description}
            </p>
          )}
          {acting && (
            <div
              data-slot="empty-section-action"
              className={cn(
                'flex flex-wrap items-center gap-2',
                vertical ? 'mt-3 justify-center' : 'ml-auto',
              )}
            >
              {action}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default React.memo(Section)
