/**
 * The Company directory: the organization's companies and their people, one library document of
 * kind `directory`. Projects pick from it (`ProjectContactPick`, `src/project-records/records.ts`),
 * cost book vendors link to it (`Vendor.companyId`). Design-free: imports nothing of `src/` but
 * itself and the shared validation predicates.
 */
export * from './document'
export * from './edits'
export * from './library'
