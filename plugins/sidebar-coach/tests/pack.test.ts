import { expect, test } from 'claude-code/testing'

import { DEFAULT_PACK } from '../packs/default'
import { mergePacks, parsePack } from '../hooks/pack'
import { keywordVerdict } from '../hooks/decide'
import { layer } from './kit'
import { ADVANCED_PACK } from '../packs/advanced'
import { TEMPLATE_PACK } from './template.gen'

const head = (id = 'p') => `---\npack: ${id}\n---\n`
const ruleText = (id: string, name: string, hint: string, extra = '') => `## rule: ${id}\n- name: ${name}\n${extra}\n### criteria\nSome criteria for ${id}.\n\n### hint\n${hint}\n`

test('the default pack parses cleanly into eight rules', () => {
  const r = parsePack(DEFAULT_PACK, 'default')
  expect(r.diagnostics).toEqual([])
  expect(r.pack?.rules.map(x => x.id)).toEqual(['context', 'check', 'harness', 'sample', 'batch', 'restart', 'undo', 'plain'])
  expect(r.pack?.metrics.length).toBe(9)
  expect(r.pack?.about).toContain('beginner')
})

test('no front matter is fatal and never throws', () => {
  const r = parsePack('## rule: x\n- name: X\n')
  expect(r.pack).toBeNull()
  expect(r.diagnostics[0]?.level).toBe('fatal')
  expect(parsePack('').pack).toBeNull()
  expect(parsePack(`${head('Bad Id')}## about\nhi\n`).diagnostics[0]?.level).toBe('fatal')
})

test('a rule missing its hint is dropped alone', () => {
  const r = parsePack(`${head()}## rule: a\n- name: A\n### criteria\nc\n\n${ruleText('b', 'B', 'hint b')}`)
  expect(r.pack?.rules.map(x => x.id)).toEqual(['b'])
  expect(r.diagnostics.map(d => d.level)).toEqual(['error'])
})

test('a rule naming an unknown signal is dropped; a signal at the wrong stage too', () => {
  const r = parsePack(`${head()}${ruleText('a', 'A', 'h', '- requires: ai_is_tired')}${ruleText('b', 'B', 'h', '- requires: claim_unverified')}${ruleText('c', 'C', 'h')}`)
  expect(r.pack?.rules.map(x => x.id)).toEqual(['c'])
  expect(r.diagnostics.filter(d => d.level === 'error').length).toBe(2)
})

test('a broken pattern is a warning and its line is gone', () => {
  const r = parsePack(`${head()}${ruleText('a', 'A', 'h')}\n### keywords\n- flag: (unclosed\n- skip: ok\n`)
  expect(r.pack?.rules[0]?.keywords?.flag).toEqual([])
  expect(r.pack?.rules[0]?.keywords?.skip.length).toBe(1)
  expect(r.diagnostics.map(d => d.level)).toEqual(['warn'])
})

test('{hint} expands into variant hints; unknown blocks warn', () => {
  const r = parsePack(`${head()}${ruleText('a', 'A', '基本提示')}\n### variants\n- x: when x\n\n### hint: x\n{hint}（多一句）\n\n### colour\nred\n`)
  expect(r.pack?.rules[0]?.hints.x).toBe('基本提示（多一句）')
  expect(r.diagnostics.map(d => d.msg)).toEqual(['unknown block "### colour"'])
})

test('a metric with an unknown event is dropped', () => {
  const r = parsePack(`${head()}## metric: m\n- label: M\n- formula: hint / nonsense\n\n## metric: ok\n- label: OK\n- formula: fixed / hint\n`)
  expect(r.pack?.metrics.map(m => m.id)).toEqual(['ok'])
  expect(r.diagnostics[0]?.msg).toContain('unknown event')
})

test('merge: a same-id rule replaces the whole rule, keywords and all', () => {
  const eff = mergePacks([layer(DEFAULT_PACK), layer(`${head('mine')}${ruleText('check', '照你的閘門', '新的提示')}`, 'folder')])
  const check = eff.rules.find(r => r.id === 'check')
  expect(check?.name).toBe('照你的閘門')
  expect(check?.keywords).toBeNull()
  expect(check?.triggers).toEqual([])
  expect(check?.from).toBe('mine')
  expect(eff.rules.map(r => r.id).indexOf('check')).toBe(1)
  expect(eff.stamp).toBe('default@1+mine@1')
})

test('merge: disable removes rules and metrics from lower layers', () => {
  const eff = mergePacks([layer(DEFAULT_PACK), layer(`---\npack: mine\ndisable: [check, metric:amplification]\n---\n`, 'folder')])
  expect(eff.rules.some(r => r.id === 'check')).toBe(false)
  expect(eff.metrics.some(m => m.id === 'amplification')).toBe(false)
  expect(eff.rules.length).toBe(7)
})

