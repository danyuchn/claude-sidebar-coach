import { expect, test } from 'claude-code/testing'

import { applyOp, emptySettings, mutedNow, parserAsk, readOp } from '../hooks/settings'
import { eff } from './kit'

const NOW = Date.parse('2026-12-15T12:00:00.000Z')
const DAY = 86_400_000
const rules = eff.rules.map(r => ({ id: r.id, name: r.name }))
const ids = rules.map(r => r.id)

test('mute: until a date, echoed with how to undo, then lapses', () => {
  const r = applyOp(emptySettings(), { op: 'mute', rules: ['check'], days: 7 }, rules, NOW)
  expect(r.changed).toBe(true)
  expect(r.echo).toContain('「先看再放行」先不提醒')
  expect(r.echo).toContain('要恢復')
  expect([...mutedNow(r.settings, ids, NOW)]).toEqual(['check'])
  expect([...mutedNow(r.settings, ids, NOW + 8 * DAY)]).toEqual([])
})

test('only: every other rule is muted', () => {
  const r = applyOp(emptySettings(), { op: 'only', rules: ['context'], days: 7 }, rules, NOW)
  const muted = mutedNow(r.settings, ids, NOW)
  expect(muted.has('context')).toBe(false)
  expect(muted.size).toBe(ids.length - 1)
})

test('unmute, pause and resume', () => {
  const m = applyOp(emptySettings(), { op: 'mute', rules: ['check', 'context'], days: 0 }, rules, NOW).settings
  expect(mutedNow(m, ids, NOW + 400 * DAY).size).toBe(2)
  const u = applyOp(m, { op: 'unmute', rules: ['check'], days: 0 }, rules, NOW).settings
  expect([...mutedNow(u, ids, NOW)]).toEqual(['context'])
  const p = applyOp(u, { op: 'pause', rules: [], days: 1 }, rules, NOW).settings
  expect(mutedNow(p, ids, NOW).size).toBe(ids.length)
  expect([...mutedNow(p, ids, NOW + 2 * DAY)]).toEqual(['context'])
  const back = applyOp(p, { op: 'resume', rules: [], days: 0 }, rules, NOW).settings
  expect(mutedNow(back, ids, NOW).size).toBe(0)
})

test('nothing named, or none: no change, with examples', () => {
  const s = emptySettings()
  for (const op of [{ op: 'mute', rules: [], days: 7 }, { op: 'only', rules: ['bogus'], days: 7 }, { op: 'none', rules: [], days: 0 }] as const) {
    const r = applyOp(s, { ...op, rules: [...op.rules] }, rules, NOW)
    expect(r.changed).toBe(false)
    expect(r.settings).toBe(s)
    expect(r.echo).toContain('可以這樣說')
  }
})

test('the model answer is checked: unknown ops and rule ids are dropped', () => {
  expect(readOp('{"op":"mute","rules":["check","bogus"],"days":7}', ids)).toEqual({ op: 'mute', rules: ['check'], days: 7 })
  expect(readOp('{"op":"rewrite","rules":[],"days":0}', ids)).toBeNull()
  expect(readOp('nope', ids)).toBeNull()
  const ask = parserAsk(eff)
  expect(ask.system).toContain('check — 先看再放行')
})

test('turning every hint back on leaves the topics choice as it was', () => {
  const r = applyOp({ muted: { check: 0 }, paused: 0, topics: true }, { op: 'resume', rules: [], days: 0 }, rules, NOW)
  expect(r.settings).toEqual({ muted: {}, paused: null, topics: true })
  expect(emptySettings().topics).toBeUndefined()
})
