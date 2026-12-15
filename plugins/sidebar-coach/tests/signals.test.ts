import { expect, test } from 'claude-code/testing'

import {
  afterPrompt,
  afterTurn,
  correctionClass,
  emptyHistory,
  emptyLedger,
  holds,
  isHarnessPath,
  noteTool,
  promptFacts,
  reworkAtTurnEnd,
  turnFacts,
} from '../hooks/signals'
import type { TurnLedger } from '../hooks/signals'

const seen = () => new Set<string>()
const write = (l: TurnLedger, path: string) => noteTool(l, { tool: 'Write', file_path: path }, {}, seen())
const wrote = (...paths: string[]) => paths.reduce(write, emptyLedger())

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

test('evidence claims: verified without a check, not-found without a search', () => {
  const w = wrote('a.md')
  expect(turnFacts(w, '全部改好了，驗證通過。', false).claim_unverified).toBe(true)
  const tested = noteTool(w, { tool: 'Bash', command: 'npm test' }, {}, seen())
  expect(turnFacts(tested, '全部改好了，驗證通過。', false).claim_unverified).toBe(false)
  expect(turnFacts(emptyLedger(), '我找不到那個檔案。', false).claim_notfound).toBe(true)
  const searched = noteTool(emptyLedger(), { tool: 'Glob', pattern: '**/*.md' }, { isReadOnly: true }, seen())
  expect(turnFacts(searched, '我找不到那個檔案。', false).claim_notfound).toBe(false)
  // Conditions, quotes and hedged lines are not claims.
  expect(turnFacts(w, '測試通過就可以合併。', false).claim_unverified).toBe(false)
  expect(turnFacts(w, '你說的「驗證通過」是指哪一份？', false).claim_unverified).toBe(false)
  expect(turnFacts(w, '改好了，尚未驗證，需要你打開確認。', false).claim_unverified).toBe(false)
})

test('only commands that change something count as the AI doing work', () => {
  const bash = (command: string, outcome = {}) => noteTool(emptyLedger(), { tool: 'Bash', command }, outcome, seen())
  // The tool itself says whether it ran read-only.
  expect(bash('ls -la', { isReadOnly: true }).changed).toBe(false)
  expect(bash('python3 make.py').changed).toBe(true)
  expect(bash('mv a.md b.md', { deny: 'no' }).changed).toBe(false)
  expect(bash('mv a.md b.md', { deny: 'no' }).denied).toBe(1)
  const failed = noteTool(emptyLedger(), { tool: 'Write', file_path: 'a.md' }, { isError: true }, seen())
  expect(failed.changed).toBe(false)
  expect(failed.errors).toBe(1)
  const looked = bash('ls -la', { isReadOnly: true })
  expect(write(looked, 'a.md').changed).toBe(true)
})

test('irreversible commands and repeat reads are counted', () => {
  const run = (command: string) => noteTool(emptyLedger(), { tool: 'Bash', command }, {}, seen())
  expect(run('rm -rf build').irreversible).toBe(true)
  expect(run('git push origin main').irreversible).toBe(true)
  expect(run('git status').irreversible).toBe(false)
  expect(run('npm run format').irreversible).toBe(false)
  const reads = seen()
  let l = noteTool(emptyLedger(), { tool: 'Read', file_path: 'a.md' }, { isReadOnly: true }, reads)
  l = noteTool(l, { tool: 'Read', file_path: 'a.md' }, { isReadOnly: true }, reads)
  expect(l.repeatReads).toBe(1)
  expect(l.readOnly).toBe(2)
  expect(l.tools).toBe(2)
})

test('conditions: plain, negated and numeric', () => {
  const facts = { ai_changed: true, same_file_turns: 3, quick_reply: false }
  expect(holds([{ signal: 'ai_changed', not: false }], facts)).toBe(true)
  expect(holds([{ signal: 'ai_changed', not: true }], facts)).toBe(false)
  expect(holds([{ signal: 'same_file_turns', not: false, op: '>=', n: 3 }], facts)).toBe(true)
  expect(holds([{ signal: 'same_file_turns', not: false, op: '>=', n: 4 }], facts)).toBe(false)
  expect(holds([{ signal: 'quick_reply', not: true }], facts)).toBe(true)
  expect(holds([], {})).toBe(true)
})

test('same-file streak counts and resets', () => {
  let h = emptyHistory()
  h = afterTurn(h, wrote('a.md', 'b.md'), 0)
  h = afterTurn(h, wrote('a.md'), 1)
  h = afterTurn(h, wrote('a.md', 'c.md'), 2)
  expect(h.sameFileTurns).toBe(3)
  h = afterTurn(h, wrote('c.md'), 3)
  expect(h.sameFileTurns).toBe(1)
  h = afterTurn(h, emptyLedger(), 4)
  expect(h.sameFileTurns).toBe(0)
  expect(h.changedTurns).toBe(4)
})

test('correction streak counts and resets', () => {
  let h = emptyHistory()
  h = afterPrompt(h, '不對')
  h = afterPrompt(h, '還是不對')
  h = afterPrompt(h, '你又錯了')
  expect(h.correctionStreak).toBe(3)
  expect(correctionClass('重做一次')).toBe('redo')
  h = afterPrompt(h, '很好，下一步')
  expect(h.correctionStreak).toBe(0)
})

test('rework: haiku counts, keyword needs a shared file, one change counts once, window closes', () => {
  const changed = () => afterPrompt(afterTurn(emptyHistory(), wrote('a.md'), 0), '改回來')
  expect(promptFacts(changed(), 10_000, false, []).rework_window).toBe(true)

  const byModel = reworkAtTurnEnd(changed(), wrote('b.md'), { via: 'haiku' })
  expect(byModel.event).toEqual({ ev: 'rework', via: 'haiku', overlap: false, lag: 1 })

  const keywordShared = reworkAtTurnEnd(changed(), wrote('a.md'), { via: 'keyword' })
  expect(keywordShared.event?.overlap).toBe(true)
  const keywordApart = reworkAtTurnEnd(changed(), wrote('b.md'), { via: 'keyword' })
  expect(keywordApart.event).toBeNull()

  const again = reworkAtTurnEnd(byModel.history, wrote('a.md'), { via: 'haiku' })
  expect(again.event).toBeNull()

  let h = afterTurn(emptyHistory(), wrote('a.md'), 0)
  for (let i = 0; i < 4; i++) h = afterPrompt(h, '下一步')
  expect(promptFacts(h, 0, false, []).rework_window).toBe(false)
})
