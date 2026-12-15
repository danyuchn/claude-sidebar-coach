// Coaching packs: parse one pack (markdown with a small front matter) and merge the layers.
// A pack carries text and names; the engine carries code. Parsing never throws: a broken
// rule is dropped with a diagnostic, and the same id from a lower layer stays in force.

import type { RuleId } from '../types'
import { parseFormula, VOCAB_VERSION } from './events'
import type { Expr } from './events'
import { SIGNALS } from './signals'
import type { Cond, Stage } from './signals'

export type Keywords = { flagWhen: Cond[]; flag: RegExp[]; flagAbsent: RegExp[]; skip: RegExp[]; maxChars?: number; well: RegExp[]; fixed: RegExp[] }

export type Rule = {
  id: RuleId
  name: string
  kind: 'habit' | 'tip'
  settle: 'prompt' | 'turn_end'
  requires: Cond[]
  resolvedBy: string[]
  triggers: string[]
  maxHints: number
  maxCheers: number
  ignoreLimit: number
  criteria: string
  examples: string
  fixed: string
  well: string
  hints: Record<string, string> // 'default' always; other keys: a trigger signal or a variant key
  variants: { key: string; when: string }[]
  cheer: string
  keywords: Keywords | null
  from: string
}

export type Metric = {
  id: string
  label: string
  per: 'rule' | 'all'
  formula: Expr
  source: string
  format: 'percent' | 'ratio' | 'count'
  better?: 'high' | 'low'
  minN: number
  note: string
  from: string
}

export type Diagnostic = { level: 'fatal' | 'error' | 'warn'; where: string; msg: string }
export type Pack = { id: string; name: string; version: number; vocab: number; about: string; disable: string[]; rules: Rule[]; metrics: Metric[] }
export type Origin = 'default' | 'installed' | 'folder'
export type Layer = { origin: Origin; label: string; pack: Pack | null; diagnostics: Diagnostic[] }
export type Effective = { rules: Rule[]; metrics: Metric[]; about: string; layers: Layer[]; stamp: string }

const ID = /^[a-z0-9][a-z0-9_-]*$/
const PACK_ID = /^[a-z0-9-]+$/
const CRITERIA_WARN = 1500

const RULE_ATTRS = new Set(['name', 'kind', 'settle', 'requires', 'resolved_by', 'triggers', 'max_hints', 'max_cheers', 'ignore_limit'])
const RULE_BLOCKS = new Set(['criteria', 'examples', 'fixed', 'well', 'hint', 'variants', 'cheer', 'keywords'])
const METRIC_ATTRS = new Set(['label', 'formula', 'per', 'format', 'better', 'min_n', 'note'])
const FRONT_KEYS = new Set(['pack', 'name', 'version', 'vocab', 'disable'])
const KEYWORD_KEYS = new Set(['flag', 'flag_absent', 'flag_when', 'skip', 'max_chars', 'well', 'fixed'])

type Section = { type: string; id: string; attrs: [string, string][]; blocks: [string, string][]; loose: number }

const list = (v: string) =>
  v
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)

function splitFront(text: string): { front: Record<string, string> | null; body: string } {
  const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')
  if (lines[0]?.trim() !== '---') return { front: null, body: lines.join('\n') }
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
  if (end < 0) return { front: null, body: lines.join('\n') }
  const front: Record<string, string> = {}
  for (const l of lines.slice(1, end)) {
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(l.trim())
    if (m && m[1]) front[m[1]] = (m[2] ?? '').trim()
  }
  return { front, body: lines.slice(end + 1).join('\n') }
}

