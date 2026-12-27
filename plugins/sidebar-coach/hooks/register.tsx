import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import { ADVANCED_PACK } from '../packs/advanced'
import { DEFAULT_PACK } from '../packs/default'
import type { Band, Counts, RuleId } from '../types'
import { decidePrompt, decideTurnEnd, isSituational, keywordVerdict, replayStreaks, shouldJudge } from './decide'
import type { CoachState, Decision } from './decide'
import { dayKey, emptyUsage, report, summarize, upgrade, VOCAB_VERSION } from './events'
import type { LogEvent, StoredEvent, UsageTotals } from './events'
import { buildGuide, buildWindow, parseVerdict, quietVerdict, WINDOW, withTopic } from './guide'
import type { Judge, Verdict } from './guide'
import { allDiagnostics, mergePacks, parsePack } from './pack'
import type { Effective, Layer } from './pack'
import { applyOp, emptySettings, muteView, mutedNow, parserAsk, readOp } from './settings'
import type { Settings } from './settings'
import {
  afterPrompt,
  afterTurn,
  correctionClass,
  emptyHistory,
  emptyLedger,
  isRedoClass,
  noteTool,
  promptFacts,
  reworkAtTurnEnd,
  turnFacts,
} from './signals'
import type { History, ReworkCandidate, TurnLedger } from './signals'

// The engine: hooks, three pack layers, storage, the band. It knows no rule by name;
// every rule's words come from a pack (default, installed, or the learner's coach.md).
// Hints only, drawn in the band above the prompt; never blocks or rewrites the learner's prompt.

const band = atom({ plugin: 'sidebar-coach', key: 'band' } as const, null as Band | null, { shape: 'band-2' })
const counts = atom({ plugin: 'sidebar-coach', key: 'counts' } as const, {} as Counts, { shape: 'counts-2' })

const MODEL = 'haiku'
const VERMILION = '#E85D42' // brand vermilion, light step (reads on dark and light)
const KEEP_DAYS = 180
const MAX_EVENTS = 20000
const REPORT_DAYS = 28
const DAY = 86_400_000
const SCHEMA = 2
const COACH_FILE = 'coach.md'

type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
// The phrase, and which "on" period of the setting it belongs to.
type Topic = { text: string; gen: number }
const NO_TOPIC: Topic = { text: '', gen: 0 }
type StoredPack = { id: string; text: string; at: number }

// Per-load session memory; a reload starts it over (counts, for fading, live in $.state).
type Ctx = {
  messages: string[]
  ledger: TurnLedger
  history: History
  seenReads: Set<string>
  coach: Omit<CoachState, 'counts'>
  usage: UsageTotals
  eff: Effective
  judge: Judge
  judgeKey: string
  folder: { path: string; mtime: number } | null
  settings: Settings
  rework: ReworkCandidate
  session: string
  turnStart: number | null
  topic: Topic // of the latest judged message; empty unless topics are on
}

function newCtx(): Ctx {
  const eff = mergePacks([defaultLayer()])
  return {
    messages: [],
    ledger: emptyLedger(),
    history: emptyHistory(),
    seenReads: new Set(),
    coach: { pending: [], open: {}, praised: [], tipsShown: [] },
    usage: emptyUsage(),
    eff,
    judge: buildGuide(eff),
    judgeKey: '',
    folder: null,
    settings: emptySettings(),
    rework: null,
    session: '',
    turnStart: null,
    topic: NO_TOPIC,
  }
}

function defaultLayer(): Layer {
  const r = parsePack(DEFAULT_PACK, 'default')
  return { origin: 'default', label: '內建預設包', pack: r.pack, diagnostics: r.diagnostics }
}

const advancedLayer = (): Layer => ({ origin: 'installed', label: '內建進階包', ...parsePack(ADVANCED_PACK, 'advanced') })

// ---------- the three layers ----------

