/**
 * What the page fields of every PDF tool say they take (C1), without the resolver's imports: the
 * server's in-app tool list (`server/agent/tool-list.ts`) leaves them out of short definitions.
 */

/** What the `pageId` field of every tool says it takes. */
export const PAGE_INPUT_DESCRIPTION =
  'A page id, number from 1 or sheet number (S2.09). Digits as a string ("3") are page 3 unless a sheet is numbered exactly "3".'

/** What the `pageIds` field of every tool says it takes. */
export const PAGE_IDS_INPUT_DESCRIPTION = 'Pages, each by id, number from 1 or sheet number'
