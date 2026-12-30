/**
 * The label text field (shared by DLB11), on the shared `BadgeTextField`. The row's title stands
 * above it (no label column) with the override dot at its end (Reset to type); the field takes the
 * whole row and grows to several lines; `[`, Ctrl+Space or the + at its lower right open the picker
 * of the badges the app offers, each with its sample; the live result stands under it (`= Wall
 * 12′-6″ TYP`). A badge whose source is gone is drawn destructive and writes nothing.
 *
 * The saved text keeps the bracket syntax (`Wall [value] TYP`): the field maps it to badges and
 * back (`label-field-model.ts`). Enter adds a line; ⌘/Ctrl Enter or leaving the field commits a
 * real edit (an untouched value or an untouched Mixed writes nothing); Escape drops the edit. A
 * refusal shows under the field in `--destructive`.
 */
import { useMemo, useState } from 'react'
import { OverrideDot } from '../components/override-dot'
import { TooltipExplanation } from '../components/tooltip'
import { BadgeTextField, type TextBadge } from '../formula-field/badge-text-field'
import type { BadgeTextItem } from '../formula-field/text-badge-model'
import { cn } from '../lib/utils'
import { MIXED_PLACEHOLDER } from '../measurement-field'
import { labelFieldCommitText, labelTextOfSegments, labelTextSegments } from './label-field-model'
import { LABEL_FIELD_DESCRIPTION, labelBadgeLook, labelResultLine } from './label-model'
import type { LabelFieldProps } from './types'

const everyKey = () => true

export function LabelField({
  state,
  badges,
  result,
  onCommit,
  onCancel,
  onDraft,
  override,
  title = 'Label',
  hideTitle = false,
  hideResult = false,
  disabled,
  autoFocus,
  selectAll,
  isKnownKey = everyKey,
  children,
  className,
}: LabelFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Escape remounts the editor on the value again.
  const [revision, setRevision] = useState(0)
  const byKey = useMemo(() => new Map(badges.map((badge) => [badge.key, badge])), [badges])
  const items = useMemo<BadgeTextItem[]>(
    () =>
      badges.map((badge) => ({
        key: badge.key,
        label: badge.label,
        group: badge.group,
        kind: badge.tokenKind ?? 'field',
        // Read by the open picker only: resolving every badge's sample is the field's costly part.
        get sample() {
          return badge.sample
        },
      })),
    [badges],
  )
  const shownText = state.mixed ? '' : (state.value ?? '')
  const value = useMemo(
    () => labelTextSegments(shownText, (key) => byKey.get(key)?.label),
    [shownText, byKey],
  )
  const update = (text: string | null) => {
    setDraft(text)
    onDraft?.(text)
  }
  const commit = (text: string) => {
    const next = labelFieldCommitText(state, text)
    if (next === null) {
      update(null)
      setError(null)
      return
    }
    const refusal = onCommit(next)
    setError(refusal)
    if (!refusal) update(null)
  }
  const describe = (badge: TextBadge) =>
    labelBadgeLook(badge.key, badge.label, byKey.get(badge.key), isKnownKey)
  const live = draft ?? (state.mixed ? null : shownText)
  const resultText = live === null ? null : result(live)
  return (
    <div
      data-slot="field-row"
      data-label-field=""
      data-override={override?.active ? 'true' : override?.some ? 'some' : undefined}
      className={cn('flex flex-col gap-1 border-b px-2 py-1.5', className)}
    >
      {!hideTitle && (
        <div className="flex min-h-5 items-center gap-1 text-xs">
          <span className="text-primary-600">{title}</span>
          <TooltipExplanation text={LABEL_FIELD_DESCRIPTION} />
          <span className="flex-1" />
          {override && (
            <OverrideDot
              state={override.active ? 'all' : override.some ? 'some' : 'none'}
              label={override.label}
              from={override.from}
              disabled={override.disabled}
              tooltip={override.tooltip}
              name={override.name}
              onReset={() => {
                update(null)
                setError(null)
                setRevision((n) => n + 1)
                override.onReset()
              }}
            />
          )}
        </div>
      )}
      <BadgeTextField
        key={revision}
        value={value}
        items={items}
        describe={describe}
        validBadge={isKnownKey}
        onChange={(segments) => {
          update(labelTextOfSegments(segments))
          setError(null)
        }}
        onCommit={(segments) => commit(labelTextOfSegments(segments))}
        onCancel={() => {
          update(null)
          setError(null)
          setRevision((n) => n + 1)
          onCancel?.()
        }}
        label={title}
        insertLabel="Insert value"
        insertPlacement="inside"
        pickerLabel="Insert value"
        placeholder={state.mixed ? MIXED_PLACEHOLDER : undefined}
        disabled={disabled}
        autoFocus={autoFocus}
        selectAll={selectAll}
        style={{ fontSize: 12 }}
        attributes={{ 'data-label-field-input': '' }}
      />
      {!hideResult && resultText !== null && (
        <output
          data-label-field-result=""
          className="min-w-0 truncate text-xs text-muted-foreground"
        >
          {labelResultLine(resultText)}
        </output>
      )}
      {error && (
        <p role="alert" className="text-xs text-[var(--destructive)]">
          {error}
        </p>
      )}
      {children}
    </div>
  )
}
