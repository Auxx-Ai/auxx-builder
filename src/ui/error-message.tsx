/**
 * A one-line error message: a paragraph alert with the site's classes, nothing without an error.
 * `className` is written out as given (`error` in the Inspector, `field-inline-error` under a
 * field row).
 */
export function ErrorMessage({
  error,
  className,
}: {
  error: string | null | undefined
  className: string
}) {
  return error ? (
    <p role="alert" className={className}>
      {error}
    </p>
  ) : null
}
