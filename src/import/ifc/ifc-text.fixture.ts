/** Small IFC files written out in a test. Imported by tests only. */
export const ifcText = (lines: string, schema = 'IFC4'): string =>
  `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('a.ifc','2026-12-30T00:00:00',(''),(''),'Toolkit','Program 1','');\nFILE_SCHEMA(('${schema}'));\nENDSEC;\nDATA;\n${lines}\nENDSEC;\nEND-ISO-10303-21;\n`

export const ifcBytes = (lines: string, schema?: string): Uint8Array =>
  new TextEncoder().encode(ifcText(lines, schema))
