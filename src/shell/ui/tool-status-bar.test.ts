/**
 * The action bar's `gallery` choice (gallery rollout, `GR-S`): what the bar hands
 * `GalleryPicker`, and that the command line's view of the field stays the choice's. The picker
 * is mocked (it is tested on its own), so its props are read directly.
 */
import { SquareStack } from 'lucide-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { markup, textOf } from '../../test-support/markup'
import { statusBarEntries } from '../command-line/status-bar-entries'
import { TooltipProvider } from '../../ui/components/tooltip'
import type { GalleryPickerProps } from '../../ui/gallery-picker'
import {
  blurAfterPointerClick,
  isPickerChoice,
  StatusFields,
  statusGalleryOptions,
  type StatusField,
  type StatusFieldEmit,
} from './tool-status-bar'

const drawn = vi.hoisted(() => ({ props: [] as GalleryPickerProps[] }))
vi.mock('../../ui/gallery-picker', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ui/gallery-picker')>()),
  GalleryPicker: (props: GalleryPickerProps) => {
    drawn.props.push(props)
    return createElement(
      'button',
      { 'aria-label': props['aria-label'], disabled: props.disabled },
      props.placeholder,
    )
  },
}))

beforeEach(() => {
  drawn.props = []
})

const style = (overrides: Partial<Extract<StatusField, { kind: 'choice' }>> = {}): StatusField => ({
  kind: 'choice',
  field: 'style',
  label: 'Style',
  as: 'gallery',
  value: 'Colors',
  options: [
    {
      value: 'HiddenLine',
      label: 'Hidden line',
      tooltip: 'Edges only',
      picture: 'visual-style/HiddenLine',
      aliases: ['hl'],
      data: { 'data-style': 'hidden', 'data-flat': true, 'data-off': false },
    },
    {
      value: 'Colors',
      label: 'Colors',
      tooltip: 'Faces in their material colors, with the edges drawn over them',
      picture: 'visual-style/Colors',
    },
    { value: 'Plain', label: 'Plain', tooltip: 'No picture', picture: 'no-such-key' },
  ],
  data: { 'data-style-field': '' },
  ...overrides,
})

const render = (field: StatusField, emit: StatusFieldEmit = () => {}) =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(StatusFields<never>, { row: { fields: [field] }, emit }),
    ),
  ) as string

describe("the bar's gallery choice", () => {
  it('draws a GalleryPicker in the bar look with the options as tiles', () => {
    const html = render(style({ columns: 2 }))
    const [props] = drawn.props
    expect(props).toMatchObject({
      look: 'bar',
      'aria-label': 'Style',
      columns: 2,
      value: 'Colors',
      disabled: false,
    })
    expect(props.placeholder).toBeUndefined()
    expect(props.options.map((tile) => [tile.value, tile.title, tile.secondary])).toEqual([
      ['HiddenLine', 'Hidden line', 'Edges only'],
      // A long tooltip is not a caption line.
      ['Colors', 'Colors', undefined],
    ])
    expect(props.rows).toEqual([{ value: 'Plain', title: 'Plain' }])
    // The field's data on its wrapper, the label visible before the trigger.
    const field = markup(html).get({ tag: 'label', attrs: { 'data-style-field': true } })
    expect(field.attrs['data-width']).toBe('select')
    expect(textOf(field)).toMatch(/^Style/)
  })

  it('resolves picture keys, and puts each option’s data on its tile', () => {
    const { options } = style() as Extract<StatusField, { kind: 'choice' }>
    const [hidden, colors] = statusGalleryOptions(options).options
    expect(hidden.picture).toBeDefined()
    expect(colors.picture).toBeDefined()
    expect(hidden.itemProps).toEqual({ 'data-style': 'hidden', 'data-flat': '' })
    expect('itemProps' in colors).toBe(false)
  })

  it('makes a choice without a picture a row with its data, only beside pictures (MED1)', () => {
    const pointer = {
      value: 'pointer',
      label: 'Under the pointer',
      tooltip: 'The face pointed at',
      data: { 'data-face': 'p' },
    }
    const picture = { value: 'a', label: 'A', tooltip: 'A', picture: 'visual-style/Colors' }
    const icon = { value: 'b', label: 'B', tooltip: 'B', icon: SquareStack }
    const mixed = statusGalleryOptions([pointer, picture, icon])
    expect(mixed.options.map(({ value }) => value)).toEqual(['a', 'b'])
    expect(mixed.rows).toEqual([
      { value: 'pointer', title: 'Under the pointer', itemProps: { 'data-face': 'p' } },
    ])
    const plain = statusGalleryOptions([pointer, icon])
    expect(plain.options.map(({ value }) => value)).toEqual(['pointer', 'b'])
    expect(plain.rows).toBeUndefined()
  })

  it('shows Mixed as the placeholder with no value, and disables with a reason', () => {
    render(style({ mixed: true }))
    expect(drawn.props[0]).toMatchObject({ value: null, placeholder: 'Mixed' })
    const html = render(style({ disabledReason: 'Pick a view first' }))
    expect(drawn.props[1].disabled).toBe(true)
    expect(html).toContain('title="Pick a view first"')
    render(style({ disabled: true }))
    expect(drawn.props[2].disabled).toBe(true)
  })

  it('omits the visible label on gallery and select choices when labelShown is false or label is empty, and forwards gallery icons and details', () => {
    const galleryHtml = render(
      style({
        labelShown: false,
        options: [
          {
            value: 'Colors',
            label: 'Colors',
            tooltip: 'Long tooltip that would not fit on a tile second line',
            detail: 'Material fills',
            icon: SquareStack,
            picture: 'visual-style/Colors',
          },
        ],
      }),
    )
    expect(galleryHtml).not.toContain('action-bar-field-label')
    expect(drawn.props[0]?.['aria-label']).toBe('Style')
    expect(drawn.props[0]?.options[0]?.icon).toBeDefined()
    expect(drawn.props[0]?.options[0]?.secondary).toBe('Material fills')

    const emptyLabelSelect: StatusField = {
      kind: 'choice',
      field: 'slopeMode',
      label: '',
      as: 'select',
      value: 'a',
      options: [{ value: 'a', label: 'By slope', tooltip: 'By slope' }],
    }
    expect(render(emptyLabelSelect)).not.toContain('action-bar-field-label')
    expect(render({ ...emptyLabelSelect, label: 'Slope', labelShown: false })).not.toContain(
      'action-bar-field-label',
    )
  })

  it('commits a choice as the other forms do', () => {
    const emitted: [string, unknown][] = []
    const field = style()
    render(field, (from, value) => {
      emitted.push(['field' in from ? from.field : '', value])
    })
    drawn.props[0].onValueChange('HiddenLine')
    expect(emitted).toEqual([['style', 'HiddenLine']])
  })

  it("keeps the command line's view of the field: labels and aliases", () => {
    const gallery = statusBarEntries({ fields: [style()] }, () => {})
    const buttons = statusBarEntries({ fields: [style({ as: 'buttons' })] }, () => {})
    const strip = (entries: unknown) =>
      JSON.parse(
        JSON.stringify(entries, (_key, value) => (typeof value === 'function' ? 'fn' : value)),
      )
    expect(strip(gallery)).toEqual(strip(buttons))
  })
})

