/** Whether `path` names a Revit project or project template (the reader checks the content). */
export const isRevitProjectPath = (path: string): boolean => /\.(rvt|rte)$/i.test(path)

/** Whether `path` names a Revit family (the reader checks the content). */
export const isRevitFamilyPath = (path: string): boolean => /\.rfa$/i.test(path)

/** Whether `path` names a Revit project, project template or family. */
export const isRevitPath = (path: string): boolean => /\.(rvt|rte|rfa)$/i.test(path)

/**
 * Where a Revit project or family the system opens goes: the app lends the Revit route
 * (`requestRevitOpen`: a project asks Import as a new design, a family Open as family; each or Save
 * for older Revit…), which src/platform may not import.
 */
export type RevitFileOpener = (file: File, path: string) => void

/** Whether `path` names an AutoCAD drawing (the reader checks the content). */
export const isDwgPath = (path: string): boolean => /\.dwg$/i.test(path)

/**
 * Where an AutoCAD drawing the system opens, or one picked or dropped with a path, goes: the app
 * lends the DWG route (`requestDwgOpen`, which asks what to do with it), which src/platform may not
 * import. No size limit here: the route refuses a drawing above the CAD limit.
 */
export type DwgFileOpener = (file: File, path: string) => void

/**
 * A route the app lends for files the system opens (Revit projects, RVED6; AutoCAD drawings,
 * DWED3, DWED9): files opened before it is lent wait for it.
 */
export class SystemOpenerQueue {
  private opener: ((file: File, path: string) => void) | null = null
  private readonly pending: { file: File; path: string }[] = []

  /** Lends the route and hands it the files that waited. Returns the release. */
  set(open: (file: File, path: string) => void): () => void {
    this.opener = open
    for (const { file, path } of this.pending.splice(0)) open(file, path)
    return () => {
      if (this.opener === open) this.opener = null
    }
  }

  open(file: File, path: string): void {
    if (this.opener) this.opener(file, path)
    else this.pending.push({ file, path })
  }
}
