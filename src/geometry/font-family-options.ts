/**
 * The font family pickers' choices in both apps: two groups, **Fonts** and **Office-compatible**,
 * in `TEXT_FAMILIES` order, each family with its name and, where it has one, a secondary line
 * naming the widths it matches ("Arial widths"). A family belongs to the Office-compatible group
 * exactly when it matches a proprietary face's widths (`TEXT_FAMILY_METRIC_MATCH`). Also Bold's
 * unavailable state for a family without a bold face (FNTQ5), and the CSS family list previews draw
 * a family with. No React here (the headless tools load it through the Inspector's text fields):
 * `font-family-select.tsx` draws these, and declared fields map them.
 */
import {
  TEXT_FAMILIES,
  TEXT_FAMILIES_WITHOUT_BOLD,
  TEXT_FAMILY_LABELS,
  TEXT_FAMILY_METRIC_MATCH,
  TEXT_FONT_FILES,
  type TextFamily,
  isTextFamily,
} from './text-fonts'

export type FontFamilyGroupId = 'fonts' | 'office'

/** The groups in picker order. */
export const FONT_FAMILY_GROUP_IDS: readonly FontFamilyGroupId[] = Object.freeze([
  'fonts',
  'office',
])

/** The groups' headings. */
export const FONT_FAMILY_GROUP_LABELS: Readonly<Record<FontFamilyGroupId, string>> = Object.freeze({
  fonts: 'Fonts',
  office: 'Office-compatible',
})

export interface FontFamilyOption {
  value: TextFamily
  label: string
  /** The widths it matches ("Arial widths"); absent where it matches none. */
  description?: string
  group: FontFamilyGroupId
}

export interface FontFamilyOptionGroup {
  id: FontFamilyGroupId
  label: string
  options: readonly FontFamilyOption[]
}

/** A family's name in the pickers. */
export const fontFamilyLabel = (family: TextFamily): string => TEXT_FAMILY_LABELS[family]

/** A family's secondary line: the face whose widths it matches, or undefined. */
export function fontFamilyDescription(family: TextFamily): string | undefined {
  const match = TEXT_FAMILY_METRIC_MATCH[family]
  return match ? `${match} widths` : undefined
}

export const fontFamilyGroupOf = (family: TextFamily): FontFamilyGroupId =>
  TEXT_FAMILY_METRIC_MATCH[family] ? 'office' : 'fonts'

/** Every family as a choice, in `TEXT_FAMILIES` order. */
export const FONT_FAMILY_OPTIONS: readonly FontFamilyOption[] = Object.freeze(
  TEXT_FAMILIES.map((value): FontFamilyOption => {
    const description = fontFamilyDescription(value)
    return {
      value,
      label: fontFamilyLabel(value),
      ...(description ? { description } : {}),
      group: fontFamilyGroupOf(value),
    }
  }),
)

/** The choices by group, the groups in `FONT_FAMILY_GROUP_IDS` order (none empty). */
export const FONT_FAMILY_OPTION_GROUPS: readonly FontFamilyOptionGroup[] = Object.freeze(
  FONT_FAMILY_GROUP_IDS.map((id) => ({
    id,
    label: FONT_FAMILY_GROUP_LABELS[id],
    options: FONT_FAMILY_OPTIONS.filter((option) => option.group === id),
  })).filter((group) => group.options.length > 0),
)

/**
 * The choices as declared select options (`FieldOption`, `SystemRowOption`): `group` the heading a
 * picker lists them under, `key` the family (the option's DOM value).
 */
export function fontFamilyFieldOptions(): {
  value: TextFamily
  label: string
  key: string
  description?: string
  group: string
}[] {
  return FONT_FAMILY_OPTIONS.map(({ value, label, description, group }) => ({
    value,
    label,
    key: value,
    ...(description ? { description } : {}),
    group: FONT_FAMILY_GROUP_LABELS[group],
  }))
}

/**
 * Why Bold is unavailable for `family` (FNTQ5: osifont has no bold face and draws bold as regular),
 * or null where it can be bold. Anything not a family (Mixed, absent) is null: Bold stays on offer.
 * A saved bold value is kept either way.
 */
export function fontBoldUnavailableReason(family: unknown): string | null {
  if (!isTextFamily(family) || !TEXT_FAMILIES_WITHOUT_BOLD.has(family)) return null
  return `${fontFamilyLabel(family)} has no bold face: bold text draws regular.`
}

/**
 * The CSS family list a preview draws `family` in: its bundled faces as `rich-text-faces.ts`
 * registers them, the font by its own name where installed, then its generic family.
 */
export function fontFamilyCss(family: TextFamily): string {
  const { name, generic } = TEXT_FONT_FILES[family]
  return `"Auxx ${name}", "${name}", ${generic}`
}

/** `fontFamilyCss` of every family. */
export const FONT_FAMILY_CSS: Readonly<Record<TextFamily, string>> = Object.freeze(
  Object.fromEntries(TEXT_FAMILIES.map((family) => [family, fontFamilyCss(family)])) as Record<
    TextFamily,
    string
  >,
)
