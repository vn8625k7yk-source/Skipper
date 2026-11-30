/**
 * Crew readiness, guard-job hire and engineer check rules for the screens.
 * The same rules are enforced in the database (migration 0004: sea_readiness,
 * trip_crew_check), so the screens and the server always agree.
 */

export const DEFAULT_REQUIRED_CERTS = ['Sea Survival', 'Fire Fighting', 'First Aid', 'Safety Awareness', 'Medical (ENG1)']

export interface Certificate {
  cert_type: string
  completed_on: string | null // YYYY-MM-DD
  expires_on: string | null   // null = does not expire
}

const today = (at: number) => new Date(at).toISOString().slice(0, 10)

export const certInDate = (c: Certificate, at = Date.now()) => !c.expires_on || c.expires_on >= today(at)

/** Required certificates the person does not hold in date (names compared ignoring case). */
export function missingCerts(certs: Certificate[], required = DEFAULT_REQUIRED_CERTS, at = Date.now()) {
  return required.filter(r => !certs.some(c => c.cert_type.trim().toLowerCase() === r.toLowerCase() && certInDate(c, at)))
}

/** Days until a certificate expires (negative once expired), or null if it doesn't expire. */
export function daysToExpiry(c: Certificate, at = Date.now()) {
  if (!c.expires_on) return null
  return Math.floor((Date.parse(c.expires_on) - Date.parse(today(at))) / 86_400_000)
}

export interface Readiness {
  details: boolean
  missing_certs: string[]
  induction: boolean
  unsigned_documents: number
  confirmed: boolean
}

export function readinessSteps(r: Readiness) {
  return [
    { done: r.details, label: 'Personal details and next of kin' },
    { done: r.missing_certs.length === 0, label: r.missing_certs.length ? `Certificates missing or out of date: ${r.missing_certs.join(', ')}` : 'Certificates in date' },
    { done: r.induction, label: 'Vessel induction' },
    { done: r.unsigned_documents === 0, label: r.unsigned_documents ? `${r.unsigned_documents} risk assessments or SOPs to sign` : 'Risk assessments and SOPs signed' },
    { done: r.confirmed, label: 'Skipper has confirmed who they are' },
  ]
}

export const approvedForSea = (r: Readiness) => readinessSteps(r).every(s => s.done)

/** Guard jobs are charged per day on hire; a part day counts as a day (to confirm with Stewart). */
export function hireDays(start: number, end: number | null, at = Date.now()) {
  return Math.max(1, Math.ceil(((end ?? at) - start) / 86_400_000))
}

export const hireValue = (start: number, end: number | null, dayRate: number, at = Date.now()) =>
  hireDays(start, end, at) * dayRate

/** Which engineer checks are due: daily at sea, once per trip, and once after each landing. */
export type CheckKind = 'daily' | 'trip' | 'landing'
export interface CheckRecord { kind: CheckKind; done_at: number; trip_id: string | null }

export function checkDue(kind: CheckKind, records: CheckRecord[], activeTrip: { id: string } | null, lastLandedAt: number | null, at = Date.now()) {
  const mine = records.filter(r => r.kind === kind)
  if (kind === 'daily') return !!activeTrip && !mine.some(r => today(r.done_at) === today(at))
  if (kind === 'trip') return !!activeTrip && !mine.some(r => r.trip_id === activeTrip.id)
  return !activeTrip && lastLandedAt != null && !mine.some(r => r.done_at > lastLandedAt)
}
