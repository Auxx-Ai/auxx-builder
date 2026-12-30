/**
 * The registered Auto-setup steps, in the popover's order, which is also the order Apply runs their
 * mutations in (page scales before scale regions).
 *
 * Adding a step: write it in its own file here, `./<kind>.ts`, as
 * `export const <kind>Step = defineAutoSetupStep({ kind, name, summary, rows, mutation, ... })`
 * (`../step.ts` has the contract; `kind` is one of `PDF_AUTO_SETUP_STEP_KINDS`), with its tests
 * beside it, and add one line below. Nothing else changes: the model, the button, the popover, the
 * review table and the agent tools (`get_auto_setup`, `apply_auto_setup`) read this list. A step
 * whose Review… opens an existing dialog names it in `review`; the PDF app opens it.
 *
 * Steps run in the agent tools and headless too: they import no React and nothing of `src/ui`.
 */
import type { AnyAutoSetupStep } from '../step'
// Page scales and scale regions.
import { pageScalesStep } from './page-scales'
import { scaleRegionsStep } from './scale-regions'

// Links and page labels.
import { labelsStep } from './labels'
import { linksStep } from './links'

// Bookmarks.
import { bookmarksStep } from './bookmarks'

export const AUTO_SETUP_STEPS: readonly AnyAutoSetupStep[] = Object.freeze([
  // Page scales, then scale regions (`./page-scales.ts`, `./scale-regions.ts`).
  pageScalesStep,
  scaleRegionsStep,
  // Links, then page labels (`./links.ts`, `./labels.ts`).
  linksStep,
  labelsStep,
  // Bookmarks (`./bookmarks.ts`).
  bookmarksStep,
])