async function homeDir($: Engine): Promise<string> {
  return ((await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? '').replace(/[\\/]+$/, '')
}

const parentOf = (dir: string) => {
  const cut = Math.max(dir.lastIndexOf('/'), dir.lastIndexOf('\\'))
  return cut <= 0 ? null : dir.slice(0, cut)
}
const under = (dir: string, home: string) => home !== '' && (dir === home || dir.startsWith(`${home}/`) || dir.startsWith(`${home}\\`))

// The nearest coach.md: the cwd and its parents, up to the home folder (only the cwd itself
// when the cwd is not under home). The engine's own walk first; our own walk when it fails.
async function findCoachFile($: Engine, cwd: string): Promise<string | null> {
  const home = await homeDir($)
  const ok = (dir: string) => (under(cwd, home) ? under(dir, home) : dir === cwd)
  try {
    const found = await $.fs.ancestors({ names: [COACH_FILE] })
    const near = found.filter(f => ok(f.dir)).pop()
    // Located only: the loader expands @includes, so the text is read again as written.
    if (near) return `${near.dir}/${COACH_FILE}`
  } catch {
    // fall through to the walk
  }
  let dir: string | null = cwd.replace(/[\\/]+$/, '')
  while (dir && ok(dir)) {
    const path = `${dir}/${COACH_FILE}`
    if (await $.fs.exists(path).catch(() => false)) return path
    if (dir === home) break
    dir = parentOf(dir)
  }
  return null
}

async function readLayer($: Engine, origin: Layer['origin'], label: string, path: string): Promise<{ layer: Layer; mtime: number }> {
  try {
    const st = await $.fs.stat(path)
    if (st.size > 4 * 1024 * 1024) throw new Error('larger than 4 MiB')
    const r = parsePack(await $.fs.read(path), label)
    return { layer: { origin, label, pack: r.pack, diagnostics: r.diagnostics }, mtime: st.mtimeMs }
  } catch (err) {
    return { layer: { origin, label, pack: null, diagnostics: [{ level: 'fatal', where: label, msg: `could not be read (${String(err).slice(0, 80)})` }] }, mtime: 0 }
  }
}

async function storedPacks($: Engine): Promise<StoredPack[]> {
  const raw = (await $.store.get('packs')) as StoredPack[] | undefined
  return Array.isArray(raw) ? raw.filter(p => p && typeof p.text === 'string').sort((a, b) => a.at - b.at) : []
}

async function load($: Engine, ctx: Ctx, cwd?: string): Promise<void> {
  ctx.settings = ((await $.store.get('settings')) as Settings | undefined) ?? emptySettings()
  const layers: Layer[] = [defaultLayer()]
  if (ctx.settings.advanced) layers.push(advancedLayer())
  for (const p of await storedPacks($)) {
    const r = parsePack(p.text, `已安裝 ${p.id}`)
    layers.push({ origin: 'installed', label: `已安裝 ${p.id}`, pack: r.pack, diagnostics: r.diagnostics })
  }
  const path = await findCoachFile($, cwd ?? (await $.session.cwd()))
  ctx.folder = null
  if (path) {
    const { layer, mtime } = await readLayer($, 'folder', path, path)
    layers.push(layer)
    ctx.folder = { path, mtime }
  }
  ctx.eff = mergePacks(layers)
  const key = `${ctx.eff.stamp}|${layers.map(l => l.pack?.rules.map(r => r.criteria.length + r.id).join(',') ?? '').join('|')}`
  if (key !== ctx.judgeKey) {
    ctx.judge = buildGuide(ctx.eff)
    ctx.judgeKey = key
  }
}

// coach.md changed since it was read: read the layers again.
async function refreshIfChanged($: Engine, ctx: Ctx): Promise<void> {
  if (!ctx.folder) return
  const st = await $.fs.stat(ctx.folder.path).catch(() => null)
  if (!st || st.mtimeMs !== ctx.folder.mtime) await load($, ctx)
}

// ---------- the record ----------

async function readEvents($: Engine, now: number, days: number): Promise<StoredEvent[]> {
  const keys = (await $.store.keys()).filter(k => k.startsWith('ev:')).sort()
  const from = dayKey(now - (days - 1) * DAY)
  const out: StoredEvent[] = []
  for (const k of keys) {
    if (k.slice(3) < from) continue
    const list = (await $.store.get(k)) as unknown[] | undefined
    for (const raw of Array.isArray(list) ? list : []) {
      const e = upgrade(raw)
      if (e) out.push(e)
    }
  }
  return out.sort((a, b) => a.t.localeCompare(b.t))
}

// Optimistic write: two sessions writing the same day take turns; three misses drop the batch.
async function appendDay($: Engine, key: string, add: StoredEvent[]): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const held = await $.store.get(key, { isVersioned: true })
    const old = Array.isArray(held.value) ? (held.value as StoredEvent[]) : []
    const r = await $.store.set(key, [...old, ...add], { ifVersion: held.version })
    if (r.isSet) return
  }
}