function sections(body: string): { about: string; list: Section[]; stray: string[] } {
  const out: Section[] = []
  const stray: string[] = []
  let about: string[] | null = null
  let cur: Section | null = null
  let block: { name: string; lines: string[] } | null = null
  let aboutText = ''
  const closeBlock = () => {
    if (cur && block) cur.blocks.push([block.name, block.lines.join('\n').trim()])
    block = null
  }
  const closeSection = () => {
    closeBlock()
    if (about) aboutText = about.join('\n').trim()
    about = null
    if (cur) out.push(cur)
    cur = null
  }
  for (const raw of body.split('\n')) {
    const h2 = /^##(?!#)\s*(.+?)\s*$/.exec(raw)
    if (h2) {
      closeSection()
      const head = h2[1] ?? ''
      if (/^about$/i.test(head)) about = []
      else {
        const m = /^([a-z]+)\s*:\s*(\S+)$/i.exec(head)
        if (m) cur = { type: (m[1] ?? '').toLowerCase(), id: m[2] ?? '', attrs: [], blocks: [], loose: 0 }
        else stray.push(head)
      }
      continue
    }
    if (about) {
      about.push(raw)
      continue
    }
    if (!cur) continue
    const h3 = /^###(?!#)\s*(.+?)\s*$/.exec(raw)
    if (h3) {
      closeBlock()
      block = { name: h3[1] ?? '', lines: [] }
      continue
    }
    if (block) {
      block.lines.push(raw)
      continue
    }
    const attr = /^\s*-\s*([A-Za-z_][\w]*)\s*:\s*(.*?)\s*$/.exec(raw)
    if (attr) cur.attrs.push([attr[1] ?? '', attr[2] ?? ''])
    else if (raw.trim()) cur.loose += 1
  }
  closeSection()
  return { about: aboutText, list: out, stray }
}

// "ai_changed", "!ai_changed", "same_file_turns>=3"
function parseCond(src: string, allowed: Stage[]): { cond?: Cond; error?: string } {
  const m = /^(!?)\s*([a-z_]+)\s*(?:(>=|<=)\s*(\d+))?$/.exec(src.trim())
  if (!m) return { error: `cannot read the condition "${src}"` }
  const signal = m[2] ?? ''
  const spec = SIGNALS[signal]
  if (!spec) return { error: `unknown signal "${signal}"` }
  if (!allowed.includes(spec.stage)) return { error: `signal "${signal}" is not measured at this stage` }
  if (m[3] && spec.type !== 'num') return { error: `signal "${signal}" is not a number` }
  return { cond: m[3] ? { signal, not: m[1] === '!', op: m[3] as '>=' | '<=', n: Number(m[4]) } : { signal, not: m[1] === '!' } }
}

const PROMPT_STAGES: Stage[] = ['prompt', 'both']
const TURN_STAGES: Stage[] = ['turn', 'both']

function int(v: string, fallback: number): number | null {
  if (v === '') return fallback
  return /^\d+$/.test(v) ? Number(v) : null
}

function parseKeywords(text: string, where: string, diags: Diagnostic[]): { kw: Keywords | null; error?: string } {
  const kw: Keywords = { flagWhen: [], flag: [], flagAbsent: [], skip: [], well: [], fixed: [] }
  let any = false
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const m = /^\s*-\s*([a-z_]+)\s*:\s?(.*)$/.exec(line)
    if (!m) {
      diags.push({ level: 'warn', where, msg: `keywords: cannot read "${line.trim().slice(0, 40)}"` })
      continue
    }
    const key = m[1] ?? ''
    const value = (m[2] ?? '').trim()
    if (!KEYWORD_KEYS.has(key)) {
      diags.push({ level: 'warn', where, msg: `keywords: unknown key "${key}"` })
      continue
    }
    if (key === 'max_chars') {
      const n = int(value, 0)
      if (n === null) diags.push({ level: 'warn', where, msg: 'keywords: max_chars is not a whole number' })
      else kw.maxChars = n
      continue
    }
    if (key === 'flag_when') {
      for (const c of list(value)) {
        const r = parseCond(c, PROMPT_STAGES)
        if (r.error) return { kw: null, error: `keywords flag_when: ${r.error}` }
        if (r.cond) kw.flagWhen.push(r.cond)
      }
      any = true
      continue
    }
    let re: RegExp
    try {
      re = new RegExp(value, 'i')
    } catch {
      diags.push({ level: 'warn', where, msg: `keywords: the pattern for ${key} does not compile, line dropped` })
      continue
    }
    const target = { flag: kw.flag, flag_absent: kw.flagAbsent, skip: kw.skip, well: kw.well, fixed: kw.fixed }[key as 'flag']
    target.push(re)
    any = true
  }
  return { kw: any ? kw : null }
}

