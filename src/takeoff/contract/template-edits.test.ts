import { describe, expect, it } from 'vitest'
import {
  EMPTY_TAKEOFF_TEMPLATE,
  type TakeoffTemplate,
  type TakeoffTemplateFamily,
  type TakeoffTemplateGroup,
} from './template'
import {
  removeNode,
  addFamily,
  addFromProject,
  addGroup,
  addTable,
  freeName,
  groupColumnChoices,
  groupColumnRows,
  type TemplateBookRecord,
  familyHoldsMore,
  inheritedField,
  isSingleItemFamily,
  moveAmongSiblings,
  moveColumn,
  moveTreeNode,
  reviseTemplate,
  requiredName,
  sameTemplate,
  setColumnShown,
  setFamilyExtra,
  setWorkItemShown,
  templateChangeEdit,
  templateErrorMessage,
  templateTreeRows,
  inheritedSetup,
  setFamilySetup,
  addField,
  addFieldChoice,
  addFieldFromProject,
  editField,
  editFieldChoice,
  familyChain,
  fieldUses,
  removeField,
  removeFieldChoice,
  setFamilyFieldDefault,
  setFieldUsedBy,
  setGroupHiddenFields,
} from './template-edits'

const family = (
  id: string,
  families: readonly TakeoffTemplateFamily[] = [],
  rest: Partial<TakeoffTemplateFamily> = {},
): TakeoffTemplateFamily => ({ id, name: id, families, ...rest })

const group = (id: string, families: readonly TakeoffTemplateFamily[] = []) => ({
  id,
  name: id,
  columns: { order: [], hidden: [] },
  summaryBlock: {},
  families,
})

const record = { id: 'a1', name: 'A1', kind: 'assembly' as const }

/** Walls › cip, shot; Decks › pt › extras › screeds. */
const tree = (): TakeoffTemplate => ({
  groups: [
    group('walls', [family('cip'), family('shot')]),
    group('decks', [
      family('pt', [family('extras', [family('screeds')])], { classRecord: record }),
    ]),
    group('empty'),
  ],
  tables: [],
  summary: {},
})

const shape = (template: TakeoffTemplate | null) =>
  template && templateTreeRows(template).map((row) => `${'-'.repeat(row.depth)}${row.id}`)

describe('moveTreeNode', () => {
  it('drops a family into another group, its families with it', () => {
    const moved = moveTreeNode(tree(), 'pt', { kind: 'into', id: 'walls' })
    expect(shape(moved)).toEqual([
      'walls',
      '-cip',
      '-shot',
      '-pt',
      '--extras',
      '---screeds',
      'decks',
      'empty',
    ])
  })

  it('places a family beside a family of another group, and first just after a group', () => {
    expect(shape(moveTreeNode(tree(), 'shot', { kind: 'before', id: 'pt' }))?.slice(0, 5)).toEqual([
      'walls',
      '-cip',
      'decks',
      '-shot',
      '-pt',
    ])
    expect(
      shape(moveTreeNode(tree(), 'shot', { kind: 'after', id: 'walls' }))?.slice(0, 3),
    ).toEqual(['walls', '-shot', '-cip'])
  })

  it('nests a family under a family and reorders among siblings', () => {
    expect(shape(moveTreeNode(tree(), 'shot', { kind: 'into', id: 'cip' }))?.slice(0, 3)).toEqual([
      'walls',
      '-cip',
      '--shot',
    ])
    expect(shape(moveTreeNode(tree(), 'shot', { kind: 'before', id: 'cip' }))?.slice(0, 3)).toEqual(
      ['walls', '-shot', '-cip'],
    )
  })

  it('moves a group among groups, past a last family too', () => {
    expect(
      shape(moveTreeNode(tree(), 'empty', { kind: 'before', id: 'decks' }))?.filter(
        (row) => !row.startsWith('-'),
      ),
    ).toEqual(['walls', 'empty', 'decks'])
    expect(
      shape(moveTreeNode(tree(), 'walls', { kind: 'after', id: 'screeds' }))?.filter(
        (row) => !row.startsWith('-'),
      ),
    ).toEqual(['decks', 'walls', 'empty'])
  })

  it('refuses what the tree cannot hold', () => {
    const template = tree()
    // A family into itself or under itself.
    expect(moveTreeNode(template, 'pt', { kind: 'into', id: 'pt' })).toBeNull()
    expect(moveTreeNode(template, 'pt', { kind: 'into', id: 'screeds' })).toBeNull()
    expect(moveTreeNode(template, 'pt', { kind: 'before', id: 'extras' })).toBeNull()
    // A family to the top, a group into anything or among a group's families.
    expect(moveTreeNode(template, 'cip', { kind: 'before', id: 'decks' })).toBeNull()
    expect(moveTreeNode(template, 'empty', { kind: 'into', id: 'walls' })).toBeNull()
    expect(moveTreeNode(template, 'empty', { kind: 'before', id: 'cip' })).toBeNull()
    // Where it already is.
    expect(moveTreeNode(template, 'shot', { kind: 'after', id: 'cip' })).toBeNull()
    expect(moveTreeNode(template, 'cip', { kind: 'into', id: 'nothing' })).toBeNull()
    expect(moveTreeNode(template, 'walls', { kind: 'before', id: 'decks' })).toBeNull()
  })
})

