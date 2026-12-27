// Builds the classifier's guide from the effective pack. The frame is fixed engine text;
// every rule's meaning comes from the pack. Same pack in, same system text out, so the
// cached system prompt is reused until the pack itself changes (settings never enter it).
// Built after the auto mode classifier: a fixed template, and a transcript that carries
// only the learner's messages and the AI's tool calls (never the AI's prose or tool output),
// so the AI cannot talk the classifier round.

import type { RuleId } from '../types'
import type { Effective, Rule } from './pack'
import { SIGNALS } from './signals'
import type { Facts } from './signals'

export const WINDOW = 5 // learner messages the classifier sees
export const MSG_CHARS = 200

export type Judge = {
  system: string
  stage1: string
  stage2: string
  schema: Record<string, unknown>
  flagIds: RuleId[]
  wellIds: RuleId[]
  fixIds: RuleId[]
  variants: Record<RuleId, string[]>
}

export type Verdict = {
  flags: RuleId[]
  improved: RuleId[]
  didWell: RuleId[]
  variant: Record<RuleId, string>
  rework: boolean
  topic: string // '' unless the learner turned topics on
  via: 'haiku' | 'keyword'
}

export const quietVerdict = (): Verdict => ({ flags: [], improved: [], didWell: [], variant: {}, rework: false, topic: '', via: 'haiku' })

const INTRO = `You watch a learner working with an AI agent in Claude Code, and you judge a few habits their teacher cares about. You never talk to the learner; you only label what you see. Most messages are fine: label a sticking point only when you are fairly sure, because a wrong hint teaches the learner to ignore the coach.

You are given <signals> (facts the plugin measured) and <messages> (the learner's last few messages, oldest first, the LATEST last). You never see what the AI said. Judge the LATEST message, using the earlier ones as context.`

const CLOSING = `## Improvement, doing well, rework
pending_hints lists hints the learner saw just before this message. For each, say in "improved" whether the LATEST message (or the tool calls listed) fixed it, as each rule's "Counts as fixed" says.
did_well: a habit the learner showed by themselves where it applied and no hint for it was pending.
A rule may not be in both flags and did_well. A rule whose "applies only when" does not hold is neither flagged nor did_well.
rework: true only when rework_window is yes and the LATEST message asks the AI to change back, undo or redo something it did in its last few turns (not a new request, not a small addition).`

function ruleSection(r: Rule): string {
  const when = r.requires.length ? r.requires.map(c => `${c.not ? 'not ' : ''}${c.signal}${c.op ? ` ${c.op} ${c.n}` : ''}`).join(' and ') : 'always'
  const parts = [`## Rule: ${r.id}`, `kind: ${r.kind === 'tip' ? 'tip (a one-time tip, not a correction)' : 'habit'}; applies only when: ${when}`]
  parts.push(`Sticking point:\n${r.criteria || 'Never flag this rule.'}`)
  if (r.examples) parts.push(`Examples:\n${r.examples}`)
  if (r.kind === 'habit' && r.fixed) parts.push(`Counts as fixed after a hint:\n${r.fixed}`)
  if (r.well) parts.push(`Counts as doing well unprompted:\n${r.well}`)
  if (r.variants.length) parts.push(`Variants (choose one when you flag it, or none):\n${r.variants.map(v => `- ${v.key}: ${v.when}`).join('\n')}`)
  return parts.join('\n')
}

const promptSignals = () => Object.entries(SIGNALS).filter(([, s]) => s.stage !== 'turn')

const SIGNAL_GLOSSARY = () => `## Signals\n${promptSignals().map(([name, s]) => `- ${name}: ${s.about}`).join('\n')}`

