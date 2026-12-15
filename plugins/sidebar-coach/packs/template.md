---
pack: my-coach
name: 我的教練包（範本）
version: 1
vocab: 1
disable: [batch]
---

這是一份 coach.md 範本。第一個「## 」標題以前的文字（就是你正在讀的這段）教練不會讀，可以放說明。

怎麼用：
1. 複製這份檔案，改名成 coach.md，放進學員的工作資料夾（或它上面任何一層、家目錄以內）。
   那個資料夾底下開的 Claude Code，都會套用這份。
2. 也可以不改名，讓學員在 Claude Code 裡打：/coach install 這份檔案的路徑
3. 改完存檔就生效，不用重開。打 /coach list 可以看現在生效的規則，和哪幾條沒載入、為什麼。

這份範本示範三件事：
- 關掉預設包的某條規則：上面 disable 那一行（這裡關掉「意見攢著一次給」）。
  也能關指標：disable: [batch, metric:amplification]
- 改寫預設包的某條規則：寫一條同 id 的規則（下面的 check），整條換掉，不會跟原本的混在一起。
- 新增一條規則：換一個新的 id（下面的 source）。

每條規則的格式：
- 「## rule: id」開頭；id 只用小寫英文、數字、- 或 _。
- 緊接著是「- 欄位: 值」：name 必填；其餘可省，見 README。
- 「### criteria」寫給判斷模型看：什麼算卡點、什麼不算。寫具體的句子例子最準。
- 「### hint」是跳給學員看的提示，一行；「### cheer」是改正後的鼓勵，一行。
- 「### fixed」寫提示後怎樣算改了；「### well」寫沒人提醒、自己做到長什麼樣。

## about
這位學員已經會用 Claude Code 處理日常文件，正在練習把工作交代清楚、把關 AI 的產出。AI 就像一位不知道內情的新同事。

## rule: check
- name: 照你的閘門
- requires: ai_changed
- ignore_limit: 2

### criteria
Sticking point: the AI has just changed something (ai_changed is yes) that touches one of the learner's "one-way doors" — things that are hard to take back: a file other people use, anything sent to a customer, money, or deleting data — and the learner's LATEST message approves or moves on within seconds (quick_reply is yes) without asking what changed.
Not a sticking point: ordinary drafts and notes only the learner sees; the learner asks what changed, opens the result, or asks how it was checked.

### examples
After the AI edited the shared price list: "好，繼續" → sticking point.
After the AI edited a private draft: "好" → not a sticking point.

### fixed
They asked what changed, opened the result, or asked how it was checked.

### well
Before approving a one-way-door change, they asked to see what changed.

### hint
這一步動到不容易收回的東西。先看它改了哪裡，確定了再放行。

### cheer
重要的那一步有先看過，這就是把關。

## rule: source
- name: 講清楚資料來源
- max_hints: 2

### criteria
Sticking point: LATEST asks the AI to write numbers, facts or claims for other people (a report, an email, a slide) and does not say where the facts should come from (a file, a link, "only use what I gave you").
Not a sticking point: the learner names the source; the task is pure wording or formatting; the facts were given earlier in the conversation.

### examples
"幫我寫一段上季營收的說明給老闆" (no source) → sticking point.
"用附件那份表的數字，寫一段上季營收說明給老闆" → fine.

### fixed
They named the file, link or data the AI should use.

### well
Named the source of facts for work meant for others, with no hint pending.

### hint
這份是要給別人看的。告訴它數字從哪份檔案或哪個連結來，它才不會自己編。

### cheer
有指定資料來源，內容就有根據了。
