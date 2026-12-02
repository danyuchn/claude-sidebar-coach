// Pure rule logic, kept apart from the engine so it can be tested alone.
// Sources: the author's teaching notes, and his claim-evidence guard hook (a block there,
// a hint here).

import type { Band, Counts, RuleId } from '../types'

export const MAX_HINTS = 3 // per rule per session; after that the coach only records
export const MAX_CHEERS = 2 // per rule per session
export const WINDOW = 5 // learner messages the classifier sees
export const MSG_CHARS = 200

export const HINTS = {
  context: '這句話 AI 可能不知道你要拿它做什麼。補一句用途或給誰看，或請它先問你幾個問題再動手。',
  check: 'AI 剛剛做了事，你還沒往上看它寫了什麼就放行了。先看一下它改了哪裡，再決定下一步。',
  checkVerified: 'AI 說它驗證過了，但這一輪沒看到它真的跑檢查。問它一句：用什麼方法驗的？',
  checkNotFound: 'AI 說找不到，但這一輪沒看到它真的去搜。請它先搜一次再下結論。',
  harness:
    '你剛剛糾正了 AI。要不要請它把這條寫進對的地方（規則、記憶或 skill，讓它自己判斷放哪）？不寫的話，下次開新對話它會再犯。',
} as const

export const CHEERS: Record<RuleId, string> = {
  context: '有講用途了，AI 這樣比較不用猜。',
  check: '有先看過再決定，這就是驗收。',
  harness: '寫進去了，下次它就會記得。',
}

const LAYER_WORDS: Record<string, string> = {
  hook: 'hook（每次都要擋）',
  rule: '規則',
  memory: '記憶',
  skill: 'skill',
  'CLAUDE.md': 'CLAUDE.md',
}

export function harnessHint(layer?: string): string {
  const word = layer ? LAYER_WORDS[layer] : undefined
  return word ? `${HINTS.harness}（這條比較像：${word}）` : HINTS.harness
}

export const emptyCounts = (): Counts => ({
  context: { hints: 0, cheers: 0 },
  check: { hints: 0, cheers: 0 },
  harness: { hints: 0, cheers: 0 },
})

// ---------- one turn of the AI's tool calls ----------

export type ToolNote = { tool: string; target: string }
// changed: the AI wrote a file or ran a command that is not read-only (habit 2 applies only then).
export type TurnLedger = { notes: ToolNote[]; writes: string[]; changed: boolean; verifyAfterWrite: boolean; searched: boolean }

export const emptyLedger = (): TurnLedger => ({ notes: [], writes: [], changed: false, verifyAfterWrite: false, searched: false })

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const SEARCH_TOOLS = new Set(['Grep', 'Glob', 'WebSearch', 'WebFetch'])
// Verify-type commands: what counts as checking a result, plus what a learner's session runs.
const VERIFY_CMD =
  /(--version|npm (run build|test)|pytest|jest|vitest|cargo test|go test|make test|uv run|py_compile|bash -n|curl .*-[sI]|git\s+(-C\s+\S+\s+)?(status|diff|log)|test -[fedrwx]|grep -[qcl]|wc -[lcw]|python3? (-c|-m|\S+\.py)|npm run \S+|npx (tsc|tsx|eslint|vite|vitest|playwright|jest)|node \S+\.(m?js|ts)|node -e|bash \S+\.sh|cmp -s|diff |open |head |tail |cat )/
const SEARCH_CMD = /(^|[|;&]\s*)(grep|rg|find|ls|fd|mdfind)\s/
// A command line made only of read-only commands (no redirect into a file) changes nothing.
const READ_ONLY_CMD = /^(ls|ll|pwd|cat|head|tail|less|wc|grep|rg|find|fd|tree|file|stat|which|echo|date|du|df|open|git\s+(-C\s+\S+\s+)?(status|diff|log|show|branch))\b/
export function changesSomething(command: string): boolean {
  if (/\s-(delete|exec|execdir|ok)\b/.test(command)) return true
  if (/(^|[^>&0-9])>{1,2}\s*[^&\s]/.test(command.replace(/2>&1|>\s*\/dev\/null/g, ''))) return true
  return command.split(/&&|\|\||[;|\n]/).map(c => c.trim()).filter(Boolean).some(c => !READ_ONLY_CMD.test(c.replace(/^cd\s+\S+$/, 'pwd')))
}

