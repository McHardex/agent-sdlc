# UC1 life stress ledger

Started: 2026-11-01  
Daily cap during stress: **$40** (restore to $5 after)  
Operator: GUI Start/Pause/Stop + Telegram  
Workspace: personal (`ciMode: github`, notifier: telegram)

## Scorecard (S1–S31)

| ID | Scenario | Status | Notes |
|----|----------|--------|-------|
| S1 | Ready → PR | | |
| S2 | Burst queue + drain | | |
| S3 | Duplicate while needs_you | | |
| S4 | `?` in URL ≠ ask | | |
| S5 | Classify needs_you | | |
| S6 | Grill | | |
| S7 | Resume | | |
| S8 | Clarifying question | | |
| S9 | Dismiss/skip | | |
| S10 | Plan mode | | |
| S11 | Agent mode | | |
| S12 | Model bands | | |
| S13 | Mid-run steer | | |
| S14 | Review follow-up | | |
| S15 | Review LGTM | | |
| S16 | Review needs_you | | |
| S17 | Draft → pause | | |
| S18 | Merge → close | | |
| S19 | Budget pause | | |
| S20 | Attention why | | |
| S21 | Morning briefing | | |
| S22 | GUI pause/stop | | |
| S23 | External URL in ticket body | | |
| S24 | CI pending | | |
| S25 | Forced merge conflict | | |
| S26 | CI red → followUp → green | | |
| S27 | Coder ASK_HUMAN | | |
| S28 | Webhook kill → poll | | |
| S29 | Overnight soak | | |
| S30 | Double-reply | | |
| S31 | Long steer | | |

**Pass bar: 31/31.**

## Cost ledger

| Wave | Ticket | Jev path | Model | Mode | Outcome | Attention | API $ | Cursor dash $ | Notes |
|------|--------|----------|-------|------|---------|-----------|-------|---------------|-------|
| | | | | | | | | | |

### Totals
- API-reported spend (stress window):
- Cursor dashboard (same window):
- Usage API gate: pending (retries improved; watch first Wave Docs PR)

## Wave log

- S27 ASK_HUMAN probe — checkout CTA default label **Buy now** (human answer GH-37)

### Preflight
- [x] `.github/workflows/ci.yml` added
- [x] `DAILY_CAP_USD` → 40
- [x] Usage fetch: longer backoff retries
- [ ] Control plane restarted on latest code
- [ ] GUI confirms **running**
- [ ] Inngest up

### Wave Docs
(issues + results below)
