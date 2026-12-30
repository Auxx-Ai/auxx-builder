/**
 * Copy fields and Paste fields: ghost buttons in the Fields card's footer and a ⋯ on the
 * Inspector's Fields section, both over one hook. Paste fields opens `PdfFieldPickRows` over the
 * copied list in a popover, portalled so a card does not clip it; its footer's `Paste 5 fields on
 * 3` writes one undo step and toasts the report, with `Save to condition instead` as the toast's
 * action after a paste on many items of one condition. No keyboard shortcuts (CA3). The logic is in
 * `field-copy-paste-model.ts`.
 */
import { ClipboardPaste, Copy, MoreHorizontal } from 'lucide-react'
import { useContext, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { AnchoredCardFooter } from '../../ui/components/anchored-card'
import { Button } from '../../ui/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { toast } from '../../ui/components/sonner'
import { DisabledReasonIcon } from '../../ui/disabled-reason-icon'
import { FieldNote } from '../../ui/field-panel'
import {
  readFieldsClipboard,
  subscribeFieldsClipboard,
  writeFieldsClipboard,
} from '../clipboard/fields-clipboard'
import { planFieldPaste, type PdfCopiedFields } from '../commands/copy-fields'
import type { PdfFieldTarget } from '../commands/fields'
import { pasteSaveToConditionMutation } from '../commands/paste-save-to-condition'
import type { PdfDocument } from '../model/document'
import {
  readCopyFieldTicks,
  tickedCopiedFields,
  writeCopyFieldTicks,
} from '../settings/copy-field-ticks'
import {
  fieldCopyOffer,
  fieldCopyState,
  fieldPasteReason,
  fieldsCopiedText,
  pasteFieldsLabel,
  pasteReportShown,
  rememberedAfterTicks,
  runFieldPaste,
  SAVE_TO_CONDITION_INSTEAD,
  savedToConditionText,
} from './field-copy-paste-model'
import type { PdfFieldRows } from './field-rows'
import { fieldPickPopoverClassName, PdfFieldPickCard } from './field-pick-rows'
import { fieldPickSkips } from './field-pick-rows-model'
import { PdfFieldRowsHostContext } from './rows-table-view'
import type { PdfRunCommand } from './run-command'

/** Long enough to read the report and take the hint's action. */
const HINT_TOAST_MS = 12_000

const reasonProp = (reason: string | null) => (reason ? { reason } : {})

export type PdfFieldCopyDocument = Pick<PdfDocument, 'documentId' | 'records' | 'pages'>

/** Pastes and tells what came of it, the hint with it (CA15, CA17). */
function pasteAndReport(
  run: PdfRunCommand,
  sample: PdfCopiedFields,
  ticked: ReadonlySet<string>,
  target: PdfFieldTarget,
) {
  const outcome = runFieldPaste(run, sample, ticked, target)
  if (outcome.refusal !== null) {
    toast.error(outcome.refusal)
    return
  }
  const { plan, offer } = outcome
  if (!plan.fieldsWritten) {
    toast.info(plan.report)
    return
  }
  if (!offer) {
    toast.success(plan.report)
    return
  }
  toast.success(plan.report, {
    duration: HINT_TOAST_MS,
    ...(offer.warning ? { description: offer.warning } : {}),
    action: {
      label: SAVE_TO_CONDITION_INSTEAD,
      onClick: () => {
        const refusal = run(pasteSaveToConditionMutation(offer.saves))
        if (refusal) toast.error(refusal)
        else toast.success(savedToConditionText(offer))
      },
    },
  })
}

/** The list to tick and its footer; mounted with the popover, so ticks are read as it opens. */
function PasteBody({
  sample,
  document,
  target,
  run,
  onDone,
}: {
  sample: PdfCopiedFields
  document: PdfFieldCopyDocument
  target: PdfFieldTarget
  run: PdfRunCommand
  onDone(): void
}) {
  // The copy as it opened: a copy in another tab does not change the list under the pointer.
  const [held] = useState(sample)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() =>
    tickedCopiedFields(held, readCopyFieldTicks(window.localStorage)),
  )
  const plan = useMemo(
    () => planFieldPaste(document, held, ticked, target),
    [document, held, ticked, target],
  )
  const skips = useMemo(() => fieldPickSkips(plan.entries), [plan])
  return (
    <PdfFieldPickCard
      data-pdf-field-paste=""
      icon={<ClipboardPaste aria-hidden="true" className="size-3.5 shrink-0" />}
      title="Paste fields"
      place={held.source.place}
      fields={held.entries}
      ticked={ticked}
      skips={skips}
      onTickedChange={(next) => {
        const storage = window.localStorage
        writeCopyFieldTicks(
          storage,
          rememberedAfterTicks(readCopyFieldTicks(storage), held.entries, ticked, next),
        )
        setTicked(next)
      }}
    >
      {pasteReportShown(plan) && (
        <FieldNote data-pdf-field-paste-report="" className="border-t px-2.5 py-1.5">
          {plan.report}
        </FieldNote>
      )}
      <AnchoredCardFooter className="justify-end">
        <Button
          variant="default"
          size="xs"
          data-pdf-field-paste-confirm=""
          disabled={!plan.fieldsWritten}
          onClick={() => {
            pasteAndReport(run, held, ticked, target)
            onDone()
          }}
        >
          {pasteFieldsLabel(plan)}
        </Button>
      </AnchoredCardFooter>
    </PdfFieldPickCard>
  )
}

