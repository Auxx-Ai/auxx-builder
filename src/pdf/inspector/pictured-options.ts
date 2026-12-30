/**
 * The PDF app's short choice lists with their gallery pictures, one list per value for the
 * Inspector, the condition dialog and the Measurement types and Markup types pages.
 */
import { galleryPicture } from '../../ui/gallery-pictures'
import { LABEL_LEADER_OPTIONS } from '../measure/label-options'
import type { PdfFieldOption } from './fields'

/** `values` named by `labels`, each with its tile `<picturePrefix>/<value>` where a prefix is given. */
export const picturedOptions = <V extends string>(
  values: readonly V[],
  labels: Readonly<Record<V, string>>,
  picturePrefix?: string,
): PdfFieldOption<V>[] =>
  values.map((value) => ({
    value,
    label: labels[value],
    ...(picturePrefix ? { picture: galleryPicture(`${picturePrefix}/${value}`) } : {}),
  }))

/** The Leader choices (LB19, LB32), each with the Label row's leader icon drawn large. */
export const LABEL_LEADER_GALLERY_OPTIONS = LABEL_LEADER_OPTIONS.map((option) => ({
  ...option,
  picture: galleryPicture(`label-leader/${option.value}`),
}))
