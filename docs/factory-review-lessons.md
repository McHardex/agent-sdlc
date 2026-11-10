# Factory review lessons

Auto-appended durable nits from human / bot PR review.
Coder briefs and review judges may cite this file.

## 2026-11-06 <!-- fp:f7a5d7917a15 -->

- When sending notification bodies built as HTML (e.g. buildFactoryStatusBody), always set bodyIsHtml on the notify call.
  - source: GH-88 · https://github.com/McHardex/agent-sdlc/pull/102

## 2026-11-10 <!-- fp:31f00725a754 -->

- When compaction moves the open PR URL from event detail onto a dedicated field, update all PR URL lookups to match both shapes.
  - source: McHardex/agent-sdlc#112 · https://github.com/McHardex/agent-sdlc/pull/114

## 2026-11-10 <!-- fp:886826f69b54 -->

- When matching jobs by PR URL for review or follow-up routing, exclude terminal and non-watchable statuses such as archived, abandoned, and ignored_duplicate, not only pr_paused and pr_closed.
  - source: McHardex/agent-sdlc#112 · https://github.com/McHardex/agent-sdlc/pull/114
