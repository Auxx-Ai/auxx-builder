import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { EditorDialog } from '../editor-dialog-frame'
import { cn } from '../lib/utils'
import { Button } from './button'
import type { DialogSize } from './dialog'
import { DialogNav, type DialogNavCrumb, DialogNavPage, DialogNavPages } from './dialog-nav'
import { Kbd, KbdGroup, type ShortcutKey } from './kbd'

/**
 * Guide: the one look of every tutorial and help sheet (a port of AuxxAI's
 * `packages/ui/src/components/guide.tsx` with the same exports and props, so a guide written there
 * reads the same here). A titled dialog of explanatory columns: numbered steps, glyph and term
 * concepts, example callouts and shortcut lists. The content parts (`GuideColumns`, `GuideColumn`,
 * `GuideSteps`, `GuideStep`, `GuideConcepts`, `GuideConcept`, `GuideSection`, `GuideCode`,
 * `GuideKbd`, `GuideShortcuts`) work in any container; `GuideDialog` is the editor dialog
 * (`EditorDialog`, top centre) with a `DialogNav` header.
 *
 * Copy rules (UI style guide, "Tutorials"): second person, short declarative sentences, step titles
 * imperative and in sentence case, one line of detail per step, no em dashes (a colon instead),
 * the app's own Lucide glyphs and tool chords (`<GuideKbd>WA</GuideKbd>`), American English. The
 * components are `Guide*` in code only: the user reads "Tutorials" and "Getting started".
 *
 * @example
 * <GuideDialog open={open} onOpenChange={setOpen} title="Walls and openings">
 *   <GuideColumns cols={2}>
 *     <GuideColumn title="Draw walls">
 *       <GuideSteps>
 *         <GuideStep n={1} title="Start the wall tool">Type <GuideKbd>WA</GuideKbd>.</GuideStep>
 *       </GuideSteps>
 *     </GuideColumn>
 *   </GuideColumns>
 * </GuideDialog>
 */

// ── Dialog shell ──────────────────────────────────────────────────────────────

/** The default footer hint of a static guide and of each page. */
export const GUIDE_ESC_HINT = 'Press Esc to close'

export interface GuideDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The title shown in the nav bar (also the accessible dialog title). */
  title: string
  /** Screen-reader-only summary; falls back to the title when omitted. */
  description?: string
  /**
   * A visible leading label before the crumbs (for example "Tutorials"), ruled apart from them.
   * Use with crumbs acting as tabs, so a fixed title sits in front of the page switches.
   */
  heading?: ReactNode
  /** The nav breadcrumb trail; default one current crumb from `title`. */
  crumbs?: DialogNavCrumb[]
  /**
   * Active page key. When set, the body crossfades between `GuidePage` children and springs its
   * height and width (`DialogNavPages`), and the dialog sizes to its content. Pair with `crumbs`
   * marking the active page. Leave unset for one static body.
   */
  page?: string
  /** Renders the leading "‹ Back" button in the nav bar when provided. */
  onBack?: () => void
  /** Right-aligned slot in the nav bar (a step indicator). */
  navActions?: ReactNode
  /** Dialog width preset; default a roomy `3xl` for multi-column guides. */
  size?: DialogSize
  /**
   * Footer hint on the right (static body only); default "Press Esc to close", `null` hides it.
   * In paged mode each `GuidePage` owns its footer.
   */
  footer?: ReactNode
  children: ReactNode
}

/**
 * The inside of a `GuideDialog` (nav bar and body) without the dialog itself, so tests and other
 * Radix dialogs can render it. Must sit inside a `Dialog` (the nav bar's title is a `DialogTitle`).
 */
export function GuideDialogFrame({
  title,
  description,
  heading,
  crumbs,
  page,
  onBack,
  navActions,
  footer = GUIDE_ESC_HINT,
  children,
}: Omit<GuideDialogProps, 'open' | 'onOpenChange' | 'size'>) {
  return (
    <div className="flex flex-col" data-slot="guide">
      <DialogNav
        title={title}
        description={description ?? title}
        heading={heading}
        crumbs={crumbs ?? [{ label: title }]}
        onBack={onBack}
        actions={navActions}
      />
      {page !== undefined ? (
        <DialogNavPages value={page}>{children}</DialogNavPages>
      ) : (
        <div className="p-6">
          {children}
          <GuideFooter footer={footer} />
        </div>
      )}
    </div>
  )
}

