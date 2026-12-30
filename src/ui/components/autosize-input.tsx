// Adapted from AuxxAI packages/ui/src/components/autosize-input.tsx
'use client'

import * as React from 'react'
import { ownerWindow } from '../../app-windows/owner'

/** Props for the AutosizeInput component */
export interface AutosizeInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'style'> {
  /** Ref to expose imperative methods (React 19: ref as prop) */
  ref?: React.Ref<AutosizeInputRef>
  /** Minimum width of the input in pixels */
  minWidth?: number
  /** Maximum width of the input in pixels */
  maxWidth?: number
  /** Additional width to add to the calculated width (default: 2) */
  extraWidth?: number
  /** Use placeholder width as minimum width */
  placeholderIsMinWidth?: boolean
  /** Callback when input width changes */
  onAutosize?: (newWidth: number) => void
  /** Custom styles for the input element */
  inputStyle?: React.CSSProperties
  /** Custom className for the input element */
  inputClassName?: string
  /** Custom styles for the wrapper element */
  wrapperStyle?: React.CSSProperties
}

/** Ref handle for imperative methods */
export interface AutosizeInputRef {
  /** Focus the input element */
  focus: () => void
  /** Blur the input element */
  blur: () => void
  /** Select all text in the input */
  select: () => void
  /** Get the underlying input element */
  getInput: () => HTMLInputElement | null
}

/** Sizer element styles (hidden, used for measurement) */
const sizerStyle: React.CSSProperties = {
  position: 'absolute',
  top: 0,
  left: 0,
  visibility: 'hidden',
  height: 0,
  overflow: 'scroll',
  whiteSpace: 'pre',
}

/** Properties to copy from input to sizer for accurate measurement */
const STYLE_PROPS_TO_COPY = [
  'fontSize',
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'letterSpacing',
  'textTransform',
] as const

/**
 * Copy relevant styles from input to sizer element for accurate width measurement
 */
function copyStyles(inputStyles: CSSStyleDeclaration, sizerNode: HTMLElement): void {
  for (const prop of STYLE_PROPS_TO_COPY) {
    sizerNode.style[prop] = inputStyles[prop]
  }
}

/**
 * AutosizeInput - An input that automatically adjusts its width based on content
 *
 * @example
 * ```tsx
 * <AutosizeInput
 *   value={name}
 *   onChange={(e) => setName(e.target.value)}
 *   placeholder="Enter name"
 *   minWidth={100}
 *   maxWidth={400}
 * />
 * ```
 */