describe("the bar's select choice with groups, details and badges", () => {
  const select = (options: Extract<StatusField, { kind: 'choice' }>['options']): StatusField => ({
    kind: 'choice',
    field: 'fitting',
    label: 'Fitting',
    as: 'select',
    value: 'b',
    options,
  })
  const plain = [
    { value: 'a', label: 'Coupling', tooltip: 'Coupling' },
    { value: 'b', label: 'Wye', tooltip: 'Wye' },
  ]

  it('draws the searchable picker only when an option has a group, detail, badge or reason', () => {
    expect(isPickerChoice(plain)).toBe(false)
    for (const extra of [
      { heading: 'Branches' },
      { detail: 'ABS DWV' },
      { badge: 'Preferred' },
      { disabledReason: 'Not here' },
    ]) {
      expect(isPickerChoice([plain[0], { ...plain[1], ...extra }])).toBe(true)
    }
    const page = markup(render(select([plain[0], { ...plain[1], heading: 'Branches' }])))
    const trigger = page.get({ role: 'combobox', name: 'Fitting' })
    expect(trigger.attrs).toHaveProperty('data-status-choice-picker')
    expect(textOf(trigger)).toBe('Wye')
    // Without them the plain dropdown, unchanged.
    expect(render(select(plain))).not.toContain('data-status-choice-picker')
  })

  it('shows a buttons choice’s label when asked', () => {
    const field: StatusField = {
      kind: 'choice',
      field: 'measure',
      label: 'Measure to',
      as: 'buttons',
      value: 'center',
      options: [
        { value: 'invert', label: 'Invert', tooltip: 'Invert' },
        { value: 'center', label: 'Center', tooltip: 'Center' },
      ],
    }
    expect(render(field)).not.toMatch(/>Measure to</)
    expect(render({ ...field, labelShown: true })).toMatch(/>Measure to</)
  })

  it('blurs a status-bar control after a pointer click so the next Tab reaches the canvas, while keeping keyboard focus', () => {
    const buttonBlur = vi.fn()
    const radioBlur = vi.fn()
    const radio = { blur: radioBlur } as unknown as HTMLElement
    const group = {
      blur: buttonBlur,
      ownerDocument: { activeElement: radio },
      contains: (node: Node) => node === radio,
    } as unknown as HTMLElement

    // Pointer click (detail > 0) blurs the focused descendant (e.g. RadioTab item).
    blurAfterPointerClick({ detail: 1, currentTarget: group })
    expect(radioBlur).toHaveBeenCalledTimes(1)
    expect(buttonBlur).not.toHaveBeenCalled()

    // Keyboard activation (detail === 0) keeps focus for keyboard navigation.
    blurAfterPointerClick({ detail: 0, currentTarget: group })
    expect(radioBlur).toHaveBeenCalledTimes(1)
    expect(buttonBlur).not.toHaveBeenCalled()

    // Pointer click directly on a button without a focused descendant blurs the button itself.
    const directButton = {
      blur: buttonBlur,
      ownerDocument: { activeElement: null },
      contains: () => false,
    } as unknown as HTMLElement
    blurAfterPointerClick({ detail: 1, currentTarget: directButton })
    expect(buttonBlur).toHaveBeenCalledTimes(1)
  })
})
