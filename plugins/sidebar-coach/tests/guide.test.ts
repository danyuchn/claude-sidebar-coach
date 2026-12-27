import { expect, test } from 'claude-code/testing'

import { buildGuide, buildWindow, cleanTopic, parseVerdict, withTopic } from '../hooks/guide'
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

test('a topic is asked for only when topics are on, and never changes the cached system text', () => {
  const j = buildGuide(eff)
  expect(j.stage2).not.toContain('topic')
  expect(Object.keys(j.schema.properties as object)).not.toContain('topic')
  const t = withTopic(j)
  expect(t.system).toBe(j.system)
  expect(t.stage2).toContain('"rework": false, "topic": ""}')
  expect(t.schema.required as string[]).toContain('topic')
  expect(Object.keys(j.schema.properties as object)).not.toContain('topic')
  expect(parseVerdict('{"flags":["context"],"rework":false,"topic":"整理會議紀錄"}', t)?.topic).toBe('整理會議紀錄')
  expect(parseVerdict('{"flags":["context"],"rework":false}', t)?.topic).toBe('')
})

test('a topic that looks like an address, a path, a link or a figure is dropped whole', () => {
  expect(cleanTopic(' 整理  會議紀錄\n')).toBe('整理 會議紀錄')
  for (const bad of ['寫信給 amy@example.com', 'C:\\work\\a.md', '/Users/amy/a', '改 report.docx', '回電 0912345678', '整理 notebook.ipynb', '一'.repeat(41), '', 3, null]) expect(cleanTopic(bad)).toBe('')
  expect(cleanTopic('改|表格')).toBe('改表格')
  for (const fine of ['整理 2026 報表', '改 Q1 簡報', '更新 v2.10 說明']) expect(cleanTopic(fine)).toBe(fine)
})