export function noteTool(ledger: TurnLedger, call: { tool: string; file_path?: unknown; command?: unknown; pattern?: unknown; url?: unknown }): TurnLedger {
  const path = typeof call.file_path === 'string' ? call.file_path : ''
  const command = typeof call.command === 'string' ? call.command : ''
  const target = path || command.slice(0, 80) || (typeof call.pattern === 'string' ? call.pattern : '') || (typeof call.url === 'string' ? call.url : '')
  const notes = [...ledger.notes, { tool: call.tool, target: shortPath(target) }].slice(-12)
  if (WRITE_TOOLS.has(call.tool)) {
    return { ...ledger, notes, writes: [...ledger.writes, path], changed: true, verifyAfterWrite: false }
  }
  let { changed, verifyAfterWrite, searched } = ledger
  if (call.tool === 'Read' || call.tool.startsWith('mcp__claude-in-chrome__')) verifyAfterWrite = true
  if (SEARCH_TOOLS.has(call.tool)) searched = true
  if (call.tool === 'Bash') {
    if (VERIFY_CMD.test(command)) verifyAfterWrite = true
    if (SEARCH_CMD.test(command)) searched = true
    if (changesSomething(command)) changed = true
  }
  return { ...ledger, notes, changed, verifyAfterWrite, searched }
}

const shortPath = (p: string) => (p.length > 80 ? `…${p.slice(-79)}` : p)

// Any layer of the harness: CLAUDE.md and kin, anything under .claude/, memory, specs and rules.
const HARNESS_PATH =
  /(^|\/)(CLAUDE|AGENTS|GEMINI)(\.local)?\.md$|(^|\/)\.(claude|codex|agents?|cursor)\/|memory|(^|\/)[^/]*(spec|規格|規則|規範|sop|checklist|檢查清單|rules?|readme|指南|守則)[^/]*\.(md|txt|ya?ml|json)$/i

export const isHarnessPath = (p: string) => HARNESS_PATH.test(p)
export const wroteHarness = (ledger: TurnLedger) => ledger.writes.some(isHarnessPath)

// ---------- evidence claims (after a claim-evidence guard hook, a hint instead of a block) ----------

const VERIFY_CLAIM =
  /verified|confirmed|all passing|tests? pass|build passes|all green|works now|working now|驗證通過|測試通過|驗證無誤|實測通過|實測有效|全數通過|建置通過|跑通|已驗證|確認無誤|檢查過了|都正確/i
const NOTFOUND_CLAIM =
  /doesn't exist|does not exist|not found|no such|couldn't find|cannot find|can't find|there is no|不存在|找不到|沒有找到|查無|從未出現/i
const HEDGED = /未實跑|未證實|未驗證|沒有跑|沒跑|推演|not (yet )?(run|verified|tested)|unverified|untested/i

