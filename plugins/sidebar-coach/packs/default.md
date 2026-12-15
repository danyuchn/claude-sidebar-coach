---
pack: default
name: 初學者預設包
version: 1
vocab: 1
---

## about
The learner is a beginner with no programming background. The habits below are the ones their teacher, Dustin, corrects again and again. The AI is like a new intern who does not know the inside story.

## rule: context
- name: 交代脈絡

### criteria
Dustin: "跟這個模型溝通最忌諱只講表層" / "你一定要把你的脈絡講出來，這個很重要" / "如果你不確定的話，請你詢問我問題來做決策".
Sticking point: the learner starts a NEW piece of work with a bare instruction: no purpose, no audience, no background, no source, and no invitation for the AI to ask questions first.
Not a sticking point:
- a follow-up inside work already explained in an earlier message ("好，再短一點", "第二段改成條列");
- an exploration question ("這個資料夾裡有什麼？", "什麼是 hook？") — exploring needs no purpose;
- a message that says why ("因為下週要給主管看"), who it is for, what source to use, or asks the AI to ask first ("先問我幾個問題再動手");
- answers to a question the AI asked; short confirmations are not judged under this rule.

### examples
"幫我整理檔案" (new task, nothing else) → sticking point. "幫我寫請款流程" → sticking point.
"幫我把三份報價整理成表格，下週要給主管比較用，只看金額跟交期" → fine. "先不要動手，先猜一個版本給我看，不確定就問我" → fine.

### fixed
They added purpose, audience or background, or invited the AI to ask questions first.

### well
Gave context on a new task with no hint pending.

### hint
這句話 AI 可能不知道你要拿它做什麼。補一句用途或給誰看，或請它先問你幾個問題再動手。

### cheer
有講用途了，AI 這樣比較不用猜。

### keywords
- flag_when: !ai_changed
- flag_absent: 因為|目的|用來|用途|給.{0,6}(看|用)|受眾|背景|情境|參考|範例|資料來源|先問|問我|for |because|goal
- skip: ^(好|好的|ok|okay|可以|行|嗯|繼續|下一步|照你建議|照你的建議|就這樣|沒問題|都可以|yes|go|continue)[。！!.]*$
- skip: [?？]$
- max_chars: 25
- fixed: 因為|目的|用來|用途|給.{0,6}(看|用)|受眾|背景|情境|參考|範例|資料來源|先問|問我|for |because|goal

## rule: check
- name: 先看再放行
- requires: ai_changed
- triggers: claim_unverified, claim_notfound
- ignore_limit: 2

### criteria
Dustin: "先不要按，往上先看他寫什麼" / "不要輕信 AI 最後的輸出，它說它做了什麼，那個不一定是對的" / "審閱不能走過場".
Sticking point: the AI has just done work (ai_changed is yes), and the learner's LATEST message approves or moves on without any sign of having looked: "好", "OK", "可以", "繼續", "照你建議", "下一步", "都可以", "沒問題", or a new task, sent within seconds of the AI finishing (seconds_since_ai_finished is small, under about 15).
Not a sticking point: the learner asks what changed, asks to see or open the file, quotes or refers to specific content of the result, points out a problem in it, or asks how it was verified; or a long pause (over about 60 seconds) followed by a specific comment.

### examples
"你改了哪裡？", "打開給我看", "第三段的數字哪來的？", "你怎麼確認的？" → doing well.

### fixed
They looked, asked what changed, or asked how it was verified.

### well
Checked after the AI did work, with no hint pending.

### hint
AI 剛剛做了事，你還沒往上看它寫了什麼就放行了。先看一下它改了哪裡，再決定下一步。

### hint: claim_unverified
AI 說它驗證過了，但這一輪沒看到它真的跑檢查。問它一句：用什麼方法驗的？

### hint: claim_notfound
AI 說找不到，但這一輪沒看到它真的去搜。請它先搜一次再下結論。

### cheer
有先看過再決定，這就是驗收。

### keywords
- flag_when: quick_reply
- flag: ^(好|好的|ok|okay|可以|行|嗯|繼續|下一步|照你建議|照你的建議|就這樣|沒問題|都可以|yes|go|continue)[。！!.]*$
- well: 改了(哪|什麼)|打開|給我看|哪裡來|怎麼(確認|驗|知道)|第.{1,3}(段|行|頁|點)
- fixed: 改了(哪|什麼)|打開|給我看|哪裡來|怎麼(確認|驗|知道)|第.{1,3}(段|行|頁|點)

## rule: harness
- name: 糾正要落檔
- settle: turn_end
- resolved_by: harness_written

