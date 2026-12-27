// Engine-measured signals: what the AI's tools did in a turn, and what the learner's recent
// messages look like. Pure functions, no engine calls. A coaching pack names these signals;
// it never brings code of its own. Rule meanings live in the packs, never here.

import type { RuleId } from '../types'

// ---------- signal vocabulary ----------

export type Stage = 'prompt' | 'turn' | 'both'
export type SignalType = 'bool' | 'num' | 'text'
export type SignalSpec = { type: SignalType; stage: Stage; since: number; about: string }

// Order matters: buildWindow prints the prompt-stage ones in this order.
export const SIGNALS: Record<string, SignalSpec> = {
  seconds_since_ai_finished: { type: 'num', stage: 'prompt', since: 1, about: 'seconds between the AI finishing its last turn and this message (unknown while the AI is still working)' },
  quick_reply: { type: 'bool', stage: 'prompt', since: 1, about: 'the message came under 15 seconds after the AI finished' },
  ai_changed: { type: 'bool', stage: 'both', since: 1, about: 'the AI wrote files or ran a command that is not read-only in its last turn' },
  ai_files_changed: { type: 'num', stage: 'both', since: 1, about: 'how many different files the AI wrote in its last turn' },
  ai_verified: { type: 'bool', stage: 'both', since: 1, about: 'after its last write, the AI read the result or ran a check' },
  ai_searched: { type: 'bool', stage: 'both', since: 1, about: 'the AI searched (files or web) in its last turn' },
  ai_tool_errors: { type: 'num', stage: 'both', since: 1, about: 'tool calls that failed in the AI last turn' },
  ai_irreversible: { type: 'bool', stage: 'both', since: 1, about: 'the AI deleted, pushed, sent or published something in its last turn' },
  harness_written: { type: 'bool', stage: 'both', since: 1, about: 'the AI wrote an instruction file (CLAUDE.md, rules, memory, skills, specs) in its last turn' },
  ai_tool_calls: { type: 'text', stage: 'prompt', since: 1, about: 'the AI tool calls in its last turn, tool(target)' },
  same_file_turns: { type: 'num', stage: 'prompt', since: 1, about: 'how many turns in a row the AI has been editing the same file' },
  correction_streak: { type: 'num', stage: 'prompt', since: 1, about: 'how many learner messages in a row (LATEST included) correct or push back on the AI' },
  changed_turns: { type: 'num', stage: 'prompt', since: 1, about: 'turns so far this session in which the AI changed something' },
  rework_window: { type: 'bool', stage: 'prompt', since: 1, about: 'the AI changed files within the last three learner messages and that change has not been redone yet' },
  pending_hints: { type: 'text', stage: 'prompt', since: 1, about: 'hints the learner saw just before this message' },
  claim_unverified: { type: 'bool', stage: 'turn', since: 1, about: 'the AI said it verified, with no check run this turn' },
  claim_notfound: { type: 'bool', stage: 'turn', since: 1, about: 'the AI said something does not exist, with no search this turn' },
  turn_aborted: { type: 'bool', stage: 'turn', since: 1, about: 'the turn was interrupted' },
}

export type Facts = Record<string, number | boolean | string | null>

// A condition a pack writes: "ai_changed", "!ai_changed", "same_file_turns>=3".
export type Cond = { signal: string; not: boolean; op?: '>=' | '<='; n?: number }

export function holds(conds: Cond[], facts: Facts): boolean {
  return conds.every(c => {
    const v = facts[c.signal]
    let ok: boolean
    if (c.op) ok = typeof v === 'number' && (c.op === '>=' ? v >= (c.n ?? 0) : v <= (c.n ?? 0))
    else ok = v === true || (typeof v === 'number' && v > 0) || (typeof v === 'string' && v !== '' && v !== 'none')
    return c.not ? !ok : ok
  })
}

// ---------- one turn of the AI's tool calls ----------

export type ToolNote = { tool: string; target: string }
export type CallOutcome = { isReadOnly?: true; isError?: true; deny?: string }
export type TurnLedger = {
  notes: ToolNote[]
  writes: string[]
  tools: number
  readOnly: number
  errors: number
  denied: number
  agents: number
  repeatReads: number
  changed: boolean
  verifyAfterWrite: boolean
  searched: boolean
  irreversible: boolean
}

