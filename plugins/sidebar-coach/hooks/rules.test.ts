import { expect, test } from 'claude-code/testing'

import {
  buildWindow,
  changesSomething,
  CHEERS,
  decidePrompt,
  decideTurnEnd,
  emptyCounts,
  emptyLedger,
  HINTS,
  isHarnessPath,
  keywordVerdict,
  noteTool,
  parseVerdict,
  quietVerdict,
  shouldJudge,
  summarize,
  unsupportedClaim,
} from './rules'
import type { CoachState, Signals, Verdict } from './rules'

const fresh = (): CoachState => ({ counts: emptyCounts(), pending: [], correctionOpen: false, layer: 'none' })
const verdict = (v: Partial<Verdict>): Verdict => ({ ...quietVerdict(), ...v })
const signals = (s: Partial<Signals>): Signals => ({
  secondsSinceAiFinished: null,
  aiTools: [],
  aiWroteFiles: false,
  pendingHints: [],
  harnessWrittenSinceHint: false,
  ...s,
})

test('harness paths cover every layer', () => {
  for (const p of [
    'CLAUDE.md',
    'proj/AGENTS.md',
    '/u/.claude/rules/report.md',
    '/u/.claude/skills/brief/SKILL.md',
    '/u/.claude/hooks/guard.sh',
    '/u/.claude/projects/x/memory/feedback_tables.md',
    'docs/報告規格.md',
    'docs/客服SOP.md',
    'checklist.md',
  ]) expect(isHarnessPath(p)).toBe(true)
  for (const p of ['report.md', 'src/app.ts', 'data/客戶名單.csv']) expect(isHarnessPath(p)).toBe(false)
})

test('a hint shows, then a fix earns a cheer', () => {
  const first = decidePrompt(fresh(), verdict({ flags: ['context'] }))
  expect(first.band?.text).toBe(HINTS.context)
  expect(first.state.pending).toEqual(['context'])
  const second = decidePrompt(first.state, verdict({ improved: ['context'] }))
  expect(second.band?.kind).toBe('cheer')
  expect(second.band?.text).toBe(CHEERS.context)
  expect(second.log.map(e => e.ev)).toEqual(['fixed'])
})

test('a hint not acted on is logged as ignored, with no cheer', () => {
  const first = decidePrompt(fresh(), verdict({ flags: ['check'] }))
  const second = decidePrompt(first.state, verdict({}))
  expect(second.band).toBeNull()
  expect(second.log.map(e => e.ev)).toEqual(['ignored'])
})

test('after three hints the coach goes silent and only records', () => {
  let st = fresh()
  for (let i = 0; i < 3; i++) st = decidePrompt({ ...st, pending: [] }, verdict({ flags: ['context'] })).state
  const fourth = decidePrompt({ ...st, pending: [] }, verdict({ flags: ['context'] }))
  expect(fourth.band).toBeNull()
  expect(fourth.log).toEqual([{ rule: 'context', ev: 'silent', via: 'haiku' }])
  const self = decidePrompt({ ...st, pending: [] }, verdict({ didWell: ['context'] }))
  expect(self.log).toEqual([{ rule: 'context', ev: 'self', via: 'haiku' }])
})

test('cheers stop after two per rule', () => {
  let st = fresh()
  const bands: (string | undefined)[] = []
  for (let i = 0; i < 3; i++) {
    st = decidePrompt(st, verdict({ flags: ['check'] })).state
    const d = decidePrompt(st, verdict({ improved: ['check'] }))
    bands.push(d.band?.kind)
    st = d.state
  }
  expect(bands).toEqual(['cheer', 'cheer', undefined])
})

test('a correction not written back gets the harness hint when the turn ends', () => {
  const asked = decidePrompt(fresh(), verdict({ correction: true, layer: 'rule' }))
  expect(asked.state.correctionOpen).toBe(true)
  const end = decideTurnEnd(asked.state, emptyLedger(), '好的，已改成表格。')
  expect(end.band?.text).toContain(HINTS.harness)
  expect(end.band?.text).toContain('規則')
  // The learner then asks to record it: cheer.
  const fix = decidePrompt(end.state, verdict({ improved: ['harness'], askedToRecord: true }))
  expect(fix.band?.text).toBe(CHEERS.harness)
})

test('a correction the AI writes back to the harness is good, no hint', () => {
  const asked = decidePrompt(fresh(), verdict({ correction: true }))
  const ledger = noteTool(emptyLedger(), { tool: 'Edit', file_path: '/p/.claude/rules/report.md' })
  const end = decideTurnEnd(asked.state, ledger, '已寫進規則。')
  expect(end.band).toBeNull()
  expect(end.log).toEqual([{ rule: 'harness', ev: 'good', via: 'rule' }])
})

test('a correction that already asks to record is good at once', () => {
  const d = decidePrompt(fresh(), verdict({ correction: true, askedToRecord: true }))
  expect(d.state.correctionOpen).toBe(false)
  expect(d.log).toEqual([{ rule: 'harness', ev: 'good', via: 'haiku' }])
})

