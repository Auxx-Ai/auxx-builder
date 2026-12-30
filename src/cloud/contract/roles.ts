import { z } from 'zod'

/**
 * An organization role, lowest first. Better Auth stores it on `member.role`. An `estimator` reads
 * everything as a viewer and writes only the kinds `mayWriteDocument` gives it (PDFs, estimates,
 * cost books, projects); it ranks between viewer and member, so a check for members and above never
 * lets it through.
 */
export const organizationRoleSchema = z.enum(['viewer', 'estimator', 'member', 'admin', 'owner'])

export type OrganizationRole = z.infer<typeof organizationRoleSchema>

/** Rank of each role: a role can do everything a lower one can (C3's table). */
const ORGANIZATION_ROLE_RANK: Record<OrganizationRole, number> = {
  viewer: 0,
  estimator: 1,
  member: 2,
  admin: 3,
  owner: 4,
}

/** True when `role` is `minimum` or above. */
export function roleAtLeast(role: OrganizationRole, minimum: OrganizationRole): boolean {
  return ORGANIZATION_ROLE_RANK[role] >= ORGANIZATION_ROLE_RANK[minimum]
}