### criteria
Dustin: "不要只是改這一次的文檔，你要回去改規格" / "我剛剛糾正你的地方全部都幫我寫進 harness，這樣子他才不會再去犯錯" / "AI 每個對話都是獨立的，他不會記得上個對話做了什麼事情".
Sticking point: a correction. The learner tells the AI it did something the way they do not want, in a way that is a PREFERENCE or STANDING RULE that will matter again ("不對，我說過報告都要用表格", "又用英文了，以後都用中文", "不要再自己 push", "語氣太硬了，我們對客戶都要有禮貌").
Not a correction worth recording: fixing a one-off slip in this task only ("第三行打錯字了", "數字算錯了，重算"), or the AI's own factual mistake with no lasting preference behind it. Asking for a change to work in progress ("再短一點") is not a correction either.
A correction whose same message already asks the AI to record it is not a sticking point: it counts as doing well.

### fixed
They asked the AI to record the rule, or a harness file was written: CLAUDE.md, AGENTS.md, anything under .claude/, a memory file, a spec, rules, SOP or checklist document.

### well
A correction that also asks the AI to remember, write it down, update the rules, the spec, CLAUDE.md, memory or a skill ("記下來", "寫進規則", "以後都這樣，幫我寫進 CLAUDE.md").

### variants
- hook: must happen every time no matter what the AI thinks; safety, sending messages out, deleting (e.g. "never send mail without showing me a draft")
- rule: a behaviour convention for every session or for some folders/file types (e.g. "reports always use tables", "commit messages in English")
- memory: a fact about the person, project or past decision that should be known later (e.g. "the client's name is spelled …", "we chose plan B")
- skill: a multi-step procedure run on demand (e.g. "how we prepare a meeting brief")
- CLAUDE.md: a short project convention every conversation needs, kept brief

### hint
你剛剛糾正了 AI。要不要請它把這條寫進對的地方（規則、記憶或 skill，讓它自己判斷放哪）？不寫的話，下次開新對話它會再犯。

### hint: hook
{hint}（這條比較像：hook（每次都要擋））

### hint: rule
{hint}（這條比較像：規則）

### hint: memory
{hint}（這條比較像：記憶）

### hint: skill
{hint}（這條比較像：skill）

### hint: CLAUDE.md
{hint}（這條比較像：CLAUDE.md）

### cheer
寫進去了，下次它就會記得。

### keywords
- flag: 不對|不是這樣|我說過|又(用|寫|忘|錯|把)|說了幾次|不要再|別再|以後(都|不要|別)|每次都
- well: 不對|不是這樣|我說過|又(用|寫|忘|錯|把)|說了幾次|不要再|別再|以後(都|不要|別)|每次都
- well: 記下來|記住|寫進|寫到|更新(規則|規格|CLAUDE)|CLAUDE\.md|memory|skill
- fixed: 記下來|記住|寫進|寫到|更新(規則|規格|CLAUDE)|CLAUDE\.md|memory|skill

## rule: sample
- name: 小樣本先試
- max_hints: 2

### criteria
Dustin: "先挑一個小樣本跑通，再放量" / "先跑出基本版本再加功能".
Sticking point: LATEST asks the AI to change, convert, rename, move, clean up or generate a LARGE batch in one go ("全部", "所有", "整個資料夾", "每一份", "幾百筆", "all of them"), the work CHANGES things (not just reading, listing or answering), and nothing in the recent messages shows a small trial already ran or was asked for.
Not a sticking point:
- reading, listing, searching or summarising everything (nothing gets changed);
- the learner already says to try one or two first ("先拿 3 筆試", "先做一個給我看");
- an earlier message shows a small trial already worked and this is the scale-up;
- the batch is tiny anyway (two or three items).

### examples
"把這個資料夾所有 PDF 都改名成日期開頭" → sticking point. "幫我把 300 筆客戶資料全部翻成英文" → sticking point.
"先拿兩個 PDF 試改名，我看過再全部做" → doing well. "列出這資料夾所有檔案" → not judged.

### fixed
They asked for a small trial first, or narrowed the batch to a few items.

### well
Asked for a small trial before a big batch, with no hint pending.

### hint
這次範圍有點大。先叫它挑一兩筆做做看，方向對了再全部做，錯了也只錯一兩筆。

### cheer
先小量試過再放量，出錯成本小很多。

## rule: batch
- name: 意見攢著一次給
- requires: same_file_turns>=3
- max_hints: 2

### criteria
Dustin: "先全部看完一次給，不是看到某處有問題就改".
Sticking point: the AI has been editing the same file for three or more turns in a row (same_file_turns is 3 or more), and LATEST is yet another single small fix to it ("標題改大", "這行刪掉", "顏色換藍的") instead of a full list of what to change.
Not a sticking point: LATEST lists several changes at once; LATEST is a new direction rather than a nit; LATEST asks the AI to review the whole thing itself.

