/** Natural text order shared by every list: "Sheet 2" before "Sheet 10", case and accents aside. */
export const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export const compareNatural = (a: string, b: string): number => naturalCollator.compare(a, b)
