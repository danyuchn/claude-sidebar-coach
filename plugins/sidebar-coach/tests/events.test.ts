import { expect, test } from 'claude-code/testing'

import { emptyUsage, evalMetric, parseFormula, report, summarize, upgrade } from '../hooks/events'
import type { StoredEvent } from '../hooks/events'
import type { Metric } from '../hooks/pack'
import { mergePacks } from '../hooks/pack'
import { eff } from './kit'

const NOW = Date.parse('2026-12-15T12:00:00.000Z')
const DAY = 86_400_000
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString()
const ev = (e: Partial<StoredEvent> & { ev: string }, daysAgo = 0): StoredEvent => ({ v: 1, s: '', t: at(daysAgo), ...e })

test('summary counts each outcome and never holds prompt text', () => {
  const t = '2026-12-02T10:00:00.000Z'
  const text = summarize(
    [
      { rule: 'context', ev: 'hint', via: 'haiku', t, v: 1, s: '' },
      { rule: 'context', ev: 'fixed', via: 'haiku', t, v: 1, s: '' },
      { rule: 'check', ev: 'self', via: 'haiku', t, v: 1, s: '' },
    ],
    { calls: 2, stage2: 1, input: 1200, cacheRead: 4000, cacheWrite: 0, output: 30, fallbacks: 0, ms: 3000 },
    eff,
    [],
    NOW,
  )
  expect(text).toContain('交代脈絡：提示 1、提示後改正 1')
  expect(text).toContain('先看再放行：提示 0、提示後改正 0、提示後沒改 0、不再提醒後自己做到 1')
  expect(text).not.toContain('haiku')
})

test('haiku usage goes to the teacher report, not the learner summary', () => {
  const usage = { calls: 3, stage2: 3, input: 600, cacheRead: 9000, cacheWrite: 0, output: 120, fallbacks: 0, ms: 4500 }
  const text = summarize([], usage, eff, [], NOW)
  expect(text).toContain('還沒有提示或改正')
  expect(text).not.toContain('haiku')
  const md = report([], usage, eff, NOW, { from: NOW - 27 * DAY, to: NOW, diagnostics: [] })
  expect(md).toContain('haiku 判斷 3 次')
  expect(md).toContain('耗時 1.5 秒')
  expect(summarize([], emptyUsage(), eff, [], NOW)).toBe('側欄教練：還沒有紀錄。')
})

test('v1 events upgrade to the current vocabulary', () => {
  expect(upgrade({ rule: 'harness', ev: 'good', via: 'rule', t: at(0) })).toEqual({ rule: 'harness', ev: 'good', via: 'signal', t: at(0), v: 2, s: '' })
  expect(upgrade({ rule: 'check', ev: 'silent', via: 'haiku', t: at(0) })?.why).toBe('faded')
  expect(upgrade({ ev: 'nonsense', t: at(0) })).toBeNull()
  expect(upgrade('junk')).toBeNull()
})

const metric = (formula: string, extra: Partial<Metric> = {}): Metric => {
  const f = parseFormula(formula)
  if (!f.expr) throw new Error(f.error)
  return { id: 'm', label: 'M', per: 'all', formula: f.expr, source: formula, format: 'ratio', minN: 1, note: '', from: 't', ...extra }
}

test('formulas: precedence, brackets, fields, filters, division by zero', () => {
  const events = [ev({ ev: 'turn', tools: 4, changed: true }), ev({ ev: 'turn', tools: 2, changed: false }), ev({ ev: 'prompt', corr: true }), ev({ ev: 'silent', rule: 'a', why: 'muted' })]
  expect(evalMetric(metric('1 + 2 * 3'), events).value).toBe(7)
  expect(evalMetric(metric('(1 + 2) * 3'), events).value).toBe(9)
  expect(evalMetric(metric('turn.tools / prompt'), events)).toEqual({ value: 6, denom: 1 })
  expect(evalMetric(metric('turn.changed / turn'), events).value).toBe(0.5)
  expect(evalMetric(metric('silent[why=muted]'), events).value).toBe(1)
  expect(evalMetric(metric('silent[why=faded]'), events).value).toBe(0)
  expect(evalMetric(metric('hint / fixed'), events).value).toBeNull()
  expect(parseFormula('hint / nonsense').error).toContain('unknown event')
  expect(parseFormula('turn.colour').error).toContain('no field')
  expect(parseFormula('(hint').error).toBeDefined()
})

test('per-rule metrics count only that rule; min_n holds back thin samples', () => {
  const doRate = eff.metrics.find(m => m.id === 'do_rate')
  if (!doRate) throw new Error('no do_rate')
  const events = [ev({ ev: 'good', rule: 'context' }), ev({ ev: 'ignored', rule: 'context' }), ev({ ev: 'ignored', rule: 'check' })]
  expect(evalMetric(doRate, events, 'context')).toEqual({ value: 0.5, denom: 2 })
  expect(evalMetric(doRate, events, 'check').value).toBe(0)
  const text = summarize(events, emptyUsage(), eff, [], NOW)
  expect(text).toContain('交代脈絡：還沒遇到幾次')
})

test('trend compares the last seven days with the seven before', () => {
  const events: StoredEvent[] = []
  for (let i = 0; i < 6; i++) events.push(ev({ ev: 'ignored', rule: 'context' }, 10))
  for (let i = 0; i < 6; i++) events.push(ev({ ev: 'good', rule: 'context' }, 2))
  const text = summarize(events, emptyUsage(), eff, [], NOW)
  expect(text).toContain('交代脈絡：做到率 50%（上週 0% ↑好）')
})

