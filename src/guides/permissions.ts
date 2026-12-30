/**
 * Who edits guides: organization admins and owners; other members read them. A guide in the local
 * library belongs to the person (no organization), who edits it. The server enforces the same rule
 * for organization guides; the app only disables what would be refused, and says why. Pure; roles
 * as the cloud names them.
 */

/** The reason shown on every guide edit a non-admin cannot make. */
export const GUIDE_ADMINS_ONLY = 'Only workspace admins edit guides.'

/** The roles that edit an organization's guides. */
export const GUIDE_EDIT_ROLES: readonly string[] = ['owner', 'admin']

/**
 * Why the person cannot edit a guide, or null: `role` is their role in the guide's organization;
 * null or undefined for a guide of the local library (always editable).
 */
export const guideEditRefusal = (role: string | null | undefined): string | null =>
  role == null || GUIDE_EDIT_ROLES.includes(role) ? null : GUIDE_ADMINS_ONLY

/**
 * Why the person cannot make a new guide, or null: `roles` are their roles in the organizations
 * they are signed in to; null without the cloud (or signed out), where the local library takes it.
 */
export const newGuideRefusal = (roles: readonly string[] | null): string | null =>
  roles === null || roles.length === 0 || roles.some((role) => GUIDE_EDIT_ROLES.includes(role))
    ? null
    : GUIDE_ADMINS_ONLY
