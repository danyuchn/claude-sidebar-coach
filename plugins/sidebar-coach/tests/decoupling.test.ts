import { expect, test } from 'claude-code/testing'

import * as decide from '../hooks/decide'
import * as events from '../hooks/events'
import * as guide from '../hooks/guide'
import * as pack from '../hooks/pack'
import * as register from '../hooks/register'
import * as settings from '../hooks/settings'
import * as signals from '../hooks/signals'
import { buildGuide } from '../hooks/guide'
import { mergePacks } from '../hooks/pack'
import { decidePrompt } from '../hooks/decide'
import { summarize, emptyUsage } from '../hooks/events'
import { ENGINE_SOURCES } from './engine-sources.gen'
import { eff, fresh, layer, none, verdict } from './kit'
import { DEFAULT_PACK } from '../packs/default'

// Every word a learner sees, from the default pack.
const packWords = () => eff.rules.flatMap(r => [r.name, r.cheer, ...Object.values(r.hints)]).filter(w => w.length > 0)

// The live code: every export, functions by their source text.
const liveText = () =>
  [decide, events, guide, pack, register, settings, signals]
    .flatMap(m => Object.values(m as Record<string, unknown>))
    .map(v => (typeof v === 'function' ? String(v) : typeof v === 'string' ? v : JSON.stringify(v) ?? ''))
    .join('\n')

test('the engine holds no rule text: names, hints and cheers live only in packs', () => {
  expect(Object.keys(ENGINE_SOURCES).sort()).toEqual(['decide.ts', 'events.ts', 'guide.ts', 'pack.ts', 'register.tsx', 'settings.ts', 'signals.ts'])
  const words = packWords()
  expect(words.length).toBeGreaterThan(20)
  for (const [file, src] of Object.entries(ENGINE_SOURCES)) {
    for (const w of words) if (src.includes(w)) throw new Error(`${file} holds pack text: ${w}`)
  }
  const live = liveText()
  for (const w of words) if (live.includes(w)) throw new Error(`live engine code holds pack text: ${w}`)
})

test('the embedded engine sources name every export (run node scripts/embed.mjs after editing hooks/)', () => {
  // A function's text at run time is transpiled, so freshness is checked by name; scripts/embed.mjs --check is exact.
  const all = Object.values(ENGINE_SOURCES).join('\n')
  for (const m of [decide, events, guide, pack, register, settings, signals]) {
    for (const name of Object.keys(m as Record<string, unknown>)) {
      if (!new RegExp(`(function|const|class|let)\\s+${name}\\b`).test(all)) throw new Error(`engine-sources.gen.ts is stale (${name})`)
    }
  }
  expect(DEFAULT_PACK.startsWith('---\npack: default')).toBe(true)
})

test('a new pack changes judging and the summary without touching code', () => {
  const ids = eff.rules.map(r => r.id).join(', ')
  const mine = `---
pack: demo
version: 3
disable: [${ids}]
---

## rule: focus
- name: 一次只做一件事

### criteria
LATEST asks the AI for several unrelated pieces of work in one message.

### hint
一次交代一件事，AI 比較不會漏。

### cheer
一次一件，清楚多了。
`
  const swapped = mergePacks([layer(DEFAULT_PACK), layer(mine, 'folder')])
  expect(swapped.rules.map(r => r.id)).toEqual(['focus'])
  expect(swapped.stamp).toBe('default@1+demo@3')

  const j = buildGuide(swapped)
  expect(j.flagIds).toEqual(['focus'])
  expect(j.system).toContain('## Rule: focus')
  expect(j.system).not.toContain('## Rule: check')

  const d = decidePrompt(swapped, none, fresh(), verdict({ flags: ['focus', 'check'] }), {})
  expect(d.band?.text).toBe('一次交代一件事，AI 比較不會漏。')
  expect(d.log).toEqual([{ rule: 'focus', ev: 'hint', via: 'haiku' }])

  const text = summarize([{ ev: 'hint', rule: 'focus', via: 'haiku', v: 1, s: '', t: '2026-12-15T01:00:00.000Z' }], emptyUsage(), swapped, [], Date.parse('2026-12-15T12:00:00.000Z'))
  expect(text).toContain('一次只做一件事：提示 1')
  expect(text).toContain('demo@3')
})