test('merge: a broken rule on top leaves the lower one in force', () => {
  const eff = mergePacks([layer(DEFAULT_PACK), layer(`${head('mine')}## rule: check\n- name: 壞的\n`, 'folder')])
  expect(eff.rules.find(r => r.id === 'check')?.from).toBe('default')
  expect(eff.layers[1]?.diagnostics[0]?.level).toBe('error')
})

test('merge: a fatal default pack gives zero rules and does not throw', () => {
  const eff = mergePacks([layer('not a pack')])
  expect(eff.rules).toEqual([])
  expect(eff.stamp).toBe('')
})

test('the coach.md template parses and shows disable, an override and a new rule', () => {
  const r = parsePack(TEMPLATE_PACK, 'template')
  expect(r.diagnostics).toEqual([])
  const eff = mergePacks([layer(DEFAULT_PACK), layer(TEMPLATE_PACK, 'folder')])
  expect(eff.rules.some(x => x.id === 'batch')).toBe(false)
  expect(eff.rules.find(x => x.id === 'check')?.from).toBe('my-coach')
  expect(eff.rules.find(x => x.id === 'source')?.from).toBe('my-coach')
  expect(eff.rules.length).toBe(8)
})

const advanced = () => mergePacks([layer(DEFAULT_PACK), layer(ADVANCED_PACK, 'installed')])

test('the advanced pack parses cleanly: two overrides, seven new rules, every default rule kept', () => {
  const r = parsePack(ADVANCED_PACK, 'advanced')
  expect(r.diagnostics).toEqual([])
  expect(r.pack?.rules.map(x => x.id)).toEqual(['context', 'options', 'check', 'bundle', 'autorun', 'rulebook', 'prune', 'status', 'tryout'])
  const eff = advanced()
  expect(eff.rules.map(x => x.id).sort()).toEqual(['autorun', 'batch', 'bundle', 'check', 'context', 'harness', 'options', 'plain', 'prune', 'restart', 'rulebook', 'sample', 'status', 'tryout', 'undo'])
  expect(eff.rules.find(x => x.id === 'check')?.from).toBe('advanced')
  for (const x of r.pack?.rules ?? []) if (!x.cheer || !x.well || !x.fixed || !x.examples) throw new Error(`${x.id} is missing a block`)
})

test('the advanced pack also works on keywords alone', () => {
  const base = { ai_changed: false, quick_reply: false, ai_irreversible: false, harness_written: false }
  const flags = (text: string, facts = {}) => keywordVerdict(advanced(), text, { ...base, ...facts }, []).flags
  expect(flags('這頁看起來怪怪的，再改一下', { ai_changed: true })).toEqual(['options'])
  expect(flags('這頁看起來怪怪的，做三個版本給我挑', { ai_changed: true })).toEqual([])
  expect(flags('整理完客戶名單就直接寄出去，全部你決定，不用問我', { ai_changed: true })).toEqual(['bundle'])
  expect(flags('整理名單、寫好信都你決定，不用問我，寄出前先給我看', { ai_changed: true })).toEqual([])
  expect(flags('筆記怎麼分類全部你決定，不用問我', { ai_changed: true })).toEqual([])
  expect(flags('以後每天早上自動幫我回客戶的信', { ai_changed: true })).toEqual(['autorun'])
  expect(flags('規則都寫了它還是不聽，再加一條寫嚴一點', { ai_changed: true })).toEqual(['prune'])
  expect(flags('題目都檢查過了吧，那就發給全班', { ai_changed: true })).toEqual(['tryout'])
  expect(flags('這份問卷我自己填過了，發給全班', { ai_changed: true })).toEqual([])
  expect(flags('以後報告都用表格，寫進 CLAUDE.md', { ai_changed: true })).toEqual([])
  expect(flags('我好像有設過備份，忘了，你就再設一個', { ai_changed: true })).toEqual(['status'])
  expect(flags('好，下一件', { ai_changed: true, quick_reply: true, ai_irreversible: true })).toEqual(['check'])
  expect(flags('好，下一件', { ai_changed: true, quick_reply: true })).toEqual([])
  expect(flags('好，再來幫我看下一封信', { ai_changed: true, harness_written: true, quick_reply: true })).toEqual(['rulebook'])
  expect(flags('好，再來幫我看下一封信', { ai_changed: true, harness_written: true })).toEqual([])
  expect(flags('先設成每天早上跑，我看三天的結果再決定要不要留', { ai_changed: true })).toEqual([])
})
