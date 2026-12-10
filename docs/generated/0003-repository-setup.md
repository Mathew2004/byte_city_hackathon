# 0003 Repository setup

Date: 2026-12-10

## Goal

Connect the project to the team's GitHub repository and push it, using Conventional Commits only.

## What changed

- Git initialized; remote `origin` = https://github.com/Mathew2004/byte_city_hackathon.git.
- Local history is built on top of the existing remote commit `9a8784d` ("problem set"), which
  added `problem_set/` (byte-identical to the local copies) and `Byte-City-Rulebook.pdf`.
- `.gitignore`: local Claude Code state (`.claude/settings.local.json`, `.claude/.cc-writes/`).
- `CLAUDE.md` and `AGENTS.md`: remote and the Conventional Commits convention.

## Decisions and trade-offs

- Commits are split by concern (tooling, app, migrations, tests, Docker, CI, docs).
- The `.DS_Store` committed upstream is left untouched; it is gitignored from now on.

## Migrations

None.

## Tests

`npm test` passed before pushing.

## Follow-ups / known limits

- `Byte-City-Rulebook.pdf` (added upstream, outside `problem_set/`) has not been read or folded
  into `PROBLEM.md`. It may be the "Participant Guidelines" the problem statement mentions.