function parseRule(sec: Section, packId: string, label: string, diags: Diagnostic[]): Rule | null {
  const where = `${label} › rule: ${sec.id}`
  const fail = (msg: string) => {
    diags.push({ level: 'error', where, msg: `${msg}; rule not loaded` })
    return null
  }
  if (!ID.test(sec.id)) return fail('the id may hold only a-z, 0-9, - and _')
  const a: Record<string, string> = {}
  for (const [k, v] of sec.attrs) {
    if (!RULE_ATTRS.has(k)) diags.push({ level: 'warn', where, msg: `unknown attribute "${k}"` })
    else a[k] = v
  }
  if (sec.loose) diags.push({ level: 'warn', where, msg: `${sec.loose} line(s) before the first ### were not read` })
  const name = a.name ?? ''
  if (!name) return fail('name is missing')
  const kind = a.kind || 'habit'
  if (kind !== 'habit' && kind !== 'tip') return fail(`kind must be habit or tip, not "${kind}"`)
  const settle = a.settle || 'prompt'
  if (settle !== 'prompt' && settle !== 'turn_end') return fail(`settle must be prompt or turn_end, not "${settle}"`)
  const requires: Cond[] = []
  for (const c of list(a.requires ?? '')) {
    const r = parseCond(c, PROMPT_STAGES)
    if (r.error) return fail(`requires: ${r.error}`)
    if (r.cond) requires.push(r.cond)
  }
  const signalList = (key: string): string[] | string => {
    const out: string[] = []
    for (const s of list(a[key] ?? '')) {
      const r = parseCond(s, TURN_STAGES)
      if (r.error) return `${key}: ${r.error}`
      if (r.cond?.not || r.cond?.op) return `${key}: name signals only, no ! or >=`
      out.push(s)
    }
    return out
  }
  const resolvedBy = signalList('resolved_by')
  if (typeof resolvedBy === 'string') return fail(resolvedBy)
  const triggers = signalList('triggers')
  if (typeof triggers === 'string') return fail(triggers)
  const nums: Record<string, number> = {}
  for (const [key, dflt] of [
    ['max_hints', 3],
    ['max_cheers', 2],
    ['ignore_limit', 0],
  ] as const) {
    const n = int(a[key] ?? '', dflt)
    if (n === null) return fail(`${key} must be a whole number`)
    nums[key] = n
  }

  const text: Record<string, string> = {}
  const hintsRaw: Record<string, string> = {}
  const variants: { key: string; when: string }[] = []
  let keywords: Keywords | null = null
  for (const [head, body] of sec.blocks) {
    const hm = /^hint\s*:\s*(.+)$/i.exec(head)
    if (hm) {
      hintsRaw[(hm[1] ?? '').trim()] = body
      continue
    }
    const b = head.toLowerCase()
    if (!RULE_BLOCKS.has(b)) {
      diags.push({ level: 'warn', where, msg: `unknown block "### ${head}"` })
      continue
    }
    if (b === 'hint') hintsRaw.default = body
    else if (b === 'variants') {
      for (const line of body.split('\n')) {
        const m = /^\s*-\s*([^:]+?)\s*:\s*(.+)$/.exec(line)
        if (m) variants.push({ key: (m[1] ?? '').trim(), when: (m[2] ?? '').trim() })
        else if (line.trim()) diags.push({ level: 'warn', where, msg: `variants: cannot read "${line.trim().slice(0, 40)}"` })
      }
    } else if (b === 'keywords') {
      const r = parseKeywords(body, where, diags)
      if (r.error) return fail(r.error)
      keywords = r.kw
    } else text[b] = body
  }
  const criteria = text.criteria ?? ''
  if (kind === 'habit' && !hintsRaw.default) return fail('### hint is missing')
  if (kind === 'habit' && !criteria && triggers.length === 0) return fail('needs ### criteria or triggers')
  if (kind === 'tip' && (!criteria || !hintsRaw.default)) return fail('a tip needs ### criteria and ### hint')
  if (criteria.length > CRITERIA_WARN) diags.push({ level: 'warn', where, msg: `criteria is ${criteria.length} characters; long criteria make every judgement slower` })
  const known = new Set([...triggers, ...variants.map(v => v.key)])
  const hints: Record<string, string> = { default: hintsRaw.default ?? '' }
  for (const [k, v] of Object.entries(hintsRaw)) {
    if (k === 'default') continue
    if (!known.has(k)) diags.push({ level: 'warn', where, msg: `### hint: ${k} names no trigger or variant` })
    hints[k] = v.split('{hint}').join(hints.default ?? '')
  }
  return {
    id: sec.id,
    name,
    kind,
    settle,
    requires,
    resolvedBy,
    triggers,
    maxHints: nums.max_hints ?? 3,
    maxCheers: nums.max_cheers ?? 2,
    ignoreLimit: nums.ignore_limit ?? 0,
    criteria,
    examples: text.examples ?? '',
    fixed: text.fixed ?? '',
    well: text.well ?? '',
    hints,
    variants,
    cheer: text.cheer ?? '',
    keywords,
    from: packId,
  }
}

