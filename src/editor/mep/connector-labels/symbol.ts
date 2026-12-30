/**
 * The symbol drawn at a connector (`labels.ts`). `none`: an `any` connector with no system, or
 * one of a pressure system's.
 */
export type ConnectorSymbolKind =
  | 'faucet'
  | 'trap'
  | 'vent'
  | 'storm'
  | 'condensate'
  | 'air'
  | 'none'

export interface ConnectorSymbol {
  kind: ConnectorSymbolKind
  /** `#rrggbb`; absent: the badge's text color. */
  color?: string
  /** The letters of a lettered symbol (`V`, `ST`). */
  text?: string
  /** An outline in a 16 × 16 box (y down) for a drawn symbol (faucet, trap). */
  path?: string
}
