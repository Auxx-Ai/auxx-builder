import type { GuideEntry } from '../model'

/**
 * An Auxx starter guide ("Layers" 1 and "Starter content"): shipped data, read only, updated with
 * releases. `version` goes up whenever a release changes its entries, so a company guide made from
 * it can tell "starter changed since your edit" (TG9). Entries keep their ids across versions; a
 * removed entry's id is never reused.
 */
export interface StarterGuide {
  /** Stable id (`auxx-concrete`), saved on company guides as `starter.id`. */
  id: string
  discipline: string
  name: string
  version: number
  /** One line for the New guide dialog. */
  description: string
  entries: GuideEntry[]
}