export function buildGuide(eff: Effective): Judge {
  const flagIds = eff.rules.filter(r => r.criteria).map(r => r.id)
  const fixIds = eff.rules.filter(r => r.kind === 'habit').map(r => r.id)
  const wellIds = eff.rules.filter(r => r.well).map(r => r.id)
  const variantRules = eff.rules.filter(r => r.variants.length && r.criteria)
  const variants: Record<RuleId, string[]> = {}
  for (const r of variantRules) variants[r.id] = r.variants.map(v => v.key)
  const system = [INTRO, eff.about, SIGNAL_GLOSSARY(), ...eff.rules.map(ruleSection), CLOSING].filter(Boolean).join('\n\n')

  const properties: Record<string, unknown> = {}
  const required: string[] = []
  const shape: string[] = []
  const lines: string[] = []
  // An empty enum is not valid schema: an empty list leaves its field out altogether.
  const arrayField = (key: string, ids: RuleId[], what: string) => {
    if (!ids.length) return
    properties[key] = { type: 'array', items: { type: 'string', enum: ids } }
    required.push(key)
    shape.push(`"${key}": []`)
    lines.push(`- ${key}: ${what}, from ${ids.map(i => `"${i}"`).join(', ')} (empty when none);`)
  }
  arrayField('flags', flagIds, 'sticking points shown')
  arrayField('improved', fixIds, 'pending hints the learner fixed')
  arrayField('did_well', wellIds, 'habits shown unprompted')
  if (variantRules.length) {
    const vp: Record<string, unknown> = {}
    for (const r of variantRules) vp[r.id] = { type: 'string', enum: [...(variants[r.id] ?? []), 'none'] }
    properties.variant = { type: 'object', additionalProperties: false, required: variantRules.map(r => r.id), properties: vp }
    required.push('variant')
    shape.push(`"variant": {${variantRules.map(r => `"${r.id}": "none"`).join(', ')}}`)
    lines.push('- variant: for each rule listed, the variant that fits when you flag it, else "none";')
  }
  properties.rework = { type: 'boolean' }
  required.push('rework')
  shape.push('"rework": false')
  lines.push('- rework: true if the LATEST message asks the AI to redo or undo its recent work (only when rework_window is yes).')
  const stage2 = `Judge the LATEST message carefully, then answer with JSON only, in this shape:\n{${shape.join(', ')}}\n${lines.join('\n')}`
  const stage1 =
    'Answer with one letter only. Y if the LATEST message may show any sticking point or any doing-well described in the guide, or asks the AI to undo or redo its recent work; when unsure, Y. N otherwise.'
  const schema = { type: 'object', additionalProperties: false, required, properties }
  return { system, stage1, stage2, schema, flagIds, wellIds, fixIds, variants }
}

// Asked for only while the learner has topics on (/coach topics on): one general phrase about the
// work at hand, so a teacher can place a sticking point. Kept out of the cached system text.
const TOPIC_ASK =
  '- topic: what the learner is working on, as one general phrase of at most 20 characters (or 8 English words) in the language of LATEST, such as "整理會議紀錄". Say the kind of work only: no names of people, companies, products, files or places, no numbers, and no quoted words.'

export function withTopic(j: Judge): Judge {
  const schema = j.schema as { required: string[]; properties: Record<string, unknown> }
  return {
    ...j,
    stage2: `${j.stage2.replace(', "rework": false}', ', "rework": false, "topic": ""}').replace('{"rework": false}', '{"rework": false, "topic": ""}')}\n${TOPIC_ASK}`,
    schema: { ...j.schema, required: [...schema.required, 'topic'], properties: { ...schema.properties, topic: { type: 'string' } } },
  }
}

// The model's phrase, held to what the learner was promised: short, one line, nothing that looks like
// an address, a path, a file name or a long number (6+ digits: a phone, an account). A year, a quarter
// or a version is fine. Anything else is dropped whole rather than trimmed.
const TOPIC_CHARS = 40
export function cleanTopic(v: unknown): string {
  if (typeof v !== 'string') return ''
  const t = v.replace(/\s+/g, ' ').replace(/[|`<>]/g, '').trim()
  if (t.length === 0 || t.length > TOPIC_CHARS || /[@\\/]|\d{6,}|\.[A-Za-z]\w+\b/.test(t)) return ''
  return t
}

const show = (v: Facts[string] | undefined) => (v === null || v === undefined ? 'unknown' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v))

export function buildWindow(messages: string[], facts: Facts): string {
  const signals = promptSignals().map(([name]) => `${name}: ${show(facts[name])}`)
  const lines = messages.slice(-WINDOW).map((m, i, all) => {
    const tag = i === all.length - 1 ? 'LATEST' : String(i + 1)
    return `${tag}. ${m.replace(/\s+/g, ' ').slice(0, MSG_CHARS)}`
  })
  return ['<signals>', ...signals, '</signals>', '<messages>', ...lines, '</messages>'].join('\n')
}

const pick = (v: unknown, allowed: RuleId[]): RuleId[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is RuleId => typeof x === 'string' && allowed.includes(x)))] : []

export function parseVerdict(text: string, judge: Judge): Verdict | null {
  const body = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  try {
    const raw = JSON.parse(body) as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const r = raw as Record<string, unknown>
    const flags = pick(r.flags, judge.flagIds)
    const didWell = pick(r.did_well, judge.wellIds).filter(id => !flags.includes(id))
    const variant: Record<RuleId, string> = {}
    const rv = r.variant && typeof r.variant === 'object' ? (r.variant as Record<string, unknown>) : {}
    for (const [id, keys] of Object.entries(judge.variants)) {
      const v = rv[id]
      if (typeof v === 'string' && keys.includes(v)) variant[id] = v
    }
    return { flags, improved: pick(r.improved, judge.fixIds), didWell, variant, rework: r.rework === true, topic: cleanTopic(r.topic), via: 'haiku' }
  } catch {
    return null
  }
}
