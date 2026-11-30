import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { OutboxItem, SkipperDB } from '../db/local'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabase: SupabaseClient | null = url && key ? createClient(url, key) : null

const iso = (ms: unknown) => (typeof ms === 'number' ? new Date(ms).toISOString() : ms ?? null)

/** Local row → Supabase row (timestamps as ISO, positions split into lat/lon columns). */
export function toRemote(item: OutboxItem): Record<string, unknown> {
  const r = item.row as Record<string, any>
  if (item.table === 'trips') return { ...r, started_at: iso(r.started_at), ended_at: iso(r.ended_at) }
  if (item.table === 'tows') {
    const { shoot_position, haul_position, ...rest } = r
    return {
      ...rest, shoot_at: iso(r.shoot_at), haul_at: iso(r.haul_at),
      shoot_lat: shoot_position[0], shoot_lon: shoot_position[1],
      haul_lat: haul_position?.[0] ?? null, haul_lon: haul_position?.[1] ?? null,
    }
  }
  if (item.table === 'trip_activity') return { ...r, started_at: iso(r.started_at), ended_at: iso(r.ended_at) }
  if (item.table === 'vessel_ports') return { ...r, added_at: iso(r.added_at) }
  const { id: _localId, ...rest } = r
  return { ...rest, at: iso(r.at) }
}

const conflictKey = { trips: 'id', tows: 'id', trip_activity: 'id', positions: 'vessel_id,at', vessel_ports: 'id' } as const

/**
 * Uploads queued writes, oldest first, in table order (ports, trips, tows, steaming/fishing, positions)
 * so foreign keys are satisfied. Stops at the first failure and retries next time.
 */
export async function pushOutbox(db: SkipperDB, client = supabase, batch = 200): Promise<{ sent: number; left: number; error?: string }> {
  if (!client) return { sent: 0, left: await db.outbox.count(), error: 'Cloud sync is not set up yet.' }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { sent: 0, left: await db.outbox.count() }
  let sent = 0
  for (const table of ['vessel_ports', 'trips', 'tows', 'trip_activity', 'positions'] as const) {
    for (;;) {
      const items = (await db.outbox.orderBy('queued_at').toArray()).filter(i => i.table === table).slice(0, batch)
      if (!items.length) break
      // later writes to the same row win
      const rows = new Map<string, Record<string, unknown>>()
      for (const it of items) { const row = toRemote(it); rows.set(table === 'positions' ? `${row.vessel_id}|${row.at}` : String(row.id), row) }
      const { error } = await client.from(table).upsert([...rows.values()], { onConflict: conflictKey[table] })
      if (error) {
        await db.outbox.bulkPut(items.map(i => ({ ...i, attempts: i.attempts + 1 })))
        return { sent, left: await db.outbox.count(), error: error.message }
      }
      await db.outbox.bulkDelete(items.map(i => i.id!))
      sent += items.length
    }
  }
  return { sent, left: await db.outbox.count() }
}
