import { expect, test } from 'claude-code/testing'

import { buildGuide, buildWindow, parseVerdict } from '../hooks/guide'
import { mergePacks } from '../hooks/pack'
import { eff, layer, loadDefault } from './kit'

test('the classifier window carries learner messages and tool calls, never AI prose', () => {
  const w = buildWindow(['一', '二', '三', '四', '五', '六'], { ai_tool_calls: 'Write(a.md)', ai_changed: true, seconds_since_ai_finished: 4 })
  expect(w).toContain('LATEST. 六')
  expect(w).not.toContain('1. 一')
  expect(w).toContain('Write(a.md)')
  expect(w).toContain('seconds_since_ai_finished: 4')
  expect(w).toContain('ai_changed: yes')
  expect(w).toContain('rework_window: unknown')
})

test('parseVerdict keeps only known labels and survives junk', () => {
  const j = buildGuide(eff)
  const v = parseVerdict('{"flags":["context","bogus"],"improved":[],"did_well":["check"],"variant":{"harness":"rule"},"rework":false}', j)
  expect(v?.flags).toEqual(['context'])
  expect(v?.didWell).toEqual(['check'])
  expect(v?.variant).toEqual({ harness: 'rule' })
  const both = parseVerdict('{"flags":["check"],"did_well":["check"],"variant":{"harness":"bogus"},"rework":true}', j)
  expect(both?.didWell).toEqual([])
  expect(both?.variant).toEqual({})
  expect(both?.rework).toBe(true)
  expect(parseVerdict('not json', j)).toBeNull()
})

const enumOf = (schema: Record<string, unknown>, key: string): unknown => {
  const props = schema.properties as Record<string, { items?: { enum?: unknown } }>
  return props[key]?.items?.enum
}

test('the schema enums are the effective rule ids', () => {
  const j = buildGuide(eff)
  expect(j.flagIds).toEqual(['context', 'check', 'harness', 'sample', 'batch', 'restart', 'plain'])
  expect(enumOf(j.schema, 'flags')).toEqual(j.flagIds)
  expect(enumOf(j.schema, 'improved')).toEqual(['context', 'check', 'harness', 'sample', 'batch', 'restart', 'undo'])
  expect(enumOf(j.schema, 'did_well')).toEqual(['context', 'check', 'harness', 'sample', 'batch', 'undo'])
  expect(j.stage2).toContain('"variant": {"harness": "none"}')
})

test('the same pack builds the same system text; settings never enter it', () => {
  expect(buildGuide(loadDefault()).system).toBe(buildGuide(loadDefault()).system)
  // Muting is applied when deciding, not here: buildGuide takes no settings at all.
  expect(buildGuide.length).toBe(1)
})

test('a field whose enum would be empty is left out', () => {
  const tipOnly = mergePacks([
    layer(`---
pack: tiny
---
## rule: only
- name: 唯一
- kind: tip
### criteria
LATEST says hello.
### hint
你好。
`),
  ])
  const j = buildGuide(tipOnly)
  const props = j.schema.properties as Record<string, unknown>
  expect(Object.keys(props).sort()).toEqual(['flags', 'rework'])
  expect((j.schema.required as string[]).sort()).toEqual(['flags', 'rework'])
})