const withoutTopic = <E extends LogEvent>(e: E): E => {
  const { topic: _topic, ...rest } = e
  return rest as E
}

// Topics turned off: the ones already kept go too, so off means none on this computer.
// False when another session kept writing and some may be left.
async function dropTopics($: Engine): Promise<boolean> {
  let isClean = true
  for (const key of (await $.store.keys()).filter(k => k.startsWith('ev:'))) {
    let isDone = false
    for (let i = 0; i < 10 && !isDone; i++) {
      const held = await $.store.get(key, { isVersioned: true })
      const old = Array.isArray(held.value) ? (held.value as StoredEvent[]) : []
      isDone = !old.some(e => e?.topic !== undefined) || (await $.store.set(key, old.map(withoutTopic), { ifVersion: held.version })).isSet
    }
    isClean = isClean && isDone
  }
  return isClean
}

// The "on" period now in the store; null while topics are off.
const topicsNow = async ($: Engine): Promise<number | null> => {
  const s = (await $.store.get('settings')) as Settings | undefined
  return s?.topics === true ? (s.topicsGen ?? 0) : null
}

// Settings are shared by every open session: change what is stored now, not the copy read earlier.
async function changeSettings($: Engine, ctx: Ctx, change: (s: Settings) => Settings): Promise<boolean> {
  for (let i = 0; i < 10; i++) {
    const held = await $.store.get('settings', { isVersioned: true })
    const next = change((held.value as Settings | undefined) ?? emptySettings())
    if (!(await $.store.set('settings', next, { ifVersion: held.version })).isSet) continue
    ctx.settings = next
    return true
  }
  return false
}

async function writeEvents($: Engine, ctx: Ctx, log: LogEvent[], topicGen = 0): Promise<void> {
  if (log.length === 0) return
  const now = await $.clock.now()
  const t = new Date(now).toISOString()
  // Another session may have turned topics off since this one read the settings: the store decides.
  const hasTopic = log.some(e => e.topic)
  if (hasTopic && (await topicsNow($)) !== topicGen) log = log.map(withoutTopic)
  await appendDay($, `ev:${dayKey(now)}`, log.map(e => ({ ...e, v: VOCAB_VERSION, t, s: ctx.session })))
  // Turned off (even if on again) between the check and the write: whichever finishes last cleans up.
  if (hasTopic && (await topicsNow($)) !== topicGen) await dropTopics($)
}

async function flushUsage($: Engine, ctx: Ctx): Promise<void> {
  const u = ctx.usage
  if (u.calls === 0 && u.fallbacks === 0) return
  const stored = ((await $.store.get('usage')) as UsageTotals | undefined) ?? emptyUsage()
  await $.store.set('usage', {
    calls: stored.calls + u.calls,
    stage2: stored.stage2 + u.stage2,
    input: stored.input + u.input,
    cacheRead: stored.cacheRead + u.cacheRead,
    cacheWrite: stored.cacheWrite + u.cacheWrite,
    output: stored.output + u.output,
    fallbacks: stored.fallbacks + u.fallbacks,
    ms: (stored.ms ?? 0) + u.ms,
  })
  ctx.usage = emptyUsage()
}

// v1 kept one 'events' list: copy it into day keys once (the old key stays, for a downgrade).
async function migrate($: Engine): Promise<void> {
  if ((await $.store.get('schema')) === SCHEMA) return
  const old = (await $.store.get('events')) as unknown[] | undefined
  const byDay = new Map<string, StoredEvent[]>()
  for (const raw of Array.isArray(old) ? old : []) {
    const e = upgrade(raw)
    if (!e) continue
    const k = `ev:${dayKey(Date.parse(e.t))}`
    byDay.set(k, [...(byDay.get(k) ?? []), e])
  }
  for (const [k, list] of byDay) await appendDay($, k, list)
  await $.store.set('schema', SCHEMA)
}

