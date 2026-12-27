// The event vocabulary, its upgrades, metric formulas, and the two read-outs: the learner's
// /coach summary and the teacher's report. Pure. Events hold counts and rule ids only:
// never message text, AI answers, paths or commands. The one exception is the learner's own choice:
// with topics on, a sticking point also carries one general phrase about the work (see guide.ts).

import type { RuleId } from '../types'
import type { Diagnostic, Effective, Metric } from './pack'

// ---------- vocabulary ----------

// Add only: a new event or a new optional field bumps the version. Never rename, remove or
// change a field's meaning; a new meaning gets a new name.
export const VOCAB_VERSION = 2

type FieldType = 'num' | 'bool' | 'str'
export type VocabEntry = { since: number; fields: Record<string, { type: FieldType; since: number }> }
const f = (type: FieldType, since = 1) => ({ type, since })
const RULE_FIELDS = { rule: f('str'), via: f('str') }

export const VOCAB: Record<string, VocabEntry> = {
  session: { since: 1, fields: { packs: f('str') } },
  prompt: { since: 1, fields: { len: f('num'), gap: f('num'), via: f('str'), corr: f('bool'), cls: f('str') } },
  turn: {
    since: 1,
    fields: {
      ms: f('num'),
      tools: f('num'),
      ro: f('num'),
      err: f('num'),
      deny: f('num'),
      agents: f('num'),
      rr: f('num'),
      files: f('num'),
      changed: f('bool'),
      verified: f('bool'),
      harness: f('bool'),
      irrev: f('bool'),
      abort: f('bool'),
    },
  },
  hint: { since: 1, fields: { ...RULE_FIELDS, var: f('str'), topic: f('str', 2) } },
  fixed: { since: 1, fields: RULE_FIELDS },
  ignored: { since: 1, fields: RULE_FIELDS },
  silent: { since: 1, fields: { ...RULE_FIELDS, why: f('str'), topic: f('str', 2) } },
  self: { since: 1, fields: RULE_FIELDS },
  good: { since: 1, fields: RULE_FIELDS },
  tip: { since: 1, fields: { rule: f('str') } },
  rework: { since: 1, fields: { via: f('str'), overlap: f('bool'), lag: f('num') } },
  setting: { since: 1, fields: { op: f('str'), rules: f('str'), days: f('num') } },
  pack: { since: 1, fields: { op: f('str'), id: f('str'), version: f('num') } },
}

export type LogEvent = { ev: string; rule?: RuleId; via?: 'haiku' | 'keyword' | 'signal'; why?: 'faded' | 'muted' | 'crowded'; [k: string]: unknown }
export type StoredEvent = LogEvent & { v: number; t: string; s: string }

const OUTCOMES = ['hint', 'fixed', 'ignored', 'silent', 'self', 'good'] as const

// Any older event becomes the current version; null when it cannot be read.
const UPGRADES: Record<number, (e: Record<string, unknown>) => Record<string, unknown>> = {
  0: e => ({
    ...e,
    v: 1,
    s: typeof e.s === 'string' ? e.s : '',
    ...(e.via === 'rule' ? { via: 'signal' } : {}),
    ...(e.ev === 'silent' && e.why === undefined ? { why: 'faded' } : {}),
  }),
  1: e => ({ ...e, v: 2 }), // 2 added hint.topic and silent.topic, both optional
}

export function upgrade(raw: unknown): StoredEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  let e = raw as Record<string, unknown>
  if (typeof e.ev !== 'string' || !VOCAB[e.ev] || typeof e.t !== 'string') return null
  let v = typeof e.v === 'number' ? e.v : 0
  if (v > VOCAB_VERSION) return e as StoredEvent
  while (v < VOCAB_VERSION) {
    const step = UPGRADES[v]
    if (!step) return null
    e = step(e)
    v += 1
  }
  return e as StoredEvent
}

// ---------- dates (local time) ----------

