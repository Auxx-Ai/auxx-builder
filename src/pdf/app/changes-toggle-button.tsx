/**
 * The scene toolbar's Changes toggle beside the Rev button: pressed while the change clouds show,
 * the sheet in view's region count as a badge. The model is `changesToggle`
 * (`./changes-toggle.ts`); `RevisionOverlayButton` draws it in its group.
 */
import { memo } from 'react'
import { Button } from '../../ui/components/button'
import { SimpleTooltip } from '../../ui/components/tooltip'
import { type ChangesToggle, changesToggleTooltip } from './changes-toggle'

export const ChangesToggleButton = memo(function ChangesToggleButton({
  model,
}: {
  model: ChangesToggle
}) {
  return (
    <SimpleTooltip content={changesToggleTooltip(model)}>
      <Button
        variant={model.shown ? 'secondary' : 'ghost'}
        size="xs"
        aria-label={`Changes, ${model.count}`}
        aria-pressed={model.shown}
        data-changes-toggle={model.shown ? 'shown' : 'hidden'}
        onClick={model.onToggle}
      >
        Changes
        <span
          data-changes-toggle-count
          className="rounded-full bg-info px-1.5 text-[10px] leading-4 font-medium text-white tabular-nums"
        >
          {model.count}
        </span>
      </Button>
    </SimpleTooltip>
  )
})
