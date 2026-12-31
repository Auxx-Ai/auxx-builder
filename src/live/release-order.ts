/**
 * A release version as the number that orders builds in a replay room (`LiveGeneration.builtAt`).
 * The web, macOS and Windows apps of one release are built at different times but reconcile alike,
 * so they must count as one generation: ordered by the time each was built, the room would send all
 * but the last one built away to reload, for ever.
 */
export function releaseOrder(version: string): number {
  const [major = 0, minor = 0, patch = 0] = version.split(/[.+-]/).map((part) => Number(part) || 0)
  return major * 1e8 + minor * 1e4 + patch
}
