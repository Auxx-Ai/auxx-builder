import { memo, useEffect, useSyncExternalStore } from 'react'
import { deferredChunk } from '../../shell/deferred-chunks'
import './colour-icons.css'
import { ICONS as B00_FIRST } from './batches/00-first'
import { ICONS as B01_BUILD_SITE_A } from './batches/01-build-site-a'
import { ICONS as B04_ORGANIZE_MANAGE_A } from './batches/04-organize-manage-a'
import { ICONS as B04_ORGANIZE_MANAGE_B } from './batches/04-organize-manage-b'
import { ICONS as B07_PDF_VIEW_B } from './batches/07-pdf-view-b'
import { ICONS as B10_PDF_MEASURE_TAKEOFF } from './batches/10-pdf-measure-takeoff'
import { ICONS as B11_ESTIMATOR_ESTIMATE_A } from './batches/11-estimator-estimate-a'
import { ICONS as B12_ESTIMATOR_PRICING } from './batches/12-estimator-pricing'
import { ICONS as B13_ESTIMATOR_OUTPUT_VIEW } from './batches/13-estimator-output-view'
import { ICONS as B14_SIDEBAR_DOCUMENTS } from './batches/14-sidebar-documents'
import { ICONS as B16_SIDEBAR_PDF } from './batches/16-sidebar-pdf'
import { ICONS as B18_FIXES } from './batches/18-fixes'
import { ICONS as B23_EXPORT } from './batches/23-export'
import { ICONS as B32_FILE_MENU } from './batches/32-file-menu'
import { type IconDrawing, type IconDrawings, IconSvg, type Master, masterForSize } from './kit'

/**
 * Colour icons: the icons by id, and `ColourIcon`, which draws one at an explicit size. The shell's
 * are here, the apps' own in `app-icons.ts`. `INVENTORY.md` maps the commands and sidebar rows to
 * their icon ids.
 */

export { type IconDrawing, type Master, masterForSize }

const DRAWINGS = new Map<string, IconDrawing>(
  (
    [
      B00_FIRST,
      B01_BUILD_SITE_A,
      B04_ORGANIZE_MANAGE_A,
      B04_ORGANIZE_MANAGE_B,
      B07_PDF_VIEW_B,
      B10_PDF_MEASURE_TAKEOFF,
      B11_ESTIMATOR_ESTIMATE_A,
      B12_ESTIMATOR_PRICING,
      B13_ESTIMATOR_OUTPUT_VIEW,
      B14_SIDEBAR_DOCUMENTS,
      B16_SIDEBAR_PDF,
      B18_FIXES,
      B23_EXPORT,
      B32_FILE_MENU,
    ] as readonly IconDrawings[]
  ).flatMap((icons) => Object.entries(icons)),
)

const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Adds the drawings of `./app-icons.ts`. */
export function addColourIcons(batches: readonly IconDrawings[]): void {
  for (const icons of batches)
    for (const [id, icon] of Object.entries(icons)) DRAWINGS.set(id, icon)
  for (const listener of [...listeners]) listener()
}

const loadAppIcons = deferredChunk(() => import('./app-icons'))

/** The id of every drawn icon (the apps' once `./app-icons.ts` has loaded). */
export const colourIconIds = (): string[] => [...DRAWINGS.keys()]

/** The drawings of the icon with this id, if it is drawn. */
export const colourIconSpec = (id: string): IconDrawing | undefined => DRAWINGS.get(id)

/**
 * One colour icon at `size` px (CI4): the size picks the master unless `master` forces one. Every
 * caller passes the size it draws at. An unknown id draws nothing; an app's icon outside its app
 * keeps its space until its drawings are there. Memoized: the ribbon renders with
 * every editor render, and the drawing only follows these (primitive) props.
 */
export const ColourIcon = memo(function ColourIcon({
  id,
  size,
  master,
  className,
}: {
  id: string
  size: number
  master?: Master
  className?: string
}) {
  const icon = DRAWINGS.get(id)
  return icon ? (
    <IconSvg icon={icon} size={size} master={master} className={className} />
  ) : (
    <LateIcon id={id} size={size} master={master} className={className} />
  )
})

/** Whether the apps' drawings were asked for and came, or cannot come now. */
let settled = false

function LateIcon({
  id,
  size,
  master,
  className,
}: {
  id: string
  size: number
  master?: Master
  className?: string
}) {
  const find = () => DRAWINGS.get(id)
  const icon = useSyncExternalStore(subscribe, find, find)
  useEffect(() => {
    if (icon) return
    const settle = () => {
      if (settled) return
      settled = true
      for (const listener of [...listeners]) listener()
    }
    loadAppIcons().then(settle, settle)
  }, [icon])
  const waiting = useSyncExternalStore(
    subscribe,
    () => !settled,
    () => false,
  )
  if (icon) return <IconSvg icon={icon} size={size} master={master} className={className} />
  return waiting ? (
    <svg style={{ width: size, height: size }} className={className} aria-hidden />
  ) : null
}
