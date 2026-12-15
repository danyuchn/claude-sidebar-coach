// A rule id is whatever a coaching pack names it; the engine treats it as an opaque string.
export type RuleId = string

// The one line drawn above the prompt: a hint, a one-time tip, or a cheer after the learner fixed it.
export type Band = { rule: RuleId; kind: 'hint' | 'cheer' | 'tip'; text: string }

// streak: hints ignored in a row (across sessions, replayed from the record).
export type RuleCount = { hints: number; cheers: number; streak: number }
export type Counts = Record<RuleId, RuleCount>

declare module 'claude-code' {
  interface PluginState {
    'sidebar-coach': { band: Shaped<Band | null>; counts: Shaped<Counts> }
  }
}
