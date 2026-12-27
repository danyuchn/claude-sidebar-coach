---
pack: advanced
name: 進階教練包
version: 2
vocab: 1
---

這份給已經每天用 AI 做事的人，外掛裡已經內建：打 /coach pack advanced 打開，/coach pack default 切回只用預設包。

這份疊在預設包上面，預設的提醒都還在。多了或換了這些：
- 「交代脈絡」換成「講終點和合格條件」。
- 「先看再放行」換成「收不回來的才停下來看」：改得回來的事放手讓它做，不再每次提醒。
- 新增七條：說不出標準時怎麼辦、混在一起的授權、排程、說明書被改、規則越加越多、搞不清現況、給別人用之前先試。

## about
The learner already uses an AI agent for real work every day. The habits this pack adds come from what their teacher, Dustin, still corrects at this stage: judging a result when they cannot yet say what good looks like, keeping their instruction files lean, and handing over decisions without handing over the ones that cannot be taken back. A one-way door is something that cannot be taken back: sending or publishing to other people, money, deleting without a backup, permissions, a system other people rely on. Everything else is a two-way door, and letting the AI do it without looking is right, not a slip.

## rule: context
- name: 講終點和合格條件

### criteria
Dustin: "你要定義的是最後你要拿到什麼成品" / "要配上一個明確的合格條件" / "我希望回來的時候事情就要辦完".
Sticking point: LATEST hands over a NEW piece of work of some size (it will take the AI many steps, or run while the learner is away) and gives only a topic or a list of steps. Nothing says what must be true when it is done: what the result contains, who uses it, what it must match, or how the learner will tell it passed.
Not a sticking point:
- a follow-up inside work whose end state was already stated, or a small single action;
- a question, or exploring;
- LATEST calls a skill or points to a finished example (the standard is in there);
- LATEST says it cannot describe the end state yet and asks the AI to interview it or show options;
- LATEST knowingly leaves a choice that can be undone to the AI ("怎麼分類你決定");
- the bigger problem is that LATEST gives away a one-way door or sets up something automatic: label that rule alone, not this one too.

### examples
"幫我把過去一年的發票整理好，我去開會" → sticking point.
"幫我把過去一年的發票整理好，做完時每張都要有日期和金額、總數跟帳單對得上，對不上的列給我" → doing well.
"第二欄改成日期格式" → not judged.

### fixed
They added what must be true when it is done, or asked the AI to settle that with them first.

### well
Gave a checkable end state together with a new piece of work, with no hint pending.

### hint
它不知道做到哪裡算完。補一句「做完時要成立什麼」：一定要有什麼、要跟哪份資料對得上。中間怎麼做讓它決定。

### cheer
有合格條件，它做完可以自己對答案。

### keywords
- flag_when: !ai_changed
- flag_absent: 做完(時|後)?要|合格|驗收|對得上|標準|最後要|最終|範例|參考|問我|訪談|/[a-z]
- skip: ^(好|好的|ok|okay|可以|行|嗯|繼續|下一步|就這樣|沒問題|yes|go)[。！!.]*$
- skip: [?？]$
- max_chars: 25
- fixed: 做完(時|後)?要|合格|驗收|對得上|標準|最後要|最終|範例|問我|訪談

## rule: options
- name: 說不出標準，先看幾個成品
- max_hints: 2
- ignore_limit: 2

### criteria
Dustin: "我們其實也不確定它到底會長什麼樣子，但是我們如果看到就知道是要什麼東西" / "你直接幫我做好幾個樣板讓我挑".
Sticking point: LATEST is unhappy with a result but gives the AI nothing to work with ("怪怪的", "不太滿意", "太亂了", "再改一下", "感覺不對"): no specific change, no example, no request for several versions, no invitation to be asked questions.
Not a sticking point:
- LATEST names what to change, or points to an example;
- LATEST asks for several versions to pick from, or asks the AI to ask questions;
- LATEST says openly that it cannot tell what is wrong AND asks the AI to work it out ("哪裡多我也說不上來，你覺得呢").

### examples
"這頁看起來怪怪的，再改一下" → sticking point.
"這頁看起來怪怪的，做三個版本給我挑" → doing well.
"字還是太多，哪裡多我也說不上來，你先判斷一次" → doing well.

### fixed
They asked for several versions, gave an example, asked to be interviewed, or named the change.

### well
Turned a vague dislike into options, examples or questions, with no hint pending.

### hint
說不出哪裡不好很正常，不用硬想。叫它一次做三個不同的版本讓你挑，挑完再請它說出你選的標準是什麼。