async function prune($: Engine, now: number): Promise<void> {
  const keys = (await $.store.keys()).filter(k => k.startsWith('ev:')).sort()
  const oldest = dayKey(now - KEEP_DAYS * DAY)
  let total = 0
  const sizes: [string, number][] = []
  for (const k of keys) {
    if (k.slice(3) < oldest) {
      await $.store.delete(k)
      continue
    }
    const n = ((await $.store.get(k)) as unknown[] | undefined)?.length ?? 0
    sizes.push([k, n])
    total += n
  }
  for (const [k, n] of sizes) {
    if (total <= MAX_EVENTS) break
    await $.store.delete(k)
    total -= n
  }
}

// ---------- judging ----------

function addUsage(ctx: Ctx, u: Usage | undefined): void {
  ctx.usage.input += u?.input_tokens ?? 0
  ctx.usage.output += u?.output_tokens ?? 0
  ctx.usage.cacheRead += u?.cache_read_input_tokens ?? 0
  ctx.usage.cacheWrite += u?.cache_creation_input_tokens ?? 0
}

async function judge($: Engine, ctx: Ctx, facts: ReturnType<typeof promptFacts>, pending: RuleId[], hasTopics: boolean): Promise<Verdict> {
  const started = await $.clock.now()
  const latest = ctx.messages[ctx.messages.length - 1] ?? ''
  const fallback = () => {
    ctx.usage.fallbacks += 1
    return keywordVerdict(ctx.eff, latest, facts, pending)
  }
  const j = hasTopics ? withTopic(ctx.judge) : ctx.judge
  const system = [{ text: j.system, cache: true as const }]
  const window = { text: buildWindow(ctx.messages, facts), cache: true as const }
  try {
    ctx.usage.calls += 1
    if (!isSituational(ctx.eff, facts, pending)) {
      const r1 = await $.model.complete({ model: MODEL, system, prompt: [window, { text: j.stage1 }], maxTokens: 5, effort: 'low', timeoutMs: 8000 })
      addUsage(ctx, r1.usage as Usage | undefined)
      if (!r1.isAnswered) return fallback()
      if (!/^\s*Y/i.test(r1.text)) return quietVerdict()
    }
    ctx.usage.stage2 += 1
    const r2 = await $.model.complete({ model: MODEL, system, prompt: [window, { text: j.stage2 }], maxTokens: 400, effort: 'low', schema: j.schema, timeoutMs: 12000 })
    addUsage(ctx, r2.usage as Usage | undefined)
    if (!r2.isAnswered) return fallback()
    return parseVerdict(r2.text, j) ?? fallback()
  } catch {
    return fallback()
  } finally {
    ctx.usage.ms += (await $.clock.now()) - started
  }
}

async function apply($: Engine, ctx: Ctx, d: Decision, topic0: Topic, extra: LogEvent[] = []): Promise<void> {
  const newTips = d.state.tipsShown.filter(id => !ctx.coach.tipsShown.includes(id))
  ctx.coach = { pending: d.state.pending, open: d.state.open, praised: d.state.praised, tipsShown: d.state.tipsShown }
  await update($, counts, () => d.state.counts)
  if (d.band) await update($, band, () => d.band)
  if (newTips.length) await $.store.set('tips', d.state.tipsShown)
  await flushUsage($, ctx)
  const topic = topic0.text
  const log = topic ? d.log.map(e => (e.ev === 'hint' || e.ev === 'silent' ? { ...e, topic } : e)) : d.log
  await writeEvents($, ctx, [...extra, ...log], topic0.gen)
}

const muted = async ($: Engine, ctx: Ctx) => mutedNow(ctx.settings, ctx.eff.rules.map(r => r.id), await $.clock.now())

async function judgeAndApply($: Engine, ctx: Ctx, facts: ReturnType<typeof promptFacts>, gap: number | null, latest: string): Promise<void> {
  const pending = ctx.coach.pending
  const gen = ctx.settings.topics ? await topicsNow($) : null // another session may have turned them off
  const verdict = await judge($, ctx, facts, pending, gen !== null)
  const topic: Topic = gen === null ? NO_TOPIC : { text: verdict.topic, gen }
  if (ctx.messages[ctx.messages.length - 1] === latest) ctx.topic = topic
  const cls = correctionClass(latest)
  if (facts.rework_window === true) {
    if (verdict.via === 'haiku' && verdict.rework) ctx.rework = { via: 'haiku' }
    else if (verdict.via === 'keyword' && (verdict.rework || isRedoClass(cls))) ctx.rework = { via: 'keyword' }
  }
  const prompt: LogEvent = { ev: 'prompt', len: latest.length, gap, via: verdict.via, corr: cls !== null, cls }
  const state = { ...ctx.coach, counts: await read($, counts) }
  await apply($, ctx, decidePrompt(ctx.eff, await muted($, ctx), state, verdict, facts), topic, [prompt])
}

