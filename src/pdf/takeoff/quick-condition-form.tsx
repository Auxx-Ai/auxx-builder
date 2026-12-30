import { type Ref, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { AnchoredCardFooter } from '../../ui/components/anchored-card'
import { Button } from '../../ui/components/button'
import { Input } from '../../ui/components/input'
import { Kbd } from '../../ui/components/kbd'
import { Notice } from '../../ui/components/notice'
import { FamilyPicker } from '../../ui/family-picker'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { GalleryPicker } from '../../ui/gallery-picker'
import { galleryPicture } from '../../ui/gallery-pictures'
import type { SizeUnit } from '../commands/family-sizes'
import type { PdfDocument } from '../model/document'
import { measurementTypeSettings } from '../measure/chain'
import { defaultMeasurementType } from '../model/measurement-type'
import { CONDITION_KIND_NAMES, conditionKindOf } from '../model/takeoff'
import {
  QUICK_KIND_SIDES,
  type QuickConditionDraft,
  type QuickConditionSeed,
  type QuickKind,
  quickValues,
  sizeFieldMm,
} from './quick-condition'
import { familyPickerFamilies } from './condition-setup'
import { SwatchField } from './swatch-field'
import {
  applyConditionSwatch,
  measurementTypeSwatchFills,
  nextConditionSwatch,
  usedConditionColors,
} from './swatches'

const TOP_LEVEL = '__top'
const NEW_FOLDER = '__new'

/** Puts a value read elsewhere (a row of the card) into a size field. */
export interface QuickConditionFormHandle {
  /** False when `text` is no length, or the kind has no field left for it. */
  fill(text: string): boolean
}

export interface QuickConditionFormProps {
  seed: QuickConditionSeed
  document: Pick<PdfDocument, 'records'>
  unit: SizeUnit
  formatLength(mm: number): string
  /** The main button's words by kind; absent: the form only creates. */
  placeLabel?(kind: QuickKind): string
  /** Why the main button cannot place here; Create only still can. */
  placeReason?(kind: QuickKind): string | null
  /** Returns a refusal to show, or null. */
  onSubmit(draft: QuickConditionDraft, place: boolean): string | null | Promise<string | null>
  onMore(draft: QuickConditionDraft): void
  onCancel(): void
  handle?: Ref<QuickConditionFormHandle>
}

const kindSizes = (seed: QuickConditionSeed, kind: QuickKind, format: (mm: number) => string) =>
  QUICK_KIND_SIDES[kind].map((_, i) => {
    const mm = seed.sizes[kind]?.[i]
    return mm === undefined ? '' : format(mm)
  })

/**
 * The fields of a quick condition. Kind (when more than one fits), name, folder, size and color;
 * the rest is in the dialog behind More options, the family's pricing following by itself.
 */
export function QuickConditionForm(props: QuickConditionFormProps) {
  const { seed, document, unit, formatLength } = props
  const id = useId()
  const nameInput = useRef<HTMLInputElement>(null)
  const [kind, setKind] = useState(seed.kind)
  const [names, setNames] = useState<Partial<Record<QuickKind, string>>>({})
  const [sizes, setSizes] = useState<Partial<Record<QuickKind, string[]>>>({})
  const [folder, setFolder] = useState(
    seed.newFolderName ? NEW_FOLDER : (seed.folderId ?? TOP_LEVEL),
  )
  const [swatch, setSwatch] = useState(() => nextConditionSwatch(document))
  const [error, setError] = useState<string | null>(null)
  const lastSize = useRef<number | null>(null)
  const name = names[kind] ?? seed.names[kind] ?? ''
  const sizeTexts = sizes[kind] ?? kindSizes(seed, kind, formatLength)
  const sides = QUICK_KIND_SIDES[kind]
  useEffect(() => {
    nameInput.current?.focus()
    if (seed.provisionalName) nameInput.current?.select()
  }, [seed.provisionalName])
  const setSize = (index: number, text: string) =>
    setSizes((all) => ({
      ...all,
      [kind]: sizeTexts.map((value, i) => (i === index ? text : value)),
    }))
  useImperativeHandle(props.handle, () => ({
    fill(text) {
      if (sizeFieldMm(text, unit) === undefined || sizeFieldMm(text, unit) === null) return false
      const empty = sizeTexts.findIndex((value) => !value)
      const index = lastSize.current ?? empty
      if (index < 0) return false
      setSize(index, text)
      lastSize.current = null
      return true
    },
  }))
  const type = useMemo(() => {
    const preview = defaultMeasurementType(kind)
    applyConditionSwatch(preview, swatch)
    return preview
  }, [kind, swatch])
  const chain = measurementTypeSettings(type)
  const families = familyPickerFamilies(document.records)
  /** The draft, or null with the field's trouble shown. */
  const draft = (): QuickConditionDraft | null => {
    const typed = sizeTexts.map((text) => sizeFieldMm(text, unit))
    const bad = typed.indexOf(null)
    if (bad >= 0) {
      setError(`${sides[bad]}: enter one length.`)
      return null
    }
    if (!name.trim()) {
      setError('Enter a name.')
      return null
    }
    setError(null)
    return {
      kind,
      name: name.trim(),
      folderId: folder === TOP_LEVEL || folder === NEW_FOLDER ? null : folder,
      ...(folder === NEW_FOLDER && seed.newFolderName ? { newFolderName: seed.newFolderName } : {}),
      values: quickValues(kind, typed as (number | undefined)[]),
      swatch,
    }
  }
  // The author may be asked first: a second press in that time creates nothing twice.
  const [submitting, setSubmitting] = useState(false)
  const submit = async (place: boolean) => {
    if (submitting) return
    const made = draft()
    if (!made) return
    setSubmitting(true)
    try {
      setError(await props.onSubmit(made, place))
    } finally {
      setSubmitting(false)
    }
  }
  const placing = props.placeLabel?.(kind)
  const placeReason = props.placeReason?.(kind) ?? null
  const place = !!placing && !placeReason
  return (
    <form
      aria-label="New condition"
      className="flex shrink-0 flex-col border-t"
      onSubmit={(event) => {
        event.preventDefault()
        void submit(place)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        props.onCancel()
      }}
    >
      {seed.note && <Notice tone="neutral">{seed.note}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <FieldPanel
        appearance="plain"
        density="compact"
        orientation="horizontal"
        defaultLabelWidth={64}
        className="py-1 pr-1.5 [&_[data-slot=field-row-content]]:ps-0"
      >
        {seed.kinds.length > 1 && (
          <FieldPanelRow title="Type">
            {/*
             * The kinds as picture tiles (Tier 1); a kind that cannot be made here is a disabled
             *                 tile with its reason under the caption.
             */}
            <GalleryPicker<QuickKind>
              aria-label="Condition type"
              className="h-6 rounded-md"
              columns={2}
              options={seed.kinds.map((value) => {
                const reason = seed.reasons?.[value]
                return {
                  value,
                  title: CONDITION_KIND_NAMES[conditionKindOf(value)],
                  picture: galleryPicture(`takeoff-kind/${value}`),
                  ...(reason ? { disabled: true, secondary: reason } : {}),
                }
              })}
              value={kind}
              onValueChange={setKind}
            />
          </FieldPanelRow>
        )}
        <FieldPanelRow title="Name">
          <Input
            ref={nameInput}
            aria-label="Condition name"
            size="sm"
            className="h-6 min-w-0 rounded-md"
            value={name}
            onChange={(event) => setNames((all) => ({ ...all, [kind]: event.target.value }))}
          />
        </FieldPanelRow>
        <FieldPanelRow title="Family">
          <FamilyPicker
            aria-label="Family"
            className="h-6 rounded-md"
            families={families}
            none={{ value: TOP_LEVEL, label: 'None' }}
            {...(seed.newFolderName
              ? { extra: [{ value: NEW_FOLDER, title: `New: ${seed.newFolderName}` }] }
              : {})}
            value={folder}
            onValueChange={setFolder}
          />
        </FieldPanelRow>
        <FieldPanelRow title="Size">
          <div
            className="grid w-full gap-1"
            style={{ gridTemplateColumns: `repeat(${sides.length}, minmax(0, 1fr))` }}
          >
            {sides.map((side, index) => (
              <label key={side} htmlFor={`${id}-${index}`} className="min-w-0">
                <span className="block text-[10px] text-muted-foreground">{side}</span>
                <Input
                  id={`${id}-${index}`}
                  aria-label={side}
                  size="sm"
                  className="h-6 min-w-0 rounded-md px-1.5 tabular-nums"
                  {...(seed.read ? { placeholder: 'Not read' } : {})}
                  value={sizeTexts[index]}
                  onFocus={() => (lastSize.current = index)}
                  onChange={(event) => setSize(index, event.target.value)}
                />
              </label>
            ))}
          </div>
        </FieldPanelRow>
        <SwatchField
          description={null}
          current={{
            stroke: chain.style.strokeColor,
            fill: chain.style.fillColor,
            text: chain.textColor,
            fillOpacity: chain.style.fillOpacity,
            ...(chain.style.fillPattern ? { pattern: chain.style.fillPattern } : {}),
          }}
          selected={swatch}
          used={usedConditionColors(document)}
          filled={measurementTypeSwatchFills(type)}
          onPick={setSwatch}
        />
      </FieldPanel>
      <AnchoredCardFooter>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => {
            const made = draft()
            if (made) props.onMore(made)
          }}
        >
          More options…
        </Button>
        <span className="flex-1" />
        {placing && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={submitting}
            onClick={() => void submit(false)}
          >
            Create only
          </Button>
        )}
        <Button
          type="submit"
          size="xs"
          disabled={submitting}
          aria-busy={submitting}
          {...(placing && placeReason ? { title: placeReason } : {})}
          className="gap-1"
        >
          {place ? placing : 'Create'}
          <Kbd variant="ghost" aria-hidden="true">
            ⏎
          </Kbd>
        </Button>
      </AnchoredCardFooter>
    </form>
  )
}