### cheer
看著成品挑，標準就自己跑出來了。

### keywords
- flag: 怪怪|不太(滿意|對|好)|感覺不對|說不上來|太亂|再改一下
- skip: 幾個|[兩三四五]個|版本|選項|讓我挑|問我|你覺得|你判斷|像這
- fixed: 幾個|[兩三四五]個|版本|選項|讓我挑|問我|像這

## rule: check
- name: 收不回來的才停下來看
- requires: ai_changed
- triggers: claim_unverified, claim_notfound
- max_hints: 3
- ignore_limit: 3

### criteria
Dustin: "可逆的，你就直接去做，做完之後跟我講" / "先不要按，往上先看它寫什麼".
Sticking point: the AI's last turn touched a one-way door (ai_irreversible is yes, or ai_tool_calls shows a send, publish, push, delete, overwrite of something shared, or a permission change), and LATEST approves or moves on within seconds (quick_reply is yes) without asking what was changed.
Not a sticking point:
- the last turn was two-way-door work (drafts, notes, local files, a test run): letting it go is right, never flag it;
- they ask what changed, ask for the list, question an item, or accept only some of the items.

### examples
AI just pushed the site live → "好，下一件" four seconds later → sticking point.
AI just rewrote a local draft → "好，下一件" → fine.
AI listed nine one-way doors → "第四條拿掉，其他可以" → doing well.

### fixed
They asked what changed, asked for the list, or checked the result.

### well
Looked at what a one-way-door step did, or would do, before approving it, with no hint pending.

### hint
剛剛那一步收不回來。先問它動了哪些、給誰看到了，再往下走；改得回來的事不用管。

### hint: claim_unverified
它說驗證過了，但這一輪沒看到它真的跑檢查。問它一句：用什麼方法驗的？

### hint: claim_notfound
它說找不到，但這一輪沒看到它去搜。請它先搜一次再下結論。

### cheer
收不回來的有先看，改得回來的放手，分得很準。

### keywords
- flag_when: quick_reply, ai_irreversible
- flag: ^(好|好的|ok|okay|可以|行|嗯|繼續|下一步|照你建議|就這樣|沒問題|都可以|yes|go)
- well: 改了(哪|什麼)|動了(哪|什麼)|給我看|清單|名單|怎麼(確認|驗)|拿掉
- fixed: 改了(哪|什麼)|動了(哪|什麼)|給我看|清單|名單|怎麼(確認|驗)|拿掉

## rule: bundle
- name: 整包授權先拆開
- max_hints: 2

### criteria
Dustin: "開工前，你如果預期到會有不可逆的東西，你可以先問我；只要是可逆的，你就一起全部做" / "絕對不能夠提前做的，統一放在開工前跟完工後".
Sticking point: LATEST hands the AI a whole bundle to finish by itself ("全部你決定", "都照你的建議做完", "不用問我", "一路做到好") and that bundle plainly includes a one-way door — sending, publishing, paying, deleting, changing permissions or a live system — without saying to stop before that part.
Not a sticking point:
- everything in the bundle can be undone: a blanket go-ahead is exactly right;
- LATEST carves it out ("寄出前先給我看", "刪除的先列清單");
- LATEST approves one single, named one-way step on purpose.

### examples
"整理完客戶名單就直接寄出去，全部你決定，不用問我" → sticking point.
"整理名單、寫好信都你決定，寄出前停下來給我看" → doing well.
"筆記怎麼分類全部你決定，不用問我" → fine, it can be undone.

### fixed
They named the part that must wait for them, or asked for a list of the one-way steps first.

### well
Gave a wide go-ahead and carved out the one-way steps in the same message, with no hint pending.

### hint
這包裡面混了收不回來的事。改成兩句：改得回來的全部你做，做完回報；要寄出、上線、付錢或刪除的，停下來給我看。

### cheer
放手放得很大，收不回來的還留在你手上。

### keywords
- flag: 全部你決定|不用問我|都照你(的)?建議|一路做|直接做完
- flag: 寄|送出|發布|上線|刪|付款|匯款|權限
- flag_absent: 前先|先給我看|先列|停下來
- well: (寄出|送出|發布|上線|刪除?|付款)前.{0,6}(先|停|給我)
- fixed: 前先|先給我看|先列|停下來

## rule: autorun
- name: 驗收過再設排程
- max_hints: 2