function parseMetric(sec: Section, packId: string, label: string, diags: Diagnostic[]): Metric | null {
  const where = `${label} › metric: ${sec.id}`
  const fail = (msg: string) => {
    diags.push({ level: 'error', where, msg: `${msg}; metric not loaded` })
    return null
  }
  if (!ID.test(sec.id)) return fail('the id may hold only a-z, 0-9, - and _')
  const a: Record<string, string> = {}
  for (const [k, v] of sec.attrs) {
    if (!METRIC_ATTRS.has(k)) diags.push({ level: 'warn', where, msg: `unknown attribute "${k}"` })
    else a[k] = v
  }
  if (sec.blocks.length) diags.push({ level: 'warn', where, msg: 'a metric has no ### blocks; they were not read' })
  if (!a.label) return fail('label is missing')
  if (!a.formula) return fail('formula is missing')
  const f = parseFormula(a.formula)
  if (!f.expr) return fail(`formula: ${f.error ?? 'cannot read it'}`)
  const per = a.per || 'all'
  if (per !== 'rule' && per !== 'all') return fail(`per must be rule or all, not "${per}"`)
  const format = a.format || 'ratio'
  if (format !== 'percent' && format !== 'ratio' && format !== 'count') return fail(`format must be percent, ratio or count, not "${format}"`)
  const better = a.better || undefined
  if (better !== undefined && better !== 'high' && better !== 'low') return fail(`better must be high or low, not "${better}"`)
  const minN = int(a.min_n ?? '', 5)
  if (minN === null) return fail('min_n must be a whole number')
  return { id: sec.id, label: a.label, per, formula: f.expr, source: a.formula, format, ...(better ? { better } : {}), minN, note: a.note ?? '', from: packId }
}

