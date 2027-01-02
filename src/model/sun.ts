/**
 * Where a design stands and the day and time a view's sun is drawn for (design step `sun-study`).
 * The place belongs to the design (`siteLocation`), the time to a view's or template's
 * `presentation.display.sun.site`. True north is the Survey point's (`CoordinatePoint.northRad`),
 * never a second value here.
 */
import { isFiniteNumber, isPlainObject, keysOf } from './validation'

/** `DesignDocument.siteLocation`. */
export interface SiteLocation {
  /** The chosen city; absent for typed coordinates. */
  name?: string
  /** Degrees, north positive. */
  latitudeDeg: number
  /** Degrees, east positive. */
  longitudeDeg: number
  /** An IANA time zone (`America/Los_Angeles`). */
  timeZone: string
}
export const SITE_LOCATION_KEYS = keysOf<SiteLocation>()([
  'name',
  'latitudeDeg',
  'longitudeDeg',
  'timeZone',
])

/** `ViewDisplaySun.site`: kept while the view draws with another sun, so turning Sun on again shows it. */
export interface ViewSunTime {
  /** `YYYY-MM-DD` at the place; the year decides daylight saving time. */
  date: string
  /** Minutes after midnight on the place's clock, 0 to 1439. */
  timeMinutes: number
  /** Show sun path; only `false` is saved. */
  path?: false
  /** The sun the view had when Sun was turned on, where it saved one; turning Sun off returns to it. */
  offMode?: 'view' | 'fixed'
  /** The Cast shadows the view saved when Sun was turned on; turning Sun off returns to it. */
  offCast?: boolean
}
export const VIEW_SUN_TIME_KEYS = keysOf<ViewSunTime>()([
  'date',
  'timeMinutes',
  'path',
  'offMode',
  'offCast',
])

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export function isSunDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value)
}

/** The errors of a design's saved `siteLocation` (absent: none). */
export function siteLocationErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!isPlainObject(value)) return ['Invalid site location']
  const allowed: readonly string[] = SITE_LOCATION_KEYS
  const errors = Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => `siteLocation: unsupported field ${key}`)
  const { name, latitudeDeg, longitudeDeg, timeZone } = value
  if (name !== undefined && (typeof name !== 'string' || !name.trim()))
    errors.push('Invalid site name')
  if (!isFiniteNumber(latitudeDeg) || Math.abs(latitudeDeg) > 90)
    errors.push('Invalid site latitude')
  if (!isFiniteNumber(longitudeDeg) || Math.abs(longitudeDeg) > 180)
    errors.push('Invalid site longitude')
  // Not resolved here: a zone another browser's list lacks must not refuse the whole design.
  if (typeof timeZone !== 'string' || !timeZone) errors.push('Invalid site time zone')
  return errors
}

export function isViewSunTime(value: unknown): value is ViewSunTime {
  if (!isPlainObject(value)) return false
  const allowed: readonly string[] = VIEW_SUN_TIME_KEYS
  const { date, timeMinutes, path, offMode, offCast } = value
  return (
    Object.keys(value).every((key) => allowed.includes(key)) &&
    isSunDate(date) &&
    Number.isInteger(timeMinutes) &&
    (timeMinutes as number) >= 0 &&
    (timeMinutes as number) < 1440 &&
    (path === undefined || path === false) &&
    (offMode === undefined || offMode === 'view' || offMode === 'fixed') &&
    (offCast === undefined || typeof offCast === 'boolean')
  )
}