test('the teacher report answers the four questions and holds no paths', () => {
  const events: StoredEvent[] = [
    ev({ ev: 'session', packs: 'default@1', s: 'abc123' }, 3),
    ev({ ev: 'session', packs: 'default@1', s: 'abc123' }, 3), // a hot reload, same session
    ev({ ev: 'tip', rule: 'plain' }, 3),
    ev({ ev: 'prompt', len: 12, gap: 3, via: 'haiku', corr: false, cls: null }, 3),
    ev({ ev: 'turn', tools: 3, changed: true, verified: false, err: 0, abort: false }, 3),
    ev({ ev: 'hint', rule: 'check', via: 'haiku' }, 3),
    ev({ ev: 'ignored', rule: 'check', via: 'haiku' }, 3),
    ev({ ev: 'setting', op: 'mute', rules: 'check', days: 7 }, 2),
  ]
  for (let i = 0; i < 6; i++) events.push(ev({ ev: 'good', rule: 'context', via: 'haiku' }, 1))
  const md = report(events, emptyUsage(), eff, NOW, { from: NOW - 27 * DAY, to: NOW, diagnostics: [] })
  for (const section of ['## 一眼結論', '## 每天用量', '## 每條規則', '## 協作習慣', '## 學員自己調過的設定', '## 數據可信度', '## 原始計數']) expect(md).toContain(section)
  expect(md).toContain('28 天裡用了 1 天、1 個 session、1 輪')
  expect(md).toContain('最穩：交代脈絡（做到率 100%')
  expect(md).toContain('靜音 「先看再放行」 7 天')
  expect(md).toContain('"hint|check":1')
  expect(md).toContain('| 看不懂就叫它白話 | default | 一次性小提示，出現 1 次 |')
  expect(md).toContain('（越低越好）')
  expect(summarize(events, emptyUsage(), eff, [], NOW)).toContain('看不懂就叫它白話：一次性小提示，出現過 1 次')
  expect(md).not.toMatch(/\/Users\/|[A-Za-z]:\\/)
})

const range = { from: NOW - 27 * DAY, to: NOW, diagnostics: [] }
const lastJson = (md: string): Record<string, unknown> => {
  const blocks = [...md.matchAll(/```json\n([\s\S]*?)\n```/g)]
  return JSON.parse(blocks[blocks.length - 1]?.[1] ?? '') as Record<string, unknown>
}

test('version 1 events are read as version 2 with nothing lost', () => {
  const old = { v: 1, s: 'a', t: at(0), ev: 'hint', rule: 'context', via: 'haiku' }
  expect(upgrade(old)).toEqual({ ...old, v: 2 })
})

test('topics stay out of the report unless the learner turned them on', () => {
  const events = [
    ev({ ev: 'hint', rule: 'context', via: 'haiku', topic: '整理會議紀錄' }, 1),
    ev({ ev: 'fixed', rule: 'context', via: 'haiku' }, 1),
    ev({ ev: 'silent', rule: 'check', via: 'haiku', why: 'faded' }, 0),
    ev({ ev: 'silent', rule: 'check', via: 'haiku', why: 'crowded', topic: '不該出現' }, 0),
  ]
  const off = report(events, emptyUsage(), eff, NOW, range)
  expect(off).not.toContain('卡點紀錄')
  expect(off).not.toContain('整理會議紀錄')
  expect(off).toContain('本報告只含次數與比例')

  const on = report(events, emptyUsage(), eff, NOW, { ...range, topics: true })
  expect(on).toContain('## 卡點紀錄')
  expect(on).toMatch(/\| 12\/14 \d\d:\d\d \| 交代脈絡 \| 提示後改了 \| 整理會議紀錄 \|/)
  expect(on).toMatch(/\| 先看再放行 \| 不再提醒，沒做到 \| — \|/)
  expect(on).not.toContain('不該出現')
  // The class roll-up block never carries a topic, on or off.
  expect(JSON.stringify(lastJson(on))).not.toContain('整理會議紀錄')
})

test('the closing JSON has the same shape with no events, with events and with another pack', () => {
  const empty = lastJson(report([], emptyUsage(), eff, NOW, range))
  const used = lastJson(report([ev({ ev: 'turn', tools: 2, changed: true, verified: true }), ev({ ev: 'prompt', via: 'haiku' }), ev({ ev: 'good', rule: 'context' })], emptyUsage(), eff, NOW, range))
  const bare = lastJson(report([], emptyUsage(), mergePacks([]), NOW, range))
  expect(Object.keys(used)).toEqual(Object.keys(empty))
  expect(Object.keys(bare)).toEqual(Object.keys(empty))
  expect(empty.schema).toBe(1)
  const rules = used.rules as Record<string, unknown>[]
  expect(rules.length).toBe(eff.rules.length) // rules never met are listed with zeros
  expect(rules[0]).toEqual({ id: 'context', name: '交代脈絡', pack: 'default', kind: 'habit', good: 1, self: 0, hint: 0, fixed: 0, ignored: 0, silent: 0, tip: 0 })
  expect(used.use).toEqual({ days: 1, sessions: 0, turns: 1, prompts: 1, last: '2026-12-15' })
  expect((used.metrics as { id: string; value: number }[]).find(m => m.id === 'verify_rate')).toEqual({ id: 'verify_rate', label: 'AI 改完有驗證', value: 1, n: 1, enough: false })
})

test('a pack cannot count by topic, and a tip from a pack no longer in use stays a tip', () => {
  expect(parseFormula('hint[topic=客戶]').error).toContain('no field')
  expect(parseFormula('hint.topic').error).toContain('no field')
  const j = lastJson(report([ev({ ev: 'tip', rule: 'gone' })], emptyUsage(), eff, NOW, range))
  expect((j.rules as { id: string; kind: string }[]).find(r => r.id === 'gone')?.kind).toBe('tip')
})
