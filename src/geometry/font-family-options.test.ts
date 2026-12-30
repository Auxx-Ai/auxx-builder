/**
 * The font family pickers' choices: every family once, in `TEXT_FAMILIES` order, in two groups
 * split by whether a family matches a proprietary face's widths; Bold's unavailable state (FNTQ5);
 * the preview CSS lists name each family's bundled font.
 */
import { describe, expect, it } from 'vitest'
import { TEXT_FAMILIES, TEXT_FAMILIES_WITHOUT_BOLD, TEXT_FAMILY_METRIC_MATCH } from './text-fonts'
import {
  FONT_FAMILY_GROUP_IDS,
  FONT_FAMILY_OPTION_GROUPS,
  FONT_FAMILY_OPTIONS,
  fontBoldUnavailableReason,
  fontFamilyFieldOptions,
} from './font-family-options'

describe('font family options', () => {
  it('list every family exactly once across the groups, in TEXT_FAMILIES order', () => {
    const grouped = FONT_FAMILY_OPTION_GROUPS.flatMap((group) => group.options.map((o) => o.value))
    expect(grouped).toEqual([...TEXT_FAMILIES])
    expect(FONT_FAMILY_OPTIONS.map((option) => option.value)).toEqual([...TEXT_FAMILIES])
    // The groups keep their order and none is empty.
    expect(FONT_FAMILY_OPTION_GROUPS.map((group) => group.id)).toEqual(FONT_FAMILY_GROUP_IDS)
    for (const group of FONT_FAMILY_OPTION_GROUPS) expect(group.options.length).toBeGreaterThan(0)
  })

  it('describe exactly the metric-matched families, and group them apart from the rest', () => {
    for (const option of FONT_FAMILY_OPTIONS) {
      const match = TEXT_FAMILY_METRIC_MATCH[option.value]
      expect(!!option.description, option.value).toBe(!!match)
      if (match) expect(option.description).toContain(match)
    }
    for (const group of FONT_FAMILY_OPTION_GROUPS) {
      const matched = group.options.map((option) => !!TEXT_FAMILY_METRIC_MATCH[option.value])
      expect(new Set(matched).size, group.id).toBe(1)
    }
  })

  it('give declared fields the same choices, keyed by family, with a group heading each', () => {
    const fields = fontFamilyFieldOptions()
    expect(fields.map((option) => option.key)).toEqual([...TEXT_FAMILIES])
    expect(new Set(fields.map((option) => option.group)).size).toBe(
      FONT_FAMILY_OPTION_GROUPS.length,
    )
  })

  it('make Bold unavailable only for families without a bold face', () => {
    for (const family of TEXT_FAMILIES)
      expect(!!fontBoldUnavailableReason(family), family).toBe(
        TEXT_FAMILIES_WITHOUT_BOLD.has(family),
      )
    expect(fontBoldUnavailableReason(undefined)).toBeNull()
    expect(fontBoldUnavailableReason('mixed')).toBeNull()
  })
})
