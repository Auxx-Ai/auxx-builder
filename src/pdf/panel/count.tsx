import { Count as SharedCount } from '../../ui/components/count'

export { countText } from '../../ui/components/count'

/** A row's count in the PDF sidebar (`src/ui/components/count.tsx`), under its test id. */
export function Count({ value, title }: { value: number | string; title: string }) {
  return <SharedCount value={value} title={title} testId="pdf-panel-count" />
}