describe('the tree edits', () => {
  it('moves one place along siblings, and nothing at the end', () => {
    expect(shape(moveAmongSiblings('shot', -1)(tree()))?.slice(0, 3)).toEqual([
      'walls',
      '-shot',
      '-cip',
    ])
    const template = tree()
    expect(moveAmongSiblings('walls', -1)(template)).toBe(template)
  })

  it('names a new tab freely and adds a family under any row', () => {
    const named = addGroup('g2')(addGroup('g1')(tree()))
    expect(named.groups.slice(-2).map((entry) => entry.name)).toEqual(['New group', 'New group 2'])
    expect(shape(addFamily('extras', 'more')(tree()))).toContain('---more')
    expect(freeName('walls', ['Walls', 'WALLS 2'])).toBe('walls 3')
  })

  it('refuses an empty name', () => {
    expect(() => requiredName('  ')).toThrow('A name cannot be empty.')
  })
})

describe('a family’s class and Extras mark (WE8, WE23, WE30)', () => {
  it('reads the nearest family’s class, and its own over it', () => {
    const template = tree()
    expect(inheritedField(template, 'screeds', 'classRecord')).toMatchObject({
      value: record,
      own: false,
    })
    expect(inheritedField(template, 'screeds', 'classRecord').from?.id).toBe('pt')
    expect(inheritedField(template, 'cip', 'classRecord').value).toBeUndefined()
  })

  it('marks a family Extras and clears the mark, one edit each', () => {
    const marked = setFamilyExtra('extras', true)(tree())
    const extras = templateTreeRows(marked).find((row) => row.id === 'extras')
    expect(extras).toBeDefined()
    expect(marked.groups[1]?.families[0]?.families[0]?.extra).toBe(true)
    expect(setFamilyExtra('extras', true)(marked)).toBe(marked)
    const cleared = setFamilyExtra('extras', false)(marked)
    expect('extra' in (cleared.groups[1]?.families[0]?.families[0] ?? {})).toBe(false)
    expect(setFamilyExtra('extras', false)(tree())).toEqual(tree())
  })

  it('makes a family classed by one item, with none under it, a single item', () => {
    const item = { id: 'i1', name: 'I.1', kind: 'item' as const }
    expect(isSingleItemFamily(family('joint', [], { classRecord: item }))).toBe(true)
    expect(isSingleItemFamily(family('joint', [family('x')], { classRecord: item }))).toBe(false)
    expect(isSingleItemFamily(family('cip', [], { classRecord: record }))).toBe(false)
  })

  it('counts no default of a work item as more setup: it is the family’s quantity', () => {
    const template: TakeoffTemplate = {
      ...tree(),
      fields: [
        { id: 'wi', name: 'Joints', kind: 'number', workItem: {} },
        { id: 'size', name: 'Size', kind: 'number' },
      ],
    }
    const item = { id: 'i1', name: 'I.1', kind: 'item' as const }
    const quantity = { wi: { kind: 'formula' as const, text: '[Length]' } }
    const joint = family('joint', [], { classRecord: item, fieldDefaults: quantity })
    expect(familyHoldsMore(joint, template)).toBe(false)
    const sized = {
      ...joint,
      fieldDefaults: { ...quantity, size: { kind: 'constant' as const, value: 2 } },
    }
    expect(familyHoldsMore(sized, template)).toBe(true)
    expect(familyHoldsMore({ ...joint, extra: true }, template)).toBe(true)
  })
})

