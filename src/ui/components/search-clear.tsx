import { X } from 'lucide-react'
import { isHTMLTag } from '../../app-windows/dom-guards'
import { Button } from './button'
import { Input, type InputProps } from './input'
import { cn } from '../lib/utils'

/**
 * Empties a field the way typing does: the native setter and an `input` event, so the field's own
 * `onChange` (or cmdk's `onValueChange`) runs and every field keeps one path to its state. React
 * ignores a plain `input.value = ''`.
 */
function clearInput(input: HTMLInputElement) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.focus()
}

/**
 * The × at the right end of a search field, shown while the field holds text. Place it right after
 * the `<input>`: it clears the element before it. Not a tab stop, the keyboard clears a field
 * already, and a press leaves the focus in the field. The `!` sizes hold inside a strip, whose
 * `[&_button]` rules (`TILE_TOOLBAR_SEGMENTS_CLASS`) would draw it as a segment.
 */
export function SearchClearButton({
  value,
  floating = false,
  className,
}: {
  /** The field's value: nothing is drawn while it is empty. */
  value: unknown
  /** Over the field's right end, for a bordered input in a `relative` parent (`SearchInput`). */
  floating?: boolean
  className?: string
}) {
  if (value === undefined || value === null || value === '') return null
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-2xs"
      aria-label="Clear search"
      tabIndex={-1}
      data-search-clear=""
      className={cn(
        'size-5! shrink-0 rounded-sm! border-0! px-0! text-muted-foreground! hover:text-foreground! [&_svg]:size-3!',
        floating ? 'absolute top-1/2 right-1 -translate-y-1/2' : 'mr-1',
        className,
      )}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        const input = event.currentTarget.previousElementSibling
        if (isHTMLTag(input, 'input')) clearInput(input)
      }}
    >
      <X aria-hidden />
    </Button>
  )
}

/**
 * The search field of a dialog or panel: `Input` with its clear button. `className` goes on the
 * input; `wrapperClassName` on the box holding both, the one that takes a row's flex.
 */
export function SearchInput({
  className,
  wrapperClassName,
  ...props
}: InputProps & { wrapperClassName?: string }) {
  return (
    <div className={cn('relative w-full min-w-0', wrapperClassName)}>
      <Input className={cn('pr-7', className)} {...props} />
      <SearchClearButton value={props.disabled ? '' : props.value} floating />
    </div>
  )
}
