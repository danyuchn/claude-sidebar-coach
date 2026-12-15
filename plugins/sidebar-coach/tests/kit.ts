// Shared test setup: the default pack, loaded the way the engine loads it.
import { DEFAULT_PACK } from '../packs/default'
import { freshState } from '../hooks/decide'
import type { CoachState } from '../hooks/decide'
import { quietVerdict } from '../hooks/guide'
import type { Verdict } from '../hooks/guide'
import { mergePacks, parsePack } from '../hooks/pack'
import type { Effective, Layer, Rule } from '../hooks/pack'

export const layer = (text: string, origin: Layer['origin'] = 'default', label = origin): Layer => ({ origin, label, ...parsePack(text, label) })
export const loadDefault = (): Effective => mergePacks([layer(DEFAULT_PACK)])
export const eff = loadDefault()
export const rule = (id: string, e: Effective = eff): Rule => {
  const r = e.rules.find(x => x.id === id)
  if (!r) throw new Error(`no rule ${id}`)
  return r
}
export const fresh = (): CoachState => freshState()
export const verdict = (v: Partial<Verdict>): Verdict => ({ ...quietVerdict(), ...v })
export const none = new Set<string>()