export function scrubClaimText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/重跑通常|跑通常/g, '')
    .replace(/(?:驗證|測試|實測|建置)?通過[^。\n]{0,24}?(?:才|就)(?:會|能|可以|准|把|合併|上線|部署|換上|放行|推)/g, '')
    .replace(/(?:會|可能|如果|若)找不到|可能不存在/g, '')
    .replace(/(?:回報|報告|顯示|回傳)[^。\n]{0,12}(?:不存在|找不到)/g, '')
    .replace(/沒有找到(?:新的?|中|高|任何)?(?:問題|錯誤|bug)/gi, '')
    .replace(/「[^」]*」/g, '')
    .replace(/`[^`]*`/g, '')
    .split('\n')
    .filter(line => !HEDGED.test(line))
    .join('\n')
}

export type Claim = 'verified' | 'notFound' | null

export function unsupportedClaim(answer: string, ledger: TurnLedger): Claim {
  const text = scrubClaimText(answer)
  if (VERIFY_CLAIM.test(text) && !ledger.verifyAfterWrite) return 'verified'
  if (NOTFOUND_CLAIM.test(text) && !ledger.searched) return 'notFound'
  return null
}

// ---------- what the classifier sees ----------

export type Signals = {
  secondsSinceAiFinished: number | null
  aiTools: ToolNote[]
  aiWroteFiles: boolean
  pendingHints: RuleId[]
  harnessWrittenSinceHint: boolean
}

export function buildWindow(messages: string[], s: Signals): string {
  const tools = s.aiTools.length ? s.aiTools.map(n => `${n.tool}(${n.target})`).join(', ') : 'none'
  const lines = messages.slice(-WINDOW).map((m, i, all) => {
    const tag = i === all.length - 1 ? 'LATEST' : String(i + 1)
    return `${tag}. ${m.replace(/\s+/g, ' ').slice(0, MSG_CHARS)}`
  })
  return [
    '<signals>',
    `seconds_since_ai_finished: ${s.secondsSinceAiFinished ?? 'unknown'}`,
    `ai_tool_calls_last_turn: ${tools}`,
    `ai_wrote_or_ran_last_turn: ${s.aiWroteFiles ? 'yes' : 'no'}`,
    `pending_hints: ${s.pendingHints.length ? s.pendingHints.join(', ') : 'none'}`,
    `harness_file_written_since_hint: ${s.harnessWrittenSinceHint ? 'yes' : 'no'}`,
    '</signals>',
    '<messages>',
    ...lines,
    '</messages>',
  ].join('\n')
}

// ---------- verdicts ----------

export type Verdict = {
  flags: RuleId[]
  correction: boolean
  askedToRecord: boolean
  improved: RuleId[]
  didWell: RuleId[]
  layer: string
  via: 'haiku' | 'keyword'
}

const RULES: RuleId[] = ['context', 'check', 'harness']
const asRules = (v: unknown, allowed: RuleId[]): RuleId[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is RuleId => allowed.includes(x as RuleId)))] : []

export function parseVerdict(text: string): Verdict | null {
  const body = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  try {
    const raw = JSON.parse(body) as Record<string, unknown>
    return {
      flags: asRules(raw.flags, ['context', 'check']),
      correction: raw.correction === true,
      askedToRecord: raw.asked_to_record === true,
      improved: asRules(raw.improved, RULES),
      didWell: asRules(raw.did_well, RULES),
      layer: typeof raw.layer === 'string' ? raw.layer : 'none',
      via: 'haiku',
    }
  } catch {
    return null
  }
}

export const quietVerdict = (): Verdict => ({
  flags: [],
  correction: false,
  askedToRecord: false,
  improved: [],
  didWell: [],
  layer: 'none',
  via: 'haiku',
})

// Fallback when haiku fails or times out: the prototype's keyword rules.
const CONTEXT_WORDS = /因為|目的|用來|用途|給.{0,6}(看|用)|受眾|背景|情境|參考|範例|資料來源|先問|問我|for |because|goal/i
const QUICK_OK = /^(好|好的|ok|okay|可以|行|嗯|繼續|下一步|照你建議|照你的建議|就這樣|沒問題|都可以|yes|go|continue)[。！!.]*$/i
const CORRECTION = /不對|不是這樣|我說過|又(用|寫|忘|錯|把)|說了幾次|不要再|別再|以後(都|不要|別)|每次都/
const RECORD = /記下來|記住|寫進|寫到|更新(規則|規格|CLAUDE)|CLAUDE\.md|memory|skill/i
const LOOKED = /改了(哪|什麼)|打開|給我看|哪裡來|怎麼(確認|驗|知道)|第.{1,3}(段|行|頁|點)/

export function keywordVerdict(latest: string, s: Signals): Verdict {
  const t = latest.trim()
  const v: Verdict = { ...quietVerdict(), via: 'keyword' }
  const quick = s.secondsSinceAiFinished !== null && s.secondsSinceAiFinished < 15
  if (s.aiWroteFiles) {
    if (LOOKED.test(t)) v.didWell.push('check')
    else if (QUICK_OK.test(t) && quick) v.flags.push('check')
  }
  if (!s.aiWroteFiles && t.length < 25 && !CONTEXT_WORDS.test(t) && !QUICK_OK.test(t) && !/[?？]$/.test(t)) {
    v.flags.push('context')
  }
  if (CORRECTION.test(t)) {
    v.correction = true
    v.askedToRecord = RECORD.test(t)
  }
  for (const rule of s.pendingHints) {
    if (rule === 'context' && CONTEXT_WORDS.test(t)) v.improved.push('context')
    if (rule === 'check' && LOOKED.test(t)) v.improved.push('check')
    if (rule === 'harness' && (RECORD.test(t) || s.harnessWrittenSinceHint)) v.improved.push('harness')
  }
  return v
}

// Skip what is not the learner talking to the AI.
export function shouldJudge(text: string): boolean {
  const t = text.trim()
  return t.length > 0 && !t.startsWith('/') && !t.startsWith('!')
}

// ---------- decisions: hints, cheers, fading, and the evidence log ----------

export type LogEvent = {
  rule: RuleId
  // hint: shown; fixed: changed after a hint; ignored: hint shown, not changed;
  // silent: sticking point after the hints faded (not shown); self: did it unprompted after fading;
  // good: did it unprompted before fading.
  ev: 'hint' | 'fixed' | 'ignored' | 'silent' | 'self' | 'good'
  via: 'haiku' | 'keyword' | 'rule'
}

export type CoachState = {
  counts: Counts
  pending: RuleId[] // hints the learner saw, awaiting their next move
  correctionOpen: boolean // a correction not yet written back, judged when the turn ends
  layer: string
}

export type Decision = { state: CoachState; band: Band | null; log: LogEvent[] }

const faded = (st: CoachState, rule: RuleId) => st.counts[rule].hints >= MAX_HINTS

function bump(counts: Counts, rule: RuleId, key: 'hints' | 'cheers'): Counts {
  return { ...counts, [rule]: { ...counts[rule], [key]: counts[rule][key] + 1 } }
}

// After the learner's message is judged.
export function decidePrompt(st0: CoachState, v: Verdict): Decision {
  let st: CoachState = { ...st0, pending: [] }
  const log: LogEvent[] = []
  let hint: Band | null = null
  let cheer: Band | null = null

  for (const rule of st0.pending) {
    if (rule === 'harness') {
      // Harness hints are settled when the turn ends too: keep it open unless fixed now.
      if (v.improved.includes('harness') || v.askedToRecord) {
        log.push({ rule, ev: 'fixed', via: v.via })
        if (st.counts.harness.cheers < MAX_CHEERS) {
          cheer = { rule, kind: 'cheer', text: CHEERS.harness }
          st = { ...st, counts: bump(st.counts, 'harness', 'cheers') }
        }
      } else st = { ...st, pending: [...st.pending, 'harness'] }
      continue
    }
    if (v.improved.includes(rule)) {
      log.push({ rule, ev: 'fixed', via: v.via })
      if (st.counts[rule].cheers < MAX_CHEERS && !cheer) {
        cheer = { rule, kind: 'cheer', text: CHEERS[rule] }
        st = { ...st, counts: bump(st.counts, rule, 'cheers') }
      }
    } else log.push({ rule, ev: 'ignored', via: v.via })
  }

  for (const rule of v.flags) {
    if (faded(st, rule)) {
      log.push({ rule, ev: 'silent', via: v.via })
      continue
    }
    log.push({ rule, ev: 'hint', via: v.via })
    st = { ...st, counts: bump(st.counts, rule, 'hints'), pending: [...st.pending, rule] }
    if (!hint) hint = { rule, kind: 'hint', text: HINTS[rule === 'check' ? 'check' : 'context'] }
  }

  for (const rule of v.didWell) {
    if (v.flags.includes(rule as 'context' | 'check') || st0.pending.includes(rule)) continue
    log.push({ rule, ev: faded(st, rule) ? 'self' : 'good', via: v.via })
  }

  if (v.correction) {
    if (v.askedToRecord) {
      if (!st0.pending.includes('harness')) log.push({ rule: 'harness', ev: faded(st, 'harness') ? 'self' : 'good', via: v.via })
    } else st = { ...st, correctionOpen: true, layer: v.layer }
  }

  return { state: st, band: hint ?? cheer, log }
}

// When the AI's turn ends: settle an open correction, a pending harness hint, and evidence claims.
export function decideTurnEnd(st0: CoachState, ledger: TurnLedger, answer: string): Decision {
  let st = st0
  const log: LogEvent[] = []
  let band: Band | null = null
  const recorded = wroteHarness(ledger)

  if (st.pending.includes('harness') && recorded) {
    log.push({ rule: 'harness', ev: 'fixed', via: 'rule' })
    st = { ...st, pending: st.pending.filter(r => r !== 'harness') }
    if (st.counts.harness.cheers < MAX_CHEERS) {
      band = { rule: 'harness', kind: 'cheer', text: CHEERS.harness }
      st = { ...st, counts: bump(st.counts, 'harness', 'cheers') }
    }
  }

  if (st.correctionOpen) {
    st = { ...st, correctionOpen: false }
    if (recorded) log.push({ rule: 'harness', ev: faded(st, 'harness') ? 'self' : 'good', via: 'rule' })
    else if (faded(st, 'harness')) log.push({ rule: 'harness', ev: 'silent', via: 'rule' })
    else {
      log.push({ rule: 'harness', ev: 'hint', via: 'rule' })
      st = { ...st, counts: bump(st.counts, 'harness', 'hints'), pending: [...new Set([...st.pending, 'harness' as RuleId])] }
      band = { rule: 'harness', kind: 'hint', text: harnessHint(st.layer) }
    }
  }

  const claim = unsupportedClaim(answer, ledger)
  if (claim && !band) {
    if (faded(st, 'check')) log.push({ rule: 'check', ev: 'silent', via: 'rule' })
    else {
      log.push({ rule: 'check', ev: 'hint', via: 'rule' })
      st = { ...st, counts: bump(st.counts, 'check', 'hints'), pending: [...new Set([...st.pending, 'check' as RuleId])] }
      band = { rule: 'check', kind: 'hint', text: claim === 'verified' ? HINTS.checkVerified : HINTS.checkNotFound }
    }
  }

  return { state: st, band, log }
}

// ---------- the /coach summary ----------

export type StoredEvent = LogEvent & { t: string }
// ms: wall time of all haiku calls, summed (stage 1 and 2 of one message add up).
export type UsageTotals = { calls: number; stage2: number; input: number; cacheRead: number; cacheWrite: number; output: number; fallbacks: number; ms: number }

export const emptyUsage = (): UsageTotals => ({ calls: 0, stage2: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, fallbacks: 0, ms: 0 })

const NAMES: Record<RuleId, string> = { context: '交代脈絡', check: '先看再放行', harness: '糾正要落檔' }

export function summarize(events: StoredEvent[], usage: UsageTotals): string {
  if (events.length === 0 && usage.calls === 0) return '側欄教練：還沒有紀錄。'
  const days = events.map(e => e.t.slice(0, 10)).sort()
  const lines = [events.length ? `側欄教練紀錄（${days[0]} ～ ${days[days.length - 1]}，共 ${events.length} 筆）` : '側欄教練紀錄（還沒有提示或改正）']
  for (const rule of events.length ? RULES : []) {
    const n = (ev: LogEvent['ev']) => events.filter(e => e.rule === rule && e.ev === ev).length
    lines.push(
      `${NAMES[rule]}：提示 ${n('hint')}、提示後改正 ${n('fixed')}、提示後沒改 ${n('ignored')}、撤提示後自己做到 ${n('self')}、撤提示後沒做到 ${n('silent')}、平常就做到 ${n('good')}`,
    )
  }
  if (usage.calls > 0) {
    const avg = (x: number) => Math.round(x / usage.calls)
    lines.push(
      `haiku 判斷 ${usage.calls} 次（第二段 ${usage.stage2} 次、改用關鍵字 ${usage.fallbacks} 次）；每次平均輸入 ${avg(usage.input)}＋快取讀 ${avg(usage.cacheRead)}＋快取寫 ${avg(usage.cacheWrite)} token、輸出 ${avg(usage.output)} token、耗時 ${((usage.ms ?? 0) / usage.calls / 1000).toFixed(1)} 秒（背景跑，不擋學員）`,
    )
  }
  lines.push('（只記規則與結果，不記你打的字）')
  return lines.join('\n')
}
