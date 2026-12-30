/**
 * The project and document crumb at the right of the ribbon's tab row, before Search: "*project* /
 * *document*" with the save state as a dot (its words as the dot's tooltip and for screen readers,
 * `saveStatusText`), or the document's own status in its place (`AppBarTitle.fileStatus`: a cloud
 * document's menu, the desktop's working copy and file). The name is renamed in place, as the app
 * bar's name field was (Enter commits and leaves, Escape reverts, a refused name keeps the field
 * with its reason).
 *
 * Motion: the crumb fades in with a small vertical slide when the document changes (keyed by its
 * id); the leaving one is hidden at once and inert, so only one name field exists.
 */
import { AnimatePresence, motion, MotionConfig, useIsPresent } from 'motion/react'
import type { ReactNode, Ref } from 'react'
import { AutosizeInput } from '../../../ui/components/autosize-input'
import { Badge } from '../../../ui/components/badge'
import { cn } from '../../../ui/lib/utils'
import { useProjectLocationActions } from '../../../ui/project-location-actions'
import { ProjectLocationChip } from '../../../ui/project-location-chip'
import { useCommittedText } from '../../../ui/use-committed-text'
import type { AppBarTitle } from '../../app-bar'
import { documentTitle, PRESENCE } from '../../motion'
import { useProjectSwitcher } from '../project-switcher'

/** The words of a local document's save state ("Saved", "Saving…", …; the app bar's). */
export function saveStatusText(saveState: string | undefined): string {
  return saveState === 'saving'
    ? 'Saving…'
    : saveState === 'failed'
      ? "Couldn't save"
      : saveState === 'conflict'
        ? 'Saving paused'
        : saveState === 'session'
          ? 'This session only'
          : 'Saved'
}

/** The dot's colour for a save state: saved green, saving grey, the rest amber (the app bar's). */
export function saveStatusTone(saveState: string | undefined): 'saved' | 'saving' | 'attention' {
  if (saveState === 'saving') return 'saving'
  if (
    saveState === 'failed' ||
    saveState === 'conflict' ||
    saveState === 'session' ||
    saveState === 'pending'
  )
    return 'attention'
  return 'saved'
}

const TONES = {
  saved: 'bg-[#22a06b]',
  saving: 'bg-[#7c8796] animate-pulse',
  attention: 'bg-[#d97706]',
} as const

export interface DocumentCrumbProps {
  /** The open document as the app lends it (`AppBarTitle`); absent: the project's name only. */
  title?: AppBarTitle
  /**
   * The project's name before the slash; default the shown project (`useProjectSwitcher`). `null`:
   * none (outside a project the crumb is the document alone).
   */
  project?: string | null
  /**
   * The project's library id, for its location icon (nothing without a cloud); default the shown
   * project's when `project` is not given.
   */
  projectId?: string | null
  className?: string
}

/** The crumb (R17). The frame passes it to the ribbon's tab row end slot, before Search. */
export function DocumentCrumb({ title, project, projectId, className }: DocumentCrumbProps) {
  const switcher = useProjectSwitcher()
  const projectName = project === undefined ? (switcher?.current?.name ?? null) : project
  const locationId =
    projectId !== undefined ? projectId : project === undefined ? switcher?.current?.id : null
  const locationActions = useProjectLocationActions(locationId)
  return (
    <MotionConfig reducedMotion="user">
      <span
        className={cn('flex min-w-0 items-center gap-1.5 text-xs', className)}
        data-document-crumb=""
      >
        {projectName && (
          <>
            {locationId && (
              <ProjectLocationChip projectId={locationId} compact actions={locationActions} />
            )}
            <span className="max-w-40 truncate text-muted-foreground" data-crumb-project="">
              {projectName}
            </span>
            {title && <span className="text-muted-foreground">/</span>}
          </>
        )}
        <AnimatePresence mode="popLayout" initial={false}>
          {title && <CrumbDocument key={title.id ?? 'empty'} title={title} />}
        </AnimatePresence>
      </span>
    </MotionConfig>
  )
}

/** The document's name field and status, keyed by the document (see the file comment). */
function CrumbDocument({ ref, title }: { ref?: Ref<HTMLSpanElement>; title: AppBarTitle }) {
  const present = useIsPresent()
  const name = title.name ?? ''
  const saveText = saveStatusText(title.saveState)
  const status: ReactNode = title.fileStatus ?? (
    // Not the app bar's `.save-status` (its narrow-window rule draws a dot of its own).
    <span
      role="status"
      className="flex items-center p-1"
      title={saveText}
      data-save-status={title.saveState ?? 'saved'}
    >
      <span className="sr-only">{saveText}</span>
      <span
        aria-hidden
        className={cn('size-1.5 shrink-0 rounded-full', TONES[saveStatusTone(title.saveState)])}
      />
    </span>
  )
  return (
    <motion.span
      ref={ref}
      className={cn('flex min-w-0 items-center gap-1.5', !present && 'invisible')}
      aria-hidden={present ? undefined : true}
      inert={!present}
      variants={documentTitle}
      {...PRESENCE}
    >
      {title.kind && (
        <span className="shrink-0 text-muted-foreground" data-crumb-kind="">
          {title.kind} ·
        </span>
      )}
      {present ? (
        <CrumbName
          name={name}
          editable={title.hasDocument && title.editable}
          onRename={title.onRename}
          label={title.label ?? 'Design name'}
          placeholder={title.placeholder ?? 'No design open'}
        />
      ) : (
        <span className="max-w-60 truncate px-1 font-medium">{name}</span>
      )}
      {present && status}
      {present && title.badge && (
        <Badge
          tone={title.badge.tone === 'attention' ? 'warning' : 'neutral'}
          data-crumb-badge={title.badge.tone ?? 'neutral'}
        >
          {title.badge.text}
        </Badge>
      )}
    </motion.span>
  )
}

/** The name renamed in place (`HeaderDesignName`'s behaviour, the crumb's size). */
function CrumbName({
  name,
  editable,
  onRename,
  label,
  placeholder,
}: {
  name: string
  editable: boolean
  onRename: (name: string) => string | null
  label: string
  placeholder: string
}) {
  const field = useCommittedText({
    value: name,
    apply: (text) => {
      const next = text.trim()
      if (!next || next === name) return null
      return onRename(next)
    },
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
    clearErrorOnChange: true,
  })
  const { error } = field
  return (
    <AutosizeInput
      aria-label={label}
      aria-invalid={!!error}
      title={error ?? undefined}
      value={field.inputProps.value}
      placeholder={placeholder}
      disabled={!editable}
      minWidth={40}
      maxWidth={240}
      className="min-w-0 max-w-full"
      wrapperStyle={{ position: 'relative', minWidth: 0 }}
      inputClassName="h-6 max-w-full rounded bg-transparent px-1 text-xs font-medium outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 aria-invalid:ring-1 aria-invalid:ring-destructive"
      onChange={field.inputProps.onChange}
      onBlur={field.inputProps.onBlur}
      onKeyDown={field.inputProps.onKeyDown}
    />
  )
}
