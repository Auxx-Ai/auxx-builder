/**
 * The On-Screen Takeoff source: `.mdb` databases, one takeoff package per database for the bid the
 * user picks (one question when a database holds several bids). `.ost` and `.osp` exports join this
 * folder in `OI-4`.
 */
import type { ImportQuestion, ImportSource } from '../../contract'
import type { TakeoffPackage } from '../../takeoff-package'
import { detect, isAccessDatabase } from './detect'
import { mdbTables } from './mdb'
import { OST_SOURCE, bidQuestionId, ostBidQuestion, readOstPackage, refusedPackage } from './read'
import type { OstTables } from './tables'

/** The tables of a database, or the reason it cannot be opened. */
function open(bytes: Uint8Array): OstTables | string {
  if (!isAccessDatabase(bytes)) return 'This file is not an Access database (.mdb).'
  try {
    return mdbTables(bytes)
  } catch (error) {
    return `The database cannot be opened (${error instanceof Error ? error.message : String(error)}). Encrypted or password-protected databases are not read.`
  }
}

export const source: ImportSource<TakeoffPackage> = {
  ...OST_SOURCE,
  detect,
  questions: (files) =>
    files.flatMap((file): ImportQuestion[] => {
      const tables = open(file.bytes)
      if (typeof tables === 'string') return []
      const question = ostBidQuestion(file.name, tables)
      return question ? [question] : []
    }),
  read: (files, answers) =>
    files.map((file) => {
      const tables = open(file.bytes)
      if (typeof tables === 'string') return refusedPackage(file.name, tables)
      const answer = answers[bidQuestionId(file.name)]
      try {
        return readOstPackage(
          file.name,
          tables,
          typeof answer === 'string' ? Number(answer) : undefined,
        )
      } catch (error) {
        return refusedPackage(
          file.name,
          `The database cannot be read (${error instanceof Error ? error.message : String(error)}).`,
        )
      }
    }),
}
