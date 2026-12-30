/** A row's count in a sidebar: the number alone, what it counts in its tooltip. */
export function Count({
  value,
  title,
  testId = 'panel-count',
}: {
  value: number | string
  title: string
  testId?: string
}) {
  return (
    <span title={title} data-testid={testId}>
      {value}
    </span>
  )
}

/** "1 markup", "3 markups", "No markups": a count's tooltip text. */
export function countText(count: number, one: string, many: string): string {
  return count === 0 ? `No ${many}` : `${count} ${count === 1 ? one : many}`
}
