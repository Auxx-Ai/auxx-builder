/**
 * The Scale field of Calibrate's action bar (PDF-3 plan): the Scale list (`../measure/scale-list`)
 * as a dropdown beside the tool's own fields, as the builder's underlay Scale field. Choosing a row
 * calibrates at once (the app runs it); Custom… opens the Calibrate dialog. The field always shows
 * its placeholder, so choosing the same row again calibrates again. A row of the Saved group has a
 * remove button beside it.
 */
import { X } from 'lucide-react'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import type { PdfScaleListSection } from '../measure/scale-list'

export interface PdfScaleListFieldProps {
  sections: readonly PdfScaleListSection[]
  /** A row was chosen (its key). */
  onChoose: (key: string) => void
  /** The scale where the choice goes now ("1/4″ = 1′-0″ · Detail 5", "Not calibrated"). */
  current: string
  /** Remove a saved scale (its id): the × of a Saved row. */
  onRemoveSaved?: (savedScaleId: string) => void
}

export function PdfScaleListField({
  sections,
  onChoose,
  current,
  onRemoveSaved,
}: PdfScaleListFieldProps) {
  return (
    <ActionBarField label="Scale" width="select" className="pdf-calibrate-scale-field">
      <Select value="" onValueChange={(key) => key && onChoose(key)}>
        <SelectTrigger size="xs" aria-label="Scale" title={`Now: ${current}`}>
          <SelectValue placeholder="Choose a scale" />
        </SelectTrigger>
        <SelectContent className="max-h-96">
          {sections.map((section, index) =>
            section.label ? (
              <SelectGroup key={section.label}>
                <SelectLabel>{section.label}</SelectLabel>
                {section.entries.map((entry) =>
                  entry.kind === 'saved' && onRemoveSaved ? (
                    // The button sits beside the item, not in it, so pressing it chooses nothing.
                    <div key={entry.key} className="relative">
                      <SelectItem value={entry.key} className="pr-14">
                        {entry.label}
                      </SelectItem>
                      <button
                        type="button"
                        className="absolute top-1/2 right-7 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                        aria-label={`Remove saved scale ${entry.label}`}
                        title="Remove from saved"
                        onPointerDown={(event) => event.stopPropagation()}
                        onPointerUp={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation()
                          onRemoveSaved(entry.savedScaleId)
                        }}
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  ) : (
                    <SelectItem key={entry.key} value={entry.key}>
                      {entry.label}
                      {entry.kind === 'suggested' && (
                        <span className="muted ml-2 text-xs">{entry.note}</span>
                      )}
                    </SelectItem>
                  ),
                )}
              </SelectGroup>
            ) : (
              // The last section: Custom….
              <SelectGroup key={`section-${index}`}>
                <SelectSeparator />
                {section.entries.map((entry) => (
                  <SelectItem key={entry.key} value={entry.key}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ),
          )}
        </SelectContent>
      </Select>
    </ActionBarField>
  )
}
