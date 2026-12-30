/**
 * The Import preview on the Keyboard page (`KB-1b` over `KB-2`'s `KeymapImportPreview`): Replace
 * all or Add to mine (mine winning on clashes), the rows the chosen mode changes, the file's
 * shortcuts that found no place with why (*no Auxx command*, *three letters*, *reserved*, *same as
 * …*), the unknown row ids kept; **Apply** writes it in one preference write, **Cancel** drops it.
 */
import { useState } from 'react'
import { Button } from '../../../../ui/components/button'
import { PressedButtons } from '../../../../ui/components/pressed-buttons'
import { formatBinding } from '../../../actions/keys'
import type { KeymapImportMode, KeymapImportPreview, KeymapSkipped } from '../../../keyboard/files'
import { SettingsCard } from '../preference-row'

/** A skipped shortcut's reason in words. */
export function skippedText(skipped: KeymapSkipped): string {
  switch (skipped.reason) {
    case 'no-command':
      return 'no Auxx command'
    case 'three-letters':
      return 'three letters'
    case 'reserved':
      return skipped.reservedFor ? `reserved for ${skipped.reservedFor}` : 'reserved'
    case 'tool-key':
      return 'taken by typing or a running tool'
    case 'unreadable':
      return 'not a key Auxx can read'
    case 'same-as':
      return skipped.sameAs ? `same as ${skipped.sameAs}` : 'twice in the file'
    case 'taken':
      return skipped.owner ? `kept as ${skipped.owner}’s` : 'kept yours'
  }
}

export function KeyboardImportPreview({
  preview,
  onDone,
}: {
  preview: KeymapImportPreview
  onDone: () => void
}) {
  const [mode, setMode] = useState<KeymapImportMode>('replace')
  const plan = preview.plan(mode)
  const source = preview.source === 'revit' ? 'Revit keyboard shortcuts' : '.auxxkeys file'
  return (
    <SettingsCard title={`Import ${source}`} testId="keyboard-import-preview">
      <div className="flex flex-col gap-2 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <PressedButtons
            label="Import mode"
            options={[
              { value: 'replace' as const, label: 'Replace all' },
              { value: 'merge' as const, label: 'Add to mine' },
            ]}
            value={mode}
            onValueChange={setMode}
          />
          <span className="flex-1 text-muted-foreground">
            {plan.changes.length}{' '}
            {plan.changes.length === 1 ? 'command changes' : 'commands change'}
            {plan.skipped.length > 0 && ` · ${plan.skipped.length} skipped`}
          </span>
          <Button size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button
            size="sm"
            data-testid="keyboard-import-apply"
            onClick={() => {
              preview.apply(mode)
              onDone()
            }}
          >
            Apply
          </Button>
        </div>
        {plan.changes.length > 0 && (
          <ul className="max-h-40 overflow-auto text-xs" data-testid="keyboard-import-changes">
            {plan.changes.map((change) => (
              <li key={change.rowId} className="flex gap-2 py-0.5">
                <span className="min-w-0 flex-1 truncate">{change.label}</span>
                <span className="text-muted-foreground line-through">
                  {change.before.map((binding) => formatBinding(binding)).join(' ') || '—'}
                </span>
                <span>
                  {change.after.map((binding) => formatBinding(binding)).join(' ') || '—'}
                </span>
              </li>
            ))}
          </ul>
        )}
        {plan.skipped.length > 0 && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">
              Skipped shortcuts ({plan.skipped.length})
            </summary>
            <ul className="max-h-40 overflow-auto" data-testid="keyboard-import-skipped">
              {plan.skipped.map((skipped) => (
                <li
                  key={`${skipped.command}:${skipped.shortcut}:${skipped.reason}`}
                  className="py-0.5"
                >
                  <span className="font-medium">{skipped.shortcut}</span> {skipped.command}:{' '}
                  <span className="text-muted-foreground">{skippedText(skipped)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {preview.unknownRows.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Kept for a later version: {preview.unknownRows.join(', ')}
          </p>
        )}
      </div>
    </SettingsCard>
  )
}
