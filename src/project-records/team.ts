/**
 * The project's team: the people on the job as rows, saved on the project document as `team` beside
 * `info` (project schema 29, `src/persistence/project-document.ts`). A local project's rows are
 * names with a job role; in the cloud a row is linked to an organization account (`userId`,
 * `email`) by `linkTeamToMembers`. A homed estimate's estimator and reviewer name a row by its `id`
 * (estimate schema 16).
 *
 * Kept outside `src/persistence` and `src/estimator` because both read these shapes. Pure.
 */

/** One person on the project's team. */
export interface ProjectTeamMember {
  /** Stable within the project: an estimate's estimator and reviewer name it. */
  id: string
  /** The person's name as shown (an account's display name once linked); not blank. */
  name: string
  /** The person's email (an account's once linked); absent: not known. */
  email?: string
  /** The organization account the row is linked to (cloud); absent: not linked. */
  userId?: string
  /** What the person does on the job: one of `JOB_ROLES` or free text; absent: not set. */
  jobRole?: string
}

/** The job roles offered on the Team page (free text is allowed too). */
export const JOB_ROLES = ['Project manager', 'Estimator', 'Reviewer', 'Detailer'] as const

/** A name or email as compared: trimmed, lower case. */
export const teamKey = (text: string): string => text.trim().toLowerCase()

/** The row of `team` named `name` (case-insensitive, trimmed), if any. */
export function teamMemberByName(
  team: readonly ProjectTeamMember[],
  name: string,
): ProjectTeamMember | undefined {
  const key = teamKey(name)
  return key ? team.find((member) => teamKey(member.name) === key) : undefined
}

/** A new row for `name` (trimmed), at a new id. */
export function newTeamMember(name: string, jobRole?: string): ProjectTeamMember {
  const role = jobRole?.trim()
  return { id: crypto.randomUUID(), name: name.trim(), ...(role && { jobRole: role }) }
}

/**
 * Rows for `names` (the team before project schema 29, the agent's `set_project_info`): each
 * trimmed, blanks dropped, a name repeated (any case) kept once. A name that has a row in `keep`
 * keeps that row (its id, email, account and job role); a new one gets `idOf(index)` (the upgrade's
 * `team-1`, `team-2`…), else a new id.
 */
