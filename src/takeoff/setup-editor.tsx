/**
 * How a condition or a family is measured, in sentences. The PDF app's condition dialog and the
 * book's template screen both draw `SetupRulesSection`, and each writes the draft back as one undo
 * step of its own history. It holds no state of a condition: every edit goes up through `onChange`,
 * which answers a refusal or null. What the rules read are fields: the host lists them in
 * `fieldOptions`, and the fields themselves are edited in its Fields section.
 */
import { useState } from 'react'
import { Section } from '../ui/components/section'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/components/select'
import {
  MEASURE_TO_WORDS,
  PERIMETER_WORDS,
  RULE_BLANK_WORDS,
  type SetupDrawnAs,
  type SetupFieldOption,
  type SetupInputKind,
  type SetupMeasureTo,
  type SetupPerimeter,
  type SetupRules,
  type SetupRulesDraft,
} from './setup-model'

const NONE = '__none'

const DRAWN_LABELS: Readonly<Record<SetupDrawnAs, string>> = {
  area: 'an area',
  linear: 'a line',
  perimeter: 'a perimeter',
  count: 'a count',
}

/** A compact select inside a sentence. */
function Pick<V extends string>({
  label,
  value,
  options,
  disabled,
  onPick,
}: {
  label: string
  value: V
  options: readonly { value: V; label: string }[]
  disabled?: boolean
  onPick: (value: V) => void
}) {
  return (
    <Select value={value} disabled={disabled} onValueChange={(next) => onPick(next as V)}>
      <SelectTrigger size="sm" aria-label={label} className="inline-flex h-6 w-auto min-w-20">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export interface SetupRulesSectionProps<D extends SetupRulesDraft = SetupRulesDraft> {
  draft: D
  onChange: (draft: D) => string | null
  /** The fields a rule can read; a band and a footprint take lengths, a slope a number. */
  fieldOptions: readonly SetupFieldOption[]
  /** What it is drawn as; `onDrawnAs` absent: fixed, as a condition's kind is. */
  drawnAs?: SetupDrawnAs
  onDrawnAs?: (drawnAs: SetupDrawnAs | undefined) => void
  /** The sentences that apply, by what a condition draws; a family offers all of them. */
  band?: boolean
  size?: 'round' | 'rectangular' | null
  /** The blockout rule's unit: its name and mm² per unit. */
  /** The conditions this one can belong to (WB51); absent: it cannot belong to one. */
  hostOptions?: readonly { value: string; label: string }[]
  readOnly?: boolean
}

/** "How it is measured": each rule a sentence; a refusal with no box to show under, at its foot. */
export function SetupRulesSection<D extends SetupRulesDraft>({
  draft,
  onChange,
  ...props
}: SetupRulesSectionProps<D>) {
  const [refusal, setRefusal] = useState<string | null>(null)
  const setRules = (patch: Partial<SetupRules>) => {
    const rules = { ...draft.rules, ...patch }
    for (const key of Object.keys(rules) as (keyof SetupRules)[])
      if (rules[key] === undefined) delete rules[key]
    const answer = onChange({ ...draft, rules })
    setRefusal(answer)
    return answer
  }
  return (
    <Section title="How it is measured" collapsible={false}>
      <div className="flex flex-col gap-1 text-sm" data-setup-rules="">
        <Rules {...props} rules={draft.rules} setRules={setRules} />
        {refusal ? (
          <p role="alert" className="error text-xs">
            {refusal}
          </p>
        ) : null}
      </div>
    </Section>
  )
}

function Rules({
  rules,
  fieldOptions,
  drawnAs,
  onDrawnAs,
  band,
  size,
  readOnly,
  hostOptions,
  setRules,
}: Omit<SetupRulesSectionProps, 'draft' | 'onChange'> & {
  rules: SetupRules
  setRules: (patch: Partial<SetupRules>) => string | null
}) {
  const family = !!onDrawnAs
  const outline = drawnAs === 'area' || drawnAs === 'perimeter' || (family && !drawnAs)
  const line = drawnAs === 'linear' || (family && !drawnAs)
  const count = drawnAs === 'count' || (family && !drawnAs)
  const pick = (
    key: keyof typeof RULE_BLANK_WORDS,
    label: string,
    kinds: readonly SetupInputKind[],
  ) => {
    const value = (rules[key] as string | undefined) ?? NONE
    const options = fieldOptions.filter((field) => kinds.includes(field.kind))
    return (
      <Pick
        label={label}
        disabled={readOnly}
        value={value}
        options={[
          { value: NONE, label: RULE_BLANK_WORDS[key] },
          ...options,
          // Its field was deleted: said here, until another is picked.
          ...(value === NONE || fieldOptions.some((field) => field.value === value)
            ? []
            : [{ value, label: 'a deleted field' }]),
        ]}
        onPick={(id) => void setRules({ [key]: id === NONE ? undefined : id })}
      />
    )
  }
  return (
    <>
      <p className="sentence" data-rule="drawn">
        Drawn as{' '}
        {onDrawnAs ? (
          <Pick
            label="Drawn as"
            disabled={readOnly}
            value={drawnAs ?? NONE}
            options={[
              { value: NONE, label: 'its conditions' },
              ...(Object.keys(DRAWN_LABELS) as SetupDrawnAs[]).map((value) => ({
                value,
                label: DRAWN_LABELS[value],
              })),
            ]}
            onPick={(value) => onDrawnAs(value === NONE ? undefined : (value as SetupDrawnAs))}
          />
        ) : drawnAs ? (
          DRAWN_LABELS[drawnAs]
        ) : (
          'its conditions'
        )}
        .
      </p>
      {outline ? (
        <p className="sentence" data-rule="measure-to">
          Measure to{' '}
          <Pick
            label="Measure to"
            disabled={readOnly}
            value={rules.measureTo ?? 'inside'}
            options={(Object.keys(MEASURE_TO_WORDS) as SetupMeasureTo[]).map((value) => ({
              value,
              label: MEASURE_TO_WORDS[value],
            }))}
            onPick={(value) => void setRules({ measureTo: value === 'inside' ? undefined : value })}
          />
          .
        </p>
      ) : null}
      {line && (band || family) ? (
        <p className="sentence" data-rule="band">
          Draw the band from: {pick('band', 'Draw the band from', ['length'])}.
        </p>
      ) : null}
      {count && (size === 'rectangular' || family) ? (
        <p className="sentence" data-rule="count-size">
          Draw W × L from: {pick('countWidth', 'Draw the width from', ['length'])} ×{' '}
          {pick('countLength', 'Draw the length from', ['length'])}.
        </p>
      ) : null}
      {count && size === 'round' ? (
        <p className="sentence" data-rule="count-size">
          Draw the diameter from: {pick('countWidth', 'Draw the diameter from', ['length'])}.
        </p>
      ) : null}
      {drawnAs !== 'count' ? (
        <p className="sentence" data-rule="slope">
          Draw the slope from: {pick('slope', 'Draw the slope from', ['number'])}, in degrees.
        </p>
      ) : null}
      {hostOptions ? (
        <p className="sentence" data-rule="host">
          Belongs to{' '}
          <Pick
            label="Belongs to"
            disabled={readOnly}
            value={rules.hostConditionId ?? NONE}
            options={[{ value: NONE, label: 'no other condition' }, ...hostOptions]}
            onPick={(value) =>
              void setRules({ hostConditionId: value === NONE ? undefined : value })
            }
          />
          .
        </p>
      ) : null}
      {rules.perimeterReads ? (
        <p className="sentence" data-rule="perimeter">
          Perimeter reads{' '}
          <Pick
            label="Perimeter reads"
            disabled={readOnly}
            value={rules.perimeterReads}
            options={(Object.keys(PERIMETER_WORDS) as SetupPerimeter[]).map((value) => ({
              value,
              label: PERIMETER_WORDS[value],
            }))}
            onPick={(value) => void setRules({ perimeterReads: value })}
          />
          , until a variable picks one.
        </p>
      ) : null}
    </>
  )
}
