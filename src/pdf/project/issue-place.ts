/**
 * Where an issue goes in a project's history: the pure helpers live in
 * `src/persistence/issue-place.ts`, so the intake dialog (`src/ui`, which may not import `src/pdf`:
 * `design-app-not-pdf`) reads the same ones. Re-exported here for the PDF side.
 */
export * from '../../persistence/issue-place'
