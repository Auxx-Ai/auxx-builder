/** A new record id (a UUID) for the records the PDF agent's tools create. */
export const newId = (): string => crypto.randomUUID()
