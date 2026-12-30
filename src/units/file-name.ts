/** The last part of a path, either separator (the path itself when that part is empty). */
export const fileNameOf = (path: string): string => path.split(/[\\/]/).pop() || path
