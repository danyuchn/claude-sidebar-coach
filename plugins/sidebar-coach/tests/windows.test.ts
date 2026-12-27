import { expect, test } from 'claude-code/testing'

import { afterTurn, emptyHistory, emptyLedger, isHarnessPath, noteTool, samePath, turnFacts } from '../hooks/signals'

// On Windows the AI works through the PowerShell tool (or calls cmd and PowerShell from Bash),
// and file paths carry backslashes. Every signal has to read those the way it reads Bash.

const seen = () => new Set<string>()
const ps = (command: string, outcome = {}) => noteTool(emptyLedger(), { tool: 'PowerShell', command }, outcome, seen())
const bash = (command: string) => noteTool(emptyLedger(), { tool: 'Bash', command }, {}, seen())
const wrote = (path: string) => noteTool(emptyLedger(), { tool: 'Write', file_path: path }, {}, seen())

const all = (commands: string[], ok: (c: string) => boolean, what: string) => {
  const bad = commands.filter(c => !ok(c))
  if (bad.length) throw new Error(`${what}: ${bad.join(' ｜ ')}`)
}

test('checks run in PowerShell or cmd count as verification', () => {
  all(
    [
      'Get-Content report.md',
      'gc .\\report.md -TotalCount 20',
      'type report.md',
      'Test-Path "C:\\Users\\amy\\out put\\a.xlsx"',
      'Import-Csv a.csv | Measure-Object',
      'python "C:\\Users\\amy\\my work\\check.py"',
      'py -3 check.py',
      'python.exe -m pytest',
      'dotnet test',
      '.\\check.ps1',
      '& "C:\\my work\\check.ps1"',
      'powershell -ExecutionPolicy Bypass -File .\\check.ps1',
      'git -C "C:\\my work" diff',
      'cd C:\\work; Get-Content a.md',
    ],
    c => ps(c).verifyAfterWrite,
    'not seen as a check',
  )
  expect(bash('powershell.exe -Command "Get-Content a.md"').verifyAfterWrite).toBe(true)
  expect(bash('cmd //c "type a.md"').verifyAfterWrite).toBe(true)
  all(['Set-Content -Path run.ps1 -Value "x"', 'New-Item -ItemType Directory out', 'Copy-Item a.md b.md'], c => !ps(c).verifyAfterWrite, 'wrongly seen as a check')
})

test('a claim backed by a PowerShell check is no longer called unverified', () => {
  const w = wrote('C:\\work\\a.md')
  expect(turnFacts(w, '改好了，驗證通過。', false).claim_unverified).toBe(true)
  const checked = noteTool(w, { tool: 'PowerShell', command: 'Get-Content C:\\work\\a.md' }, {}, seen())
  expect(turnFacts(checked, '改好了，驗證通過。', false).claim_unverified).toBe(false)
})

test('searches count as searching', () => {
  all(['Get-ChildItem -Recurse -Filter *.xlsx', 'dir /s *.xlsx', 'gci . | Select-String "報價"', 'findstr /s /i "報價" *.md', 'where.exe git'], c => ps(c).searched, 'not seen as a search')
  expect(bash('cmd.exe /c dir /s').searched).toBe(true)
  expect(ps('New-Item a.md').searched).toBe(false)
  expect(turnFacts(ps('Get-ChildItem -Recurse'), '我找不到那個檔案。', false).claim_notfound).toBe(false)
})

test('hard-to-undo commands are caught, look-alikes are not', () => {
  all(
    [
      'Remove-Item -Recurse -Force .\\build',
      'Get-ChildItem *.tmp | Remove-Item',
      'gci *.tmp | % { del $_ }',
      '$null = Remove-Item a.md',
      'del /q old.xlsx',
      'rd /s /q build',
      'rm old.xlsx',
      'Clear-RecycleBin -Force',
      '[System.IO.File]::Delete("C:\\a.md")',
      'robocopy C:\\a D:\\b /MIR',
      'git push origin main',
      'git.exe -C "C:\\my work" push',
      'git reset --hard HEAD~1',
      'Send-MailMessage -To a@example.com',
      '$mail.Send()',
    ],
    c => ps(c).irreversible,
    'missed',
  )
  expect(bash('powershell -Command "Remove-Item a.md"').irreversible).toBe(true)
  expect(bash('cmd //c "del a.md"').irreversible).toBe(true)
  all(
    ['Remove-Item *.tmp -WhatIf', 'Get-ChildItem model', 'git status', 'git log --oneline', 'Write-Output "delete later"', 'Get-Content rm-notes.md', 'Rename-Item a.md b.md', 'robocopy C:\\a D:\\b'],
    c => !ps(c).irreversible,
    'false alarm',
  )
})

test('only looking is not the AI doing work', () => {
  all(
    ['Get-ChildItem', 'cd C:\\work; dir', 'Get-Content a.md | Select-Object -First 5', 'gci | Where-Object { $_.Length -gt 5 }', 'Get-Content a.md 2>$null', 'git status', 'Remove-Item *.tmp -WhatIf'],
    c => !ps(c).changed,
    'wrongly seen as a change',
  )
  all(
    ['Set-Content a.md "x"', 'Get-Content a.md > b.md', 'Get-Content a.md | Out-File b.md', 'gci | ForEach-Object { $_.Delete() }', 'python make.py', 'Move-Item a.md b.md', 'Get-ChildItem; New-Item x', 'Get-Content (New-Item x)'],
    c => ps(c).changed,
    'change missed',
  )
  expect(ps('Some-Tool', { isReadOnly: true }).changed).toBe(false)
  expect(ps('Remove-Item a.md', { deny: 'no' }).irreversible).toBe(false)
})