/**
 * A tutorial or help dialog: a `DialogNav` header with the title (several guides can share one
 * dialog through `crumbs`, `navActions` and `onBack`) above a `p-6` body and the Esc hint. Set
 * `page` with `GuidePage` children for an animated body of several pages.
 */
export function GuideDialog({ open, onOpenChange, size = '3xl', ...frame }: GuideDialogProps) {
  // Paged guides shrink-wrap to the animating body; static ones use the width preset.
  return (
    <EditorDialog
      open={open}
      onOpenChange={onOpenChange}
      size={frame.page !== undefined ? 'content' : size}
    >
      <GuideDialogFrame {...frame} />
    </EditorDialog>
  )
}

/** A string footer is the right-aligned hint; a node renders as it is; null or empty hides it. */
function GuideFooter({ footer }: { footer: ReactNode }) {
  if (footer == null || footer === false || footer === '') return null
  if (typeof footer === 'string')
    return (
      <div className="mt-4 flex justify-end">
        <span className="text-muted-foreground text-xs">{footer}</span>
      </div>
    )
  return <div className="mt-4">{footer}</div>
}

/**
 * One page of a paged `GuideDialog` (rendered only when active), in the `p-6` padding with its
 * footer.
 *
 * - `value` is matched against the dialog's `page`.
 * - `size` is the width the body springs to. Keep it equal across a guide's pages for a pure
 *   height and crossfade switch. **Pass it explicitly**: `DialogNavPages` reads the width from
 *   the element's props, where a default parameter does not appear.
 * - `footer`: a string is the right-aligned Esc hint, a node renders as it is (`GuideNextTopic`),
 *   `null` hides it.
 */
export function GuidePage({
  value,
  size = '3xl',
  footer = GUIDE_ESC_HINT,
  children,
}: {
  value: string
  size?: DialogSize
  footer?: ReactNode
  children: ReactNode
}) {
  return (
    <DialogNavPage value={value} size={size}>
      <div className="p-6" data-guide-page={value}>
        {children}
        <GuideFooter footer={footer} />
      </div>
    </DialogNavPage>
  )
}

/**
 * The footer of a page that leads on: the Esc hint on the left, "`label` ›" on the right (AuxxAI's
 * "Next topic" footer, written once).
 */
export function GuideNextTopic({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground text-xs">{GUIDE_ESC_HINT}</span>
      <Button variant="ghost" size="xs" onClick={onClick}>
        {label}
        <ChevronRight />
      </Button>
    </div>
  )
}

// ── Content parts (container-agnostic) ────────────────────────────────────────

/** Responsive grid of `GuideColumn`s; default 3 columns from `md`. */
export function GuideColumns({
  cols = 3,
  className,
  children,
}: {
  cols?: 1 | 2 | 3 | 4
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-6',
        cols === 2 && 'md:grid-cols-2',
        cols === 3 && 'md:grid-cols-3',
        cols === 4 && 'md:grid-cols-4',
        className,
      )}
    >
      {children}
    </div>
  )
}

/** A column under the small uppercase muted heading. */
export function GuideColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-3">
      <h3 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">{title}</h3>
      {children}
    </div>
  )
}

/** Ordered list of `GuideStep`s. */
export function GuideSteps({ children }: { children: ReactNode }) {
  return <ol className="space-y-2.5 text-sm">{children}</ol>
}

/**
 * Description list of `GuideConcept`s (a valid `dl` around their `dt`/`dd`). Not needed inside
 * `GuideSection`, which has its own.
 */
export function GuideConcepts({ children }: { children: ReactNode }) {
  return <dl className="space-y-2.5 text-sm">{children}</dl>
}

/** A numbered step: the number, a medium-weight title and one muted line of detail. */
export function GuideStep({
  n,
  title,
  children,
}: {
  n: number
  title: string
  children: ReactNode
}) {
  return (
    <li className="flex gap-2">
      <span className="shrink-0 font-medium text-muted-foreground">{n}.</span>
      <div>
        <span className="font-medium">{title}</span>
        <div className="mt-0.5 text-muted-foreground text-xs">{children}</div>
      </div>
    </li>
  )
}

/**
 * A glyph, a term and its explanation, with an optional example callout.
 *
 * - `glyph` (an icon or a badge) comes before the term; the explanation then hangs under the term.
 * - `inlineGlyph` keeps the explanation flush left, for wide glyphs (badge clusters).
 */