const pad = (n: number) => String(n).padStart(2, '0')
export const dayKey = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const dayOf = (e: StoredEvent) => dayKey(Date.parse(e.t))
const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`
const DAY = 86_400_000

// ---------- formulas ----------

export type Expr =
  | { k: 'num'; n: number }
  | { k: 'sel'; ev: string; field?: string; filter?: { field: string; value: string } }
  | { k: 'bin'; op: '+' | '-' | '*' | '/'; a: Expr; b: Expr }

// expr := term (('+'|'-') term)* ; term := factor (('*'|'/') factor)* ;
// factor := NUMBER | '(' expr ')' | sel ; sel := EVENT ('.' FIELD)? ('[' FIELD '=' VALUE ']')?
export function parseFormula(src: string): { expr: Expr | null; error?: string } {
  const toks = src.match(/\d+(?:\.\d+)?|[A-Za-z_][\w]*|\[[^\]]*\]|[()+\-*/.]|\S/g) ?? []
  let i = 0
  const peek = () => toks[i]
  const fail = (msg: string): never => {
    throw new Error(msg)
  }
  const factor = (): Expr => {
    const t = toks[i++]
    if (t === undefined) return fail('the formula ends too early')
    if (t === '(') {
      const e = expr()
      if (toks[i++] !== ')') fail('a ( is not closed')
      return e
    }
    if (/^\d/.test(t)) return { k: 'num', n: Number(t) }
    if (!/^[A-Za-z_]/.test(t)) return fail(`unexpected "${t}"`)
    const entry = VOCAB[t]
    if (!entry) return fail(`unknown event "${t}"`)
    const sel: Expr = { k: 'sel', ev: t }
    if (peek() === '.') {
      i++
      const field = toks[i++] ?? ''
      if (!entry.fields[field] || PRIVATE_FIELDS.has(field)) fail(`event "${t}" has no field "${field}"`)
      sel.field = field
    }
    const br = peek()
    if (br && br.startsWith('[')) {
      i++
      const m = /^\[\s*([A-Za-z_]\w*)\s*=\s*([^\]]+?)\s*\]$/.exec(br)
      if (!m) fail(`cannot read the filter ${br}`)
      const field = m?.[1] ?? ''
      if (!entry.fields[field] || PRIVATE_FIELDS.has(field)) fail(`event "${t}" has no field "${field}"`)
      sel.filter = { field, value: m?.[2] ?? '' }
    }
    return sel
  }
  const term = (): Expr => {
    let a = factor()
    while (peek() === '*' || peek() === '/') {
      const op = toks[i++] as '*' | '/'
      a = { k: 'bin', op, a, b: factor() }
    }
    return a
  }
  const expr = (): Expr => {
    let a = term()
    while (peek() === '+' || peek() === '-') {
      const op = toks[i++] as '+' | '-'
      a = { k: 'bin', op, a, b: term() }
    }
    return a
  }
  try {
    const e = expr()
    if (i < toks.length) fail(`unexpected "${toks[i]}"`)
    return { expr: e }
  } catch (err) {
    return { expr: null, error: err instanceof Error ? err.message : String(err) }
  }
}

// A pack may not count by topic: its numbers go into the block that promises to carry none.
const PRIVATE_FIELDS = new Set(['topic'])

const hasRuleField = (ev: string) => Boolean(VOCAB[ev]?.fields.rule)

function evalExpr(e: Expr, events: StoredEvent[], rule?: RuleId): number | null {
  if (e.k === 'num') return e.n
  if (e.k === 'sel') {
    let total = 0
    for (const x of events) {
      if (x.ev !== e.ev) continue
      if (rule !== undefined && hasRuleField(e.ev) && x.rule !== rule) continue
      if (e.filter && String(x[e.filter.field]) !== e.filter.value) continue
      if (!e.field) total += 1
      else {
        const v = x[e.field]
        total += v === true ? 1 : typeof v === 'number' ? v : 0
      }
    }
    return total
  }
  const a = evalExpr(e.a, events, rule)
  const b = evalExpr(e.b, events, rule)
  if (a === null || b === null) return null
  if (e.op === '+') return a + b
  if (e.op === '-') return a - b
  if (e.op === '*') return a * b
  return b === 0 ? null : a / b
}

export function evalMetric(m: Metric, events: StoredEvent[], rule?: RuleId): { value: number | null; denom: number | null } {
  const r = m.per === 'rule' ? rule : undefined
  const denom = m.formula.k === 'bin' && m.formula.op === '/' ? evalExpr(m.formula.b, events, r) : null
  return { value: evalExpr(m.formula, events, r), denom }
}

export function formatValue(m: Metric, v: number | null): string {
  if (v === null) return '—'
  if (m.format === 'percent') return `${Math.round(v * 100)}%`
  if (m.format === 'count') return String(Math.round(v))
  return v.toFixed(1)
}

const enough = (m: Metric, r: { value: number | null; denom: number | null }) => r.value !== null && (r.denom === null || r.denom >= m.minN)

// Last 7 days against the 7 before; an arrow only when both have enough samples.
function trend(m: Metric, events: StoredEvent[], now: number, rule?: RuleId): { recent: string; before: string; arrow: string } | null {
  const recentFrom = now - 7 * DAY
  const beforeFrom = now - 14 * DAY
  const at = (e: StoredEvent) => Date.parse(e.t)
  const recent = evalMetric(m, events.filter(e => at(e) >= recentFrom), rule)
  const before = evalMetric(m, events.filter(e => at(e) >= beforeFrom && at(e) < recentFrom), rule)
  if (!enough(m, recent) || !enough(m, before) || recent.value === null || before.value === null) return null
  const up = recent.value > before.value
  const same = Math.abs(recent.value - before.value) < 1e-9
  const good = m.better === undefined ? '' : (up === (m.better === 'high')) ? '好' : '差'
  const arrow = same ? '→' : `${up ? '↑' : '↓'}${good}`
  return { recent: formatValue(m, recent.value), before: formatValue(m, before.value), arrow }
}

// ---------- shared read-out helpers ----------

export type UsageTotals = { calls: number; stage2: number; input: number; cacheRead: number; cacheWrite: number; output: number; fallbacks: number; ms: number }
export const emptyUsage = (): UsageTotals => ({ calls: 0, stage2: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, fallbacks: 0, ms: 0 })

export type MuteView = { rule: RuleId; until: number } // until 0: until turned back on

const headline = (eff: Effective): Metric | undefined => eff.metrics.find(m => m.per === 'rule')

type Status = 'steady' | 'practising' | 'stuck' | 'few'
const STATUS_MARK: Record<Status, string> = { steady: '✓', practising: '△', stuck: '△', few: '·' }
const STATUS_WORD: Record<Status, string> = { steady: '穩', practising: '練習中', stuck: '卡', few: '還沒遇到幾次' }

function statusOf(m: Metric | undefined, r: { value: number | null; denom: number | null } | null): Status {
  if (!m || !r || !enough(m, r) || r.value === null) return 'few'
  if (r.value >= 0.7) return 'steady'
  if (r.value < 0.4) return 'stuck'
  return 'practising'
}

const count = (events: StoredEvent[], ev: string, rule?: RuleId) => events.filter(e => e.ev === ev && (rule === undefined || e.rule === rule)).length

// Rules in the effective pack first (in order), then ids that only the record still holds.
function ruleRows(events: StoredEvent[], eff: Effective): { id: RuleId; name: string; from: string }[] {
  const rows = eff.rules.map(r => ({ id: r.id, name: r.name, from: r.from }))
  for (const e of events) {
    if (typeof e.rule === 'string' && !rows.some(r => r.id === e.rule)) rows.push({ id: e.rule, name: `${e.rule}（目前的教練包沒有這條）`, from: '' })
  }
  return rows
}

const isTip = (eff: Effective, id: RuleId) => eff.rules.find(r => r.id === id)?.kind === 'tip'

function detailLine(name: string, events: StoredEvent[], id: RuleId): string {
  const n = (ev: string) => count(events, ev, id)
  if (n('tip') > 0 && n('hint') + n('good') + n('self') === 0) return `${name}：一次性小提示，出現過 ${n('tip')} 次`
  const fadedSilent = events.filter(e => e.ev === 'silent' && e.rule === id && e.why === 'faded').length
  return `${name}：提示 ${n('hint')}、提示後改正 ${n('fixed')}、提示後沒改 ${n('ignored')}、不再提醒後自己做到 ${n('self')}、不再提醒後沒做到 ${fadedSilent}、平常就做到 ${n('good')}`
}

function usageLine(usage: UsageTotals): string {
  const avg = (x: number) => Math.round(x / usage.calls)
  return `haiku 判斷 ${usage.calls} 次（第二段 ${usage.stage2} 次、改用關鍵字 ${usage.fallbacks} 次）；每次平均輸入 ${avg(usage.input)}＋快取讀 ${avg(usage.cacheRead)}＋快取寫 ${avg(usage.cacheWrite)} token、輸出 ${avg(usage.output)} token、耗時 ${((usage.ms ?? 0) / usage.calls / 1000).toFixed(1)} 秒（背景跑，不擋學員）`
}

const betterText = (m: Metric) => (m.better ? `（越${m.better === 'high' ? '高' : '低'}越好）` : '')

const PRIVACY_LINE = '（只記規則與結果，不記你打的字）'

function untilText(until: number): string {
  return until === 0 ? '直到你恢復' : `到 ${md(dayKey(until))}`
}

// ---------- /coach: for the learner ----------

export function summarize(events: StoredEvent[], usage: UsageTotals, eff: Effective, muted: MuteView[], now: number, notLoaded = 0): string {
  if (events.length === 0 && usage.calls === 0) return '側欄教練：還沒有紀錄。'
  const lines: string[] = []
  if (notLoaded > 0) lines.push(`（有 ${notLoaded} 條沒載入，/coach list 看原因）`)
  const rows = ruleRows(events, eff).filter(r => events.some(e => e.rule === r.id))
  if (events.length === 0) lines.push('側欄教練紀錄（還沒有提示或改正）')
  else {
    const days = [...new Set(events.map(dayOf))].sort()
    const first = days[0] ?? ''
    const last = days[days.length - 1] ?? ''
    lines.push(`側欄教練｜${md(first)}–${md(last)}，用了 ${days.length} 天、${count(events, 'turn')} 輪`)
    const head = headline(eff)
    if (head) {
      for (const r of rows) {
        if (isTip(eff, r.id)) {
          lines.push(`· ${r.name}：一次性小提示，出現過 ${count(events, 'tip', r.id)} 次`)
          continue
        }
        const res = evalMetric(head, events, r.id)
        const st = statusOf(head, res)
        if (st === 'few') {
          lines.push(`${STATUS_MARK[st]} ${r.name}：${STATUS_WORD[st]}`)
          continue
        }
        const tr = trend(head, events, now, r.id)
        const trText = tr ? `（上週 ${tr.before} ${tr.arrow}）` : ''
        const extra = st === 'steady' ? '' : `，提示 ${count(events, 'hint', r.id)} 次改了 ${count(events, 'fixed', r.id)} 次`
        lines.push(`${STATUS_MARK[st]} ${r.name}：${head.label} ${formatValue(head, res.value)}${trText}${extra}`)
      }
    }
    for (const m of eff.metrics.filter(x => x.per === 'all')) {
      const res = evalMetric(m, events)
      if (!enough(m, res) || (m.format === 'count' && !res.value)) continue
      lines.push(`${m.label} ${formatValue(m, res.value)}${m.note ? `：${m.note}` : ''}`)
    }
    if (rows.length) {
      lines.push('', '明細')
      for (const r of rows) lines.push(detailLine(r.name, events, r.id))
    }
  }
  if (muted.length) {
    const names = muted.map(x => `「${eff.rules.find(r => r.id === x.rule)?.name ?? x.rule}」${untilText(x.until)}`)
    lines.push(`目前設定：${names.join('、')} 先不提醒`)
  }
  if (eff.stamp) lines.push(`套用：${eff.stamp.split('+').join(' ＋ ')}`)
  lines.push(PRIVACY_LINE)
  return lines.join('\n')
}

// ---------- /coach report: for the teacher ----------

export type ReportInput = { from: number; to: number; diagnostics: Diagnostic[]; topics?: boolean }

const TOPIC_ROWS = 40
const cell = (s: string) => s.replace(/[|\r\n]/g, ' ')

// Sticking points with their time and topic, newest first; only while the learner has topics on.
function topicRows(events: StoredEvent[], eff: Effective): string[] {
  const outcome = (i: number): string => {
    const e = events[i]
    if (!e) return ''
    if (e.ev === 'silent') return e.why === 'muted' ? '學員關掉了提示' : '不再提醒，沒做到'
    const next = events.slice(i + 1).find(x => x.rule === e.rule && x.s === e.s && ['fixed', 'ignored', 'hint'].includes(x.ev))
    return next?.ev === 'fixed' ? '提示後改了' : next?.ev === 'ignored' ? '提示後沒改' : '還沒有結果'
  }
  const rows: string[] = []
  events.forEach((e, i) => {
    if (e.ev !== 'hint' && !(e.ev === 'silent' && e.why !== 'crowded')) return
    const at = new Date(Date.parse(e.t))
    const topic = typeof e.topic === 'string' && e.topic ? cell(e.topic) : '—'
    rows.push(`| ${md(dayOf(e))} ${pad(at.getHours())}:${pad(at.getMinutes())} | ${eff.rules.find(r => r.id === e.rule)?.name ?? String(e.rule)} | ${outcome(i)} | ${topic} |`)
  })
  return rows.reverse().slice(0, TOPIC_ROWS)
}

// ---------- the fixed block a class roll-up reads ----------

// Same keys in every report, whatever pack is in use. Add keys only; a changed meaning gets a new
// number here. It never carries topics: a roll-up of a class has no use for one learner's work.
export const REPORT_SCHEMA = 1
const round3 = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000)

export function report(events: StoredEvent[], usage: UsageTotals, eff: Effective, now: number, opts: ReportInput): string {
  const fromDay = dayKey(opts.from)
  const toDay = dayKey(opts.to)
  const inRange = events.filter(e => {
    const d = dayOf(e)
    return d >= fromDay && d <= toDay
  })
  // A day counts as used when the learner sent a message or the AI took a turn.
  const days = [...new Set(inRange.filter(e => e.ev === 'prompt' || e.ev === 'turn').map(dayOf))].sort()
  // A reload writes another session event under the same session id: count ids, not events.
  const sessions = new Set(inRange.filter(e => e.ev === 'session').map(e => (e.s ? String(e.s) : e.t))).size
  const turns = count(inRange, 'turn')
  const head = headline(eff)
  const rows = ruleRows(inRange, eff)
  const stamps = [...new Set(inRange.filter(e => e.ev === 'session' && typeof e.packs === 'string').map(e => `${e.packs as string}（${md(dayOf(e))} 起）`))]
  const out: string[] = []
  out.push(`# 側欄教練報告｜${fromDay} ～ ${toDay}`)
  out.push(`套用的包：${eff.stamp || '（無）'}${stamps.length > 1 ? `；期間用過：${stamps.join('、')}` : ''}　詞彙版本：${VOCAB_VERSION}`)
  out.push('')

  // 1-3 at a glance
  const scored = head
    ? rows
        .map(r => ({ r, res: evalMetric(head, inRange, r.id) }))
        .filter(x => enough(head, x.res) && x.res.value !== null)
        .sort((a, b) => (a.res.value ?? 0) - (b.res.value ?? 0))
    : []
  out.push('## 一眼結論')
  const lastDay = days[days.length - 1]
  out.push(`- 使用：${days.length ? `${Math.round((opts.to - opts.from) / DAY) + 1} 天裡用了 ${days.length} 天、${sessions} 個 session、${turns} 輪；最近一次 ${md(lastDay ?? '')}` : '這段期間沒有使用紀錄'}`)
  const describe = (x: { r: { id: RuleId; name: string }; res: { value: number | null } } | undefined, withCounts: boolean) => {
    if (!x || !head) return '樣本不足'
    const tr = trend(head, inRange, now, x.r.id)
    const counts = withCounts ? `，提示 ${count(inRange, 'hint', x.r.id)} 次、改 ${count(inRange, 'fixed', x.r.id)} 次、沒改 ${count(inRange, 'ignored', x.r.id)} 次` : ''
    return `${x.r.name}（${head.label} ${formatValue(head, x.res.value)}${tr ? `，${tr.arrow}` : ''}${counts}）`
  }
  out.push(`- 最穩：${describe(scored[scored.length - 1], false)}`)
  out.push(`- 最卡：${scored.length > 1 ? describe(scored[0], true) : '樣本不足'}`)
  const firstAll = eff.metrics.find(m => m.per === 'all')
  if (firstAll) {
    const res = evalMetric(firstAll, inRange)
    const tr = trend(firstAll, inRange, now)
    out.push(`- ${firstAll.label} ${enough(firstAll, res) ? formatValue(firstAll, res.value) : '樣本不足'}${tr ? `（前 7 天 ${tr.before} → 近 7 天 ${tr.recent}，${tr.arrow}）` : ''}`)
  }
  out.push('')

  out.push('## 每天用量')
  if (days.length === 0) out.push('沒有使用紀錄。')
  else {
    out.push('| 日期 | 輪數 | 提示 | 改正 | 沒改 |', '|---|---|---|---|---|')
    for (const d of days) {
      const of = inRange.filter(e => dayOf(e) === d)
      out.push(`| ${d} | ${count(of, 'turn')} | ${count(of, 'hint')} | ${count(of, 'fixed')} | ${count(of, 'ignored')} |`)
    }
  }
  out.push('')

  out.push('## 每條規則')
  const ruleMetrics = eff.metrics.filter(m => m.per === 'rule')
  const ordered = head
    ? [...rows].sort((a, b) => {
        const va = evalMetric(head, inRange, a.id)
        const vb = evalMetric(head, inRange, b.id)
        const ka = enough(head, va) && va.value !== null ? va.value : 2
        const kb = enough(head, vb) && vb.value !== null ? vb.value : 2
        return ka - kb
      })
    : rows
  out.push(
    `| 規則 | 來自 | 遇到 | 自己做到 | 提示 | 提示後改 | 提示後沒改 | 靜默未做到 |${ruleMetrics.map(m => ` ${m.label} |`).join('')} 近 7 天 vs 前 7 天 | 狀態 |`,
    `|${'---|'.repeat(8 + ruleMetrics.length + 2)}`,
  )
  for (const r of ordered) {
    const n = (ev: string) => count(inRange, ev, r.id)
    if (isTip(eff, r.id)) {
      out.push(`| ${r.name} | ${r.from || '—'} | 一次性小提示，出現 ${n('tip')} 次 |${' — |'.repeat(5 + ruleMetrics.length)} — | — |`)
      continue
    }
    const met = n('good') + n('self') + n('hint') + n('silent')
    const cells = ruleMetrics.map(m => {
      const res = evalMetric(m, inRange, r.id)
      return ` ${enough(m, res) ? formatValue(m, res.value) : '樣本不足'} |`
    })
    const tr = head ? trend(head, inRange, now, r.id) : null
    const st = statusOf(head, head ? evalMetric(head, inRange, r.id) : null)
    out.push(
      `| ${r.name} | ${r.from || '—'} | ${met} | ${n('good') + n('self')} | ${n('hint')} | ${n('fixed')} | ${n('ignored')} | ${n('silent')} |${cells.join('')} ${tr ? `${tr.before} → ${tr.recent} ${tr.arrow}` : '—'} | ${STATUS_WORD[st]} |`,
    )
  }
  out.push('')

  if (opts.topics) {
    out.push('## 卡點紀錄（學員自己打開的）')
    const list = topicRows(inRange, eff)
    if (list.length === 0) out.push('這段期間沒有卡點。')
    else out.push('主題是模型寫的一句概括，不是學員的原話；沒有主題的那幾次是程式直接量到的。', '', '| 時間 | 規則 | 結果 | 當時在做什麼 |', '|---|---|---|---|', ...list)
    out.push('')
  }

  out.push('## 協作習慣')
  out.push('| 指標 | 數值 | 近 7 天 vs 前 7 天 | 說明 |', '|---|---|---|---|')
  for (const m of eff.metrics.filter(x => x.per === 'all')) {
    const res = evalMetric(m, inRange)
    const tr = trend(m, inRange, now)
    out.push(`| ${m.label} | ${enough(m, res) ? formatValue(m, res.value) : '樣本不足'} | ${tr ? `${tr.before} → ${tr.recent} ${tr.arrow}` : '—'} | ${m.note || ''}${betterText(m)} |`)
  }
  out.push('')

  out.push('## 學員自己調過的設定')
  const settings = inRange.filter(e => e.ev === 'setting' || e.ev === 'pack')
  if (settings.length === 0) out.push('- 沒有')
  for (const e of settings) {
    if (e.ev === 'pack') out.push(`- ${md(dayOf(e))} ${e.op === 'install' ? '安裝' : '移除'}教練包 ${String(e.id)}${e.version ? `@${String(e.version)}` : ''}`)
    else {
      const names = String(e.rules ?? '')
        .split(',')
        .filter(Boolean)
        .map(id => `「${eff.rules.find(r => r.id === id)?.name ?? id}」`)
        .join('、')
      const days2 = Number(e.days ?? 0)
      const what = { mute: '靜音', unmute: '恢復', only: '只留', pause: '全部暫停', resume: '全部恢復', topics_on: '打開卡點紀錄', topics_off: '關掉卡點紀錄' }[String(e.op)] ?? String(e.op)
      out.push(`- ${md(dayOf(e))} ${what}${names ? ` ${names}` : ''}${e.op === 'mute' || e.op === 'only' || e.op === 'pause' ? (days2 ? ` ${days2} 天` : '（直到手動恢復）') : ''}`)
    }
  }
  out.push('')

  out.push('## 數據可信度')
  const viaHaiku = inRange.filter(e => e.ev === 'prompt' && e.via === 'haiku').length
  const viaKeyword = inRange.filter(e => e.ev === 'prompt' && e.via === 'keyword').length
  const judged = viaHaiku + viaKeyword
  out.push(`- 模型判讀 ${viaHaiku} 次、關鍵字備援 ${viaKeyword} 次${judged ? `（${((viaKeyword / judged) * 100).toFixed(1)}%）` : ''}`)
  if (usage.calls > 0) out.push(`- ${usageLine(usage)}`)
  const problems = opts.diagnostics.filter(d => d.level !== 'warn')
  out.push(`- 包載入問題：${problems.length ? '' : '無'}`)
  for (const d of problems) out.push(`  - ${d.where}：${d.msg}`)
  const tips = inRange.filter(e => e.ev === 'tip')
  if (tips.length) out.push(`- 一次性小提示已出現：${tips.map(e => `${eff.rules.find(r => r.id === e.rule)?.name ?? String(e.rule)}（${md(dayOf(e))}）`).join('、')}`)
  const rework = inRange.filter(e => e.ev === 'rework')
  if (rework.length) out.push(`- 返工判定：模型 ${rework.filter(e => e.via === 'haiku').length} 次、關鍵字加檔案交集 ${rework.filter(e => e.via === 'keyword').length} 次`)
  out.push('')

  out.push('## 原始計數（給 AI 彙整用）')
  const counts: Record<string, number> = {}
  const bump = (k: string, n = 1) => {
    counts[k] = (counts[k] ?? 0) + n
  }
  for (const e of inRange) {
    bump(e.ev)
    if (e.ev === 'turn') {
      if (e.changed === true) bump('turn.changed')
      if (e.verified === true) bump('turn.verified')
    }
    if (typeof e.rule === 'string' && (OUTCOMES as readonly string[]).includes(e.ev)) bump(`${e.ev}|${e.rule}`)
  }
  const perDay: Record<string, Record<string, number>> = {}
  for (const d of days) {
    const of = inRange.filter(e => dayOf(e) === d)
    perDay[d] = { prompt: count(of, 'prompt'), turn: count(of, 'turn'), hint: count(of, 'hint'), fixed: count(of, 'fixed'), ignored: count(of, 'ignored') }
  }
  out.push('```json')
  out.push(
    JSON.stringify({
      schema: REPORT_SCHEMA,
      source: 'sidebar-coach',
      vocab: VOCAB_VERSION,
      from: fromDay,
      to: toDay,
      packs: eff.stamp,
      use: { days: days.length, sessions, turns, prompts: count(inRange, 'prompt'), last: lastDay ?? null },
      rules: rows.map(r => {
        const n = (ev: string) => count(inRange, ev, r.id)
        return {
          id: r.id,
          name: r.name,
          pack: r.from,
          kind: isTip(eff, r.id) || (!r.from && n('tip') > 0) ? 'tip' : 'habit',
          good: n('good'),
          self: n('self'),
          hint: n('hint'),
          fixed: n('fixed'),
          ignored: n('ignored'),
          silent: n('silent'),
          tip: n('tip'),
        }
      }),
      metrics: eff.metrics
        .filter(m => m.per === 'all')
        .map(m => {
          const res = evalMetric(m, inRange)
          return { id: m.id, label: m.label, value: round3(res.value), n: res.denom, enough: enough(m, res) }
        }),
      trust: { model: viaHaiku, keyword: viaKeyword, load_errors: problems.length },
      counts,
      days: perDay,
      haikuCalls: usage.calls,
      fallbacks: usage.fallbacks,
    }),
  )
  out.push('```')
  out.push(opts.topics ? '本報告有次數、比例，以及你打開的卡點時間與主題；不含任何訊息原文、檔案路徑或指令。' : '本報告只含次數與比例，不含任何訊息原文、檔案路徑或指令。')
  return out.join('\n') + '\n'
}