/** One hook for both surfaces; null: not offered, an edge or a segment drilled in (CA2, CA6). */
function useFieldCopyPaste(
  document: PdfFieldCopyDocument,
  rows: PdfFieldRows | null,
  run: PdfRunCommand,
) {
  const host = useContext(PdfFieldRowsHostContext)
  const projectId = host?.projectId() ?? null
  const held = useSyncExternalStore(
    subscribeFieldsClipboard,
    () => readFieldsClipboard(),
    () => null,
  )
  // What the button shows, read on each selection; the sample is built by the click.
  const offer = useMemo(() => (rows ? fieldCopyOffer(document, rows) : null), [document, rows])
  const [pasteOpen, setPasteOpen] = useState(false)
  if (!rows || !offer) return null
  return {
    copyReason: offer.reason,
    pasteReason: fieldPasteReason(held, { documentId: document.documentId, projectId }),
    pasteOpen,
    setPasteOpen,
    copy: () => {
      const sample = fieldCopyState(document, rows.target, projectId)?.sample
      if (!sample) return
      writeFieldsClipboard(sample)
      toast.success(fieldsCopiedText(sample))
    },
    pasteBody: held ? (
      <PasteBody
        sample={held}
        document={document}
        target={rows.target}
        run={run}
        onDone={() => setPasteOpen(false)}
      />
    ) : null,
  }
}

/** Over its anchor, wide as the Fields card; not clipped by what it is opened from. */
function PastePopoverContent({ children }: { children: ReactNode }) {
  return (
    <PopoverContent
      align="end"
      collisionPadding={8}
      className={fieldPickPopoverClassName}
      data-pdf-field-paste-popover=""
    >
      {children}
    </PopoverContent>
  )
}

interface PdfFieldCopyPasteProps {
  document: PdfFieldCopyDocument
  rows: PdfFieldRows | null
  run: PdfRunCommand
}

/** The Fields card's footer: Copy and Paste, beside Reset all (CA2). Named short for its width. */
export function PdfFieldsCardCopyPaste({ document, rows, run }: PdfFieldCopyPasteProps) {
  const actions = useFieldCopyPaste(document, rows, run)
  if (!actions) return null
  return (
    <>
      <IconButton
        size="xs"
        label="Copy fields"
        data-pdf-fields-copy=""
        wrap
        {...(actions.copyReason ? { disabledReason: actions.copyReason } : {})}
        onClick={actions.copy}
      >
        <Copy aria-hidden="true" />
        Copy
      </IconButton>
      <Popover open={actions.pasteOpen} onOpenChange={actions.setPasteOpen}>
        <PopoverTrigger asChild>
          <IconButton
            size="xs"
            label="Paste fields"
            data-pdf-fields-paste=""
            wrap
            {...(actions.pasteReason ? { disabledReason: actions.pasteReason } : {})}
          >
            <ClipboardPaste aria-hidden="true" />
            Paste
          </IconButton>
        </PopoverTrigger>
        {actions.pasteOpen && <PastePopoverContent>{actions.pasteBody}</PastePopoverContent>}
      </Popover>
    </>
  )
}

/** The ⋯ on the Inspector's Fields section (CA2), as a Rows table's. */
export function PdfFieldsSectionMenu({ document, rows, run }: PdfFieldCopyPasteProps) {
  const actions = useFieldCopyPaste(document, rows, run)
  // Paste waits for the menu to close and give up the focus, or the popover would close with it.
  const opensPaste = useRef(false)
  if (!actions) return null
  return (
    <Popover open={actions.pasteOpen} onOpenChange={actions.setPasteOpen}>
      <DropdownMenu>
        <PopoverAnchor asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="More" data-pdf-fields-more="">
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </PopoverAnchor>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (!opensPaste.current) return
            opensPaste.current = false
            event.preventDefault()
            actions.setPasteOpen(true)
          }}
        >
          <DropdownMenuItem
            data-pdf-fields-copy=""
            disabled={!!actions.copyReason}
            onSelect={actions.copy}
          >
            <Copy aria-hidden="true" />
            Copy fields
            <DisabledReasonIcon className="ml-auto" {...reasonProp(actions.copyReason)} />
          </DropdownMenuItem>
          <DropdownMenuItem
            data-pdf-fields-paste=""
            disabled={!!actions.pasteReason}
            onSelect={() => {
              opensPaste.current = true
            }}
          >
            <ClipboardPaste aria-hidden="true" />
            Paste fields…
            <DisabledReasonIcon className="ml-auto" {...reasonProp(actions.pasteReason)} />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {actions.pasteOpen && <PastePopoverContent>{actions.pasteBody}</PastePopoverContent>}
    </Popover>
  )
}