export function GuideConcept({
  glyph,
  term,
  example,
  inlineGlyph = false,
  children,
}: {
  glyph?: ReactNode
  term: string
  example?: ReactNode
  inlineGlyph?: boolean
  children: ReactNode
}) {
  return (
    <div>
      <dt className={cn('flex items-center', inlineGlyph ? 'gap-2' : 'gap-1.5')}>
        {glyph &&
          (inlineGlyph ? (
            glyph
          ) : (
            <span className="inline-flex w-4 shrink-0 justify-center">{glyph}</span>
          ))}
        <span className="font-medium text-foreground text-sm">{term}</span>
      </dt>
      <dd
        className={cn(
          'mt-0.5 text-muted-foreground text-xs',
          glyph && !inlineGlyph && 'pl-[1.375rem]',
        )}
      >
        {children}
        {example && <GuideExample>{example}</GuideExample>}
      </dd>
    </div>
  )
}

/** A muted "Example:" line behind a left rule, under a concept's explanation. */
export function GuideExample({ children }: { children: ReactNode }) {
  return (
    <span className="mt-1 block border-muted-foreground/20 border-l-2 pl-2 text-muted-foreground/80">
      <span className="font-medium">Example: </span>
      {children}
    </span>
  )
}

/**
 * A secondary block under the main columns ("Going further"): a top rule, the uppercase heading
 * and a grid of `GuideConcept`s; default 2 columns.
 */
export function GuideSection({
  title,
  cols = 2,
  children,
}: {
  title: string
  cols?: 1 | 2 | 3
  children: ReactNode
}) {
  return (
    <div className="mt-6 border-t pt-4">
      <h3 className="mb-3 font-medium text-muted-foreground text-xs uppercase tracking-wide">
        {title}
      </h3>
      <dl
        className={cn(
          'grid grid-cols-1 gap-x-6 gap-y-3 text-sm',
          cols === 2 && 'sm:grid-cols-2',
          cols === 3 && 'sm:grid-cols-3',
        )}
      >
        {children}
      </dl>
    </div>
  )
}

/** Inline monospace text for names and values inside guide copy. */
export function GuideCode({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-muted px-1 font-mono text-[11px] text-foreground">{children}</code>
  )
}

/** Keys drawn as a glyph by `Kbd`'s `shortcut`; every other key is literal text. */
const SHORTCUT_KEYS: ReadonlySet<string> = new Set<ShortcutKey>([
  'cmd',
  'command',
  'ctrl',
  'esc',
  'enter',
  'alt',
  'option',
  'meta',
])

const isShortcutKey = (key: string): key is ShortcutKey => SHORTCUT_KEYS.has(key)

/**
 * One key inside guide copy (the keyboard sibling of `GuideCode`), outline and small. `k` names a
 * shortcut token (`cmd`, `ctrl`, `meta` for ⌘ on a Mac and Ctrl elsewhere, `enter`, `esc`, `alt`)
 * drawn as its glyph; `children` is a literal key or a tool chord.
 *
 * @example Type <GuideKbd>WA</GuideKbd>, or press <GuideKbd k="meta" /><GuideKbd>Z</GuideKbd>.
 */
export function GuideKbd({ k, children }: { k?: ShortcutKey; children?: ReactNode }) {
  return (
    <Kbd
      variant="outline"
      size="sm"
      {...(k && isShortcutKey(k) ? { shortcut: k } : { children })}
    />
  )
}

/** A list of `GuideShortcut`s, keys on the left and labels on the right. */
export function GuideShortcuts({ children }: { children: ReactNode }) {
  return <div className="space-y-1.5">{children}</div>
}

/** One shortcut row: the keys in a `KbdGroup` (tokens as glyphs, others as text) and its label. */
export function GuideShortcut({ keys, label }: { keys: readonly string[]; label: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <KbdGroup variant="outline" size="sm">
        {keys.map((key, index) => (
          <Kbd
            // Keys may repeat (a doubled letter); their place is their identity.
            key={`${index}:${key}`}
            {...(isShortcutKey(key) ? { shortcut: key } : { children: key })}
          />
        ))}
      </KbdGroup>
      <span className="text-muted-foreground text-xs">{label}</span>
    </div>
  )
}
