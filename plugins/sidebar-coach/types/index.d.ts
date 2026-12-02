export type RuleId = 'context' | 'check' | 'harness'

// The one line drawn above the prompt: a hint, or a cheer after the learner fixed it.
export type Band = { rule: RuleId; kind: 'hint' | 'cheer'; text: string }

export type RuleCount = { hints: number; cheers: number }
export type Counts = Record<RuleId, RuleCount>

declare module 'claude-code' {
  interface PluginState {
    'sidebar-coach': { band: Shaped<Band | null>; counts: Shaped<Counts> }
  }
}