test('evidence claims: verified without a check, not-found without a search', () => {
  const wrote = noteTool(emptyLedger(), { tool: 'Write', file_path: 'a.md' })
  expect(unsupportedClaim('全部改好了，驗證通過。', wrote)).toBe('verified')
  const tested = noteTool(wrote, { tool: 'Bash', command: 'npm test' })
  expect(unsupportedClaim('全部改好了，驗證通過。', tested)).toBeNull()
  expect(unsupportedClaim('我找不到那個檔案。', emptyLedger())).toBe('notFound')
  const searched = noteTool(emptyLedger(), { tool: 'Glob', pattern: '**/*.md' })
  expect(unsupportedClaim('我找不到那個檔案。', searched)).toBeNull()
  // Conditions, quotes and hedged lines are not claims.
  expect(unsupportedClaim('測試通過就可以合併。', wrote)).toBeNull()
  expect(unsupportedClaim('你說的「驗證通過」是指哪一份？', wrote)).toBeNull()
  expect(unsupportedClaim('改好了，尚未驗證，需要你打開確認。', wrote)).toBeNull()
})

test('an unsupported claim raises the check hint at turn end', () => {
  const wrote = noteTool(emptyLedger(), { tool: 'Write', file_path: 'a.md' })
  const d = decideTurnEnd(fresh(), wrote, '完成，已驗證。')
  expect(d.band?.text).toBe(HINTS.checkVerified)
  expect(d.state.pending).toEqual(['check'])
})

test('keyword fallback: quick OK after AI work is a check flag; looking is did_well', () => {
  const s = signals({ aiWroteFiles: true, secondsSinceAiFinished: 3 })
  expect(keywordVerdict('好', s).flags).toEqual(['check'])
  expect(keywordVerdict('你改了哪裡？', s).didWell).toEqual(['check'])
  expect(keywordVerdict('好', signals({ aiWroteFiles: true, secondsSinceAiFinished: 90 })).flags).toEqual([])
})

test('keyword fallback: short bare task is a context flag; a purpose is not', () => {
  expect(keywordVerdict('整理檔案', signals({})).flags).toEqual(['context'])
  expect(keywordVerdict('這個資料夾有什麼？', signals({})).flags).toEqual([])
  expect(keywordVerdict('整理檔案，因為下週要給主管看', signals({})).flags).toEqual([])
  expect(keywordVerdict('不對，我說過報告都要用表格', signals({})).correction).toBe(true)
})

test('the classifier window carries learner messages and tool calls, never AI prose', () => {
  const w = buildWindow(['一', '二', '三', '四', '五', '六'], signals({ aiTools: [{ tool: 'Write', target: 'a.md' }], aiWroteFiles: true, secondsSinceAiFinished: 4 }))
  expect(w).toContain('LATEST. 六')
  expect(w).not.toContain('1. 一')
  expect(w).toContain('Write(a.md)')
  expect(w).toContain('seconds_since_ai_finished: 4')
})

test('parseVerdict keeps only known labels and survives junk', () => {
  const v = parseVerdict('{"flags":["context","bogus"],"correction":true,"asked_to_record":false,"improved":[],"did_well":["check"],"layer":"rule"}')
  expect(v?.flags).toEqual(['context'])
  expect(v?.didWell).toEqual(['check'])
  expect(parseVerdict('not json')).toBeNull()
})

test('slash commands and shell escapes are not judged', () => {
  expect(shouldJudge('/coach')).toBe(false)
  expect(shouldJudge('!ls')).toBe(false)
  expect(shouldJudge('幫我寫信')).toBe(true)
})

test('summary counts each outcome and never holds prompt text', () => {
  const t = '2026-12-02T10:00:00.000Z'
  const text = summarize(
    [
      { rule: 'context', ev: 'hint', via: 'haiku', t },
      { rule: 'context', ev: 'fixed', via: 'haiku', t },
      { rule: 'check', ev: 'self', via: 'haiku', t },
    ],
    { calls: 2, stage2: 1, input: 1200, cacheRead: 4000, cacheWrite: 0, output: 30, fallbacks: 0, ms: 3000 },
  )
  expect(text).toContain('交代脈絡：提示 1、提示後改正 1')
  expect(text).toContain('先看再放行：提示 0、提示後改正 0、提示後沒改 0、撤提示後自己做到 1')
  expect(text).toContain('haiku 判斷 2 次')
  expect(text).toContain('耗時 1.5 秒')
})

test('only commands that change something count as the AI doing work', () => {
  for (const c of ['ls -la', 'cat a.md | head -5', 'cd docs && ls', 'git status', 'grep -n 金額 quotes.md 2>&1', 'find . -name "*.md"'])
    expect(changesSomething(c)).toBe(false)
  for (const c of ['mkdir 報告', 'mv a.md b.md', 'echo hi > a.md', 'ls && rm a.md', 'find . -name "*.tmp" -delete', 'python3 make.py'])
    expect(changesSomething(c)).toBe(true)
  const looked = noteTool(emptyLedger(), { tool: 'Bash', command: 'ls -la' })
  expect(looked.changed).toBe(false)
  expect(noteTool(looked, { tool: 'Write', file_path: 'a.md' }).changed).toBe(true)
})

test('the summary still reports haiku usage before any event', () => {
  const text = summarize([], { calls: 3, stage2: 3, input: 600, cacheRead: 9000, cacheWrite: 0, output: 120, fallbacks: 0, ms: 0 })
  expect(text).toContain('還沒有提示或改正')
  expect(text).toContain('haiku 判斷 3 次')
  expect(summarize([], { calls: 0, stage2: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, fallbacks: 0, ms: 0 })).toBe('側欄教練：還沒有紀錄。')
})