describe('columns and the summary block', () => {
  const area = { kind: 'measure' as const, measure: 'Area' }
  const depth = { kind: 'field' as const, field: { id: 'v', name: 'Depth' } }
  const gone = { kind: 'field' as const, field: { id: 'old', name: 'Old' } }

  it('lists the saved order, the rest, then the hidden, and marks a broken link', () => {
    const entry = { ...group('g'), columns: { order: [depth, gone], hidden: [area] } }
    const rows = groupColumnRows(entry, [area, depth])
    expect(rows.map((row) => [row.id, row.shown, row.stale])).toEqual([
      ['field:v', true, false],
      ['field:old', true, true],
      ['measure:Area', false, false],
    ])
  })

  it('lists a measure field once, as the measure, offered or saved (CBK-1)', () => {
    const record = (variables: { id: string; name: string }[]): TemplateBookRecord => ({
      id: 'a1',
      kind: 'assembly',
      code: 'A1',
      label: 'A1',
      variables,
      workItems: [],
      measures: ['Footings'],
    })
    const measureField = { id: 'measure:footings', name: 'Footings' }
    const footing = { kind: 'measure' as const, measure: 'Footings' }
    const saved = { kind: 'field' as const, field: measureField }
    const priced = (columns: TakeoffTemplateGroup['columns']): TakeoffTemplateGroup => ({
      ...group('g'),
      columns,
      families: [family('f', [], { classRecord: { id: 'a1', name: 'A1', kind: 'assembly' } })],
    })
    const template = (entry: TakeoffTemplateGroup): TakeoffTemplate => ({
      ...tree(),
      groups: [entry],
    })
    const entry = priced({ order: [], hidden: [] })
    const choices = groupColumnChoices(template(entry), entry, [record([measureField])])
    expect(choices).toEqual([footing])

    // A saved field of that id reads as the same row, shown or hidden, and shows again.
    const hidden = priced({ order: [], hidden: [saved] })
    const rows = groupColumnRows(hidden, choices)
    expect(rows.filter((row) => row.id === 'measure:Footings')).toMatchObject([
      { column: footing, shown: false, stale: false },
    ])
    expect(setColumnShown('g', footing, true)(template(hidden)).groups[0]?.columns).toEqual({
      order: [footing],
      hidden: [],
    })
    expect(rows.filter((row) => /footings/i.test(row.id))).toHaveLength(1)
  })

  it('lists one row for a name, as the layout goes by name, the field first', () => {
    const entry = group('g')
    const member = { kind: 'workItem' as const, workItem: { id: 'm1', name: 'Depth' } }
    const same = { kind: 'workItem' as const, workItem: { id: 'm2', name: 'depth' } }
    const rows = groupColumnRows({ ...entry, columns: { order: [], hidden: [same] } }, [
      depth,
      member,
      same,
    ])
    expect(rows.map((row) => [row.id, row.shown])).toEqual([['field:v', false]])
    const template: TakeoffTemplate = {
      ...tree(),
      groups: [{ ...entry, columns: { order: [], hidden: [same] } }],
    }
    expect(setColumnShown('g', depth, true)(template).groups[0]?.columns).toEqual({
      order: [depth],
      hidden: [],
    })
  })

  it('hides and shows a column, and moving holds the shown order', () => {
    const template: TakeoffTemplate = { ...tree(), groups: [group('g')] }
    const hidden = setColumnShown('g', area, false)(template)
    expect(hidden.groups[0]?.columns).toEqual({ order: [], hidden: [area] })
    expect(setColumnShown('g', area, true)(hidden).groups[0]?.columns).toEqual({
      order: [area],
      hidden: [],
    })
    const rows = groupColumnRows(group('g'), [area, depth])
    expect(moveColumn('g', rows, 'field:v', -1)(template).groups[0]?.columns.order).toEqual([
      depth,
      area,
    ])
    expect(moveColumn('g', rows, 'measure:Area', -1)(template)).toBe(template)
  })

  it('saves every work item shown as no list, so a new member shows', () => {
    const all = [
      { id: 'm1', name: 'Forms' },
      { id: 'm2', name: 'Concrete' },
    ]
    const template: TakeoffTemplate = { ...tree(), groups: [group('g')] }
    const off = setWorkItemShown('g', all, 'm1', false)(template)
    expect(off.groups[0]?.summaryBlock.workItems).toEqual([all[1]])
    const on = setWorkItemShown('g', all, 'm1', true)(off)
    expect(on.groups[0]?.summaryBlock.workItems).toBeUndefined()
  })
})

