# claude-sidebar-coach

[繁體中文](README.zh-TW.md)

A side coach for people learning to work with [Claude Code](https://claude.com/claude-code). While you work, one line above the prompt reminds you of the habits you learned in class and tend to forget, says a word when you fix one, and goes quiet after a few hints so you can see whether the habit stuck. Your teacher can ask you for a report that shows at a glance which habits took hold after class and which are still stuck.

It never blocks or rewrites what you type, and it never touches your files (the one exception: when you ask for a report, it writes that report into your working folder). The default hints are in Traditional Chinese.

![A hint above the prompt in the desktop app](docs/hint.png)

![The cheer after the learner added a purpose](docs/cheer.png)

## The eight default habits

It comes with a default coaching pack for beginners with no programming background:

| Habit | The coach speaks when |
| --- | --- |
| Give context | You start new work with a bare instruction: no purpose, reader, background or source, and no invitation for the AI to ask first |
| Check before approving | The AI just changed something and within seconds you answer "OK" or move on; or the AI says it verified something with no check, or found nothing with no search. After two hints in a row are passed over it goes quiet until you do it once yourself |
| Write corrections back | You corrected the AI on a preference that will matter again, and by the end of its turn nothing was written to a rules, memory or settings file (the hint names where it fits) |
| Try a small sample first | Your first request changes everything at once (a whole folder, hundreds of rows) with no trial on one or two |
| Save feedback for one round | The AI has edited the same file three turns running and you are still sending one small fix at a time |
| Start over when going in circles | You have pushed back on the same thing three turns running while the AI keeps editing the same file; it suggests a fresh conversation |
| Back up before what cannot be undone | The AI deleted, pushed or sent something and you had not asked it to list or back up first (one hint only) |
| Ask for plain words | You say you do not understand the AI's answer: a one-time tip that you can ask it to explain again in plain words |

When you fix a habit right after a hint, the line turns into a short cheer. Each rule has a cap on hints per session; after that the coach only records, which is how `/coach` tells "fixed after a hint" from "did it with no hint".

## Coaching packs: where the rules come from

Everything the coach says (what counts as a sticking point, the hint, the cheer) is written in a coaching pack: a plain text file in markdown with no code in it. Swap the pack and the coach follows a different set of rules; the program does not change.

Packs come in three layers; where two layers have a rule with the same id, the upper one wins:

1. **The default pack**, built in: the eight habits above.
2. **Packs you install**: a pack your teacher or course gives you, added with `/coach install <file>`. It applies in every folder.
3. **A `coach.md` in your folder**: in your working folder or any folder above it, up to your home folder. It applies only when you work under that folder, which suits a teacher writing one for a one-on-one student. Only the nearest one is used.

An upper layer can replace a lower rule (write one with the same id; the whole rule is replaced) or switch lower rules off. A broken pack never stops the coach: the broken rule is skipped, the same rule from the layer below stays, and `/coach list` says why.

## /coach commands

| Type | What it does |
| --- | --- |
| `/coach` | Your summary: how each habit is going, against last week, and your overall working habits |
| `/coach list` | Which pack layers are in use, which rules apply, and what did not load and why |
| `/coach report` | Writes a report for your teacher (`coach-report-<date>.md`) into your working folder, last 28 days; `/coach report 7` covers 7 days |
| `/coach topics on` | Adds a "sticking points" table to the report: when you got stuck, and one general phrase about the work (such as "writing meeting notes"). Off by default; `/coach topics off` turns it off and deletes the phrases already kept |
| `/coach pack advanced` | Turns on the built-in advanced pack, on top of the default one; `/coach pack default` goes back to the default alone, `/coach pack` shows which is in use |
| `/coach install <file>` | Installs a pack from your teacher or course |
| `/coach uninstall <pack>` | Removes an installed pack |
| `/coach reset` | Clears the record (installed packs and settings stay) |
| `/coach <a sentence>` | Adjust the hints in your own words, such as "turn off check-before-approving for a week", "only remind me about context this week", "pause everything until tomorrow", "turn everything back on". It takes effect at once and tells you what changed, until when, and how to undo it. It can only switch hints on and off, never change what a rule says |

A switched-off hint is only hidden: the coach still judges and records, and your teacher's report shows which ones you switched off.

## The teacher's report

The report is ordered by what a teacher wants to know:

1. Is the student using it after class? (days used, turns, last use)
2. Which habits took hold and which are stuck? (each rule's do-rate, fixes after a hint, hints passed over, against the week before)
3. Where is the overall way of working heading? (rework, whether the AI checked its changes, how much the AI does per message, corrections, errors and interruptions)
4. Can the numbers be trusted? (model judgements against keyword fallbacks, packs that failed to load)

Before a one-on-one, a student can turn on `/coach topics on` so the report also shows which kind of work they got stuck on. The phrase is the model's summary, never the student's own words, and the student can read and delete rows before handing the report over.

The report ends with a JSON block in a fixed shape: the same keys whatever pack is in use, with rules never met listed as zeros, so a teacher can hand a whole class's reports to their own AI to roll up. That block never carries topics.

## Write your own pack

Start from [`plugins/sidebar-coach/packs/template.md`](plugins/sidebar-coach/packs/template.md): copy it, rename it `coach.md`, and follow the notes inside. It shows the three things a pack does: switch off a default rule, replace one, and add one. The full default pack, [`packs/default.md`](plugins/sidebar-coach/packs/default.md), is a worked example.

If you already work with AI every day and the default hints feel too basic, type `/coach pack advanced` to turn on the built-in advanced pack ([`packs/advanced.md`](plugins/sidebar-coach/packs/advanced.md)). It goes on top of the default pack, whose hints all stay, and watches nine more things (two of them replace the default context and check rules): stating the end state and what counts as done, looking at a few finished versions when you cannot name your standard, stopping only for what cannot be taken back, carving one-way steps out of a blanket go-ahead, accepting a run before scheduling it, reading what the AI wrote into your instruction files, revising the rule already there before adding another, asking how things stand before deciding, and trying a thing yourself before others use it.

Each rule is mostly four parts:

- `### criteria`: what counts as a sticking point and what does not, for the judging model. Concrete example sentences work best.
- `### hint`: the one line the learner sees.
- `### cheer`: the word after they fix it.
- `### well`: what doing it unprompted looks like.

Optional fields:

| Field | Meaning |
| --- | --- |
| `kind: tip` | A one-time tip: shown once, never tracked |
| `requires: ai_changed` | Only judge this rule when the AI just changed something (the other conditions are listed at the top of `hooks/signals.ts`, such as `same_file_turns>=3`) |
| `max_hints: 2` | Most hints per session (3 by default) |
| `ignore_limit: 2` | Go quiet after this many hints in a row are passed over; doing it once brings the hints back |
| `disable: [rule id]` | At the top of the file: switch off rules from lower layers |

## How it judges

Every message you send is judged by Haiku, in the shape of Claude Code's auto mode classifier:

- The guide is built from the packs in effect and sent as a cached system prompt; it is rebuilt only when a pack or `coach.md` changes.
- The model sees a short window: your last five messages and the AI's tool calls from the last turn. It never sees what the AI said, so the AI cannot argue its way past the coach.
- Stage 1 answers one letter (anything to look at?). Stage 2 runs only when stage 1 says yes, or when the AI just changed something or a hint is pending, and returns JSON.
- If a call fails or times out, the keywords written in the pack take over. Checks such as "the AI says it verified with no check" are measured by the program, with no model call.
- Judging runs in the background: your message goes to the AI at once.

## Cost and speed

The Haiku calls go through your own Claude Code login, so they come out of your subscription usage (or your API billing, if you use a key); they show in `/cost`. There is no separate key.

Measured with v1 (three rules) over 25 calls (December 2026):

| | Input (new / cached) | Output | Time |
| --- | --- | --- | --- |
| Stage 1 | about 100 / 1,300 tokens | a few tokens | 0.8–1.7 s |
| Stage 2 (low effort) | about 280 / 3,400 tokens | about 155 tokens | 2.0–2.7 s |

At API list prices that is about US$0.0002 per message. The v2 default pack has eight rules, so its guide is about 1.6 times as long, mostly served from the cache. The "data quality" section of `/coach report` shows your actual usage.

## Privacy

- The record holds rule ids, outcomes (hint, fixed, not fixed, missed while hints were off, did it unprompted), counts and times. Never your text, the AI's answers, file paths or commands.
- The one exception is yours to turn on: after `/coach topics on`, each sticking point also keeps one phrase written by the model. It is told to leave out names, companies, files and numbers, and a phrase that looks like a path, an address, a file name or a long number such as a phone is dropped whole; the model can still slip, so read the report before you hand it over.
- The report is written only to your own computer; you decide whether to give it to your teacher.
- A `coach.md` your teacher writes for you is read only on your computer and uploaded nowhere. Its rule descriptions do travel with each judgement to Haiku, the same way your conversation does.
- `/coach reset` clears the record.

## Install

```
/plugin install sidebar-coach --marketplace danyuchn/claude-sidebar-coach
```

Works in the terminal and the desktop app, on Mac and Windows (checks, searches and deletes the AI runs through PowerShell are read too). To try it without installing, clone this repository and start `claude --plugin-dir plugins/sidebar-coach`.

Upgrading from v1: the old record moves into the new format on its own, and the old copy is kept.

## Develop

```
node scripts/embed.mjs
claude plugin validate plugins/sidebar-coach
claude plugin test plugins/sidebar-coach
```

After editing `default.md`, `template.md` or `advanced.md` in `packs/`, or anything in `hooks/`, run `node scripts/embed.mjs`: it embeds the two built-in packs in `packs/default.ts` and `packs/advanced.ts` (what the coach reads when it runs) and refreshes the copies the tests read; `--check` only reports whether they are stale. One test is a guard: it fails if any rule name, hint or cheer from the default pack appears in the program's code, so rule text lives only in packs.

`tsc -p plugins/sidebar-coach` type-checks once the mod has loaded (the engine lays its types in `.claude-plugin/types/`).

## Related work

Other coaches people built for the same problem, each worth a look: [Prompt Sensei](https://github.com/chengzhongwei/Prompt-sensei) (scores each prompt by phase), [Balbachan420/prompt-coach](https://github.com/Balbachan420/prompt-coach) (a lesson when you correct the AI; hints retire when they stop predicting), [OlivierAlter/prompt-coach](https://github.com/OlivierAlter/prompt-coach) (habits graduate after three good prompts), [claude-mods](https://github.com/mishgoldenberg/claude-mods) (a Haiku check on vague prompts), [coachline](https://github.com/teransarathchandra/coachline). This one differs in watching what happens after the AI works (approving without looking, corrections never written down), in fading its hints to measure what stuck, and in keeping its rules in swappable packs.

## License

MIT
