/**
 * A family's page on the book's template screen: its name, how it is measured, whether it is an
 * Extras family (WE23; a family gives no pricing, WE8), its defaults of the book's fields, and its
 * Category defaults beneath. Each change is one edit of the book, so one undo step of its history.
 * A nested family reads what the family over it gives until it sets its own (CF2). Its fields and
 * categories are drawn as the Inspector's Fields section is: `FieldPanel` rows, a long list in
 * groups.
 */
import { type ComponentProps, useMemo } from 'react'
import { Switch } from '../ui/components/switch'
import { FIELD_KIND_ICONS } from '../ui/field-kind-icons'
import { FieldPanelRow } from '../ui/field-panel'
import { FieldPanelGroup } from '../ui/field-panel-group'
import { InspectorSection } from '../ui/inspector-section'
import { BookFieldRow, type BookFieldUnits } from './book-field-value'
import { fieldsOfFamily } from './book-field-formula'
import { familyFieldGroups } from './family-field-groups'
import { SetupRulesSection } from './setup-editor'
import type { TakeoffTemplateField } from './contract/fields'
import type { SetupDrawnAs, SetupRules, SetupRulesDraft } from './setup-model'
import type {
  TakeoffTemplate,
  TakeoffTemplateFamily,
  TakeoffTemplateRules,
} from './contract/template'
import {
  familyChain,
  inheritedSetup,
  setFamilyDrawnAs,
  setFamilyExtra,
  setFamilyFieldDefault,
  setFamilySetup,
  type TemplateEdit,
} from './contract/template-edits'

const toRules = (rules: TakeoffTemplateRules | undefined): SetupRules => ({
  ...(rules?.measureTo ? { measureTo: rules.measureTo } : {}),
  ...rules?.drawFrom,
})

/** A draft's rules in the family's shape, empty when nothing is set. */
function fromRules(rules: SetupRules): TakeoffTemplateRules {
  const { measureTo, band, countWidth, countLength, slope } = rules
  const drawFrom = {
    ...(band ? { band } : {}),
    ...(countWidth ? { countWidth } : {}),
    ...(countLength ? { countLength } : {}),
    ...(slope ? { slope } : {}),
  }
  return {
    ...(measureTo && measureTo !== 'inside' ? { measureTo } : {}),
    ...(Object.keys(drawFrom).length ? { drawFrom } : {}),
  }
}

/**
 * The family's defaults of the book's fields (F4, F5 level 6): a value or a formula for each field
 * that reaches it, read from the family over it or the field until it sets its own. Read-only fields
 * are here too: their defaults are setup, not takeoff (F23).
 */
function FamilyFieldDefaults({
  template,
  family,
  readOnly,
  commit,
  units,
}: {
  template: TakeoffTemplate
  family: TakeoffTemplateFamily
  readOnly?: boolean
  commit: (edit: TemplateEdit, label: string) => string | null
  units: BookFieldUnits
}) {
  const fields = fieldsOfFamily(template, family.id)
  // Over it, nearest first.
  const above = familyChain(template, family.id).slice(0, -1).reverse()
  const parentOf = (field: TakeoffTemplateField) =>
    above.find((entry) => entry.fieldDefaults?.[field.id])
  const fallbackOf = (field: TakeoffTemplateField) =>
    parentOf(field)?.fieldDefaults?.[field.id] ?? field.default
  // Asked per family and field list, not per edit: a row does not jump to another group, or into a
  // closed one, under the hand that just set it.
  const fieldKey = fields.map((field) => field.id).join('\n')
  const groups = useMemo(
    () =>
      familyFieldGroups(fields, (field) => ({
        held: family.fieldDefaults?.[field.id],
        followed: fallbackOf(field),
      })),
    [family.id, fieldKey],
  )
  if (!fields.length) return null
  const row = (field: TakeoffTemplateField) => {
    const parent = parentOf(field)
    const fallback = fallbackOf(field)
    return (
      <BookFieldRow
        key={`${family.id}/${field.id}`}
        template={template}
        field={field}
        label={`${field.name} default`}
        held={family.fieldDefaults?.[field.id]}
        {...(fallback ? { fallback } : {})}
        offered={fields}
        units={units}
        disabled={!!readOnly}
        icon={FIELD_KIND_ICONS[field.kind]}
        from={parent ? `${parent.name} family` : 'default'}
        cellProps={{ 'data-family-field': field.name } as ComponentProps<'div'>}
        onChange={(next) =>
          commit(setFamilyFieldDefault(family.id, field.id, next), `Edit ${family.name}`)
        }
      />
    )
  }
  const current = new Map(fields.map((field) => [field.id, field]))
  return (
    <InspectorSection title="Fields">
      {groups
        ? groups.map((group) =>
            group.id === 'flat' ? (
              group.fields.map((field) => row(current.get(field.id) ?? field))
            ) : (
              <FieldPanelGroup
                // `reveal` holds for a mount: a new family asks again, an edit does not.
                key={`${family.id}/${group.id}`}
                title={group.title}
                stateId={`fields/${group.id}`}
                count={group.fields.length}
                defaultOpen={group.defaultOpen}
                reveal={group.reveal}
              >
                {group.fields.map((field) => row(current.get(field.id) ?? field))}
              </FieldPanelGroup>
            ),
          )
        : fields.map(row)}
    </InspectorSection>
  )
}