function AutosizeInput({
  value,
  defaultValue,
  placeholder,
  minWidth = 1,
  maxWidth,
  extraWidth,
  placeholderIsMinWidth = false,
  onAutosize,
  inputStyle,
  inputClassName,
  wrapperStyle,
  className,
  type,
  ref,
  ...inputProps
}: AutosizeInputProps) {
  // Refs
  const inputRef = React.useRef<HTMLInputElement>(null)
  const sizerRef = React.useRef<HTMLDivElement>(null)
  const placeholderSizerRef = React.useRef<HTMLDivElement>(null)

  // State
  const [inputWidth, setInputWidth] = React.useState(minWidth)
  // The width last applied, read by measurements outside a render.
  const widthRef = React.useRef(minWidth)
  // Whether the sizers carry the input's font yet (copied once per input).
  const stylesCopied = React.useRef(false)
  // The props a measurement reads, current when a resize is observed between renders.
  const measureProps = {
    value,
    placeholder,
    placeholderIsMinWidth,
    minWidth,
    maxWidth,
    extraWidth,
    type,
    onAutosize,
    fixedWidth: inputStyle?.width !== undefined,
  }
  const propsRef = React.useRef(measureProps)
  React.useLayoutEffect(() => {
    propsRef.current = measureProps
  })

  // Expose imperative methods
  React.useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
    blur: () => inputRef.current?.blur(),
    select: () => inputRef.current?.select(),
    getInput: () => inputRef.current,
  }))

  /**
   * Copy the input's font to the sizers, once: `getComputedStyle` forces a style recalculation of
   * a document that may be dirty (0.2 s in one task while a large design opened).
   */
  const copyInputStyles = React.useCallback(() => {
    if (!inputRef.current || stylesCopied.current) return
    stylesCopied.current = true
    const inputStyles = ownerWindow(inputRef.current).getComputedStyle(inputRef.current)
    if (sizerRef.current) copyStyles(inputStyles, sizerRef.current)
    if (placeholderSizerRef.current) copyStyles(inputStyles, placeholderSizerRef.current)
  }, [])

  /**
   * Calculate and update input width based on content
   */
  const updateInputWidth = React.useCallback(() => {
    if (!sizerRef.current || typeof sizerRef.current.scrollWidth === 'undefined') {
      return
    }
    const props = propsRef.current

    let newWidth: number

    // Calculate width based on content and placeholder
    if (
      props.placeholder &&
      (!props.value || (props.value && props.placeholderIsMinWidth)) &&
      placeholderSizerRef.current
    ) {
      newWidth = Math.max(sizerRef.current.scrollWidth, placeholderSizerRef.current.scrollWidth) + 2
    } else {
      newWidth = sizerRef.current.scrollWidth + 2
    }

    // Add extra width (defaults to 16 for number inputs to accommodate stepper)
    const effectiveExtraWidth =
      props.type === 'number' && props.extraWidth === undefined
        ? 16
        : parseInt(String(props.extraWidth), 10) || 0
    newWidth += effectiveExtraWidth

    // Apply min/max constraints
    if (newWidth < props.minWidth) {
      newWidth = props.minWidth
    }
    if (props.maxWidth && newWidth > props.maxWidth) {
      newWidth = props.maxWidth
    }

    // Only update if changed
    if (newWidth !== widthRef.current) {
      widthRef.current = newWidth
      // Applied now as well: a resize observed before paint shows the width in the same frame.
      if (inputRef.current && !props.fixedWidth) inputRef.current.style.width = `${newWidth}px`
      setInputWidth(newWidth)
      props.onAutosize?.(newWidth)
    }
  }, [])

  // Measure once the layout is done: a resize observer reports the sizers after the browser's own
  // layout and before paint, so neither the font copy nor the first measurement forces a style or
  // layout pass of the document; a sizer's content or font changing reports it again. Without
  // `ResizeObserver` (tests), measured on mount.
  const hasPlaceholder = !!placeholder
  React.useLayoutEffect(() => {
    const sizer = sizerRef.current
    const placeholderSizer = placeholderSizerRef.current
    // A placeholder sizer mounted after the copy takes the font now.
    if (stylesCopied.current && placeholderSizer && inputRef.current)
      copyStyles(ownerWindow(inputRef.current).getComputedStyle(inputRef.current), placeholderSizer)
    const Observer = sizer ? ownerWindow(sizer).ResizeObserver : undefined
    if (!sizer || !Observer) {
      copyInputStyles()
      updateInputWidth()
      return
    }
    const observer = new Observer(() => {
      copyInputStyles()
      updateInputWidth()
    })
    observer.observe(sizer)
    if (placeholderSizer) observer.observe(placeholderSizer)
    return () => observer.disconnect()
  }, [copyInputStyles, updateInputWidth, hasPlaceholder])

  // Update width when relevant props change (read through `propsRef`), once the sizers carry the
  // font.
  React.useLayoutEffect(() => {
    if (stylesCopied.current) updateInputWidth()
  }, [value, placeholder, placeholderIsMinWidth, minWidth, maxWidth, extraWidth, type])

  // Determine sizer value (controlled value, default value, or empty string)
  // Replace spaces with non-breaking spaces and add zero-width space at end
  // so trailing whitespace is measured correctly by scrollWidth
  const rawSizerValue = String(value ?? defaultValue ?? '')

  const sizerValue = rawSizerValue.replace(/ /g, '\u00A0') + '\u200b'
  // Combined input styles
  const combinedInputStyle: React.CSSProperties = {
    boxSizing: 'content-box',
    width: `${inputWidth}px`,
    ...inputStyle,
  }

  // Combined wrapper styles
  const combinedWrapperStyle: React.CSSProperties = {
    display: 'inline-block',
    ...wrapperStyle,
  }

  return (
    <div className={className} style={combinedWrapperStyle}>
      <input
        ref={inputRef}
        type="text"
        value={value}
        defaultValue={defaultValue}
        placeholder={placeholder}
        className={inputClassName}
        style={combinedInputStyle}
        {...inputProps}
      />

      {/* Hidden sizer for content width measurement */}
      <div ref={sizerRef} style={sizerStyle} aria-hidden="true">
        {sizerValue}
      </div>

      {/* Hidden sizer for placeholder width measurement */}
      {placeholder && (
        <div ref={placeholderSizerRef} style={sizerStyle} aria-hidden="true">
          {placeholder}
        </div>
      )}
    </div>
  )
}

export { AutosizeInput }
export default AutosizeInput
