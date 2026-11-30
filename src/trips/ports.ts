/** Ports offered for departure and landing: the built-in list plus any the vessel has added. */
export const DEFAULT_PORTS = ['Peterhead', 'Fraserburgh', 'Macduff', 'Buckie', 'Scrabster', 'Aberdeen']

/** Tidies a typed port name: trims, single spaces, capital first letters ("lerwick" → "Lerwick"). */
export function tidyPortName(raw: string) {
  return raw.trim().replace(/\s+/g, ' ').replace(/(^|[\s-])(\p{L})/gu, (_, sep, c) => sep + c.toUpperCase())
}

/** Built-in ports first, then added ones in the order added, with no duplicates (ignoring case). */
export function portList(added: string[], defaults = DEFAULT_PORTS) {
  const out: string[] = []
  for (const p of [...defaults, ...added]) if (!out.some(o => o.toLowerCase() === p.toLowerCase())) out.push(p)
  return out
}

/** The name as already listed if it is there (any case), otherwise null. */
export const findPort = (list: string[], name: string) => list.find(p => p.toLowerCase() === tidyPortName(name).toLowerCase()) ?? null