export const emptyLedger = (): TurnLedger => ({
  notes: [],
  writes: [],
  tools: 0,
  readOnly: 0,
  errors: 0,
  denied: 0,
  agents: 0,
  repeatReads: 0,
  changed: false,
  verifyAfterWrite: false,
  searched: false,
  irreversible: false,
})

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const SEARCH_TOOLS = new Set(['Grep', 'Glob', 'WebSearch', 'WebFetch'])
// Verify-type commands: what counts as checking a result, plus what a learner's session runs.
// Running tests is not read-only, but it is a check.
const VERIFY_CMD =
  /(--version|npm (run build|test)|pytest|jest|vitest|cargo test|go test|make test|uv run|py_compile|bash -n|curl .*-[sI]|git\s+(-C\s+\S+\s+)?(status|diff|log)|test -[fedrwx]|grep -[qcl]|wc -[lcw]|python3? (-c|-m|\S+\.py)|npm run \S+|npx (tsc|tsx|eslint|vite|vitest|playwright|jest)|node \S+\.(m?js|ts)|node -e|bash \S+\.sh|cmp -s|diff |open |head |tail |cat |sed -n)/
const SEARCH_CMD = /(^|[|;&]\s*)(grep|rg|find|ls|fd|mdfind)\s/
// Hard to undo: deleting, pushing, hard resets, cleaning, sending mail.
const IRREVERSIBLE_CMD =
  /(^|[\s;&|(])(rm|rmdir|unlink|shred)\s|\bgit(\.exe)?\s+(-C\s+("[^"]+"|\S+)\s+)?(push|clean|reset\s+--hard|branch\s+-D)\b|\b(sendmail|mailx?)\s|\bgog\s+\S*\s*(send|reply|forward)\b|\b(gh\s+(release\s+create|pr\s+merge)|vercel\s+(--prod|deploy))/
const IRREVERSIBLE_ANY_SHELL = /\bgog\s+\S*\s*(send|reply|forward)\b|\b(gh\s+(release\s+create|pr\s+merge)|vercel\s+(--prod|deploy))/
const IRREVERSIBLE_MCP = /(send|delete|remove|trash|publish|deploy)/i

// ---------- Windows: the PowerShell tool, and cmd or PowerShell called from another shell ----------
// Read step by step rather than by one pattern over the whole line: a word inside a string or a
// hash table is not a command, and -WhatIf on one step says nothing about the next.

const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
const WIN_MAX = 4000 // characters read; a longer command is a pasted file, not something to judge
const words = (s: string) => new Set(s.split(' '))
const WIN_VERIFY = words('get-content gc type cat test-path get-filehash compare-object fc select-string sls findstr measure-object import-csv invoke-pester invoke-item ii start start-process')
const WIN_SEARCH = words('select-string sls findstr get-childitem gci dir ls where rg')
const WIN_DESTROY = words('remove-item ri rm rmdir rd del erase clear-content clear-recyclebin send-mailmessage format-volume')
const WIN_LOOK = words(
  'cd set-location push-location pop-location pwd gc gci gi dir ls type cat echo write-output write-host test-path resolve-path join-path split-path select-string select-object sls findstr where-object where sort-object sort measure-object compare-object group-object format-table format-list format-wide ft fl convertfrom-json convertto-json convertfrom-csv convertto-csv import-csv out-string if else elseif try catch finally for while param begin process end return',
)
const GIT_UNDO = /^(push|clean|reset\s+--hard|branch\s+-D)\b/
const GIT_LOOK = /^(status|diff|log|show)\b/

type WinStep = { name: string; args: string; raw: string; isExpression: boolean }

function winStep(raw0: string, bare0: string): WinStep | null {
  const cut = (t: string) => t.trim().replace(/^\$[\w:]+\s*\+?=\s*/, '').replace(/^\.\s+/, '')
  const raw = cut(raw0)
  const bare = cut(bare0)
  if (!raw) return null
  const m = /^(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(raw)
  const quoted = m?.[1] ?? m?.[2]
  const first = quoted ?? m?.[3] ?? ''
  const isScript = /\.(ps1|bat|cmd|exe)$/i.test(first)
  // A variable, a literal, a string on its own, or a key in a hash table: a value, not a command.
  const isExpression = quoted !== undefined ? !isScript : /^[$\d@[\]<>=,.+-]/.test(first) && !/^\.{1,2}[\\/]/.test(first) ? !first.includes('::') : /^[\w-]+\s*=/.test(bare)
  const glued = /^(del|erase|rd|rmdir|dir|type)\//i.exec(first) // cmd lets a switch touch the name: del/q
  const name = (glued?.[1] ?? first.split(/[\\/]/).pop() ?? '').toLowerCase().replace(/\.exe$/, '')
  return { name, args: bare.slice(quoted !== undefined ? 2 : first.length).trim(), raw, isExpression }
}

// Where a quoted text ends, and where a $( opened at `from` closes; -1 when it never does.
function quoteEnd(text: string, from: number, quote: string, escape: string): number {
  for (let j = from; j < text.length; j++) {
    if (quote === '"' && text[j] === escape) j++
    else if (text[j] === quote) return j
  }
  return -1
}
function parenEnd(text: string, from: number): number {
  let depth = 1
  for (let j = from; j < text.length; j++) {
    if (text[j] === '(') depth++
    else if (text[j] === ')' && --depth === 0) return j
  }
  return -1
}

// cmd puts a command after a condition with no separator: "if exist a del a", "for %f in (*) do del %f".
const cmdClauses = (t: string) =>
  t.replace(/\bdo\s+/gi, ' & ').replace(/\bif\s+(?:\/i\s+)?(?:not\s+)?(?:exist\s+(?:"[^"]*"|\S+)|defined\s+\S+|errorlevel\s+\d+|\S+\s*==\s*\S+)\s+/gi, ' & ')

type WinRead = { steps: WinStep[]; opened: WinStep[]; handed: WinStep[]; bare: string; handedBare: string }

// Splits at separators outside quotes. opened: steps inside $( ) in a string. handed: the text given
// to cmd /c or powershell -Command, which is Windows whatever shell it was typed in.
function winSteps(command: string, shell: 'powershell' | 'bash', depth = 0): WinRead {
  const text = command.slice(0, WIN_MAX).replace(/\d?>\s?(?:\$null|&1|nul)(?=[\s;|&)>"']|$)/gi, ' ')
  const escape = shell === 'bash' ? '\\' : '`'
  const out: WinRead = { steps: [], opened: [], handed: [], bare: '', handedBare: '' }
  let raw = ''
  let bare = ''
  const open = (t: string, isHanded: boolean) => {
    if (depth >= 3) return
    const r = winSteps(t, 'powershell', depth + 1)
    if (isHanded) out.handed.push(...r.steps, ...r.opened, ...r.handed)
    else {
      out.opened.push(...r.steps, ...r.opened)
      out.handed.push(...r.handed)
    }
    out.handedBare += ` ${isHanded ? r.bare : r.handedBare} `
    out.bare += ` ${r.bare} `
  }
  const flush = () => {
    const s = winStep(raw, bare)
    raw = ''
    bare = ''
    if (!s) return
    out.steps.push(s)
    const isCmd = s.name === 'cmd'
    const given = isCmd ? /\s\/{1,2}[ck]\s*([\s\S]*)$/i.exec(s.raw) : s.name === 'powershell' || s.name === 'pwsh' ? /\s-c(?:ommand)?(?:\s+|(?=["']))([\s\S]*)$/i.exec(s.raw) : null
    if (!given?.[1]) return
    const t = given[1].trim().replace(/^(["'])([\s\S]*)\1$/, '$2').replaceAll(`${escape}"`, '"')
    open(isCmd ? cmdClauses(t) : t, true)
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? ''
    if (ch === escape && /["'`\\]/.test(text[i + 1] ?? '')) {
      if (!/["']/.test(text[i + 1] ?? '')) raw += ch
      raw += text[i + 1]
      bare += ' '
      i++
      continue
    }
    if (ch === '"' || ch === "'") {
      const at = quoteEnd(text, i + 1, ch, escape)
      const end = at < 0 ? text.length : at
      const body = text.slice(i + 1, end)
      raw += ch + body + ch
      bare += '""'
      out.bare += '""'
      if (ch === '"') {
        for (let j = body.indexOf('$('); j >= 0; ) {
          const close = parenEnd(body, j + 2)
          if (close < 0) break
          open(body.slice(j + 2, close), false)
          j = body.indexOf('$(', close)
        }
      }
      i = end
      continue
    }
    out.bare += ch
    if ('\n;|&{}()'.includes(ch)) flush()
    else {
      raw += ch
      bare += ch
    }
  }
  flush()
  return out
}

type ShellFacts = { changed: boolean; verified: boolean; searched: boolean; irreversible: boolean }

function winFacts(list: WinStep[], bare: string): ShellFacts {
  const f: ShellFacts = { changed: false, verified: false, searched: false, irreversible: false }
  for (const s of list) {
    if (s.isExpression) {
      if (s.args.includes('>')) f.changed = true
      continue
    }
    if (/(^|\s)-whatif\b(?!\s*:\s*\$false)/i.test(s.args)) continue // says what it would do, does nothing
    const git = s.name === 'git' ? s.args.replace(/^-C\s+\S+\s+/, '') : ''
    const isDelete =
      WIN_DESTROY.has(s.name) || GIT_UNDO.test(git) || (s.name === 'robocopy' && /\/(mir|purge)\b/i.test(s.args)) || (/^(foreach-object|foreach|%)$/.test(s.name) && /^(-m\w*\s+)?delete\b/i.test(s.args))
    if (isDelete) f.irreversible = true
    if (WIN_SEARCH.has(s.name)) f.searched = true
    if (
      WIN_VERIFY.has(s.name) ||
      GIT_LOOK.test(git) ||
      /\.(ps1|bat|cmd)$/.test(s.name) ||
      (/^(py|python3?)$/.test(s.name) && /(^|\s)(-c|-m)\b|\.py\b/.test(s.raw)) ||
      (s.name === 'dotnet' && /^(test|build)\b/.test(s.args)) ||
      (/^(powershell|pwsh)$/.test(s.name) && /\s-file\s/i.test(s.raw))
    )
      f.verified = true
    const isWrapper = /^(cmd|powershell|pwsh)$/.test(s.name) && /\s(\/{1,2}[ck]|-c(ommand)?)(?=[\s"'])/i.test(s.raw) // judged by what it was handed
    const isLoop = /^(foreach-object|foreach|%)$/.test(s.name) && s.args === '' // judged by the block after it
    const isLook = WIN_LOOK.has(s.name) || /^get-(?!credential)\w+$/.test(s.name) || GIT_LOOK.test(git)
    if (s.args.includes('>') || !(isLook || isWrapper || isLoop)) f.changed = true
  }
  if (/(\.|::)(delete|send)\(/i.test(bare)) f.changed = f.irreversible = true
  return f
}

const CALLS_WINDOWS_SHELL = /\b(cmd|powershell|pwsh)\b/i

function shellFacts(tool: string, command: string, isReadOnly: boolean): ShellFacts {
  const isPowerShell = tool === 'PowerShell'
  const base = { verified: VERIFY_CMD.test(command), searched: SEARCH_CMD.test(command) }
  if (isPowerShell) {
    const w = winSteps(command, 'powershell')
    const f = winFacts([...w.steps, ...w.opened, ...w.handed], w.bare)
    return {
      changed: f.changed && !isReadOnly,
      verified: f.verified || base.verified,
      searched: f.searched || base.searched,
      irreversible: f.irreversible || IRREVERSIBLE_ANY_SHELL.test(command),
    }
  }
  // Bash on Windows: only what was handed to cmd or PowerShell is read as Windows commands.
  const w = CALLS_WINDOWS_SHELL.test(command) ? winSteps(command, 'bash') : null
  const f = w?.handed.length ? winFacts(w.handed, w.handedBare) : null
  return {
    changed: !isReadOnly,
    verified: base.verified || f?.verified === true,
    searched: base.searched || f?.searched === true,
    irreversible: IRREVERSIBLE_CMD.test(command) || f?.irreversible === true,
  }
}

// One spelling per file: Windows gives the same file as C:\a\b, c:/a/b or C:/a/B.
export function samePath(p: string): string {
  const isWindows = /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')
  const slashed = isWindows || !p.includes('/') ? p.replace(/\\/g, '/') : p
  return isWindows ? slashed.toLowerCase() : slashed
}

export function noteTool(
  ledger: TurnLedger,
  call: { tool: string; file_path?: unknown; command?: unknown; pattern?: unknown; url?: unknown },
  outcome: CallOutcome,
  seenReads: Set<string>,
): TurnLedger {
  if (outcome.deny !== undefined) return { ...ledger, denied: ledger.denied + 1 }
  const path = typeof call.file_path === 'string' ? samePath(call.file_path) : ''
  const command = typeof call.command === 'string' ? call.command : ''
  const shown = typeof call.file_path === 'string' ? call.file_path : ''
  const target = shown || command.slice(0, 80) || (typeof call.pattern === 'string' ? call.pattern : '') || (typeof call.url === 'string' ? call.url : '')
  const base = {
    ...ledger,
    notes: [...ledger.notes, { tool: call.tool, target: shortPath(target) }].slice(-12),
    tools: ledger.tools + 1,
    readOnly: ledger.readOnly + (outcome.isReadOnly ? 1 : 0),
    agents: ledger.agents + (call.tool === 'Agent' ? 1 : 0),
  }
  if (outcome.isError) return { ...base, errors: ledger.errors + 1 }
  if (WRITE_TOOLS.has(call.tool)) return { ...base, writes: [...ledger.writes, path], changed: true, verifyAfterWrite: false }
  let { changed, verifyAfterWrite, searched, irreversible, repeatReads } = ledger
  if (call.tool === 'Read') {
    if (path && seenReads.has(path)) repeatReads += 1
    if (path) seenReads.add(path)
  }
  if (call.tool === 'Read' || call.tool.startsWith('mcp__claude-in-chrome__')) verifyAfterWrite = true
  if (SEARCH_TOOLS.has(call.tool)) searched = true
  if (SHELL_TOOLS.has(call.tool)) {
    const f = shellFacts(call.tool, command, outcome.isReadOnly === true)
    if (f.verified) verifyAfterWrite = true
    if (f.searched) searched = true
    if (f.changed) changed = true
    if (f.irreversible) irreversible = true
  }
  if (call.tool.startsWith('mcp__') && !outcome.isReadOnly && IRREVERSIBLE_MCP.test(call.tool.split('__').pop() ?? '')) irreversible = true
  return { ...base, changed, verifyAfterWrite, searched, irreversible, repeatReads }
}

const shortPath = (p: string) => (p.length > 80 ? `…${p.slice(-79)}` : p)

// Any layer of the harness: CLAUDE.md and kin, anything under .claude/, memory, specs and rules.
const HARNESS_PATH =
  /(^|\/)(CLAUDE|AGENTS|GEMINI)(\.local)?\.md$|(^|\/)\.(claude|codex|agents?|cursor)\/|memory|(^|\/)[^/]*(spec|規格|規則|規範|sop|checklist|檢查清單|rules?|readme|指南|守則)[^/]*\.(md|txt|ya?ml|json)$/i

export const isHarnessPath = (p: string) => HARNESS_PATH.test(samePath(p))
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

// ---------- corrections (coarse screen; a model decides) ----------

export const CORRECTION_RES: [string, RegExp][] = [
  ['negate', /不是(?:這樣|這個|我要|我說|要你|叫你)|不對|錯了|搞錯|不用做|沒有要你|沒叫你|沒說|誰叫你|\b(?:wrong|that'?s not|not what i)\b/i],
  ['restate', /我(?:剛)?說的是|我的意思是|我是說|\bi (?:said|meant)\b/i],
  ['again', /你又|還是(?:沒|不)|為什麼(?:又|還|你)|怎麼(?:又|還)|\b(?:why did you|you (?:didn'?t|forgot|missed))\b/i],
  ['stop', /別(?:再|這樣|亂)|不要(?:再|亂|擅自|自己)|先停|停下|\b(?:stop|don'?t)\b/i],
  ['redo', /重做|重來|重寫|還原|撤回|回復|\b(?:undo|revert|redo)\b/i],
]

export function correctionClass(text: string): string | null {
  const t = text.slice(0, 500)
  for (const [name, re] of CORRECTION_RES) if (re.test(t)) return name
  return null
}

// The classes that mean "change it back or do it again".
export const isRedoClass = (cls: string | null) => cls === 'negate' || cls === 'again' || cls === 'redo'

// ---------- what persists between turns within a session ----------

export type ChangeMark = { paths: string[]; msgsSince: number; reworked: boolean }
export type History = {
  lastLedger: TurnLedger
  lastTurnEnd: number | null
  changeMarks: ChangeMark[]
  sameFileTurns: number
  streakFiles: string[]
  correctionStreak: number
  changedTurns: number
}

export const emptyHistory = (): History => ({
  lastLedger: emptyLedger(),
  lastTurnEnd: null,
  changeMarks: [],
  sameFileTurns: 0,
  streakFiles: [],
  correctionStreak: 0,
  changedTurns: 0,
})

export const REWORK_MESSAGES = 3

// A learner message arrived: age the rework marks, count the correction streak.
export function afterPrompt(h: History, latest: string): History {
  const changeMarks = h.changeMarks.map(m => ({ ...m, msgsSince: m.msgsSince + 1 })).filter(m => m.msgsSince <= REWORK_MESSAGES)
  return { ...h, changeMarks, correctionStreak: correctionClass(latest) ? h.correctionStreak + 1 : 0 }
}

// The AI's turn ended: same-file streak, rework marks, changed-turn count.
export function afterTurn(h: History, ledger: TurnLedger, now: number): History {
  const writes = [...new Set(ledger.writes.filter(Boolean))]
  let { sameFileTurns, streakFiles } = h
  if (writes.length === 0) {
    sameFileTurns = 0
    streakFiles = []
  } else {
    const kept = streakFiles.filter(p => writes.includes(p))
    if (kept.length > 0) {
      sameFileTurns += 1
      streakFiles = kept
    } else {
      sameFileTurns = 1
      streakFiles = writes
    }
  }
  const changeMarks = ledger.changed ? [...h.changeMarks, { paths: writes, msgsSince: 0, reworked: false }].slice(-REWORK_MESSAGES) : h.changeMarks
  return { ...h, lastLedger: ledger, lastTurnEnd: now, sameFileTurns, streakFiles, changeMarks, changedTurns: h.changedTurns + (ledger.changed ? 1 : 0) }
}

export const reworkWindowOpen = (h: History) => h.changeMarks.some(m => !m.reworked && m.msgsSince >= 1)

export type ReworkCandidate = { via: 'haiku' | 'keyword' } | null
export type ReworkEvent = { ev: 'rework'; via: 'haiku' | 'keyword'; overlap: boolean; lag: number }

// Call before afterTurn for the same ledger: the newest open mark from an earlier turn is the one judged.
export function reworkAtTurnEnd(h: History, ledger: TurnLedger, candidate: ReworkCandidate): { event: ReworkEvent | null; history: History } {
  if (!candidate) return { event: null, history: h }
  let idx = -1
  for (let i = h.changeMarks.length - 1; i >= 0; i--) {
    const m = h.changeMarks[i]
    if (m && !m.reworked && m.msgsSince >= 1) {
      idx = i
      break
    }
  }
  const mark = h.changeMarks[idx]
  if (!mark) return { event: null, history: h }
  const overlap = ledger.writes.some(p => mark.paths.includes(p))
  if (candidate.via === 'keyword' && !overlap) return { event: null, history: h }
  const changeMarks = h.changeMarks.map((m, i) => (i === idx ? { ...m, reworked: true } : m))
  return { event: { ev: 'rework', via: candidate.via, overlap, lag: mark.msgsSince }, history: { ...h, changeMarks } }
}

// ---------- facts at each stage ----------

function ledgerFacts(l: TurnLedger): Facts {
  return {
    ai_changed: l.changed,
    ai_files_changed: new Set(l.writes.filter(Boolean)).size,
    ai_verified: l.verifyAfterWrite,
    ai_searched: l.searched,
    ai_tool_errors: l.errors,
    ai_irreversible: l.irreversible,
    harness_written: wroteHarness(l),
  }
}

export function promptFacts(h: History, now: number, isMidTurn: boolean, pending: RuleId[]): Facts {
  const seconds = isMidTurn || h.lastTurnEnd === null ? null : Math.round((now - h.lastTurnEnd) / 1000)
  const notes = h.lastLedger.notes
  return {
    seconds_since_ai_finished: seconds,
    quick_reply: seconds !== null && seconds < 15,
    ...ledgerFacts(h.lastLedger),
    ai_tool_calls: notes.length ? notes.map(n => `${n.tool}(${n.target})`).join(', ') : 'none',
    same_file_turns: h.sameFileTurns,
    correction_streak: h.correctionStreak,
    changed_turns: h.changedTurns,
    rework_window: reworkWindowOpen(h),
    pending_hints: pending.length ? pending.join(', ') : 'none',
  }
}

export function turnFacts(ledger: TurnLedger, answer: string, isAborted: boolean): Facts {
  const claim = unsupportedClaim(answer, ledger)
  return { ...ledgerFacts(ledger), claim_unverified: claim === 'verified', claim_notfound: claim === 'notFound', turn_aborted: isAborted }
}
