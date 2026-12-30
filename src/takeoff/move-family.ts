/**
 * Moving work between families, as the workbook and the agent ask for it. A move changes money on
 * purpose, so its $ effect per bid is read first, by the bids' own reads over the move not yet
 * made. Whole conditions change family; chosen rows go to a condition in the new family, each row's
 * markup whole or cut at its zones. Every measurement, correction and pass stays, and old input
 * values stay for a move back.
 */
import { isLevelZoneId } from '../project-records/takeoff-rows'
import type { TakeoffMoveEffect } from '../shell/estimate-link'
import type { TakeoffRow, TakeoffScope } from './contract/row'

export interface TakeoffMoveRequest {
  projectId: string
  /** The family it goes to: a folder of the Conditions panel. */
  familyId: string
  label: string
  /** Whole conditions. */
  conditions: readonly { scope: TakeoffScope; conditionId: string }[]
  /** Chosen rows, each with its condition. */
  rows?: readonly {
    row: Pick<TakeoffRow, 'id'> & { source: TakeoffRow['source'] }
    conditionId: string
  }[]
  /** Chosen rows: the condition there, by id, or by name (found or made) in the family. */
  conditionId?: string
  conditionName?: string
  /** Chosen rows that are part of a markup are cut at the zone edge; else the whole markup goes. */
  cut?: boolean
}

export interface TakeoffMoveEffects {
  effects: readonly TakeoffMoveEffect[]
}

const moneyText = (amount: number, currency: string) =>
  Math.abs(amount).toLocaleString('en-US', {
    style: 'currency',
    currency: /^[A-Z]{3}$/.test(currency) ? currency : 'USD',
  })

/** "+$1,250.00", "−$40.00", "$0.00". */
export function effectText(amount: number, currency: string): string {
  const text = moneyText(amount, currency)
  if (Math.abs(amount) < 0.005) return text
  return `${amount < 0 ? '−' : '+'}${text}`
}

/** One bid's line of the effect, for the panel and the agent. */
export function bidEffectCells(effect: TakeoffMoveEffect): {
  now: string
  after: string
  effect: string
  note: string
} {
  if ('unknown' in effect)
    return { now: '—', after: '—', effect: 'Not known', note: effect.unknown }
  const { currency } = effect
  return {
    now: moneyText(effect.now, currency),
    after: moneyText(effect.after, currency),
    effect: effectText(effect.effect, currency),
    note: effect.arrives === 'live' ? 'Updates' : 'Queued in Source changes',
  }
}

/**
 * Whether a row is one zone's part of a markup, or some items of a count: moving it alone needs a
 * cut (WB42), which takes the items out with their group (`cut-markup.ts`). A level's row is the
 * whole markup.
 */
export const isPartOfMarkup = (row: Pick<TakeoffRow, 'source'>): boolean =>
  row.source.kind === 'measured' &&
  row.source.zones.some((zone) => zone.zoneId && !isLevelZoneId(zone.zoneId))

/** What a move says when it is done. */
export function moveDoneText(input: {
  conditions: number
  rows: number
  family: string
  refused: readonly { message: string }[]
}): string {
  const { conditions, rows, family, refused } = input
  const parts: string[] = []
  if (conditions)
    parts.push(
      `Moved ${conditions === 1 ? '1 condition' : `${conditions} conditions`} to ${family}.`,
    )
  if (rows) parts.push(`Moved ${rows === 1 ? '1 row' : `${rows} rows`} to ${family}.`)
  if (parts.length) parts.push('Measurements kept; old input values kept.')
  if (refused.length) parts.push(`Refused: ${refused[0]!.message}`)
  return parts.join(' ')
}
