import { disciplineLabel, type levelsMenu } from '../drawing-index/level-navigation'
import { indexReadingText } from '../drawing-index/index-readiness'

type Menu = ReturnType<typeof levelsMenu>

/** Reason for a level step at the live place, using exactly the toolbar's wording. */
export function levelStepReason({
  inProject,
  hasNavigation,
  hasLevels,
  loading,
  reading,
  menu,
  direction,
}: {
  inProject: boolean
  hasNavigation: boolean
  hasLevels: boolean
  loading: boolean
  reading: string | null
  menu: Menu | null
  direction: 'down' | 'up'
}): string | null {
  if (!inProject) return 'Open the PDF in a project to step through its levels'
  if (!hasNavigation)
    return (
      reading ??
      (loading
        ? indexReadingText(null)
        : 'Nothing is indexed yet: analyze the drawings (Drawing index)')
    )
  if (!hasLevels) return reading ?? 'No levels read yet: analyze the drawings (Drawing index)'
  if (!menu || menu.reason || !menu.level || !menu.current)
    return reading ?? menu?.reason ?? 'This page has no plan view at a level of the project'
  const target = direction === 'down' ? menu.below : menu.above
  return target
    ? null
    : `No level ${direction === 'down' ? 'below' : 'above'} ${menu.level.name} has a ${disciplineLabel(menu.discipline).toLowerCase()} view`
}