export function teamFromNames(
  names: readonly unknown[],
  keep: readonly ProjectTeamMember[] = [],
  idOf?: (index: number) => string,
): ProjectTeamMember[] {
  const seen = new Set<string>()
  const rows: ProjectTeamMember[] = []
  for (const value of names) {
    if (typeof value !== 'string') continue
    const name = value.trim()
    const key = teamKey(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const kept = teamMemberByName(keep, name)
    rows.push(
      kept ? structuredClone(kept) : { id: idOf ? idOf(rows.length) : crypto.randomUUID(), name },
    )
  }
  return rows
}

/** The team's names, in order. */
export const teamNames = (team: readonly ProjectTeamMember[] | undefined): string[] =>
  (team ?? []).map((member) => member.name)

/** A row as one line: "Ann Lee (Estimator)", or the name alone without a job role. */
export const teamMemberLine = (member: Pick<ProjectTeamMember, 'name' | 'jobRole'>): string =>
  member.jobRole ? `${member.name} (${member.jobRole})` : member.name

/** An organization member as `linkTeamToMembers` matches it. */
export interface TeamAccount {
  userId: string
  name: string
  email: string
}

/**
 * The team with each row matched to an account of `members` (PA2, Move project to organization):
 * by email first (a row's email equals an account's, any case), then by name (trimmed, any case).
 * A matched row takes the account's `userId` and `email`, keeping its own name and job role; an
 * account links one row at most, and a row already linked to an account of `members` stays with
 * it. Rows that match no account stay unlinked ("Not in the organization"). A new list; the input
 * is not changed.
 */
export function linkTeamToMembers(
  team: readonly ProjectTeamMember[],
  members: readonly TeamAccount[],
): ProjectTeamMember[] {
  const taken = new Set<string>()
  const byUser = new Map(members.map((member) => [member.userId, member]))
  const next = team.map((row) => structuredClone(row))
  for (const row of next) if (row.userId && byUser.has(row.userId)) taken.add(row.userId)
  const link = (row: ProjectTeamMember, account: TeamAccount) => {
    taken.add(account.userId)
    row.userId = account.userId
    if (account.email.trim()) row.email = account.email.trim()
  }
  const free = (find: (account: TeamAccount) => boolean) =>
    members.find((account) => !taken.has(account.userId) && find(account))
  // Email first over every row, so a name match never takes the account an email names.
  for (const row of next) {
    if (row.userId && byUser.has(row.userId)) continue
    const email = row.email ? teamKey(row.email) : ''
    const account = email ? free((candidate) => teamKey(candidate.email) === email) : undefined
    if (account) link(row, account)
  }
  for (const row of next) {
    if (row.userId && taken.has(row.userId)) continue
    const name = teamKey(row.name)
    const account = name ? free((candidate) => teamKey(candidate.name) === name) : undefined
    if (account) link(row, account)
  }
  return next
}

/** A member of a cloud project's team as the server lists it (`project_member`, PA3, PA10). */
export interface CloudTeamAccount extends TeamAccount {
  /** Their job on the project; null or absent: not set. */
  jobRole?: string | null
  /** Their role on the project in words ("Editor"), as `projectTeam` lists it; absent elsewhere. */
  role?: string
}

/**
 * The project body's rows kept in step with the cloud team `members` (the body's team is a copy of
 * `project_member` for offline reading and the estimate's picks), or null when they already are.
 * Rows are first linked by email and name (`linkTeamToMembers`); then each team member, in the
 * server's order, keeps its row (and so its id, which an estimate's estimator and reviewer name) or
 * gets a new one, with the account's name (else the row's, else the email), email, `userId` and job
 * role. Rows linked to an account no longer on the team are dropped; unlinked rows ("Not in the
 * organization") stay, after them.
 */
export function teamFromCloud(
  team: readonly ProjectTeamMember[],
  members: readonly CloudTeamAccount[],
): ProjectTeamMember[] | null {
  const linked = linkTeamToMembers(team, members)
  const byUser = new Map(linked.flatMap((row) => (row.userId ? [[row.userId, row]] : [])))
  const rows: ProjectTeamMember[] = members.map((member) => {
    const held = byUser.get(member.userId)
    const email = member.email.trim()
    const jobRole = member.jobRole?.trim()
    return {
      id: held?.id ?? crypto.randomUUID(),
      name: member.name.trim() || held?.name || email || member.userId,
      ...(email && { email }),
      userId: member.userId,
      ...(jobRole && { jobRole }),
    }
  })
  for (const row of linked) if (!row.userId) rows.push(row)
  return JSON.stringify(rows) === JSON.stringify(team) ? null : rows
}

/** A person the Team's add row offers (a workspace member, a project contact). */
export interface TeamCandidate {
  /** Unique in the list: `user:<userId>`, else `email:<email>`, else `name:<name>`. */
  key: string
  name: string
  email?: string
  /** The account the row is linked to once added (a workspace member). */
  userId?: string
  /** The list's heading the person is under ("Acme workspace", "Project contacts"). */
  group: string
  /** A muted note when there is no email (a contact's company). */
  detail?: string
}

/** A source of people for the add row: a heading and its people. */
export interface TeamCandidateSource {
  group: string
  people: readonly {
    name: string
    email?: string
    userId?: string
    detail?: string
  }[]
}

/**
 * The people of `sources` one could add to `team`: in the sources' order, each under its source's
 * heading, without a blank name, and without anyone already on the team or listed before: by
 * account, then by email, then (for a person without an account or email) by name, any case.
 */
export function teamCandidates(
  team: readonly ProjectTeamMember[],
  sources: readonly TeamCandidateSource[],
): TeamCandidate[] {
  const users = new Set<string>()
  const emails = new Set<string>()
  const names = new Set<string>()
  const remember = (person: { name: string; email?: string; userId?: string }) => {
    if (person.userId) users.add(person.userId)
    if (person.email?.trim()) emails.add(teamKey(person.email))
    names.add(teamKey(person.name))
  }
  for (const member of team) remember(member)
  const out: TeamCandidate[] = []
  for (const source of sources)
    for (const person of source.people) {
      const name = person.name.trim() || person.email?.trim() || ''
      if (!name) continue
      const email = person.email?.trim() || undefined
      if (person.userId && users.has(person.userId)) continue
      if (email && emails.has(teamKey(email))) continue
      if (!person.userId && !email && names.has(teamKey(name))) continue
      remember({ name, email, userId: person.userId })
      out.push({
        key: person.userId
          ? `user:${person.userId}`
          : email
            ? `email:${teamKey(email)}`
            : `name:${teamKey(name)}`,
        name,
        ...(email && { email }),
        ...(person.userId && { userId: person.userId }),
        ...(person.detail && { detail: person.detail }),
        group: source.group,
      })
    }
  return out
}

/** A new team row for `candidate` (its name, email and account), at a new id. */
export function teamMemberFromCandidate(
  candidate: Pick<TeamCandidate, 'name' | 'email' | 'userId'>,
): ProjectTeamMember {
  return {
    ...newTeamMember(candidate.name),
    ...(candidate.email && { email: candidate.email }),
    ...(candidate.userId && { userId: candidate.userId }),
  }
}

/** Up to two initials of `name` (first and last word), else the email's first letter, else "?". */
export function teamInitials(name: string, email?: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters =
    words.length > 1 ? `${words[0]![0]}${words[words.length - 1]![0]}` : (words[0]?.[0] ?? '')
  return (letters || email?.trim()[0] || '?').toUpperCase()
}
