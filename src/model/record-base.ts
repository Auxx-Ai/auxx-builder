/**
 * Fields every selectable record carries: its generated and overridden names, and the item lock.
 */
export interface RecordBase {
  defaultName?: string
  nameOverride?: string
  /** Present only when locked; never saved as false. */
  locked?: true
}
