/**
 * The IndexedDB plumbing the browser stores share (assets, PDF bodies, the drawing index, the
 * intake journal, sheet records, sheet previews): a request or a transaction as a promise, and a
 * database opened with its upgrade.
 */

/** Resolves with the request's result; rejects with its error. */
export const idbRequest = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** Resolves when the transaction is committed; rejects with its error (a quota failure aborts it). */
export const idbCommitted = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    transaction.onerror = () => reject(transaction.error)
  })

/**
 * Opens `name` at `version`, running `upgrade` with the version it had (0 when new) when it was
 * older; rejects when it cannot be opened or another tab's connection blocks the upgrade.
 */
export function openIdb(
  factory: IDBFactory,
  name: string,
  version: number,
  upgrade: (database: IDBDatabase, oldVersion: number) => void,
): Promise<IDBDatabase> {
  const request = factory.open(name, version)
  request.onupgradeneeded = (event) => upgrade(request.result, event.oldVersion)
  return new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('blocked'))
  })
}
