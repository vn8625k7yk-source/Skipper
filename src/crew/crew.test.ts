import { describe, expect, it } from 'vitest'
import { approvedForSea, checkDue, daysToExpiry, hireDays, hireValue, missingCerts, readinessSteps } from './crew'

const NOW = Date.parse('2026-11-30T12:00:00Z')
const D = 86_400_000

describe('certificates', () => {
  const certs = [
    { cert_type: 'Sea Survival', completed_on: '2024-03-01', expires_on: '2029-03-01' },
    { cert_type: 'fire fighting', completed_on: '2024-03-01', expires_on: null },
    { cert_type: 'First Aid', completed_on: '2021-01-01', expires_on: '2026-01-01' }, // expired
  ]

  it('lists required certificates missing or out of date', () => {
    expect(missingCerts(certs, undefined, NOW)).toEqual(['First Aid', 'Safety Awareness', 'Medical (ENG1)'])
  })

  it('counts days to expiry, and none for certificates that do not expire', () => {
    expect(daysToExpiry(certs[2], NOW)).toBeLessThan(0)
    expect(daysToExpiry(certs[1], NOW)).toBeNull()
    expect(daysToExpiry({ cert_type: 'x', completed_on: null, expires_on: '2026-12-30' }, NOW)).toBe(30)
  })
})

describe('approved for sea', () => {
  const ready = { details: true, missing_certs: [], induction: true, unsigned_documents: 0, confirmed: true }
  it('needs every step', () => {
    expect(approvedForSea(ready)).toBe(true)
    expect(approvedForSea({ ...ready, missing_certs: ['First Aid'] })).toBe(false)
    expect(approvedForSea({ ...ready, confirmed: false })).toBe(false)
    expect(readinessSteps({ ...ready, unsigned_documents: 2 }).find(s => !s.done)?.label).toMatch(/2 risk assessments/)
  })
})

describe('guard jobs', () => {
  it('charges each day on hire, a part day as a day', () => {
    expect(hireDays(NOW, NOW + 2 * 3600e3)).toBe(1)
    expect(hireDays(NOW, NOW + 3 * D + 1)).toBe(4)
    expect(hireValue(NOW, NOW + 3 * D, 2500)).toBe(7500)
  })
})

describe('engineer checks', () => {
  const trip = { id: 't1' }
  it('daily checks are due each day at sea', () => {
    expect(checkDue('daily', [], trip, null, NOW)).toBe(true)
    expect(checkDue('daily', [{ kind: 'daily', done_at: NOW - 3600e3, trip_id: 't1' }], trip, null, NOW)).toBe(false)
    expect(checkDue('daily', [{ kind: 'daily', done_at: NOW - D, trip_id: 't1' }], trip, null, NOW)).toBe(true)
    expect(checkDue('daily', [], null, null, NOW)).toBe(false)
  })
  it('trip checks once per trip, landing day once after each landing', () => {
    expect(checkDue('trip', [{ kind: 'trip', done_at: NOW, trip_id: 't0' }], trip, null, NOW)).toBe(true)
    expect(checkDue('landing', [], null, NOW - 5 * 3600e3, NOW)).toBe(true)
    expect(checkDue('landing', [{ kind: 'landing', done_at: NOW - 3600e3, trip_id: null }], null, NOW - 5 * 3600e3, NOW)).toBe(false)
  })
})