test('paths with backslashes reach the harness check and the same-file streak', () => {
  for (const p of ['C:\\Users\\amy\\.claude\\rules\\tone.md', 'C:\\work\\CLAUDE.md', '.claude\\skills\\brief\\SKILL.md', 'docs\\客服SOP.md']) expect(isHarnessPath(p)).toBe(true)
  expect(isHarnessPath('C:\\work\\report.docx')).toBe(false)
  expect(samePath('C:\\Work\\A.md')).toBe(samePath('c:/work/a.md'))
  expect(samePath('/u/Work/A.md')).toBe('/u/Work/A.md')
  let h = emptyHistory()
  h = afterTurn(h, wrote('C:\\work\\a.md'), 0)
  h = afterTurn(h, wrote('c:/work/a.md'), 1)
  expect(h.sameFileTurns).toBe(2)
})

test('the Windows patterns leave ordinary Bash commands alone', () => {
  expect(bash('type foo; echo "del a"; python3 make.py').irreversible).toBe(false)
  expect(bash('echo dir').searched).toBe(false)
  expect(bash('mv a.md b.md').changed).toBe(true)
})

test('a dry run covers its own step only', () => {
  expect(ps('Remove-Item a.tmp -WhatIf; git push origin main').irreversible).toBe(true)
  expect(ps('Set-Content a.md "x"; Remove-Item b.md -WhatIf').changed).toBe(true)
  expect(ps('Remove-Item -Recurse .\\build; Write-Output "flag: -WhatIf"').irreversible).toBe(true)
  expect(bash('echo "see cmd" && rm -rf x -WhatIf').irreversible).toBe(true)
})

test('words inside strings and hash tables are not commands', () => {
  all(
    ['$msg = "del old files"', '$cfg = @{ rm = $false }', 'Write-Output "use [io.file]::delete()"', 'robocopy C:\\a D:\\b /E & echo /MIR', "$note = 'Remove-Item later'"],
    c => !ps(c).irreversible,
    'false alarm',
  )
  expect(ps('@{ start = 1 }').verifyAfterWrite).toBe(false)
  expect(ps('@{ dir = "C:\\work" }').searched).toBe(false)
  expect(bash('git commit -m "document cmd usage" && x="del a"').irreversible).toBe(false)
})

test('deletes in every spelling PowerShell and cmd allow', () => {
  all(
    [
      'Get-ChildItem *.tmp | ForEach-Object { $_.Delete() }',
      'Get-ChildItem *.tmp | ForEach-Object -MemberName Delete',
      "git.exe -C 'C:\\my work' push origin main",
      'del/q old.xlsx',
      'Microsoft.PowerShell.Management\\Remove-Item a.md',
      'if (Test-Path a.md) { Remove-Item a.md }',
      'Write-Output "$(Remove-Item a.md)"',
      'cmd /c "del a.md & dir"',
    ],
    c => ps(c).irreversible && ps(c).changed,
    'missed',
  )
  all(['cmd /c"del a.md"', 'powershell -c"Remove-Item a.md"', "pwsh -NoProfile -Command 'rd /s /q out'"], c => bash(c).irreversible, 'missed in Bash')
})

test('a write hidden in a string counts, a script handed to cmd is a check, wrappers are judged by what they run', () => {
  expect(ps('Write-Output "$(Set-Content x.txt hi)"').changed).toBe(true)
  expect(bash('cmd /c check.bat').verifyAfterWrite).toBe(true)
  expect(ps('powershell -Command "C:\\work\\check.ps1"').verifyAfterWrite).toBe(true)
  expect(ps('powershell -Command "Get-Content a.md"').changed).toBe(false)
  expect(ps('cmd /c dir 2>&1').changed).toBe(false)
  expect(ps('if (Test-Path a.md) { Get-Content a.md } else { Write-Output "none" }').changed).toBe(false)
})

test('long or odd commands stay fast', () => {
  const started = Date.now()
  for (const c of [`;${' '.repeat(40_000)}x`, 'robocopy '.repeat(8000), '"$('.repeat(8000), "'".repeat(8001), '{'.repeat(20_000), 'cmd /c '.repeat(5000)]) {
    ps(c)
    bash(`cmd ${c}`)
  }
  expect(Date.now() - started).toBeLessThan(1500)
})

test('deletes behind escapes, nesting, several lines and cmd clauses are still seen', () => {
  all(
    [
      'Remove-Item a.md -WhatIf:$false',
      'Write-Output "a`"b"; Remove-Item secret.md',
      'Write-Output "$([io.file]::delete(\'secret.md\'))"',
      'Write-Output "$(if (Test-Path a.md) { Remove-Item a.md })"',
      'powershell -Command "\nRemove-Item -Recurse -Force .\\build\n"',
      'cmd /c "if exist a.md del a.md"',
      'cmd /c "for %f in (*.tmp) do del %f"',
      'cmd /k "del a.md"',
    ],
    c => ps(c).irreversible && ps(c).changed,
    'missed',
  )
  all(["echo don\\'t && cmd /c \"del secret.md\"", 'powershell -Command "\nRemove-Item -Recurse .\\build\n"', 'cmd /k "del a.md"', 'powershell -Command "Remove-Item \\"a b.md\\""'], c => bash(c).irreversible, 'missed in Bash')
})

test('plain Bash that only mentions cmd is not read as Windows, and only the real null device is dropped', () => {
  expect(bash('echo "see cmd: $(type foo)"').verifyAfterWrite).toBe(false)
  expect(bash('echo "see cmd: $(start)"').verifyAfterWrite).toBe(false)
  expect(ps('Get-Content a.md > nul.txt').changed).toBe(true)
  expect(ps('Get-Content a.md > $null2').changed).toBe(true)
  expect(ps('cmd /c "dir > nul"').changed).toBe(false)
})