/**
 * WE23: whether the family is an Extras family ("Decks › Extras"): its conditions, and those of the
 * families under it, are extras. A family gives no pricing (WE8), so this is a mark of its own.
 */
function ExtrasSection({
  family,
  readOnly,
  onChange,
}: {
  family: TakeoffTemplateFamily
  readOnly: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <InspectorSection title="Extras">
      <FieldPanelRow
        title="Extras family"
        description="Its conditions, and those of the families under it, are extras of the tab."
      >
        <Switch
          aria-label={`${family.name} is an Extras family`}
          data-family-extra=""
          checked={!!family.extra}
          disabled={readOnly}
          onCheckedChange={onChange}
        />
      </FieldPanelRow>
    </InspectorSection>
  )
}

export function FamilySetupPane({
  template,
  family,
  readOnly,
  commit,
  formatLength,
  parseLength,
  areaUnit,
}: {
  template: TakeoffTemplate
  family: TakeoffTemplateFamily
  readOnly?: boolean
  /** Runs `edit` as one step of the book's history; the refusal, or null. */
  commit: (edit: TemplateEdit, label: string) => string | null
  formatLength: (mm: number) => string
  parseLength: (text: string) => number | null
  areaUnit: { unit: string; mm2: number }
}) {
  const rules = inheritedSetup(template, family.id, 'rules')
  const drawn = inheritedSetup(template, family.id, 'drawnAs')
  // F14: inputs, Formulas and category defaults live in the book's field list (cost book 37).
  const draft: SetupRulesDraft = { rules: toRules(rules.value) }
  // OP20: rows are no size a family's setup picks.
  const fieldOptions = fieldsOfFamily(template, family.id).flatMap((field) =>
    field.kind === 'rows' ? [] : [{ value: field.id, label: field.name, kind: field.kind }],
  )
  const change = (next: SetupRulesDraft) =>
    commit(setFamilySetup(family.id, { rules: fromRules(next.rules) }), `Edit ${family.name}`)
  return (
    // Sections stacked as the Inspector's are: each pads itself and draws its own rule.
    <div className="flex flex-col" data-family-setup={family.name}>
      <h3 className="m-0 px-3 pt-3 text-sm font-semibold">{family.name}</h3>
      <SetupRulesSection
        draft={draft}
        onChange={change}
        {...(drawn.value ? { drawnAs: drawn.value as SetupDrawnAs } : {})}
        onDrawnAs={(value) =>
          void commit(setFamilyDrawnAs(family.id, value ?? null), `Edit ${family.name}`)
        }
        fieldOptions={fieldOptions}
        readOnly={!!readOnly}
      />
      <ExtrasSection
        family={family}
        readOnly={!!readOnly}
        onChange={(on) => void commit(setFamilyExtra(family.id, on), `Edit ${family.name}`)}
      />
      <FamilyFieldDefaults
        template={template}
        family={family}
        {...(readOnly ? { readOnly } : {})}
        commit={commit}
        units={{ formatLength, parseLength, areaUnit }}
      />
    </div>
  )
}
