// The learner's own settings: mute a rule for a while, keep only some, pause all.
// Settings never change what a rule says: an Op carries no text at all.
// Muting hides hints only; the coach still judges and records.

import type { RuleId } from '../types'
import type { Effective } from './pack'

export type Settings = {
  muted: Record<RuleId, number> // epoch ms it ends; 0: until turned back on
  paused: number | null
  advanced?: boolean // the built-in advanced pack, on top of the default one (/coach pack)
  topics?: boolean // off unless the learner turned it on
  topicsGen?: number // goes up each time topics are turned off: a phrase from before then is never kept
}
export type Op = { op: 'mute' | 'unmute' | 'only' | 'pause' | 'resume' | 'none'; rules: RuleId[]; days: number }
export type RuleName = { id: RuleId; name: string }

export const emptySettings = (): Settings => ({ muted: {}, paused: null })

const DAY = 86_400_000
const OPS = ['mute', 'unmute', 'only', 'pause', 'resume', 'none'] as const
const MAX_DAYS = 90

const active = (until: number | null | undefined, now: number) => until === 0 || (typeof until === 'number' && until > now)

export function mutedNow(s: Settings, allIds: RuleId[], now: number): Set<RuleId> {
  if (active(s.paused, now)) return new Set(allIds)
  return new Set(allIds.filter(id => active(s.muted[id], now)))
}

export function muteView(s: Settings, allIds: RuleId[], now: number): { rule: RuleId; until: number }[] {
  if (active(s.paused, now)) return allIds.map(rule => ({ rule, until: s.paused ?? 0 }))
  return allIds.filter(id => active(s.muted[id], now)).map(rule => ({ rule, until: s.muted[rule] ?? 0 }))
}

const md = (ms: number) => {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

const EXAMPLES = '可以這樣說：/coach 先關掉某條規則一週、/coach 這週只提醒某條規則、/coach 全部暫停到明天。'

export function applyOp(s: Settings, op: Op, rules: RuleName[], now: number): { settings: Settings; echo: string; changed: boolean } {
  const ids = rules.map(r => r.id)
  const name = (id: RuleId) => rules.find(r => r.id === id)?.name ?? id
  const named = (list: RuleId[]) => list.map(id => `「${name(id)}」`).join('、')
  const valid = op.rules.filter(id => ids.includes(id))
  const days = Math.max(0, Math.min(MAX_DAYS, Math.round(op.days || 0)))
  const until = days === 0 ? 0 : now + days * DAY
  const when = until === 0 ? '直到你說恢復' : `到 ${md(until)}`
  const keep = (msg: string) => ({ settings: s, echo: `${msg}\n${EXAMPLES}`, changed: false })
  const note = '紀錄照常，只是不跳提示。'

  switch (op.op) {
    case 'mute': {
      if (!valid.length) return keep('沒聽懂要關哪一條，什麼都沒改。')
      const muted = { ...s.muted }
      for (const id of valid) muted[id] = until
      return { settings: { ...s, muted }, echo: `已設定：${named(valid)}先不提醒，${when}。${note}要恢復：/coach 恢復${name(valid[0] ?? '')}`, changed: true }
    }
    case 'only': {
      if (!valid.length) return keep('沒聽懂要留哪一條，什麼都沒改。')
      const muted = { ...s.muted }
      const others = ids.filter(id => !valid.includes(id))
      for (const id of others) muted[id] = until
      for (const id of valid) delete muted[id]
      return { settings: { ...s, muted }, echo: `已設定：只提醒${named(valid)}，其他 ${others.length} 條先不提醒，${when}。${note}要恢復：/coach 全部恢復`, changed: true }
    }
    case 'unmute': {
      const list = valid.length ? valid : Object.keys(s.muted)
      const muted = { ...s.muted }
      for (const id of list) delete muted[id]
      return { settings: { ...s, muted }, echo: valid.length ? `已恢復：${named(valid)}會照常提醒。` : '已恢復：全部規則照常提醒。', changed: true }
    }
    case 'pause':
      return { settings: { ...s, paused: until }, echo: `已暫停：全部先不提醒，${when}。${note}要恢復：/coach 全部恢復`, changed: true }
    case 'resume': {
      if (valid.length) {
        const muted = { ...s.muted }
        for (const id of valid) delete muted[id]
        return { settings: { ...s, muted }, echo: `已恢復：${named(valid)}會照常提醒。`, changed: true }
      }
      return { settings: { ...s, muted: {}, paused: null }, echo: '已恢復：全部規則照常提醒。', changed: true }
    }
    default:
      return keep('沒聽懂要改什麼設定，什麼都沒改。（這裡只能開關提醒，改不了規則內容）')
  }
}

// The model's answer, checked: unknown ops and ids are dropped.
export function readOp(text: string, allIds: RuleId[]): Op | null {
  try {
    const raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Record<string, unknown>
    const op = OPS.find(o => o === raw.op)
    if (!op) return null
    const rules = Array.isArray(raw.rules) ? raw.rules.filter((x): x is string => typeof x === 'string' && allIds.includes(x)) : []
    const days = typeof raw.days === 'number' && Number.isFinite(raw.days) ? Math.min(MAX_DAYS, Math.max(0, Math.round(raw.days))) : 0
    return { op, rules: [...new Set(rules)], days }
  } catch {
    return null
  }
}

export function parserAsk(eff: Effective): { system: string; schema: Record<string, unknown> } {
  const ids = eff.rules.map(r => r.id)
  const system = `A learner typed a request to their coaching plugin. Turn it into one settings operation, as JSON. You can only switch hints on or off; you cannot change what a rule says.
Operations:
- mute: stop showing hints for the rules named, for "days" days (0 = until turned back on);
- only: show hints only for the rules named; mute every other rule for "days" days;
- unmute: show hints again for the rules named (empty rules = all);
- pause: stop all hints for "days" days (0 = until resumed);
- resume: show all hints again (or only the rules named);
- none: the request is not one of these (for example, it asks to change a rule's wording or criteria).
"這週" or "一週" is 7 days; "今天" is 1; "先關掉" with no time is 0.
Rules (id — name):
${eff.rules.map(r => `- ${r.id} — ${r.name}`).join('\n')}`
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['op', 'rules', 'days'],
    properties: {
      op: { type: 'string', enum: [...OPS] },
      rules: ids.length ? { type: 'array', items: { type: 'string', enum: ids } } : { type: 'array', items: { type: 'string' } },
      days: { type: 'integer' }, // the API refuses minimum/maximum here; readOp clamps
    },
  }
  return { system, schema }
}
