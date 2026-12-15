// Decisions: which hint, tip or cheer to show, and what to log. Pure. Knows rule shapes
// (kind, settle, requires, triggers, resolved_by, limits), never what a rule means.

import type { Band, Counts, RuleCount, RuleId } from '../types'
import type { LogEvent } from './events'
import type { Verdict } from './guide'
import { quietVerdict } from './guide'
import type { Effective, Rule } from './pack'
import { correctionClass, holds, isRedoClass } from './signals'
import type { Facts } from './signals'

export type CoachState = {
  counts: Counts
  pending: RuleId[] // hints the learner saw, awaiting their next move
  open: Record<RuleId, string> // turn_end rules flagged at the prompt, settled when the turn ends (value: variant)
  praised: RuleId[] // did well on this prompt: no trigger for them this turn
  tipsShown: RuleId[] // tips are shown once, ever
}

export type Decision = { state: CoachState; band: Band | null; log: LogEvent[] }

export const freshState = (counts: Counts = {}, tipsShown: RuleId[] = []): CoachState => ({ counts, pending: [], open: {}, praised: [], tipsShown })

const zero = (): RuleCount => ({ hints: 0, cheers: 0, streak: 0 })
export const countOf = (counts: Counts, id: RuleId): RuleCount => ({ ...zero(), ...(counts[id] ?? {}) })

type Via = 'haiku' | 'keyword' | 'signal'

// One decision in progress: state, band and log together.
class Draft {
  st: CoachState
  log: LogEvent[] = []
  hint: Band | null = null
  tip: Band | null = null
  cheer: Band | null = null
  readonly muted: Set<RuleId>
  constructor(st: CoachState, muted: Set<RuleId>) {
    this.st = st
    this.muted = muted
  }
  set(id: RuleId, patch: Partial<RuleCount>) {
    this.st = { ...this.st, counts: { ...this.st.counts, [id]: { ...countOf(this.st.counts, id), ...patch } } }
  }
  c(id: RuleId) {
    return countOf(this.st.counts, id)
  }
  faded(r: Rule) {
    const c = this.c(r.id)
    return c.hints >= r.maxHints || (r.ignoreLimit > 0 && c.streak >= r.ignoreLimit)
  }
  fixed(r: Rule, via: Via) {
    this.log.push({ rule: r.id, ev: 'fixed', via })
    this.set(r.id, { streak: 0 })
    if (r.cheer && !this.cheer && this.c(r.id).cheers < r.maxCheers) {
      this.cheer = { rule: r.id, kind: 'cheer', text: r.cheer }
      this.set(r.id, { cheers: this.c(r.id).cheers + 1 })
    }
  }
  ignored(r: Rule, via: Via) {
    this.log.push({ rule: r.id, ev: 'ignored', via })
    this.set(r.id, { streak: this.c(r.id).streak + 1 })
  }
  did(r: Rule, via: Via) {
    this.log.push({ rule: r.id, ev: this.faded(r) ? 'self' : 'good', via })
    this.set(r.id, { streak: 0 })
  }
  raise(r: Rule, hintKey: string, via: Via) {
    const silent = (why: 'muted' | 'faded' | 'crowded') => this.log.push({ rule: r.id, ev: 'silent', via, why })
    if (this.muted.has(r.id)) return silent('muted')
    if (this.faded(r)) return silent('faded')
    if (this.hint) return silent('crowded')
    this.log.push(hintKey === 'default' ? { rule: r.id, ev: 'hint', via } : { rule: r.id, ev: 'hint', via, var: hintKey })
    this.set(r.id, { hints: this.c(r.id).hints + 1 })
    if (!this.st.pending.includes(r.id)) this.st = { ...this.st, pending: [...this.st.pending, r.id] }
    this.hint = { rule: r.id, kind: 'hint', text: r.hints[hintKey] ?? r.hints.default ?? '' }
  }
  done(): Decision {
    return { state: this.st, band: this.hint ?? this.tip ?? this.cheer, log: this.log }
  }
}

const byId = (eff: Effective) => new Map(eff.rules.map(r => [r.id, r]))

// After the learner's message is judged.
export function decidePrompt(eff: Effective, muted: Set<RuleId>, st0: CoachState, v: Verdict, facts: Facts): Decision {
  const rules = byId(eff)
  const d = new Draft({ ...st0, pending: [], praised: [] }, muted)
  const via: Via = v.via

  // A. Settle the hints shown before this message.
  for (const id of st0.pending) {
    const r = rules.get(id)
    if (!r) continue
    if (v.improved.includes(id) || v.didWell.includes(id)) d.fixed(r, via)
    else if (r.settle === 'turn_end') d.st = { ...d.st, pending: [...d.st.pending, id] }
    else d.ignored(r, via)
  }

  // B. New sticking points.
  for (const id of v.flags) {
    const r = rules.get(id)
    if (!r || st0.pending.includes(id) || !holds(r.requires, facts)) continue
    if (r.kind === 'tip') {
      if (d.st.tipsShown.includes(id) || muted.has(id) || d.hint || d.tip) continue
      d.tip = { rule: id, kind: 'tip', text: r.hints.default ?? '' }
      d.log.push({ rule: id, ev: 'tip' })
      d.st = { ...d.st, tipsShown: [...d.st.tipsShown, id] }
    } else if (r.settle === 'turn_end') d.st = { ...d.st, open: { ...d.st.open, [id]: v.variant[id] ?? '' } }
    else d.raise(r, 'default', via)
  }

  // C. Done well, unprompted.
  for (const id of v.didWell) {
    const r = rules.get(id)
    if (!r || r.kind === 'tip' || v.flags.includes(id) || st0.pending.includes(id) || !holds(r.requires, facts)) continue
    d.did(r, via)
    d.st = { ...d.st, praised: [...d.st.praised, id], open: Object.fromEntries(Object.entries(d.st.open).filter(([k]) => k !== id)) }
  }
  return d.done()
}

