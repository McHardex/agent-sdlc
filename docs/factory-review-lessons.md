# Factory review lessons

Auto-appended durable nits from human / bot PR review.
Coder briefs and review judges may cite this file.

## 2026-11-06 <!-- fp:f7a5d7917a15 -->

- When sending notification bodies built as HTML (e.g. buildFactoryStatusBody), always set bodyIsHtml on the notify call.
  - source: GH-88 · https://github.com/McHardex/agent-sdlc/pull/102
