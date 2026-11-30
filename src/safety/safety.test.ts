import { describe, expect, it } from 'vitest'
import { canSee, mustDoInductionFirst, nameMatches, outstanding, statement, statusOf, type Ack, type SafetyDoc } from './safety'

const all = ['skipper', 'engineer', 'crew'] as const
const docs: SafetyDoc[] = [
  { id: 'sop-fast', kind: 'sop', title: 'SOP: Coming fast', currentRev: 2, requiredRoles: [...all] },
  { id: 'ra', kind: 'risk_assessment', title: 'Risk assessment pack', currentRev: 1, requiredRoles: [...all] },
  { id: 'ind', kind: 'induction', title: 'Vessel induction', currentRev: 1, requiredRoles: [...all] },
  { id: 'draft', kind: 'sop', title: 'Draft SOP', currentRev: 0, requiredRoles: [...all] },
  { id: 'eng', kind: 'sop', title: 'Engine room entry', currentRev: 1, requiredRoles: ['engineer', 'skipper'] },
]
const ack = (documentId: string, rev: number, userId = 'deck1'): Ack => ({ documentId, rev, userId, signedAt: 0 })

describe('access by role', () => {
  it('deck crew see only safety; engineers add maintenance; skippers see everything', () => {
    expect(canSee('crew', 'safety')).toBe(true)
    expect(canSee('crew', 'trips')).toBe(false)
    expect(canSee('crew', 'maintenance')).toBe(false)
    expect(canSee('engineer', 'maintenance')).toBe(true)
    expect(canSee('engineer', 'wheelhouse')).toBe(false)
    expect(canSee('skipper', 'trips')).toBe(true)
  })
})

describe('sign-off status', () => {
  it('a new revision needs signing again but keeps the old signature', () => {
    expect(statusOf(docs[0], 'deck1', [ack('sop-fast', 1)])).toEqual({ status: 'new_revision', lastSignedRev: 1 })
    expect(statusOf(docs[0], 'deck1', [ack('sop-fast', 1), ack('sop-fast', 2)]).status).toBe('signed')
    expect(statusOf(docs[0], 'deck1', []).status).toBe('not_signed')
  })

  it('lists what is outstanding, induction first, skipping drafts and other roles', () => {
    expect(outstanding(docs, 'deck1', 'crew', [ack('ra', 1)]).map(d => d.id)).toEqual(['ind', 'sop-fast'])
    expect(outstanding(docs, 'eng1', 'engineer', []).map(d => d.id)).toEqual(['ind', 'ra', 'sop-fast', 'eng'])
  })

  it('other people signing does not count for you', () => {
    expect(outstanding(docs, 'deck1', 'crew', [ack('ind', 1, 'deck2')]).map(d => d.id)).toContain('ind')
  })

  it('locks crew to the induction until it is done, never the skipper', () => {
    expect(mustDoInductionFirst(docs, 'deck1', 'crew', [])).toBe(true)
    expect(mustDoInductionFirst(docs, 'deck1', 'crew', [ack('ind', 1)])).toBe(false)
    expect(mustDoInductionFirst(docs, 'sk', 'skipper', [])).toBe(false)
  })

  it('records the exact words ticked, with the revision', () => {
    expect(statement(docs[0])).toBe('I have read and understood this standard operating procedure (revision 2) and I am happy to work to it.')
    expect(statement(docs[2])).toMatch(/shown round the vessel/)
  })
})

describe('typed-name signature', () => {
  it('accepts the joined name regardless of case and spacing, rejects anything else', () => {
    expect(nameMatches(' jamie  ross ', 'Jamie Ross')).toBe(true)
    expect(nameMatches('J Ross', 'Jamie Ross')).toBe(false)
    expect(nameMatches('', '')).toBe(false)
  })
})