describe('what the screen says', () => {
  it('drops the record path from a refusal', () => {
    expect(templateErrorMessage(['takeoffTemplate.groups repeats the tab name “Walls”.'])).toBe(
      'Repeats the tab name “Walls”.',
    )
  })

  it('sees an edit that changed nothing', () => {
    expect(sameTemplate(tree(), tree())).toBe(true)
    expect(sameTemplate(tree(), addGroup('x')(tree()))).toBe(false)
  })
})

describe('a family’s setup on the template (WB-T12)', () => {
  const nested = (): TakeoffTemplate => ({
    ...tree(),
    groups: [
      group('walls', [
        family('top', [family('sub')], {
          fieldDefaults: { thickness: { kind: 'constant', value: 200 } },
          rules: { measureTo: 'outside' },
        }),
      ]),
    ],
  })

  it('a nested family reads what the family over it gives, until it sets its own', () => {
    const template = nested()
    expect(inheritedSetup(template, 'sub', 'fieldDefaults')).toMatchObject({
      own: false,
      from: { id: 'top' },
      value: { thickness: { kind: 'constant', value: 200 } },
    })
    const next = setFamilySetup('sub', { rules: { drawFrom: { band: 'thickness' } } })(template)
    const read = inheritedSetup(next, 'sub', 'rules')
    expect(read).toMatchObject({ own: true, overrides: { id: 'top' } })
    expect(read.value).toEqual({ drawFrom: { band: 'thickness' } })
    const cleared = setFamilySetup('sub', { rules: {} })(next)
    expect(inheritedSetup(cleared, 'sub', 'rules')).toMatchObject({
      own: false,
      value: { measureTo: 'outside' },
    })
    expect(setFamilySetup('sub', { rules: null })(next)).toEqual(template)
  })
})

describe('a whole revision of the template (WB71)', () => {
  const start: TakeoffTemplate = {
    groups: [],
    tables: [],
    summary: {},
  }
  const grown = addGroup('g1', 'Walls')(start)

  it('takes the parts the revision changed and leaves the others', () => {
    const elsewhere = addTable('t1', 'Area')(start)
    const next = reviseTemplate({ before: start, template: grown })(elsewhere)
    expect(next.groups.map((group) => group.name)).toEqual(['Walls'])
    expect(next.tables.map((table) => table.id)).toEqual(['t1'])
  })

  it('refuses a part the book moved on since, naming it', () => {
    const moved = addGroup('g2', 'Decks')(start)
    expect(() => reviseTemplate({ before: start, template: grown })(moved)).toThrow(/tree/)
  })

  it('reads as a request’s edit, and a part already there is no clash', () => {
    const edit = templateChangeEdit({ before: start, template: grown })
    expect(edit(start).groups).toEqual(grown.groups)
    expect(edit(grown)).toEqual(grown)
  })

  it('clears a default view the revision took away', () => {
    const viewed = { ...start, estimateView: 'starter:phase' }
    const next = reviseTemplate({ before: viewed, template: start })(viewed)
    expect('estimateView' in next).toBe(false)
  })
})

describe('a project’s folders into a book’s template (WB71)', () => {
  const start = addGroup(
    'own',
    'Walls',
  )({
    groups: [],
    tables: [],
    summary: {},
  })
  const made = {
    groups: addGroup('p1', 'Walls')({ ...start, groups: [] }).groups,
    fields: addField('f1', 'Tower')(start).fields,
  }

  it('adds under free names and keeps the book’s own', () => {
    const next = addFromProject(made)(start)
    expect(next.groups.map(({ id, name }) => [id, name])).toEqual([
      ['own', 'Walls'],
      ['p1', 'Walls 2'],
    ])
    expect(next.fields?.map((field) => field.name)).toEqual(['Tower'])
  })

  it('passes over what is already there, so a second run changes nothing', () => {
    const once = addFromProject(made)(start)
    expect(sameTemplate(addFromProject(made)(once), once)).toBe(true)
  })
})

