import { describe, expect, it } from 'vitest'
import { categoryOf, checkCert, dueSoon, replacedBy, type VesselCert } from './certs'

const NOW = Date.parse('2026-11-30T12:00:00Z')
const certs: VesselCert[] = [
  { id: '1', name: 'Liferaft service', category: 'LSA', issued_on: '2025-12-01', expires_on: '2026-12-21' },
  { id: '2', name: 'EPIRB battery', category: 'LSA', issued_on: null, expires_on: '2028-01-14' },
  { id: '3', name: 'Medicine chest inspection', category: 'Medical', issued_on: null, expires_on: '2026-11-20' },
]

describe('vessel certificates', () => {
  it('knows the usual categories', () => {
    expect(categoryOf('liferaft service')).toBe('LSA')
    expect(categoryOf('Stability booklet')).toBe('Other')
  })
  it('finds the old one a new certificate replaces', () => {
    expect(replacedBy(certs, ' LIFERAFT SERVICE').map(c => c.id)).toEqual(['1'])
    expect(replacedBy(certs, 'Fishing licence')).toEqual([])
  })
  it('checks dates before saving', () => {
    expect(checkCert({ name: '', issued_on: null, expires_on: '2027-01-01' })).toMatch(/name/)
    expect(checkCert({ name: 'HRU', issued_on: null, expires_on: null })).toMatch(/expiry/)
    expect(checkCert({ name: 'HRU', issued_on: '2027-01-02', expires_on: '2027-01-01' })).toMatch(/before/)
    expect(checkCert({ name: 'HRU', issued_on: '2026-01-01', expires_on: '2027-01-01' })).toBeNull()
  })
  it('lists what is expired or due soon for the alerts', () => {
    expect(dueSoon(certs, 45, NOW).map(c => [c.id, c.days_left])).toEqual([['3', -10], ['1', 21]])
  })
})