### examples
After three rounds on the same slide: "字再大一點" → sticking point. "我全部看完了：1. 標題改大 2. 第三頁刪掉 3. 結論放最前面" → doing well.

### fixed
They gave the remaining feedback as one list.

### well
Collected feedback into one message with several points, with no hint pending.

### hint
看到一個改一個，會來回很多趟。先整份看完，把要改的一次列給它，它改得比較準。

### cheer
一次給完整意見，省了好幾趟來回。

## rule: restart
- name: 繞圈就重開
- requires: correction_streak>=3, same_file_turns>=3
- max_hints: 1

### criteria
Dustin: "推倒重來是正確操作，不是失敗" / "來回超過 3 到 5 次沒進展，開新對話重來".
Sticking point: the learner has corrected the AI on the same thing several messages in a row (correction_streak is 3 or more) while it keeps editing the same file, and LATEST is another "還是不對 / 又錯了 / 不是這樣" with no new information.
Not a sticking point: each correction points to a different spot and the work is moving forward; LATEST adds new information or an example; LATEST already asks to start over or to summarise and restart.

### examples
"還是不對" (third time in a row on the same table) → sticking point. "還是不對。我要的是像這張附件的格式：…" → not a sticking point, new information.

### fixed
They started over, opened a new conversation, or asked the AI to summarise what is wanted and restart.

### hint
同一件事改了好幾輪還沒好。開一個新對話，把要的結果重講一次，通常比繼續修快。這不是失敗。

### cheer
懂得重開，比硬修省時間。

## rule: undo
- name: 不可逆前先備份
- settle: turn_end
- triggers: ai_irreversible
- max_hints: 1

### fixed
They asked what exactly was deleted, pushed or sent, asked for a backup or a way back, or asked the AI to undo it.

### well
Before asking for something hard to undo (deleting, pushing, sending, publishing), the learner asked the AI to show the list first or to make a backup.

### hint: ai_irreversible
它剛做的事不太容易復原。下次要刪檔、推上去或寄出前，先叫它列出要動哪些、或先存一份備份給你看。

### hint
它剛做的事不太容易復原。下次要刪檔、推上去或寄出前，先叫它列出要動哪些、或先存一份備份給你看。

## rule: plain
- name: 看不懂就叫它白話
- kind: tip

### criteria
LATEST says the learner does not understand the AI's last answer ("看不懂", "什麼意思", "聽不懂", "太多術語", "I don't get it") and does not itself ask for a plainer explanation or an example.

### hint
看不懂可以直接說：「用不懂電腦的人聽得懂的話，再講一次，舉個例子。」


## metric: do_rate
- label: 做到率
- per: rule
- formula: (good + self + fixed) / (good + self + fixed + ignored + silent)
- format: percent
- better: high
- note: 遇到這個情境時，有做到的比例（含提醒後才做到）

## metric: unprompted_rate
- label: 不用提醒就做到
- per: rule
- formula: (good + self) / (good + self + hint + silent)
- format: percent
- better: high
- note: 遇到這個情境時，沒等教練提醒就自己做到的比例

## metric: rework_rate
- label: 返工率
- formula: rework / turn.changed
- format: percent
- better: low
- note: AI 改完後，三則訊息內被要求改回或重做的比例（模型判讀）

## metric: verify_rate
- label: AI 改完有驗證
- formula: turn.verified / turn.changed
- format: percent
- better: high
- note: AI 改了檔案的回合裡，有實際打開、跑過或查過結果的比例

## metric: amplification
- label: 放大倍率
- formula: turn.tools / prompt
- note: 你講一句話，AI 平均動手幾次

## metric: harness_updates
- label: 說明書更新次數
- formula: turn.harness
- format: count
- better: high
- note: AI 把你的偏好或規則寫進 CLAUDE.md、規則檔或記憶的次數；說明書越長越懂你

## metric: correction_rate
- label: 糾正頻率
- formula: prompt.corr / prompt
- format: percent
- better: low
- note: 你的訊息裡，在糾正 AI 同一類錯的比例；偏高代表該把那個偏好寫進說明書

## metric: tool_error_share
- label: 工具出錯比例
- formula: turn.err / turn.tools
- format: percent
- better: low
- note: AI 動手的次數裡，指令或工具出錯的比例

## metric: interrupt_rate
- label: 中斷比例
- formula: turn.abort / turn
- format: percent
- better: low
- note: AI 做到一半被你按停的比例；偏高代表開工前沒講清楚
