/** Form fields for the field layer's tests (`FORM-e`). */
import type { PdfFormField, PdfFormFields, PdfFormWidget } from '../../integrations/pdf'
import type { PdfFormFieldRecord, PdfFormWidgetRecord } from '../model/owned-form'
import { indexFormFields, type PdfFormFieldIndex } from './field-cache'

/** A widget on page `sourceIndex` at `annotIndex`, its box `[minX, minY, maxX, maxY]` in page mm. */
export const testWidget = (
  sourceIndex: number,
  annotIndex: number,
  box: readonly [number, number, number, number] = [10, 10, 60, 18],
  extra: Partial<PdfFormWidget> = {},
): PdfFormWidget => ({
  sourceIndex,
  annotIndex,
  rectMm: { minX: box[0], minY: box[1], maxX: box[2], maxY: box[3] },
  rotation: 0,
  fontSizePt: 0,
  fontName: 'Helv',
  align: 'left',
  hidden: false,
  ...extra,
})

/** A field of `kind` with `widgets`. */
export const testField = (
  name: string,
  kind: PdfFormField['kind'],
  widgets: PdfFormWidget[],
  extra: Partial<PdfFormField> = {},
): PdfFormField => ({
  name,
  kind,
  readOnly: false,
  required: false,
  value: null,
  defaultValue: null,
  widgets,
  ...extra,
})

/** The index over `fields` (a two-page source unless said). */
export const testFormIndex = (fields: PdfFormField[], pageCount = 2): PdfFormFieldIndex =>
  indexFormFields({ pageCount, fields, hasScripts: false, isXfa: false, encrypted: false })

/** A file form on a two-page source: a text field on both pages, a radio group, a hidden box. */
export function testFileForm(): PdfFormFields {
  return {
    pageCount: 2,
    hasScripts: false,
    isXfa: false,
    encrypted: false,
    fields: [
      testField(
        'project',
        'text',
        [
          testWidget(0, 1, [10, 10, 60, 16], {
            fontSizePt: 9,
            ref: { objectNumber: 5, generation: 0 },
          }),
          testWidget(1, 0, [10, 10, 60, 16]),
        ],
        { value: 'Tower', maxLength: 20, ref: { objectNumber: 4, generation: 0 } },
      ),
      testField(
        'kind',
        'radio',
        [
          testWidget(0, 0, [10, 30, 14, 34], { onValue: 'new' }),
          testWidget(0, 2, [20, 30, 24, 34], { onValue: 'new' }),
          testWidget(0, 3, [30, 30, 34, 34]),
        ],
        { value: 'new', defaultValue: 'new' },
      ),
      testField('secret', 'text', [testWidget(0, 4, [10, 50, 60, 56], { hidden: true })]),
      testField('trades', 'listbox', [testWidget(1, 1)], {
        options: [
          { exportValue: 'el', label: 'Electrical' },
          { exportValue: 'el', label: 'Again' },
        ],
        multiSelect: true,
        value: ['el'],
      }),
    ],
  }
}

/** An owned widget (form authoring, `FA-b` tests) on `pageId`, its box in page mm. */
export const testOwnedWidget = (
  id: string,
  pageId: string,
  box: readonly [number, number, number, number] = [10, 10, 60, 18],
  extra: Partial<PdfFormWidgetRecord> = {},
): PdfFormWidgetRecord => ({
  id,
  pageId,
  box: { minX: box[0], minY: box[1], maxX: box[2], maxY: box[3] },
  rotation: 0,
  style: {
    font: 'helvetica',
    fontSize: 'auto',
    textColor: '#000000',
    borderColor: '#000000',
    borderWidth: 1,
    borderStyle: 'solid',
  },
  ...extra,
})

/** An owned field of `kind` with `widgets`. */
export const testOwnedField = (
  id: string,
  name: string,
  kind: PdfFormFieldRecord['kind'],
  widgets: PdfFormWidgetRecord[],
  extra: Partial<PdfFormFieldRecord> = {},
): PdfFormFieldRecord => ({
  id,
  name,
  kind,
  widgets,
  ...(kind === 'text' ? { text: { align: 'left' as const } } : {}),
  ...extra,
})
