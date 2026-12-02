# claude-sidebar-coach 側欄教練

[English](README.md)

給正在學 [Claude Code](https://claude.com/claude-code) 的人用的側欄教練。你操作時，輸入框上方會出現一行提示，提醒老師最常糾正新手的三個習慣；你改正了就說一句鼓勵；同一條提示三次之後就安靜下來，用來看你提示撤掉後還做不做得到。

它不擋你的輸入、不改寫你打的字，也不碰你的檔案。

![桌面版輸入框上方的提示](docs/hint.png)

![補上用途之後的鼓勵](docs/cheer.png)

## 三個習慣

| 習慣 | 什麼時候提示 | 提示文字 |
| --- | --- | --- |
| 交代脈絡 | 開新工作只丟一句指令：沒講用途、給誰看、背景、依據，也沒請 AI 先問你 | 這句話 AI 可能不知道你要拿它做什麼。補一句用途或給誰看，或請它先問你幾個問題再動手。 |
| 先看再放行 | AI 剛寫了檔或跑了會改東西的指令，你幾秒內就回「好」或丟下一件事；另外，AI 說驗證過卻沒有檢查紀錄、說找不到卻沒有搜尋紀錄 | AI 剛剛做了事，你還沒往上看它寫了什麼就放行了。先看一下它改了哪裡，再決定下一步。 |
| 糾正要落檔 | 你糾正了 AI 一個以後還會用到的偏好，它這一輪結束時沒有寫進任何一層 harness（CLAUDE.md、AGENTS.md、`.claude/` 底下的任何東西、記憶、規格、SOP、checklist） | 你剛剛糾正了 AI。要不要請它把這條寫進對的地方（規則、記憶或 skill，讓它自己判斷放哪）？不寫的話，下次開新對話它會再犯。（後面會附上這條比較適合放哪一層） |

提示之後你馬上改正，那一行會變成一句鼓勵。每個習慣每個 session 最多提示 3 次、鼓勵 2 次，之後只記錄不顯示；`/coach` 就是靠這個分出「提示後改正」和「沒提示也做到」。

## 怎麼判斷

每則訊息都交給 Haiku 判斷，做法參考 Claude Code 的 auto mode 分類器：

- 固定的判斷指引（三個習慣的正反例、哪種規則該放哪一層 harness）放進快取，不必每次重送。
- 模型只看一小段：你最近 5 則訊息，加上 AI 上一輪的工具呼叫。它看不到 AI 說的話，所以 AI 沒辦法用說詞矇過教練。
- 第一段只回一個字母（有沒有要看的）；第一段說有，或 AI 剛改過東西、有待改正的提示時，才跑第二段，回一份 JSON。
- 呼叫失敗或逾時就改用關鍵字判斷。「證據宣稱」那條用正則比對 AI 的回答和工具紀錄，不呼叫模型。
- 判斷在背景跑，你的訊息照常直接交給 AI。

## 費用與速度

Haiku 走的是你自己 Claude Code 的登入，所以扣的是你的訂閱額度（用 API key 的話就照 API 計費），`/cost` 看得到。沒有另外的金鑰。

實測 25 次（2026 年 12 月）：

| | 輸入（新算／快取） | 輸出 | 耗時 |
| --- | --- | --- | --- |
| 第一段 | 約 100／1,300 token | 幾個 token | 0.8–1.7 秒 |
| 第二段（low effort） | 約 280／3,400 token | 約 155 token | 2.0–2.7 秒 |

用 API 牌價換算，每則訊息約 US$0.0002，主對話用 Sonnet 或 Opus 時，教練占不到 1%。提示通常在 AI 還在回答時就出現。

## 隱私

紀錄只存規則代號、結果（提示、改正、沒改、撤提示後沒做到、沒提示也做到）和時間，不存你打的字。`/coach` 印出摘要，可以直接貼給老師；`/coach reset` 清空。

## 安裝

```
/plugin install sidebar-coach --marketplace danyuchn/claude-sidebar-coach
```

終端機和桌面版都能用。不想安裝也可以先 clone 這個 repo，用 `claude --plugin-dir plugins/sidebar-coach` 開一個 session 試。

## 開發

```
claude plugin validate plugins/sidebar-coach
claude plugin test plugins/sidebar-coach
```

mod 載入過一次後，可以用 `tsc -p plugins/sidebar-coach` 檢查型別（引擎會把型別放在 `.claude-plugin/types/`）。

## 類似的專案

也有人做了類似的教練，各有可看之處：[Prompt Sensei](https://github.com/chengzhongwei/Prompt-sensei)（依階段幫每則提示詞打分）、[Balbachan420/prompt-coach](https://github.com/Balbachan420/prompt-coach)（你糾正 AI 時給一則短課；提示不再有預測力就自動退役）、[OlivierAlter/prompt-coach](https://github.com/OlivierAlter/prompt-coach)（連續三則做到就「畢業」）、[claude-mods](https://github.com/mishgoldenberg/claude-mods)（用 Haiku 檢查模糊的提示詞）、[coachline](https://github.com/teransarathchandra/coachline)。這個的不同在於：看的是 AI 做完事之後你怎麼接（沒看就放行、糾正沒寫下來），並且用逐步撤提示來量你到底學會了沒有。

## 授權

MIT
