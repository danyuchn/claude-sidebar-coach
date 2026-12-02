import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { Band, Counts } from '../types'
import { GUIDE, STAGE1, STAGE2, STAGE2_SCHEMA } from './guide'
import {
  buildWindow,
  decidePrompt,
  decideTurnEnd,
  emptyCounts,
  emptyLedger,
  emptyUsage,
  keywordVerdict,
  noteTool,
  parseVerdict,
  quietVerdict,
  shouldJudge,
  summarize,
  wroteHarness,
  WINDOW,
} from './rules'
import type { CoachState, LogEvent, Signals, StoredEvent, TurnLedger, UsageTotals, Verdict } from './rules'

// v1: hints only, drawn in the band above the prompt; never blocks or rewrites the learner's prompt.
// Judging follows the auto mode classifier: a fixed guide, a short window of the learner's messages
// and the AI's tool calls (no AI prose), stage 1 one letter, stage 2 only when stage 1 flags.

const band = atom({ plugin: 'sidebar-coach', key: 'band' } as const, null as Band | null, { shape: 'band-1' })
const counts = atom({ plugin: 'sidebar-coach', key: 'counts' } as const, emptyCounts() as Counts, { shape: 'counts-1' })

const MODEL = 'haiku'
const MAX_EVENTS = 5000
const VERMILION = '#E85D42' // brand vermilion, light step (reads on dark and light)
const JUDGED_TOOLS = /^(Write|Edit|MultiEdit|NotebookEdit|Read|Bash|Grep|Glob|WebSearch|WebFetch|mcp__claude-in-chrome__.*)$/

type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }

// Per-load session memory; a reload starts it over (counts, for fading, live in $.state and survive).
type Ctx = {
  messages: string[]
  ledger: TurnLedger
  lastLedger: TurnLedger
  lastTurnEnd: number | null
  coach: Omit<CoachState, 'counts'>
  usage: UsageTotals
}

const newCtx = (): Ctx => ({
  messages: [],
  ledger: emptyLedger(),
  lastLedger: emptyLedger(),
  lastTurnEnd: null,
  coach: { pending: [], correctionOpen: false, layer: 'none' },
  usage: emptyUsage(),
})

function addUsage(ctx: Ctx, u: Usage | undefined): void {
  ctx.usage.input += u?.input_tokens ?? 0
  ctx.usage.output += u?.output_tokens ?? 0
  ctx.usage.cacheRead += u?.cache_read_input_tokens ?? 0
  ctx.usage.cacheWrite += u?.cache_creation_input_tokens ?? 0
}

async function record($: Engine, ctx: Ctx, log: LogEvent[]): Promise<void> {
  const stored = ((await $.store.get('usage')) as UsageTotals | undefined) ?? emptyUsage()
  const u = ctx.usage
  await $.store.set('usage', {
    calls: stored.calls + u.calls,
    stage2: stored.stage2 + u.stage2,
    input: stored.input + u.input,
    cacheRead: stored.cacheRead + u.cacheRead,
    cacheWrite: stored.cacheWrite + u.cacheWrite,
    output: stored.output + u.output,
    fallbacks: stored.fallbacks + u.fallbacks,
    ms: (stored.ms ?? 0) + u.ms, // ?? 0: usage stored before ms existed
  })
  ctx.usage = emptyUsage()
  if (log.length === 0) return
  const t = new Date(await $.clock.now()).toISOString()
  const events = ((await $.store.get('events')) as StoredEvent[] | undefined) ?? []
  await $.store.set('events', [...events, ...log.map(e => ({ ...e, t }))].slice(-MAX_EVENTS))
}

async function judge($: Engine, ctx: Ctx, s: Signals): Promise<Verdict> {
  const started = await $.clock.now()
  try {
    return await judgeOnce($, ctx, s)
  } finally {
    ctx.usage.ms += (await $.clock.now()) - started
  }
}