// ---------- /coach ----------

const say = (text: string) => ({ text, isTextDisplayOnly: true as const })

async function resolvePath($: Engine, raw: string): Promise<string> {
  const p = raw.trim().replace(/^["']|["']$/g, '')
  if (p.startsWith('~')) return `${await homeDir($)}${p.slice(1)}`
  if (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)) return p
  return `${(await $.session.cwd()).replace(/[\\/]+$/, '')}/${p}`
}

const diagText = (d: { level: string; where: string; msg: string }) => `- [${d.level}] ${d.where}：${d.msg}`

async function install($: Engine, ctx: Ctx, arg: string): Promise<string> {
  if (!arg) return '用法：/coach install <教練包檔案路徑>'
  const path = await resolvePath($, arg)
  let text: string
  try {
    text = await $.fs.read(path)
  } catch (err) {
    return `讀不到 ${arg}（${String(err).slice(0, 80)}）`
  }
  const r = parsePack(text, arg)
  if (!r.pack) return ['沒有安裝：這份包讀不進來。', ...r.diagnostics.map(diagText)].join('\n')
  if (r.pack.id === 'default') return '沒有安裝：pack: default 是內建預設包保留的名字，請換一個。'
  const before = new Set(ctx.eff.rules.map(x => x.id))
  const list = (await storedPacks($)).filter(p => p.id !== r.pack?.id)
  await $.store.set('packs', [...list, { id: r.pack.id, text, at: await $.clock.now() }])
  await writeEvents($, ctx, [{ ev: 'pack', op: 'install', id: r.pack.id, version: r.pack.version }])
  await load($, ctx)
  const overrides = r.pack.rules.filter(x => before.has(x.id)).map(x => x.name)
  const added = r.pack.rules.filter(x => !before.has(x.id)).map(x => x.name)
  const lines = [`已安裝教練包 ${r.pack.id}@${r.pack.version}（${r.pack.name}）。`]
  if (overrides.length) lines.push(`覆蓋：${overrides.join('、')}`)
  if (added.length) lines.push(`新增：${added.join('、')}`)
  if (r.pack.disable.length) lines.push(`關掉：${r.pack.disable.join('、')}`)
  const bad = r.diagnostics.filter(d => d.level !== 'warn')
  if (bad.length) lines.push(`${bad.length} 條沒載入：`, ...bad.map(diagText))
  const warns = r.diagnostics.filter(d => d.level === 'warn')
  if (warns.length) lines.push(`提醒 ${warns.length} 則（照用）：`, ...warns.map(diagText))
  if (ctx.folder) lines.push(`注意：這個資料夾的 coach.md 在最上層，同名規則以它為準。`)
  return lines.join('\n')
}

// The built-in packs need no file: the default one is always there, the advanced one goes on top of it.
async function packText($: Engine, ctx: Ctx, arg: string): Promise<string> {
  const isOn = /^(advanced|進階)$/i.test(arg)
  if (!isOn && !/^(default|預設)$/i.test(arg)) {
    return `內建教練包：目前是${ctx.settings.advanced ? '預設包＋進階包' : '只用預設包'}。\n/coach pack advanced：打開進階包，疊在預設包上，給已經每天用 AI 做事的人。\n/coach pack default：切回只用預設包。\n老師給你的包和資料夾裡的 coach.md 不受影響；看有哪些規則打 /coach list。`
  }
  const was = ctx.settings.advanced === true
  if (!(await changeSettings($, ctx, s => ({ ...s, advanced: isOn })))) return '設定沒存成，請再打一次。'
  // A copy installed from the file earlier would hide the built-in one, or stay behind after switching back.
  const list = await storedPacks($)
  const hadCopy = list.some(p => p.id === 'advanced')
  if (hadCopy) await $.store.set('packs', list.filter(p => p.id !== 'advanced'))
  if (was !== isOn || hadCopy) await writeEvents($, ctx, [{ ev: 'pack', op: isOn ? 'install' : 'uninstall', id: 'advanced' }])
  await load($, ctx)
  return isOn ? '已打開進階包，疊在預設包上面。看有哪些規則：/coach list\n切回只用預設包：/coach pack default' : '已切回只用預設包，紀錄都還在。\n再打開進階包：/coach pack advanced'
}

async function uninstall($: Engine, ctx: Ctx, id: string): Promise<string> {
  const list = await storedPacks($)
  if (!list.some(p => p.id === id)) return list.length ? `沒有叫 ${id || '（空白）'} 的包。已安裝：${list.map(p => p.id).join('、')}` : '目前沒有安裝任何教練包。'
  await $.store.set('packs', list.filter(p => p.id !== id))
  await writeEvents($, ctx, [{ ev: 'pack', op: 'uninstall', id }])
  await load($, ctx)
  return `已移除教練包 ${id}。`
}

async function listText($: Engine, ctx: Ctx): Promise<string> {
  const now = await $.clock.now()
  const mute = new Map(muteView(ctx.settings, ctx.eff.rules.map(r => r.id), now).map(m => [m.rule, m.until]))
  const lines = ['教練包（下層到上層，同一條規則以上層為準）：']
  for (const l of ctx.eff.layers) lines.push(`- ${l.label}：${l.pack ? `${l.pack.id}@${l.pack.version}，${l.pack.rules.length} 條規則` : '沒載入'}`)
  if (!ctx.eff.layers.some(l => l.origin === 'folder')) lines.push('- 資料夾 coach.md：沒有')
  lines.push('', '目前生效的規則：')
  for (const r of ctx.eff.rules) {
    const until = mute.get(r.id)
    const m = until === undefined ? '' : until === 0 ? '｜靜音中（直到恢復）' : `｜靜音到 ${new Date(until).getMonth() + 1}/${new Date(until).getDate()}`
    lines.push(`- ${r.id}｜${r.name}｜${r.kind === 'tip' ? '一次性小提示' : '糾正型'}｜來自 ${r.from}${m}`)
  }
  const diags = allDiagnostics(ctx.eff)
  if (diags.length) lines.push('', '載入問題：', ...diags.map(diagText))
  return lines.join('\n')
}

async function summaryText($: Engine, ctx: Ctx): Promise<string> {
  const now = await $.clock.now()
  const events = await readEvents($, now, KEEP_DAYS)
  const used = ((await $.store.get('usage')) as UsageTotals | undefined) ?? emptyUsage()
  const notLoaded = allDiagnostics(ctx.eff).filter(d => d.level !== 'warn').length
  return summarize(events, used, ctx.eff, muteView(ctx.settings, ctx.eff.rules.map(r => r.id), now), now, notLoaded)
}

async function reportText($: Engine, ctx: Ctx, arg: string): Promise<string> {
  const days = /^\d+$/.test(arg) ? Math.max(1, Math.min(KEEP_DAYS, Number(arg))) : REPORT_DAYS
  const now = await $.clock.now()
  const events = await readEvents($, now, days)
  const used = ((await $.store.get('usage')) as UsageTotals | undefined) ?? emptyUsage()
  const md = report(events, used, ctx.eff, now, { from: now - (days - 1) * DAY, to: now, diagnostics: allDiagnostics(ctx.eff), topics: ctx.settings.topics === true })
  const name = `coach-report-${dayKey(now)}.md`
  const path = `${(await $.session.cwd()).replace(/[\\/]+$/, '')}/${name}`
  try {
    await $.fs.write(path, md)
  } catch (err) {
    return `報告沒寫成（${String(err).slice(0, 80)}）。`
  }
  const what = ctx.settings.topics
    ? '這份多了「卡點紀錄」：每次卡住的時間和一句主題。交出去前先打開看一眼，不想給的列刪掉就好；沒有你打的原話。'
    : '把這個檔交給老師就好；裡面只有次數與比例，沒有你打的字。'
  return `已寫好最近 ${days} 天的報告：${name}（在目前的工作資料夾）。${what}`
}

async function topicsText($: Engine, ctx: Ctx, arg: string): Promise<string> {
  const isOn = /^(on|開|打開|開啟)$/i.test(arg)
  if (!isOn && !/^(off|關|關掉|關閉)$/i.test(arg)) {
    return `卡點紀錄：目前是${ctx.settings.topics ? '開' : '關'}的。\n打開後，每次卡住會多記時間和一句主題（例如「整理會議紀錄」），寫進 /coach report，讓老師課前知道你卡在哪種工作。\n打開：/coach topics on；關掉並刪掉記過的主題：/coach topics off`
  }
  if (!(await changeSettings($, ctx, s => ({ ...s, topics: isOn, topicsGen: (s.topicsGen ?? 0) + (isOn ? 0 : 1) })))) return '設定沒存成，請再打一次。'
  await writeEvents($, ctx, [{ ev: 'setting', op: isOn ? 'topics_on' : 'topics_off', rules: '', days: 0 }])
  if (isOn) return '已打開卡點紀錄。之後每次卡住，會多記時間和一句主題，只存在你的電腦。主題是模型寫的概括，不是你的原話；已經要求它不寫人名、公司和檔名，但交報告前還是先看一眼，不想給的就刪掉。\n關掉：/coach topics off'
  ctx.topic = NO_TOPIC
  if (!(await dropTopics($))) return '已關掉卡點紀錄，但有些記過的主題還沒刪乾淨（別的視窗正在寫紀錄）。請再打一次 /coach topics off。'
  return '已關掉卡點紀錄，記過的主題也刪掉了。次數照常記。'
}

async function freeText($: Engine, ctx: Ctx, text: string): Promise<string> {
  const ask = parserAsk(ctx.eff)
  let op = null
  try {
    ctx.usage.calls += 1
    const r = await $.model.complete({ model: MODEL, system: [{ text: ask.system }], prompt: [{ text: text.slice(0, 300) }], schema: ask.schema, maxTokens: 150, effort: 'low', timeoutMs: 8000 })
    addUsage(ctx, r.usage as Usage | undefined)
    if (r.isAnswered) op = readOp(r.text, ctx.eff.rules.map(x => x.id))
  } catch {
    op = null
  }
  await flushUsage($, ctx)
  const now = await $.clock.now()
  const res = applyOp(ctx.settings, op ?? { op: 'none', rules: [], days: 0 }, ctx.eff.rules.map(r => ({ id: r.id, name: r.name })), now)
  if (res.changed && op) {
    const asked = op
    const names = ctx.eff.rules.map(r => ({ id: r.id, name: r.name }))
    if (!(await changeSettings($, ctx, s => applyOp(s, asked, names, now).settings))) return '設定沒存成，請再說一次。'
    await writeEvents($, ctx, [{ ev: 'setting', op: op.op, rules: op.rules.join(','), days: op.days }])
  }
  return res.echo
}

const HELP = '/coach 看紀錄摘要；/coach list 看規則；/coach report 寫報告給老師；/coach topics on 讓報告多記卡點時間和主題（預設關）；/coach pack advanced 打開內建進階包（/coach pack default 切回）；/coach install <檔案> 安裝老師給的包；/coach uninstall <包名>；/coach reset 清空紀錄；也可以直接說「/coach 先關掉某條一週」。'

export const register: Register = on => {
  const ctx = newCtx()

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'coach', description: '側欄教練：紀錄摘要、規則清單、給老師的報告、安裝教練包、開關提醒' })
    try {
      ctx.session = (await $.session.id()).slice(0, 6)
      await migrate($)
      const now = await $.clock.now()
      await prune($, now)
      await load($, ctx, e.cwd)
      const tips = (await $.store.get('tips')) as RuleId[] | undefined
      ctx.coach = { ...ctx.coach, tipsShown: Array.isArray(tips) ? tips : [] }
      const streaks = replayStreaks(await readEvents($, now, 60))
      await update($, counts, c => {
        const out: Counts = { ...c }
        for (const [id, streak] of Object.entries(streaks)) out[id] = { hints: out[id]?.hints ?? 0, cheers: out[id]?.cheers ?? 0, streak }
        return out
      })
      await writeEvents($, ctx, [{ ev: 'session', packs: ctx.eff.stamp }])
    } catch {
      // The coach never stops a session from starting.
    }
    return next(e)
  })

  on('command.run', { command: 'coach' }, async ($, e) => {
    const args = e.args.trim()
    const [first = '', ...rest] = args.split(/\s+/)
    const arg = rest.join(' ')
    await load($, ctx)
    switch (first.toLowerCase()) {
      case '':
        return say(await summaryText($, ctx))
      case 'reset': {
        for (const k of await $.store.keys()) if (k.startsWith('ev:')) await $.store.delete(k)
        for (const k of ['usage', 'tips', 'events']) await $.store.delete(k)
        ctx.coach = { ...ctx.coach, tipsShown: [] }
        return say('側欄教練：紀錄已清空。（安裝的包與設定沒動）')
      }
      case 'install':
        return say(await install($, ctx, arg))
      case 'uninstall':
        return say(await uninstall($, ctx, arg.trim()))
      case 'list':
        return say(await listText($, ctx))
      case 'report':
        return say(await reportText($, ctx, arg.trim()))
      case 'pack':
        return say(await packText($, ctx, arg.trim()))
      case 'topics':
        return say(await topicsText($, ctx, arg.trim()))
      case 'help':
        return say(HELP)
      default:
        return say(await freeText($, ctx, args))
    }
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta || !shouldJudge(e.text)) return next(e)
    const now = await $.clock.now()
    await refreshIfChanged($, ctx).catch(() => undefined)
    ctx.messages = [...ctx.messages, e.text].slice(-WINDOW)
    ctx.history = afterPrompt(ctx.history, e.text)
    ctx.rework = null
    ctx.topic = NO_TOPIC
    if (!e.turnId) ctx.turnStart = now
    const facts = promptFacts(ctx.history, now, Boolean(e.turnId), ctx.coach.pending)
    const gap = typeof facts.seconds_since_ai_finished === 'number' ? facts.seconds_since_ai_finished : null
    await update($, band, () => null)
    // Judge in the background: the learner's prompt never waits for the coach.
    void judgeAndApply($, ctx, facts, gap, e.text).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e)) // fail open: the coach never stops a prompt

  // Filtered inside rather than by a matcher: a RegExp matcher over every connected MCP tool's type
  // is too deep for tsc (TS2589) once the engine lays the session's MCP types beside the mod.
  on('tool.call', async ($, e, next) => {
    const out = await next(e)
    const call = e as unknown as { tool?: string; agentId?: string }
    if (!call.agentId && call.tool) {
      const o = out as { isReadOnly?: true; isError?: true; deny?: string }
      ctx.ledger = noteTool(ctx.ledger, call as { tool: string }, { isReadOnly: o.isReadOnly, isError: o.isError, deny: o.deny }, ctx.seenReads)
    }
    return out
  }).catch(($, e, next) => next(e)) // fail open: after next ran, next(e) replays the same result

  on('turn.complete', async ($, e, next) => {
    if (e.agentId) return next(e)
    try {
      const now = await $.clock.now()
      const done = ctx.ledger
      ctx.ledger = emptyLedger()
      const rw = reworkAtTurnEnd(ctx.history, done, ctx.rework)
      ctx.rework = null
      ctx.history = afterTurn(rw.history, done, now)
      const facts = turnFacts(done, e.answer, Boolean(e.isAborted))
      const turn: LogEvent = {
        ev: 'turn',
        ms: ctx.turnStart === null ? 0 : now - ctx.turnStart,
        tools: done.tools,
        ro: done.readOnly,
        err: done.errors,
        deny: done.denied,
        agents: done.agents,
        rr: done.repeatReads,
        files: facts.ai_files_changed,
        changed: done.changed,
        verified: done.changed && done.verifyAfterWrite,
        harness: facts.harness_written,
        irrev: done.irreversible,
        abort: Boolean(e.isAborted),
      }
      ctx.turnStart = null
      const extra: LogEvent[] = rw.event ? [turn, { ...rw.event }] : [turn]
      if (e.isAborted) {
        await writeEvents($, ctx, extra)
      } else {
        const state = { ...ctx.coach, counts: await read($, counts) }
        await apply($, ctx, decideTurnEnd(ctx.eff, await muted($, ctx), state, facts), ctx.topic, extra)
      }
    } catch {
      // never stop a turn from completing
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const shown = await read($, band)
    if (e.props.hasSurvey || shown === null) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const lead = shown.kind === 'hint' ? <Text color={VERMILION}>教練提示｜</Text> : shown.kind === 'tip' ? <Text color={VERMILION}>小提示｜</Text> : '✓ '
    return (
      <Box>
        <Text>
          {lead}
          {shown.text}
        </Text>
      </Box>
    )
  })
}