// When the AI's turn ends (not called for an aborted turn).
export function decideTurnEnd(eff: Effective, muted: Set<RuleId>, st0: CoachState, facts: Facts): Decision {
  const rules = byId(eff)
  const d = new Draft(st0, muted)
  const resolved = (r: Rule) => r.resolvedBy.some(s => facts[s] === true)

  // A. turn_end hints still pending: settled now.
  for (const id of st0.pending) {
    const r = rules.get(id)
    if (!r || r.settle !== 'turn_end') continue
    d.st = { ...d.st, pending: d.st.pending.filter(x => x !== id) }
    if (resolved(r)) d.fixed(r, 'signal')
    else d.ignored(r, 'signal')
  }

  // B. Flagged at the prompt, waiting for this turn.
  const raised = new Set<RuleId>()
  for (const [id, variant] of Object.entries(st0.open)) {
    const r = rules.get(id)
    if (!r) continue
    if (resolved(r)) d.did(r, 'signal')
    else {
      d.raise(r, variant || 'default', 'signal')
      raised.add(id)
    }
  }
  d.st = { ...d.st, open: {} }

  // C. Triggers: engine signals that raise a hint without the classifier.
  for (const r of eff.rules) {
    if (!r.triggers.length || r.kind === 'tip' || st0.praised.includes(r.id) || raised.has(r.id) || d.st.pending.includes(r.id)) continue
    const t = r.triggers.find(s => facts[s] === true)
    if (!t) continue
    if (d.hint) continue // one band at a time; a trigger is not logged when another hint holds it
    d.raise(r, t, 'signal')
  }
  return d.done()
}

const allMatch = (res: RegExp[], t: string) => res.length > 0 && res.every(re => re.test(t))
const anyMatch = (res: RegExp[], t: string) => res.some(re => re.test(t))

// Fallback when the classifier fails or times out: each rule's keywords, one algorithm for all.
export function keywordVerdict(eff: Effective, latest: string, facts: Facts, pending: RuleId[]): Verdict {
  const t = latest.trim().slice(0, 500)
  const v: Verdict = { ...quietVerdict(), via: 'keyword' }
  for (const r of eff.rules) {
    const kw = r.keywords
    if (!holds(r.requires, facts)) continue
    if (kw) {
      if (allMatch(kw.well, t)) v.didWell.push(r.id)
      else if (
        (kw.flag.length || kw.flagAbsent.length) &&
        holds(kw.flagWhen, facts) &&
        (kw.flag.length === 0 || allMatch(kw.flag, t)) &&
        !anyMatch(kw.flagAbsent, t) &&
        !anyMatch(kw.skip, t) &&
        (kw.maxChars === undefined || t.length < kw.maxChars)
      )
        v.flags.push(r.id)
    }
    if (pending.includes(r.id) && ((kw && allMatch(kw.fixed, t)) || r.resolvedBy.some(s => facts[s] === true))) v.improved.push(r.id)
  }
  v.rework = facts.rework_window === true && isRedoClass(correctionClass(t))
  return v
}

// A situation the coach must settle either way skips stage 1.
export function isSituational(eff: Effective, facts: Facts, pending: RuleId[]): boolean {
  return pending.length > 0 || facts.rework_window === true || eff.rules.some(r => r.requires.length > 0 && holds(r.requires, facts))
}

// Skip what is not the learner talking to the AI.
export function shouldJudge(text: string): boolean {
  const t = text.trim()
  return t.length > 0 && !t.startsWith('/') && !t.startsWith('!')
}

// Ignored-in-a-row per rule, replayed from the record (newest first): the record is the state.
export function replayStreaks(events: { ev: string; rule?: RuleId }[]): Record<RuleId, number> {
  const out: Record<RuleId, number> = {}
  const done = new Set<RuleId>()
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (!e || typeof e.rule !== 'string' || done.has(e.rule)) continue
    if (e.ev === 'ignored') out[e.rule] = (out[e.rule] ?? 0) + 1
    else if (e.ev === 'fixed' || e.ev === 'good' || e.ev === 'self') done.add(e.rule)
  }
  return out
}
