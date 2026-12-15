import { expect, test } from 'claude-code/testing'

import { decidePrompt, decideTurnEnd, keywordVerdict, replayStreaks, shouldJudge } from '../hooks/decide'
import type { CoachState } from '../hooks/decide'
import { emptyLedger, noteTool, turnFacts } from '../hooks/signals'
import { eff, fresh, none, rule, verdict } from './kit'

const changed = { ai_changed: true }

test('a hint shows, then a fix earns a cheer', () => {
  const first = decidePrompt(eff, none, fresh(), verdict({ flags: ['context'] }), {})
  expect(first.band?.text).toBe(rule('context').hints.default)
  expect(first.state.pending).toEqual(['context'])
  const second = decidePrompt(eff, none, first.state, verdict({ improved: ['context'] }), {})
  expect(second.band?.kind).toBe('cheer')
  expect(second.band?.text).toBe(rule('context').cheer)
  expect(second.log.map(e => e.ev)).toEqual(['fixed'])
})

test('a hint not acted on is logged as ignored, with no cheer', () => {
  const first = decidePrompt(eff, none, fresh(), verdict({ flags: ['check'] }), changed)
  const second = decidePrompt(eff, none, first.state, verdict({}), changed)
  expect(second.band).toBeNull()
  expect(second.log.map(e => e.ev)).toEqual(['ignored'])
})

test('after three hints the coach goes silent and only records', () => {
  let st = fresh()
  for (let i = 0; i < 3; i++) st = decidePrompt(eff, none, { ...st, pending: [] }, verdict({ flags: ['context'] }), {}).state
  const fourth = decidePrompt(eff, none, { ...st, pending: [] }, verdict({ flags: ['context'] }), {})
  expect(fourth.band).toBeNull()
  expect(fourth.log).toEqual([{ rule: 'context', ev: 'silent', via: 'haiku', why: 'faded' }])
  const self = decidePrompt(eff, none, { ...st, pending: [] }, verdict({ didWell: ['context'] }), {})
  expect(self.log).toEqual([{ rule: 'context', ev: 'self', via: 'haiku' }])
})

test('cheers stop after two per rule', () => {
  let st = fresh()
  const bands: (string | undefined)[] = []
  for (let i = 0; i < 3; i++) {
    st = decidePrompt(eff, none, st, verdict({ flags: ['check'] }), changed).state
    const d = decidePrompt(eff, none, st, verdict({ improved: ['check'] }), changed)
    bands.push(d.band?.kind)
    st = d.state
  }
  expect(bands).toEqual(['cheer', 'cheer', undefined])
})

test('a correction not written back gets the harness hint when the turn ends', () => {
  const asked = decidePrompt(eff, none, fresh(), verdict({ flags: ['harness'], variant: { harness: 'rule' } }), {})
  expect(asked.state.open).toEqual({ harness: 'rule' })
  expect(asked.band).toBeNull()
  const end = decideTurnEnd(eff, none, asked.state, turnFacts(emptyLedger(), '好的，已改成表格。', false))
  expect(end.band?.text).toContain(rule('harness').hints.default)
  expect(end.band?.text).toContain('規則')
  // The learner then asks to record it: cheer.
  const fix = decidePrompt(eff, none, end.state, verdict({ improved: ['harness'] }), {})
  expect(fix.band?.text).toBe(rule('harness').cheer)
})

test('a correction the AI writes back to the harness is good, no hint', () => {
  const asked = decidePrompt(eff, none, fresh(), verdict({ flags: ['harness'] }), {})
  const ledger = noteTool(emptyLedger(), { tool: 'Edit', file_path: '/p/.claude/rules/report.md' }, {}, new Set())
  const end = decideTurnEnd(eff, none, asked.state, turnFacts(ledger, '已寫進規則。', false))
  expect(end.band).toBeNull()
  expect(end.log).toEqual([{ rule: 'harness', ev: 'good', via: 'signal' }])
})

test('a correction that already asks to record is good at once', () => {
  const d = decidePrompt(eff, none, fresh(), verdict({ didWell: ['harness'] }), {})
  expect(d.state.open).toEqual({})
  expect(d.log).toEqual([{ rule: 'harness', ev: 'good', via: 'haiku' }])
})

test('an unsupported claim raises the check hint at turn end', () => {
  const wrote = noteTool(emptyLedger(), { tool: 'Write', file_path: 'a.md' }, {}, new Set())
  const d = decideTurnEnd(eff, none, fresh(), turnFacts(wrote, '完成，已驗證。', false))
  expect(d.band?.text).toBe(rule('check').hints.claim_unverified)
  expect(d.state.pending).toEqual(['check'])
})

test('keyword fallback: quick OK after AI work is a check flag; looking is did_well', () => {
  const facts = { ai_changed: true, quick_reply: true, seconds_since_ai_finished: 3 }
  expect(keywordVerdict(eff, '好', facts, []).flags).toEqual(['check'])
  expect(keywordVerdict(eff, '你改了哪裡？', facts, []).didWell).toEqual(['check'])
  expect(keywordVerdict(eff, '好', { ai_changed: true, quick_reply: false, seconds_since_ai_finished: 90 }, []).flags).toEqual([])
})