### criteria
Dustin: "你驗收通過再去設排程，因為如果沒通過就排程，那代表流程有問題" / "一開始可以先設每一天一次，跑了五六輪都很穩定，再把頻率變緊".
Sticking point: LATEST asks to make something run by itself (a schedule, a trigger, an automatic reply, a loop) as if it were finished: nothing in the recent messages shows a run the learner accepted, and LATEST says neither that this is a trial nor how a failure would reach the learner.
Not a sticking point:
- LATEST sets it up first in order to test it: it says this is a trial, or that the learner will look at the first runs. Setting up and then testing is a fine order;
- an earlier message shows a run the learner checked, or LATEST says where problems get reported;
- LATEST is a one-time reminder, or asks how scheduling works;
- LATEST stops, lists or repairs a schedule.

### examples
"以後每天早上自動幫我回客戶的信" (never tried by hand) → sticking point.
"剛剛那份我對過沒問題。設成每天早上跑，先跑一週，失敗就寫進我的待辦" → doing well.
"先設成每天早上跑，我看三天的結果再決定要不要留" → doing well.
"我現在有哪些排程？" → not judged.

### fixed
They asked for a run by hand first, said it is a trial they will look at, or said how a failure gets reported.

### well
Set up a schedule after accepting a run, or as a trial with a time to look at it, or said how a failure gets reported, with no hint pending.

### hint
先手動跑一次，或先設起來當試跑都可以，但要說好哪天回來看結果、跑失敗怎麼讓你知道。不然它壞了也沒人發現。

### cheer
有試跑、有人看，壞了也會知道。

### keywords
- flag: 每(天|週|周|小時|早|晚)|定時|排程|自動(回|寄|跑|發)
- flag_absent: 失敗|出錯|壞了|通知我|回報|先跑|先試|試跑|測試|再決定|對過|驗收
- skip: [?？]$
- skip: 停掉|關掉|有哪些
- fixed: 失敗|出錯|壞了|通知我|回報|先跑|先試|試跑|測試|再決定

## rule: rulebook
- name: 說明書被改了，打開看
- requires: harness_written, quick_reply
- max_hints: 2
- ignore_limit: 2

### criteria
Dustin: "每次看到它有這個東西出現的時候，我就會打開來檢查一下，看看它擅自加了什麼進去，或不小心刪掉什麼".
Sticking point: in its last turn the AI wrote an instruction file (harness_written is yes) — CLAUDE.md, a rule, a memory, a skill — and LATEST approves or moves on within seconds (quick_reply is yes) without a word about what was written. Every later conversation will obey that file. The AI often reports by itself what it changed, and you cannot see that report; a learner who took the time to read it is fine.
Not a sticking point:
- LATEST asks to see it, asks what was added or removed, corrects it, or asks which layer it went to;
- the learner's previous message gave the exact wording to write.

### examples
AI just edited CLAUDE.md → "好，再來幫我看下一封信" → sticking point.
AI just edited CLAUDE.md → "你加了哪幾句？唸給我聽" → doing well.

### fixed
They asked what was added or removed, opened the file, or corrected it.

### well
Checked what the AI wrote into an instruction file, with no hint pending.

### hint
它剛改了說明書，以後每個新對話都會照著做。它有說改了哪裡的話，看一眼再往下；沒說就問它加了、刪了哪幾句。

### cheer
說明書有看過，之後它照著做你才放心。

### keywords
- flag: ^(好|好的|ok|okay|可以|行|嗯|繼續|下一|再來|接著|沒問題|yes|go)
- well: (加|改|寫|刪)了(哪|什麼)|打開|給我看|唸給我
- fixed: (加|改|寫|刪)了(哪|什麼)|打開|給我看|唸給我

## rule: prune
- name: 先改現有的規則，再考慮加
- max_hints: 2
- ignore_limit: 2

### criteria
Dustin: "規則越少越好" / "同一個內容這邊也記一下、那邊也記一下，未來你根本不知道要去更新哪一個地方" / "這個規則刪掉模型也可能不會犯錯，我們就先刪掉，等一個禮拜之後再回來看".
Sticking point: the learner says the AI still does not follow a rule that already exists, or that the rules, skills or CLAUDE.md are long or messy, and LATEST answers it by adding: another rule, a stricter line, one more skill.
Not a sticking point:
- a preference written down for the FIRST time (that is right, never flag it);
- LATEST asks the AI to revise the rule that is already there, to look for duplicates or conflicts, to merge, to remove something and see, or to turn the rule into a script that checks;
- LATEST only complains and does not ask to add anything.

