/**
 * Explain cards: what a menu row, list option or tool does, shown in a card beside the open list.
 * Headless-safe data (no React), like `FieldOption.pictureKey`, so the command palette, Inspector
 * labels and agent help can reuse it.
 *
 * CONTRACT: the names and shapes in this file are the delivery's contract.
 */

/**
 * An entry's picture, by key (EC8, EC9). Keys resolve through `explainPicture`
 * (`pictures/index.tsx`): the explain pictures first, then the gallery's (`galleryPicture`).
 *
 * - `still`: one picture.
 * - `pair`: an off and an on picture side by side, captioned Off and On, the current one marked
 *   (for switches, EC8).
 * - `animated`: a looping picture (EC9); under `prefers-reduced-motion` it is drawn still, in its
 *   "on" state.
 */
export type ExplainPicture =
  | { readonly kind: 'still'; readonly key: string }
  | { readonly kind: 'pair'; readonly off: string; readonly on: string }
  | { readonly kind: 'animated'; readonly key: string }

/** One fact under the sentence (EC7): "Default" · "Off", "Shortcut" · "SM", "Applies to" · …. */
export interface ExplainFact {
  readonly label: string
  readonly value: string
}

/** What a row does (EC7). The title is the row's own label, given by the row. */
export interface ExplainEntry {
  /** One or two sentences, en-US. */
  readonly sentence: string
  readonly picture?: ExplainPicture
  readonly facts?: readonly ExplainFact[]
}

/**
 * An entry's id (EC11): the id the row already has.
 *
 * - a preference id: `selection.selectThrough`;
 * - an editor or PDF action id, prefixed: `action:join-geometry`;
 * - a field option: `option:<field>/<value>`.
 */
export type ExplainId = string

/** What a row tells the host besides its id (EC7). */
export interface ExplainRowOptions {
  /** The card's title: the row's visible label. */
  readonly title: string
  /** A switch's current state; marks the pair's current picture and adds no fact. */
  readonly on?: boolean
  /** Shown in the card when the row is disabled, after the sentence. */
  readonly disabledReason?: string
}

/**
 * The props a row spreads (EC5, EC6, EC12, EC15). `title` is present only when cards are off
 * (`general.explainOnHover`) or the id has no entry, so a row never shows two tooltips: the row
 * passes its old tooltip as `fallbackTitle`.
 */
export interface ExplainRowProps {
  readonly title?: string
  readonly 'aria-description'?: string
  readonly 'data-explain-id'?: string
  readonly onPointerEnter?: (event: React.PointerEvent<HTMLElement>) => void
  readonly onPointerLeave?: (event: React.PointerEvent<HTMLElement>) => void
  readonly onPointerDown?: (event: React.PointerEvent<HTMLElement>) => void
  readonly onPointerUp?: (event: React.PointerEvent<HTMLElement>) => void
  readonly onFocus?: (event: React.FocusEvent<HTMLElement>) => void
  readonly onBlur?: (event: React.FocusEvent<HTMLElement>) => void
}