describe('the book’s fields (takeoff-fields.md F14, F15)', () => {
  const tree: TakeoffTemplate = {
    ...EMPTY_TAKEOFF_TEMPLATE,
    groups: [
      {
        id: 'tab',
        name: 'Walls',
        columns: { order: [], hidden: [] },
        summaryBlock: {},
        families: [
          {
            id: 'fam',
            name: 'CIP walls',
            classRecord: { kind: 'assembly', id: 'a', name: 'A.WL' },
            families: [],
          },
        ],
      },
    ],
  }
  const withPhase = [
    addField('phase', 'Phase', 'choice', 'podium'),
    editFieldChoice('phase', 'podium', { name: 'Podium' }),
    addFieldChoice('phase', 'tower', 'Tower'),
    addField('height', 'Clear height', 'length'),
    editFieldChoice('phase', 'tower', { brings: { height: 6000 } }),
    setFamilyFieldDefault('fam', 'phase', { kind: 'constant', value: 'Tower' }),
    setFamilyFieldDefault('fam', 'height', { kind: 'constant', value: 3000 }),
    setGroupHiddenFields('tab', ['height']),
  ].reduce((next, edit) => edit(next), tree)

  it('adds fields under free names, a choice field with one choice (+8 cases)', () => {
    // adds fields under free names, a choice field with one choice
    {
      const twice = addField('other', 'Phase')(withPhase)
      expect(twice.fields?.map((field) => field.name)).toEqual(['Phase', 'Clear height', 'Phase 2'])
      expect(
        addField('x', 'Kind', 'choice', 'x-1')(EMPTY_TAKEOFF_TEMPLATE).fields?.[0].choices,
      ).toEqual([{ id: 'x-1', name: 'Choice 1' }])
    }
    // refuses a name another field holds
    {
      expect(() => editField('height', { name: 'phase' })(withPhase)).toThrow()
    }
    // renames a choice in every constant that held it
    {
      const next = editFieldChoice('phase', 'tower', { name: 'High rise' })(withPhase)
      expect(familyChain(next, 'fam').at(-1)?.fieldDefaults?.phase).toEqual({
        kind: 'constant',
        value: 'High rise',
      })
    }
    // takes a removed choice out of the defaults that held it, and keeps one choice
    {
      const next = removeFieldChoice('phase', 'tower')(withPhase)
      expect(familyChain(next, 'fam').at(-1)?.fieldDefaults?.phase).toBeUndefined()
      expect(() => removeFieldChoice('phase', 'podium')(next)).toThrow()
    }
    // drops what no longer fits when a field’s kind changes
    {
      const next = editField('height', { kind: 'number' })(withPhase)
      expect(familyChain(next, 'fam').at(-1)?.fieldDefaults?.height).toBeUndefined()
      const tower = next.fields?.find((field) => field.id === 'phase')?.choices?.[1]
      expect(tower?.brings).toBeUndefined()
    }
    // deletes a field and everything that names it
    {
      expect(fieldUses(withPhase, 'height')).toBe(3)
      const next = removeField('height')(withPhase)
      expect(next.fields?.map((field) => field.id)).toEqual(['phase'])
      expect(familyChain(next, 'fam').at(-1)?.fieldDefaults).toEqual({
        phase: { kind: 'constant', value: 'Tower' },
      })
      expect(next.groups[0].hiddenFields).toBeUndefined()
      expect(next.fields?.[0].choices?.[1].brings).toBeUndefined()
    }
    // keeps a field’s Used by to the tree, and trims it when a family goes
    {
      const limited = setFieldUsedBy('phase', ['fam', 'gone'])(withPhase)
      expect(limited.fields?.[0].usedBy).toEqual(['fam'])
      const wider = setFieldUsedBy('phase', ['tab', 'fam'])(withPhase)
      expect(removeNode('fam')(wider).fields?.[0].usedBy).toEqual(['tab'])
    }
    // takes a project’s field into the book, and a family with the fields it needs
    {
      const own = {
        id: 'p-depth',
        name: 'Phase',
        kind: 'length' as const,
        usedBy: ['p-fam', 'elsewhere'],
      }
      const next = templateChangeEdit({
        id: 'p-fam',
        parentId: 'tab',
        family: {
          id: 'p-fam',
          name: 'Curbs',
          fieldDefaults: { 'p-depth': { kind: 'constant', value: 150 } },
          families: [],
        },
        fields: [own],
      })(withPhase)
      const landed = next.fields?.find((field) => field.id === 'p-depth')
      expect(landed).toEqual({ id: 'p-depth', name: 'Phase 2', kind: 'length', usedBy: ['p-fam'] })
      expect(
        addFieldFromProject({ ...own, name: 'Depth', usedBy: [] })(next).fields?.at(-1),
      ).toEqual({ id: 'p-depth', name: 'Depth', kind: 'length' })
    }
    // takes a revision’s fields whole, refusing one the book moved on since
    {
      const before = withPhase
      const after = addField('extra', 'Extra')(withPhase)
      expect(reviseTemplate({ before, template: after })(withPhase).fields).toHaveLength(3)
      const moved = addField('mine', 'Mine')(withPhase)
      expect(() => reviseTemplate({ before, template: after })(moved)).toThrow()
    }
  })
})
