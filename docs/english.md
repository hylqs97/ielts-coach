# IELTS Coach for Codex

Clone [the repository](https://github.com/hylqs97/ielts-coach), open the folder in Codex and start a new chat. The project includes five skills for listening, reading, writing, speaking and study planning. The instructions are in Chinese. Ask for English feedback if preferred.

> Use $ielts-speaking. Give me a Part 2 cue card. Wait for my response, then ask one follow-up question at a time. Give feedback in English after the interview.

For a reproducible planning example, run the following from the project root with Python 3.10 or later.

```bash
python .agents/skills/ielts-strategy/scripts/plan.py examples/history.json --today 2026-01-20
python tests/test_plan.py
```

The planner reads Chinese field values and outputs a suggested seven-day sequence in Chinese. The [local MCP server](notebook.md) saves authorized entries as drafts in your Payload blog’s Posts collection. Keep credentials and real learner data out of Git. Scores are unofficial estimates. Pronunciation requires usable audio. This project is independent of the IELTS test providers.

For machines already using the `~/.codex/skills` and `~/.codex/agents` layout, run `python scripts/sync.py --check` to inspect differences and `python scripts/sync.py --apply` to install. Local edits block updates unless explicitly overridden. See the [upgrade instructions](../README.md#安装和升级本机副本) and [design review](review.md).
