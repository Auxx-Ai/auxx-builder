/**
 * The Signature field of the Signature tool's action bar: a dropdown made of the type selector's
 * parts (`src/ui/type-select.tsx`: a `Popover` with a searchable `Command` list), which the PDF app
 * cannot import as it takes a design. One row per saved signature with a picture of its mark, its
 * Initials entry indented under it when it has initials, then "New signature…" and "Edit
 * signatures…" below a rule. The saved signatures are read live, so the list is current after the
 * Signatures dialog changed them. A choice goes out as a `PdfSignatureRequest`; the app answers it
 * (`../tools/signature/requests`).
 *
 * A mark is shown on white, the paper it is placed on: its ink is a document color, which would
 * not read on the popover in the dark theme.
 */
import { ChevronDown, Pencil, Plus } from 'lucide-react'
import { Fragment, useState } from 'react'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import { Button } from '../../ui/components/button'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  COMMAND_FOOTER_CLASS,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../../ui/components/command'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import {
  findSignature,
  type PdfSignature,
  type PdfSignatureMark,
  signatureMark,
  useSignatures,
} from '../signatures'
import { SignatureMarkPreview } from '../signatures/mark-preview'
import { type PdfSignatureMarkRole, SIGNATURE_SUBJECTS } from '../model/stamp'
import type { PdfSignatureStatusField } from '../tools/common'
import type { PdfSignatureRequest } from '../tools/signature'

/** The list value of an entry (cmdk matches and marks rows by it). */
const entryValue = (signatureId: string, mark: PdfSignatureMarkRole) => `${mark}:${signatureId}`

/** A mark on its paper chip. The sizes are forced: list rows and buttons size their SVGs. */
function MarkChip({ mark, color }: { mark: PdfSignatureMark; color: string }) {
  return (
    <span className="flex h-5 w-10 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-white">
      <SignatureMarkPreview mark={mark} color={color} className="h-4! w-9!" />
    </span>
  )
}

export function PdfSignatureField({
  field,
  onRequest,
}: {
  field: PdfSignatureStatusField
  onRequest: (request: PdfSignatureRequest) => void
}) {
  const [open, setOpen] = useState(false)
  const book = useSignatures()
  const current = field.current ? findSignature(book, field.current.signatureId) : null
  const currentRole = current && field.current ? field.current.mark : null
  const currentMark = current && currentRole ? signatureMark(current, currentRole) : null
  const shown = currentMark ? current : null
  const label = shown
    ? currentRole === 'initials'
      ? `${shown.name} · ${SIGNATURE_SUBJECTS.initials}`
      : shown.name
    : field.fallback || 'Choose a signature'
  const choose = (request: PdfSignatureRequest) => {
    setOpen(false)
    onRequest(request)
  }
  const entry = (signature: PdfSignature, role: PdfSignatureMarkRole, mark: PdfSignatureMark) => {
    const selected = !!shown && shown.id === signature.id && currentRole === role
    return (
      <CommandDetailItem
        value={entryValue(signature.id, role)}
        keywords={[signature.name, SIGNATURE_SUBJECTS[role]]}
        data-option-value={entryValue(signature.id, role)}
        // The Initials entry sits under its signature, indented.
        className={role === 'initials' ? 'ps-6' : undefined}
        icon={<MarkChip mark={mark} color={signature.color} />}
        title={role === 'initials' ? SIGNATURE_SUBJECTS.initials : signature.name}
        selected={selected}
        selectionMode="check"
        onSelect={() => {
          if (selected) setOpen(false)
          else choose({ kind: 'use', signatureId: signature.id, mark: role })
        }}
      />
    )
  }
  return (
    <ActionBarField label={field.label} width="select" className="pdf-signature-field">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            role="combobox"
            aria-expanded={open}
            aria-label={field.label}
            variant="transparent"
            size="sm"
            disabled={field.disabled}
            title={label}
            className="builder-field-input min-w-0 justify-start gap-2 px-2"
          >
            {shown && currentMark && <MarkChip mark={currentMark} color={shown.color} />}
            <span className="min-w-0 flex-1 truncate text-left text-xs">{label}</span>
            <ChevronDown className="size-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 p-0">
          <Command
            defaultValue={shown && currentRole ? entryValue(shown.id, currentRole) : undefined}
          >
            <CommandInput aria-label="Search signatures" placeholder="Search signatures…" />
            <CommandList>
              <CommandEmpty>
                {book.signatures.length ? 'No signatures found' : 'No saved signatures'}
              </CommandEmpty>
              {book.signatures.length > 0 && (
                <CommandGroup>
                  {book.signatures.map((signature) => (
                    <Fragment key={signature.id}>
                      {entry(signature, 'signature', signature.signature)}
                      {signature.initials && entry(signature, 'initials', signature.initials)}
                    </Fragment>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
            <CommandGroup forceMount className={COMMAND_FOOTER_CLASS}>
              <CommandItem
                forceMount
                value="new-signature"
                onSelect={() => choose({ kind: 'new' })}
              >
                <Plus />
                New signature…
              </CommandItem>
              <CommandItem
                forceMount
                value="edit-signatures"
                onSelect={() =>
                  choose(shown ? { kind: 'edit', signatureId: shown.id } : { kind: 'edit' })
                }
              >
                <Pencil />
                Edit signatures…
              </CommandItem>
            </CommandGroup>
          </Command>
        </PopoverContent>
      </Popover>
    </ActionBarField>
  )
}