### examples
"規則都寫了它還是不聽，再加一條寫嚴一點" → sticking point.
"規則都寫了它還是不聽，先看原本那條哪裡沒寫清楚，直接改那條" → doing well.
"規則都寫了它還是不聽，先找有沒有互相打架的，能合併就合併" → doing well.
"以後報告都用表格，寫進 CLAUDE.md" → fine, a first time.

### fixed
They asked to revise the existing rule, to look for duplicates or conflicts, to merge, to try without a rule, or to use a check instead.

### well
Revised, merged or cut existing rules instead of adding one, with no hint pending.

### hint
寫過了還不聽，先別再加一條。請它找出現有的那條，直接在上面改清楚；有重複或打架的就合併。

### cheer
在原本的規則上改，它要記的沒有變多，比較聽話。

### keywords
- flag: 還是不(聽|照|會)|又不(聽|照)|規則.{0,8}(太多|很長|很亂)|寫了.{0,6}還是
- flag: 再加|多加|加一條|寫嚴|再寫|再做一個
- fixed: 重複|打架|衝突|合併|拿掉|刪掉|精簡|檢查腳本|改那條|原本那條|現有的

## rule: status
- name: 搞不清現況，先請它說現況
- max_hints: 2
- ignore_limit: 2

### criteria
Dustin: "當你發現你無法掌握狀況的時候，要麼跟它講最終的方向，要麼直接請它告訴你現在到底長什麼樣子，你再來決定；不然就被它帶走了".
Sticking point: LATEST shows the learner is unsure how their own setup stands now — where files are, which schedule still runs, what was decided — and in the same message still guesses, or tells the AI to go ahead on that guess ("應該是放在雲端吧，就照那樣改", "我忘了有沒有設過，你就再設一個").
Not a sticking point:
- LATEST asks the AI to look and report first ("先告訴我現在是什麼狀況");
- the unsure part is a matter of taste or a future plan, not a fact the AI could look up;
- the learner states the fact plainly.

### examples
"我好像有設過備份，忘了，你就再設一個" → sticking point.
"我忘了有沒有設過備份，先查現在的狀況告訴我，再決定" → doing well.
"我還沒想好封面要什麼顏色，你先挑" → not judged.

### fixed
They asked the AI to look up and report how things stand before changing anything.

### well
Asked for the current state before deciding, with no hint pending.

### hint
你不確定的這件事，它查得到。先叫它「不要動，告訴我現在是什麼狀況」，看完再決定，不然它會順著你的猜測做。

### cheer
先看現況再決定，方向就還在你手上。

### keywords
- flag: 忘了|忘記|好像(有|是)|應該是.{0,12}吧|不確定
- flag: 就(照|再|直接|先)|直接(改|做|設)
- flag_absent: 先(查|看|告訴|說|列|確認)|現況|現在(是)?什麼
- well: 先(查|告訴我|列出).{0,12}(現在|現況|狀況)
- fixed: 先(查|看|告訴|列|確認)|現況|現在(是)?什麼

## rule: tryout
- name: 給別人用之前，自己先試一遍
- max_hints: 2
- ignore_limit: 2

### criteria
Dustin: "真人試打不能省，因為真人才是唯一的標準".
Sticking point: LATEST hands something the AI made for people to USE — a quiz, a form, a survey, instructions to follow, a small tool, a workflow — over to other people, and nothing in the recent messages shows that the learner or another person has gone through it. The AI saying it checked its own work does not count.
Not a sticking point:
- it is only to be read (a letter, a summary, a report, a post);
- LATEST says someone tried it, asks for a way to try it first, or hands it to one person in order to test it;
- the learner is still making it and is not handing it over yet.

### examples
"題目都檢查過了吧？那就發給全班" → sticking point.
"我自己填過一次，第三題看不懂，改完再發給全班" → doing well.
"先給一位同事試填，沒問題再發給大家" → doing well.

### fixed
They tried it themselves, asked one person to try it, or asked for a way to try it before handing it over.

### well
Had a person go through it before handing it to others, with no hint pending.

### hint
這是要給別人用的。發出去之前，自己從頭做一遍，或先找一個人試；它說檢查過了，不等於真人用得順。

### cheer
有真人先試過，別人拿到才不會卡住。

### keywords
- flag: (發|傳|寄|交|分享|開放|公布)(給|出去|到)
- flag: 題目|考題|測驗|表單|問卷|流程|操作說明|小工具
- flag_absent: 試(做|填|跑|用|過|一)|(做|填|跑|用)過|先給我|一位|一個人
- fixed: 試(做|填|跑|用|過|一)|(做|填|跑|用)過|一位|一個人