// Never throws: what it cannot use becomes a diagnostic.
export function parsePack(text: string, label = 'pack'): { pack: Pack | null; diagnostics: Diagnostic[] } {
  const diags: Diagnostic[] = []
  try {
    const { front, body } = splitFront(text)
    if (!front) return { pack: null, diagnostics: [{ level: 'fatal', where: label, msg: 'no front matter (the --- block at the top); nothing loaded' }] }
    const id = front.pack ?? ''
    if (!PACK_ID.test(id)) return { pack: null, diagnostics: [{ level: 'fatal', where: label, msg: id ? `pack id "${id}" may hold only a-z, 0-9 and -` : 'front matter has no pack: line' }] }
    const where = `${label} (${id})`
    for (const k of Object.keys(front)) if (!FRONT_KEYS.has(k)) diags.push({ level: 'warn', where, msg: `unknown front matter key "${k}"` })
    const version = int(front.version ?? '', 1)
    const vocab = int(front.vocab ?? '', 1)
    if (version === null) diags.push({ level: 'warn', where, msg: 'version is not a whole number; 1 used' })
    if (vocab === null) diags.push({ level: 'warn', where, msg: 'vocab is not a whole number; 1 used' })
    if ((vocab ?? 1) > VOCAB_VERSION) diags.push({ level: 'warn', where, msg: `written for vocabulary ${vocab}, this coach knows ${VOCAB_VERSION}; newer names will not load` })
    const disable = list(front.disable ?? '')
    const s = sections(body)
    for (const head of s.stray) diags.push({ level: 'warn', where, msg: `unknown section "## ${head}"` })
    const rules: Rule[] = []
    const metrics: Metric[] = []
    const seen = new Set<string>()
    for (const sec of s.list) {
      const key = `${sec.type}:${sec.id}`
      if (seen.has(key)) {
        diags.push({ level: 'warn', where: `${where} › ${sec.type}: ${sec.id}`, msg: 'defined twice in this pack; the later one is used' })
      }
      seen.add(key)
      if (sec.type === 'rule') {
        const r = parseRule(sec, id, where, diags)
        if (r) {
          const at = rules.findIndex(x => x.id === r.id)
          if (at >= 0) rules.splice(at, 1)
          rules.push(r)
        }
      } else if (sec.type === 'metric') {
        const m = parseMetric(sec, id, where, diags)
        if (m) {
          const at = metrics.findIndex(x => x.id === m.id)
          if (at >= 0) metrics.splice(at, 1)
          metrics.push(m)
        }
      } else diags.push({ level: 'warn', where, msg: `unknown section "## ${sec.type}: ${sec.id}"` })
    }
    for (const d of disable) {
      const isMetric = d.startsWith('metric:')
      const bare = isMetric ? d.slice(7) : d
      if ((isMetric ? metrics : rules).some(x => x.id === bare)) diags.push({ level: 'warn', where, msg: `"${d}" is both disabled and defined here; the definition wins` })
    }
    const parsedSomething = s.list.length > 0 || disable.length > 0 || s.about !== ''
    if (!parsedSomething) return { pack: null, diagnostics: [...diags, { level: 'fatal', where, msg: 'no rule, metric, about or disable found; nothing loaded' }] }
    return { pack: { id, name: front.name ?? id, version: version ?? 1, vocab: vocab ?? 1, about: s.about, disable, rules, metrics }, diagnostics: diags }
  } catch (err) {
    return { pack: null, diagnostics: [...diags, { level: 'fatal', where: label, msg: `could not be read (${String(err).slice(0, 80)})` }] }
  }
}

// Layers from bottom to top: default, installed (oldest first), folder. Whole-rule override:
// a rule's criteria, hints and keywords are written as one piece, so they are never mixed.
export function mergePacks(layers: Layer[]): Effective {
  const rules = new Map<string, Rule>()
  const metrics = new Map<string, Metric>()
  let about = ''
  const stamps: string[] = []
  for (const layer of layers) {
    const p = layer.pack
    if (!p) continue
    for (const d of p.disable) {
      if (d.startsWith('metric:')) metrics.delete(d.slice(7))
      else rules.delete(d)
    }
    for (const r of p.rules) rules.set(r.id, r)
    for (const m of p.metrics) metrics.set(m.id, m)
    if (p.about) about = p.about
    stamps.push(`${p.id}@${p.version}`)
  }
  return { rules: [...rules.values()], metrics: [...metrics.values()], about, layers, stamp: stamps.join('+') }
}

export const ruleOf = (eff: Effective, id: RuleId): Rule | undefined => eff.rules.find(r => r.id === id)
export const allDiagnostics = (eff: Effective): Diagnostic[] => eff.layers.flatMap(l => l.diagnostics)
