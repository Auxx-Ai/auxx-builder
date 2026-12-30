/**
 * Zone values as commands. Before takeoff-fields.md (schema 75) a zone set had properties and a
 * zone held its values of them; since F12 a zone holds values of project fields (`zoneFields`), and
 * a set's properties became fields (M3) defined in the project's field list (stream H,
 * `./field-list.ts`). What is left here is the write of several of a zone's field values at once
 * under its old name; the property list's editing is gone with the sets.
 */
import { setZoneFieldsMutation } from './zones'

/**
 * @deprecated Sets zones' field values (`values` by field id; null or blank text clears one), one
 * undo step: `setZoneFieldsMutation`.
 */
export const setZoneValuesMutation = setZoneFieldsMutation