test('keyword fallback: short bare task is a context flag; a purpose is not', () => {
  expect(keywordVerdict(eff, '整理檔案', {}, []).flags).toEqual(['context'])
  expect(keywordVerdict(eff, '這個資料夾有什麼？', {}, []).flags).toEqual([])
  expect(keywordVerdict(eff, '整理檔案，因為下週要給主管看', {}, []).flags).toEqual([])
  expect(keywordVerdict(eff, '不對，我說過報告都要用表格', {}, []).flags).toContain('harness')
})

test('slash commands and shell escapes are not judged', () => {
  expect(shouldJudge('/coach')).toBe(false)
  expect(shouldJudge('!ls')).toBe(false)
  expect(shouldJudge('幫我寫信')).toBe(true)
})

// ---------- v2 behaviour ----------

test('a turn_end hint not acted on is settled as ignored when the next turn ends', () => {
  const asked = decidePrompt(eff, none, fresh(), verdict({ flags: ['harness'] }), {})
  const end = decideTurnEnd(eff, none, asked.state, turnFacts(emptyLedger(), '好', false))
  expect(end.state.pending).toEqual(['harness'])
  const next = decidePrompt(eff, none, end.state, verdict({}), {})
  expect(next.state.pending).toEqual(['harness'])
  expect(next.log).toEqual([])
  const settled = decideTurnEnd(eff, none, next.state, turnFacts(emptyLedger(), '好', false))
  expect(settled.log).toEqual([{ rule: 'harness', ev: 'ignored', via: 'signal' }])
  expect(settled.state.pending).toEqual([])
})

test('two sticking points at once: one shows, the other is silent (crowded)', () => {
  const d = decidePrompt(eff, none, fresh(), verdict({ flags: ['context', 'sample'] }), {})
  expect(d.band?.rule).toBe('context')
  expect(d.log).toEqual([
    { rule: 'context', ev: 'hint', via: 'haiku' },
    { rule: 'sample', ev: 'silent', via: 'haiku', why: 'crowded' },
  ])
  expect(d.state.pending).toEqual(['context'])
})

test('a muted rule is judged and recorded but not shown', () => {
  const muted = new Set(['context'])
  const d = decidePrompt(eff, muted, fresh(), verdict({ flags: ['context'] }), {})
  expect(d.band).toBeNull()
  expect(d.log).toEqual([{ rule: 'context', ev: 'silent', via: 'haiku', why: 'muted' }])
  const well = decidePrompt(eff, muted, fresh(), verdict({ didWell: ['context'] }), {})
  expect(well.log).toEqual([{ rule: 'context', ev: 'good', via: 'haiku' }])
})

test('a tip shows once, ever', () => {
  const first = decidePrompt(eff, none, fresh(), verdict({ flags: ['plain'] }), {})
  expect(first.band).toEqual({ rule: 'plain', kind: 'tip', text: rule('plain').hints.default })
  expect(first.log).toEqual([{ rule: 'plain', ev: 'tip' }])
  const again = decidePrompt(eff, none, first.state, verdict({ flags: ['plain'] }), {})
  expect(again.band).toBeNull()
  expect(again.log).toEqual([])
})

test('ignore_limit fades a rule after ignored hints; doing it once brings hints back', () => {
  let st: CoachState = fresh()
  for (let i = 0; i < 2; i++) {
    st = decidePrompt(eff, none, st, verdict({ flags: ['check'] }), changed).state
    st = decidePrompt(eff, none, st, verdict({}), changed).state
  }
  expect(st.counts.check?.streak).toBe(2)
  const faded = decidePrompt(eff, none, st, verdict({ flags: ['check'] }), changed)
  expect(faded.log).toEqual([{ rule: 'check', ev: 'silent', via: 'haiku', why: 'faded' }])
  const self = decidePrompt(eff, none, faded.state, verdict({ didWell: ['check'] }), changed)
  expect(self.log).toEqual([{ rule: 'check', ev: 'self', via: 'haiku' }])
  const back = decidePrompt(eff, none, self.state, verdict({ flags: ['check'] }), changed)
  expect(back.band?.rule).toBe('check')
})

test('doing well on the prompt blocks that rule’s trigger this turn', () => {
  const asked = decidePrompt(eff, none, fresh(), verdict({ didWell: ['undo'] }), {})
  expect(asked.state.praised).toEqual(['undo'])
  const rm = noteTool(emptyLedger(), { tool: 'Bash', command: 'rm old.csv' }, {}, new Set())
  const end = decideTurnEnd(eff, none, asked.state, turnFacts(rm, '刪好了。', false))
  expect(end.band).toBeNull()
  const unasked = decideTurnEnd(eff, none, fresh(), turnFacts(rm, '刪好了。', false))
  expect(unasked.band?.text).toBe(rule('undo').hints.ai_irreversible)
})

test('a flag whose requires does not hold is dropped', () => {
  const d = decidePrompt(eff, none, fresh(), verdict({ flags: ['check', 'batch'] }), { ai_changed: false, same_file_turns: 1 })
  expect(d.band).toBeNull()
  expect(d.log).toEqual([])
})

test('ignored streaks replay from the record', () => {
  const s = replayStreaks([
    { ev: 'ignored', rule: 'check' },
    { ev: 'fixed', rule: 'check' },
    { ev: 'ignored', rule: 'check' },
    { ev: 'ignored', rule: 'check' },
    { ev: 'good', rule: 'context' },
  ])
  expect(s).toEqual({ check: 2 })
})
