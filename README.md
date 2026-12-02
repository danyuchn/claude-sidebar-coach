# claude-sidebar-coach

[繁體中文](README.zh-TW.md)

A side coach for people learning to work with [Claude Code](https://claude.com/claude-code). While you work, one line above the prompt points out the three habits a teacher corrects most often in beginners, says a word when you fix one, and goes quiet after three hints so you can see whether the habit stuck.

It never blocks or rewrites what you type, and it never touches your files. The hints are in Traditional Chinese.

![A hint above the prompt in the desktop app](docs/hint.png)

![The cheer after the learner added a purpose](docs/cheer.png)

## The three habits

| Habit | The coach speaks when | Hint (translated) |
| --- | --- | --- |
| Give context | You start new work with a bare instruction: no purpose, reader, background or source, and no invitation for the AI to ask first | The AI may not know what this is for. Add who it is for or why, or ask it to ask you a few questions first. |
| Check before approving | The AI just wrote a file or ran a command that changes something, and within seconds you answer "OK" or move on. Also: the AI says it verified something with no check in its tool calls, or says it found nothing with no search | The AI just did something and you approved it without looking. See what it changed first. |
| Write corrections back | You corrected the AI on a preference that will matter again, and by the end of its turn nothing was written to the harness (CLAUDE.md, AGENTS.md, anything under `.claude/`, memory, a spec, SOP or checklist) | You just corrected the AI. Ask it to write this down in the right place (a rule, memory or skill), or a new conversation will repeat the mistake. The hint names the layer the correction fits. |

When you fix a habit right after a hint, the line turns into a short cheer. Each habit gets at most three hints and two cheers per session; after that the coach only records, which is how `/coach` tells "fixed after a hint" from "did it with no hint".

## How it judges

Every message you send is judged by Haiku, in the shape of Claude Code's auto mode classifier:

- A fixed guide (the three habits with examples, and which harness layer suits which kind of rule) is sent as a cached system prompt.
- The model sees a short window: your last five messages and the AI's tool calls from the last turn. It never sees what the AI said, so the AI cannot argue its way past the coach.
- Stage 1 answers one letter (anything to look at?). Stage 2 runs only when stage 1 says yes, or when the AI just changed something or a hint is pending, and returns JSON.
- If a call fails or times out, a keyword fallback takes over. The evidence-claim check (verified with no check, nothing found with no search) is a regular expression over the AI's answer and tool calls, with no model call.
- Judging runs in the background: your message goes to the AI at once.

## Cost and speed

The Haiku calls go through your own Claude Code login, so they come out of your subscription usage (or your API billing, if you use a key); they show in `/cost`. There is no separate key.

Measured over 25 calls (December 2026):

| | Input (new / cached) | Output | Time |
| --- | --- | --- | --- |
| Stage 1 | about 100 / 1,300 tokens | a few tokens | 0.8–1.7 s |
| Stage 2 (low effort) | about 280 / 3,400 tokens | about 155 tokens | 2.0–2.7 s |

At API list prices that is about US$0.0002 per message, under 1% of what the main conversation costs when it runs on Sonnet or Opus. The hint usually appears while the AI is still answering.

## Privacy

The record holds rule ids, outcomes (hint, fixed, not fixed, silent, did it unprompted) and times. Never your text. `/coach` prints a summary to paste to your teacher; `/coach reset` clears it.

## Install

```
/plugin install sidebar-coach --marketplace danyuchn/claude-sidebar-coach
```

Works in the terminal and the desktop app. To try it without installing, clone this repository and start `claude --plugin-dir plugins/sidebar-coach`.

## Develop

```
claude plugin validate plugins/sidebar-coach
claude plugin test plugins/sidebar-coach
```

`tsc -p plugins/sidebar-coach` type-checks once the mod has loaded (the engine lays its types in `.claude-plugin/types/`).

## Related work

Other coaches people built for the same problem, each worth a look: [Prompt Sensei](https://github.com/chengzhongwei/Prompt-sensei) (scores each prompt by phase), [Balbachan420/prompt-coach](https://github.com/Balbachan420/prompt-coach) (a lesson when you correct the AI; hints retire when they stop predicting), [OlivierAlter/prompt-coach](https://github.com/OlivierAlter/prompt-coach) (habits graduate after three good prompts), [claude-mods](https://github.com/mishgoldenberg/claude-mods) (a Haiku check on vague prompts), [coachline](https://github.com/teransarathchandra/coachline). This one differs in watching what happens after the AI works (approving without looking, corrections never written down) and in fading its hints to measure what stuck.

## License

MIT