async function judgeOnce($: Engine, ctx: Ctx, s: Signals): Promise<Verdict> {
  const latest = ctx.messages[ctx.messages.length - 1] ?? ''
  const fallback = () => {
    ctx.usage.fallbacks += 1
    return keywordVerdict(latest, s)
  }
  const system = [{ text: GUIDE, cache: true as const }]
  const window = { text: buildWindow(ctx.messages, s), cache: true as const }
  // A situation the coach must settle either way (the AI just did work, or a hint is pending) skips stage 1.
  const situational = s.aiWroteFiles || s.pendingHints.length > 0
  try {
    ctx.usage.calls += 1
    if (!situational) {
      const r1 = await $.model.complete({ model: MODEL, system, prompt: [window, { text: STAGE1 }], maxTokens: 5, effort: 'low', timeoutMs: 8000 })
      addUsage(ctx, r1.usage as Usage | undefined)
      if (!r1.isAnswered) return fallback()
      if (!/^\s*Y/i.test(r1.text)) return quietVerdict()
    }
    ctx.usage.stage2 += 1
    const r2 = await $.model.complete({
      model: MODEL,
      system,
      prompt: [window, { text: STAGE2 }],
      maxTokens: 300,
      effort: 'low',
      schema: STAGE2_SCHEMA as unknown as Record<string, unknown>,
      timeoutMs: 12000,
    })
    addUsage(ctx, r2.usage as Usage | undefined)
    if (!r2.isAnswered) return fallback()
    return parseVerdict(r2.text) ?? fallback()
  } catch {
    return fallback()
  }
}

async function apply($: Engine, ctx: Ctx, d: { state: CoachState; band: Band | null; log: LogEvent[] }): Promise<void> {
  ctx.coach = { pending: d.state.pending, correctionOpen: d.state.correctionOpen, layer: d.state.layer }
  await update($, counts, () => d.state.counts)
  if (d.band) await update($, band, () => d.band)
  await record($, ctx, d.log)
}

async function judgeAndApply($: Engine, ctx: Ctx, s: Signals): Promise<void> {
  const verdict = await judge($, ctx, s)
  await apply($, ctx, decidePrompt({ ...ctx.coach, counts: await read($, counts) }, verdict))
}

export const register: Register = on => {
  const ctx = newCtx()

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'coach', description: '側欄教練：印出提示與改正的紀錄摘要（/coach reset 清空紀錄）' })
    return next(e)
  })

  on('command.run', { command: 'coach' }, async ($, e) => {
    if (/^\s*reset\s*$/i.test(e.args)) {
      await $.store.delete('events')
      await $.store.delete('usage')
      return { text: '側欄教練：紀錄已清空。' }
    }
    const events = ((await $.store.get('events')) as StoredEvent[] | undefined) ?? []
    const used = ((await $.store.get('usage')) as UsageTotals | undefined) ?? emptyUsage()
    return { text: summarize(events, used) }
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta || !shouldJudge(e.text)) return next(e)
    const now = await $.clock.now()
    ctx.messages = [...ctx.messages, e.text].slice(-WINDOW)
    const signals: Signals = {
      secondsSinceAiFinished: e.turnId || ctx.lastTurnEnd === null ? null : Math.round((now - ctx.lastTurnEnd) / 1000),
      aiTools: ctx.lastLedger.notes,
      aiWroteFiles: ctx.lastLedger.changed,
      pendingHints: ctx.coach.pending,
      harnessWrittenSinceHint: wroteHarness(ctx.lastLedger),
    }
    await update($, band, () => null)
    // Judge in the background: the learner's prompt never waits for the coach.
    void judgeAndApply($, ctx, signals).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e)) // fail open: the coach never stops a prompt

  // Filtered inside rather than by a matcher: a RegExp matcher over every connected MCP tool's type
  // is too deep for tsc (TS2589) once the engine lays the session's MCP types beside the mod.
  on('tool.call', ($, e, next) => {
    const call = e as unknown as { tool?: string; agentId?: string }
    if (!call.agentId && call.tool && JUDGED_TOOLS.test(call.tool)) ctx.ledger = noteTool(ctx.ledger, call as { tool: string })
    return next(e)
  }).catch(($, e, next) => next(e)) // fail open: the coach never stops a tool

  on('turn.complete', async ($, e, next) => {
    if (e.agentId) return next(e)
    const done = ctx.ledger
    ctx.lastLedger = done
    ctx.ledger = emptyLedger()
    ctx.lastTurnEnd = await $.clock.now()
    if (!e.isAborted) await apply($, ctx, decideTurnEnd({ ...ctx.coach, counts: await read($, counts) }, done, e.answer))
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const shown = await read($, band)
    if (e.props.hasSurvey || shown === null) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box>
        <Text>
          {shown.kind === 'hint' ? <Text color={VERMILION}>教練提示｜</Text> : '✓ '}
          {shown.text}
        </Text>
      </Box>
    )
  })
}
