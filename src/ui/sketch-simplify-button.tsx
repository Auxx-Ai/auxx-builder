/**
 * Simplify *n* ▾ in a sketch session's bar: the shell's split command, as the PDF selection bar
 * draws it. The main part applies the safe cleanup to the selected chains (every chain with none
 * selected) as one session undo step; its count is the nodes that go; hovering it previews them on
 * the sketch plane with a card of the counts. The ▾ lists the ways to simplify: the safe Simplify,
 * then the special tools.
 */
import { WandSparkles } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { SKETCH_SIMPLIFY_CHORD, type SimplifyToolKey } from '../editor/sketch/core/simplify-meta'
import {
  ActionBarSplitButton,
  type ActionBarSplitMenuEntry,
} from '../shell/ui/action-bar-split-button'
import { Kbd } from './components/kbd'
import { simplifyToolMenuEntries } from './simplify-tool-bar'

/** What the bar's Simplify shows and runs (`useSketchSessionSimplify`). */
export interface SketchSimplifyCommand {
  count: number
  texts: { counts: readonly string[]; change: string; kept: string | null } | null
  preview(on: boolean): void
  run(): void
  /** A special tool of the ▾; absent: the ▾ lists Simplify alone. */
  openTool?(tool: SimplifyToolKey): void
  /**
   * Close gaps & clean up in the ▾: the Fix *n* issues fixes, at any time in a sketch session.
   * `count` 0 greys it ("Nothing to clean up"); absent: no entry.
   */
  cleanUp?: { count: number; run(): void; preview(on: boolean): void }
}

/** The ▾ entry of Close gaps & clean up (SLP9): greyed at a count of 0; hovering previews it. */
export const SKETCH_CLEAN_UP_ID = 'sketch-clean-up'
export const NOTHING_TO_CLEAN_UP_REASON = 'Nothing to clean up'

export function cleanUpEntry(
  cleanUp: NonNullable<SketchSimplifyCommand['cleanUp']>,
): ActionBarSplitMenuEntry {
  return {
    id: SKETCH_CLEAN_UP_ID,
    label: 'Close gaps & clean up',
    separator: true,
    description: 'Gaps, stray lines, overshoots and duplicates',
    disabledReason: cleanUp.count ? null : NOTHING_TO_CLEAN_UP_REASON,
    run: cleanUp.run,
    onHoverChange: cleanUp.preview,
  }
}

/** The chord as the bar writes it. */
export const SKETCH_SIMPLIFY_KEYS = SKETCH_SIMPLIFY_CHORD.toUpperCase()

/** The ways to simplify, the safe Simplify first: the bar's ▾ and the ribbon's split button. */
export const sketchSimplifyEntries = (
  simplify: SketchSimplifyCommand,
): ActionBarSplitMenuEntry[] => [
  {
    id: 'sketch-simplify',
    label: 'Simplify',
    description: 'Straight-line and doubled nodes',
    shortcut: SKETCH_SIMPLIFY_KEYS,
    disabledReason: simplify.count ? null : 'Nothing to simplify',
    run: simplify.run,
  },
  // Close gaps & clean up: the Fix n issues fixes, any time.
  ...(simplify.cleanUp ? [cleanUpEntry(simplify.cleanUp)] : []),
  // The special tools.
  ...(simplify.openTool ? simplifyToolMenuEntries(simplify.openTool) : []),
]

export function SketchSimplifyButton({ simplify }: { simplify: SketchSimplifyCommand }) {
  // The preview goes with the button (the bar changed under the pointer).
  const preview = useRef(simplify.preview)
  preview.current = simplify.preview
  useEffect(() => () => preview.current(false), [])
  const { texts } = simplify
  return (
    <ActionBarSplitButton
      label="Simplify"
      icon={<WandSparkles />}
      count={simplify.count}
      barKey={SKETCH_SIMPLIFY_KEYS}
      commandId="sketch-simplify"
      menuLabel="Ways to simplify"
      onRun={simplify.run}
      onHoverChange={simplify.preview}
      entries={sketchSimplifyEntries(simplify)}
      hint={
        texts ? (
          <div className="max-w-64 text-xs" data-simplify-hint>
            <div>
              <b>Simplify</b>
              <Kbd variant="ghost" className="ml-1">
                {SKETCH_SIMPLIFY_KEYS}
              </Kbd>
            </div>
            {texts.counts.length > 0 && (
              <ul className="mt-1 list-disc pl-4">
                {texts.counts.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            <div className="mt-1.5">{texts.change}.</div>
            {texts.kept && <div className="mt-1 opacity-80">{texts.kept}.</div>}
          </div>
        ) : undefined
      }
    />
  )
}
