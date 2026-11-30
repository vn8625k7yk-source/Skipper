/**
 * Crew access and safety sign-off rules, shared by the screens.
 * The database enforces the same rules (supabase/migrations/0002); this module
 * decides what each person sees and what they still have to sign.
 */

export type Role = 'owner' | 'skipper' | 'engineer' | 'crew'
export type Area = 'wheelhouse' | 'tows' | 'trips' | 'vessel' | 'maintenance' | 'crew' | 'safety'

const ACCESS: Record<Role, Area[]> = {
  owner: ['wheelhouse', 'tows', 'trips', 'vessel', 'maintenance', 'crew', 'safety'],
  skipper: ['wheelhouse', 'tows', 'trips', 'vessel', 'maintenance', 'crew', 'safety'],
  engineer: ['safety', 'maintenance'],
  crew: ['safety'],
}

export const canSee = (role: Role, area: Area) => ACCESS[role].includes(area)
export const areasFor = (role: Role) => ACCESS[role]

export type DocKind = 'induction' | 'risk_assessment' | 'sop'

export interface SafetyDoc {
  id: string
  kind: DocKind
  title: string
  currentRev: number // 0 = not issued yet
  requiredRoles: Role[]
  archived?: boolean
}

export interface Ack {
  documentId: string
  rev: number
  userId: string
  signedAt: number
}

export type DocStatus = 'signed' | 'new_revision' | 'not_signed'

export function statusOf(doc: SafetyDoc, userId: string, acks: Ack[]): { status: DocStatus; lastSignedRev: number | null } {
  const mine = acks.filter(a => a.documentId === doc.id && a.userId === userId)
  const last = mine.length ? Math.max(...mine.map(a => a.rev)) : null
  const status: DocStatus = last === doc.currentRev ? 'signed' : last === null ? 'not_signed' : 'new_revision'
  return { status, lastSignedRev: last }
}

/** Documents this person must sign now: issued, not archived, required for their role, current revision unsigned. Induction first. */
export function outstanding(docs: SafetyDoc[], userId: string, role: Role, acks: Ack[]): SafetyDoc[] {
  const order: Record<DocKind, number> = { induction: 0, risk_assessment: 1, sop: 2 }
  return docs
    .filter(d => !d.archived && d.currentRev > 0 && d.requiredRoles.includes(role))
    .filter(d => statusOf(d, userId, acks).status !== 'signed')
    .sort((a, b) => order[a.kind] - order[b.kind])
}

/**
 * Crew who haven't done the vessel induction see only the induction until it's done.
 * Skippers and owners are never locked out of the app.
 */
export function mustDoInductionFirst(docs: SafetyDoc[], userId: string, role: Role, acks: Ack[]) {
  if (role === 'skipper' || role === 'owner') return false
  return outstanding(docs, userId, role, acks).some(d => d.kind === 'induction')
}

/** The exact words the person ticks; stored with the signature. */
export function statement(doc: SafetyDoc): string {
  if (doc.kind === 'induction') return `I have been shown round the vessel and given the induction (revision ${doc.currentRev}).`
  const what = doc.kind === 'sop' ? 'standard operating procedure' : 'risk assessment'
  return `I have read and understood this ${what} (revision ${doc.currentRev}) and I am happy to work to it.`
}

/** The signature is the name typed; it must match the name the person joined with (case and spaces ignored). */
export const nameMatches = (typed: string, joinedAs: string) =>
  typed.trim().replace(/\s+/g, ' ').toLowerCase() === joinedAs.trim().replace(/\s+/g, ' ').toLowerCase() && typed.trim() !== ''
