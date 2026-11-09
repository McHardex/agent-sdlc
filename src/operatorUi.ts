/** Operator dashboard HTML shell (client-side JS). */
export const OPERATOR_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>agent-sdlc · Software factory manager</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet" />
<style>
  :root {
    --ink: #16181d;
    --ink-soft: #2a2f3a;
    --muted: #667084;
    --line: #e3e6ec;
    --line-strong: #cfd5e0;
    --paper: #eceef2;
    --panel: #ffffff;
    --panel-2: #f7f8fa;
    --accent: #0f766e;
    --accent-hover: #0b5f59;
    --accent-soft: #e7f5f3;
    --accent-line: #b7ddd8;
    --go: #047857;
    --go-soft: #e8f7f0;
    --go-line: #9fd4b8;
    --pause: #a16207;
    --pause-soft: #fbf3dd;
    --pause-line: #e8d48a;
    --stop: #b91c1c;
    --stop-soft: #fdecec;
    --warn: #9a3412;
    --warn-soft: #fff1e8;
    --radius: 10px;
    --radius-sm: 7px;
    --shadow: 0 1px 0 rgba(22, 24, 29, 0.04), 0 12px 28px -22px rgba(22, 24, 29, 0.45);
    --font: "Outfit", system-ui, sans-serif;
    --mono: "IBM Plex Mono", ui-monospace, monospace;
    --ease: cubic-bezier(0.22, 1, 0.36, 1);
  }
  * { box-sizing: border-box; }
  html { color-scheme: light; }
  body {
    margin: 0;
    min-height: 100vh;
    font-family: var(--font);
    color: var(--ink);
    background:
      radial-gradient(ellipse 55% 40% at 8% -5%, #d9e8e5 0%, transparent 58%),
      radial-gradient(ellipse 45% 30% at 100% 0%, #e4e7ee 0%, transparent 52%),
      linear-gradient(180deg, #f4f5f7 0%, var(--paper) 40%, #e8eaef 100%);
    text-align: left;
  }
  main {
    max-width: 880px;
    margin: 0 auto;
    padding: 2.25rem 1.35rem 4.5rem;
    animation: rise 0.45s var(--ease) both;
  }
  @keyframes rise {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: none; }
  }
  @keyframes pulse-dot {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.55; transform: scale(0.85); }
  }
  @media (prefers-reduced-motion: reduce) {
    main { animation: none; }
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      transition-duration: 0.01ms !important;
    }
  }

  .brand-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 0.55rem;
  }
  .brand {
    font-family: var(--mono);
    font-size: clamp(1.55rem, 3.5vw, 1.9rem);
    font-weight: 600;
    letter-spacing: -0.04em;
    line-height: 1.1;
    margin: 0;
    color: var(--ink);
  }
  .product-role {
    margin: 0.35rem 0 0;
    font-size: 0.95rem;
    font-weight: 600;
    letter-spacing: -0.015em;
    color: var(--accent);
  }
  .lede {
    font-size: 1.02rem;
    font-weight: 400;
    line-height: 1.5;
    color: var(--muted);
    margin: 0.55rem 0 1.75rem;
    max-width: 38rem;
  }

  .control {
    display: grid;
    gap: 0.85rem;
    padding: 1.05rem 1.15rem;
    margin-bottom: 1.45rem;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .control-top {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 1rem;
    align-items: center;
  }
  .profile-name {
    font-size: 1.05rem;
    font-weight: 600;
    color: var(--ink-soft);
    flex: 1;
    min-width: 7rem;
  }
  .state {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-family: var(--mono);
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    padding: 0.38rem 0.65rem;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: var(--panel-2);
    color: var(--muted);
    text-transform: lowercase;
  }
  .state::before {
    content: "";
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 50%;
    background: currentColor;
  }
  .state.running {
    color: var(--go);
    border-color: var(--go-line);
    background: var(--go-soft);
  }
  .state.running::before { animation: pulse-dot 1.6s ease-in-out infinite; }
  .state.paused {
    color: var(--pause);
    border-color: var(--pause-line);
    background: var(--pause-soft);
  }
  .state.stopped { color: var(--muted); }

  .actions { display: flex; flex-wrap: wrap; gap: 0.45rem; }

  button, select, input {
    font: inherit;
    border: 1px solid var(--line-strong);
    background: var(--panel);
    color: var(--ink);
    padding: 0.58rem 0.95rem;
    border-radius: var(--radius-sm);
    transition: border-color 0.15s var(--ease), background 0.15s var(--ease),
      color 0.15s var(--ease), box-shadow 0.15s var(--ease), transform 0.12s var(--ease);
  }
  /* Native select carets sit high under custom padding — replace with a centered chevron. */
  select {
    -webkit-appearance: none;
    appearance: none;
    padding-right: 2.25rem;
    background-color: var(--panel);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M2.5 4.25L6 7.75L9.5 4.25' stroke='%23667084' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 0.75rem center;
    background-size: 0.75rem;
    cursor: pointer;
  }
  button {
    cursor: pointer;
    font-weight: 600;
    font-size: 0.9rem;
    line-height: 1.2;
    letter-spacing: -0.01em;
    background: var(--panel-2);
    border-color: var(--line);
  }
  button:hover:not(:disabled) {
    border-color: var(--ink-soft);
    background: var(--panel);
    transform: translateY(-1px);
  }
  button:active:not(:disabled) { transform: translateY(0); }
  button:focus-visible, select:focus-visible, input:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  button.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
    box-shadow: 0 1px 0 rgba(255,255,255,0.18) inset, 0 8px 18px -12px rgba(15, 118, 110, 0.85);
  }
  button.primary:hover:not(:disabled) {
    background: var(--accent-hover);
    border-color: var(--accent-hover);
  }
  button.go {
    background: var(--go);
    border-color: var(--go);
    color: #fff;
    box-shadow: 0 1px 0 rgba(255,255,255,0.16) inset, 0 8px 18px -12px rgba(4, 120, 87, 0.75);
  }
  button.go:hover:not(:disabled) { filter: brightness(1.05); border-color: var(--go); }
  button.pause {
    background: var(--pause-soft);
    border-color: var(--pause-line);
    color: #7a4e08;
  }
  button.stop {
    background: var(--panel);
    border-color: #f0b4b4;
    color: var(--stop);
  }
  button.stop:hover:not(:disabled) {
    background: var(--stop-soft);
    border-color: var(--stop);
  }
  button:disabled {
    opacity: 0.38;
    cursor: not-allowed;
    transform: none !important;
    box-shadow: none !important;
  }
  .hint {
    font-size: 0.86rem;
    color: var(--muted);
    margin: 0;
    line-height: 1.45;
  }
  .msg {
    font-size: 0.88rem;
    min-height: 1.2em;
    margin: 0;
  }
  .msg.err { color: var(--stop); }
  .msg.ok { color: var(--go); }

  section {
    margin-bottom: 1.35rem;
    padding-bottom: 1.35rem;
    border-bottom: 1px solid var(--line);
  }
  section:last-of-type { border-bottom: 0; padding-bottom: 0; }
  section h2 {
    font-size: 1.15rem;
    font-weight: 650;
    letter-spacing: -0.025em;
    margin: 0 0 0.3rem;
    color: var(--ink);
  }
  section .why, .group .why {
    font-size: 0.9rem;
    color: var(--muted);
    margin: 0 0 1rem;
    line-height: 1.45;
  }
  .subhead {
    font-size: 1rem;
    font-weight: 650;
    letter-spacing: -0.02em;
    margin: 1.5rem 0 0.35rem;
    color: var(--ink);
  }

  .status-panel {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.85rem 1rem;
  }
  .status-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0;
  }
  .status-list li {
    display: grid;
    grid-template-columns: 10.5rem minmax(0, 1fr);
    gap: 0.85rem;
    font-size: 0.92rem;
    align-items: baseline;
    padding: 0.55rem 0;
    border-bottom: 1px solid var(--line);
  }
  .status-list li:last-child { border-bottom: 0; padding-bottom: 0.15rem; }
  .status-list li:first-child { padding-top: 0.15rem; }
  .status-list .k {
    font-size: 0.84rem;
    color: var(--muted);
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }
  .status-list .v {
    word-break: break-word;
    font-weight: 500;
    font-family: var(--mono);
    font-size: 0.82rem;
    letter-spacing: -0.02em;
    color: var(--ink-soft);
    text-align: left;
  }
  .status-list .v.ok { color: var(--go); }
  .status-list .v.bad { color: var(--stop); }
  .status-list .v.warn { color: var(--warn); }
  .status-list .v.tickets-rich {
    font-family: var(--font);
    font-size: 0.88rem;
    font-weight: 450;
    letter-spacing: -0.01em;
    line-height: 1.45;
  }
  .plug-repo-count {
    font-weight: 750;
    font-variant-numeric: tabular-nums;
    color: var(--ink);
    letter-spacing: -0.03em;
  }
  .plug-label-chip {
    display: inline-flex;
    align-items: center;
    vertical-align: -0.15em;
    margin: 0 0.15rem;
    padding: 0.12rem 0.5rem;
    border: 1px solid var(--accent-line);
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--ink);
    font-family: var(--mono);
    font-size: 0.75rem;
    font-weight: 650;
    letter-spacing: -0.02em;
    line-height: 1.35;
  }

  .tip {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.05rem;
    height: 1.05rem;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    background: var(--panel-2);
    color: var(--muted);
    font-size: 0.68rem;
    font-weight: 700;
    cursor: help;
    flex-shrink: 0;
  }
  .tip:hover, .tip:focus-visible {
    color: var(--accent);
    border-color: var(--accent);
    outline: none;
  }
  .tip[data-tip]::after {
    content: attr(data-tip);
    position: absolute;
    left: 0;
    bottom: calc(100% + 0.45rem);
    width: max-content;
    max-width: 17rem;
    padding: 0.5rem 0.6rem;
    background: var(--ink);
    color: #fff;
    font-family: var(--font);
    font-size: 0.75rem;
    font-weight: 500;
    line-height: 1.35;
    border-radius: 8px;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.12s ease;
    z-index: 5;
  }
  .tip:hover::after, .tip:focus-visible::after { opacity: 1; }

  .jobs-board {
    margin: 1rem 0 0;
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
  }
  .repo-picker {
    display: grid;
    gap: 0.55rem;
  }
  .repo-selected {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    min-height: 0;
  }
  .repo-selected:empty { display: none; }
  .repo-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    max-width: 100%;
    padding: 0.28rem 0.35rem 0.28rem 0.55rem;
    border: 1px solid var(--accent-line);
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--ink);
    font-family: var(--mono);
    font-size: 0.75rem;
    font-weight: 500;
    letter-spacing: -0.02em;
  }
  .repo-chip span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .repo-chip button {
    flex-shrink: 0;
    width: 1.35rem;
    height: 1.35rem;
    padding: 0;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: var(--muted);
    font-size: 0.95rem;
    line-height: 1;
    font-weight: 600;
  }
  .repo-chip button:hover {
    background: var(--panel);
    color: var(--stop);
    transform: none;
  }
  .repo-next {
    color: var(--ink-soft) !important;
    font-weight: 550;
  }
  .repo-checklist {
    max-height: 15rem;
    overflow: auto;
    border: 1px solid var(--line);
    background: var(--panel-2);
    border-radius: var(--radius-sm);
    padding: 0.25rem;
    text-align: left;
  }
  .repo-checklist .repo-row,
  .repo-checklist label.repo-row {
    display: flex !important;
    flex-direction: row !important;
    align-items: center;
    justify-content: flex-start;
    gap: 0.65rem;
    padding: 0.45rem 0.6rem;
    margin: 0;
    font-size: 0.86rem;
    font-weight: 500;
    color: var(--ink-soft);
    cursor: pointer;
    border-radius: 6px;
    text-align: left;
    width: 100%;
  }
  .repo-checklist .repo-row:hover {
    background: var(--panel);
  }
  .repo-checklist .repo-row:has(input:checked) {
    background: var(--accent-soft);
    color: var(--ink);
  }
  .repo-checklist .repo-row.hidden { display: none !important; }
  .repo-checklist input[type="checkbox"] {
    width: 1rem;
    height: 1rem;
    margin: 0;
    flex-shrink: 0;
    accent-color: var(--accent);
  }
  .repo-checklist .repo-name {
    font-family: var(--mono);
    font-size: 0.8rem;
    letter-spacing: -0.02em;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .jobs-group { min-width: 0; }
  .jobs-group h4 {
    margin: 0 0 0.55rem;
    font-size: 0.78rem;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--muted);
  }
  .jobs-group h4 .n { font-weight: 500; opacity: 0.75; }
  .jobs {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr));
    gap: 0.7rem;
  }
  .jobs li {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    padding: 0.95rem 1rem;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    border-left: 3px solid var(--line-strong);
    font-size: 0.88rem;
    min-width: 0;
    transition: border-color 0.15s var(--ease), box-shadow 0.15s var(--ease);
  }
  .jobs li:hover {
    border-color: var(--line-strong);
    box-shadow: var(--shadow);
  }
  .jobs li.g-needs { border-left-color: var(--warn); }
  .jobs li.g-active { border-left-color: var(--accent); }
  .jobs li.g-review { border-left-color: var(--go); }
  .jobs li.g-paused { border-left-color: var(--pause); }
  .jobs li.g-done { border-left-color: #9aa3ad; }
  .jobs li.g-noise { border-left-color: #c9c2b8; opacity: 0.9; }
  .jobs li.g-archived {
    border-left-color: #9aa3ad;
    background:
      repeating-linear-gradient(
        -12deg,
        transparent,
        transparent 10px,
        rgba(22, 24, 29, 0.015) 10px,
        rgba(22, 24, 29, 0.015) 11px
      ),
      var(--panel);
  }
  .jobs .card-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.55rem;
  }
  .jobs .status-chip {
    font-family: var(--mono);
    font-size: 0.62rem;
    font-weight: 500;
    letter-spacing: 0.02em;
    color: var(--muted);
    padding: 0.2rem 0.45rem;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--panel-2);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .jobs li.g-needs .status-chip { color: var(--warn); border-color: #f0c7ae; background: var(--warn-soft); }
  .jobs li.g-active .status-chip { color: var(--accent); border-color: var(--accent-line); background: var(--accent-soft); }
  .jobs li.g-review .status-chip { color: var(--go); border-color: var(--go-line); background: var(--go-soft); }
  .jobs li.g-paused .status-chip { color: var(--pause); border-color: var(--pause-line); background: var(--pause-soft); }
  .jobs li.g-archived .status-chip { color: #6a7380; }

  .jobs-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.55rem 0.75rem;
    margin: 0.65rem 0 0;
  }
  .jobs-filters {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    flex: 1;
    min-width: 0;
  }
  .jobs-filters button {
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: -0.01em;
    padding: 0.34rem 0.62rem;
    border: 1px solid transparent;
    background: transparent;
    color: var(--muted);
    border-radius: 999px;
  }
  .jobs-filters button:hover:not(:disabled) {
    background: var(--panel);
    border-color: var(--line);
    transform: none;
  }
  .jobs-filters button[aria-pressed="true"] {
    background: var(--ink);
    border-color: var(--ink);
    color: #fff;
  }
  .jobs-filters button .n {
    font-weight: 500;
    opacity: 0.8;
    margin-left: 0.2rem;
  }
  .jobs-actions { display: flex; gap: 0.4rem; flex-shrink: 0; }
  .jobs-actions button.danger {
    font-size: 0.75rem;
    padding: 0.34rem 0.65rem;
    border: 1px solid #f0b4b4;
    color: var(--stop);
    background: var(--panel);
    border-radius: 999px;
  }
  .jobs .card-actions {
    margin-top: 0.45rem;
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: center;
  }
  .jobs .card-actions button.archive,
  .jobs .card-actions button.unarchive {
    font-size: 0.7rem;
    padding: 0.22rem 0.5rem;
    border: 1px solid var(--line);
    background: transparent;
    color: var(--muted);
    border-radius: 999px;
  }
  .jobs .card-actions button.archive:hover {
    border-color: #f0b4b4;
    color: var(--stop);
    transform: none;
  }
  .jobs .card-actions button.unarchive:hover {
    border-color: var(--accent);
    color: var(--ink);
    transform: none;
  }
  .jobs .body { min-width: 0; display: flex; flex-direction: column; gap: 0.4rem; }
  .jobs .ticket {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.55rem;
    align-items: baseline;
    min-width: 0;
  }
  .jobs .ticket .id,
  .jobs .ticket a.id {
    font-family: var(--mono);
    font-weight: 600;
    font-size: 0.92rem;
    letter-spacing: -0.02em;
    color: var(--ink);
    text-decoration: none;
  }
  .jobs .ticket a.id { color: var(--accent); }
  .jobs .ticket a.id:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .jobs .ticket .title {
    font-weight: 550;
    font-size: 0.86rem;
    color: var(--ink);
    opacity: 0.9;
    line-height: 1.3;
  }
  .jobs .blurb {
    margin: 0;
    color: var(--muted);
    font-size: 0.8rem;
    line-height: 1.4;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .jobs .link-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .jobs .link-row a {
    font-size: 0.7rem;
    font-weight: 650;
    letter-spacing: 0.01em;
    padding: 0.24rem 0.55rem;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--panel-2);
    color: var(--ink);
    text-decoration: none;
  }
  .jobs .link-row a:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .jobs .link-row a.agent {
    background: var(--accent-soft);
    border-color: var(--accent-line);
    color: var(--accent);
  }
  .jobs .link-row a.pr {
    background: var(--go-soft);
    border-color: var(--go-line);
    color: var(--go);
  }
  .jobs .detail {
    margin: 0;
    color: var(--muted);
    font-size: 0.78rem;
    line-height: 1.35;
    word-break: break-word;
  }
  .jobs .detail .stack {
    font-weight: 650;
    color: var(--ink);
  }
  .jobs li.stack-card { grid-column: 1 / -1; }
  .jobs .stack-meta {
    margin: 0.2rem 0 0;
    font-size: 0.75rem;
    color: var(--muted);
    font-family: var(--mono);
  }
  .stack-tree {
    list-style: none;
    margin: 0.5rem 0 0;
    padding: 0;
  }
  .stack-tree > li {
    position: relative;
    margin: 0;
    padding: 0.4rem 0.5rem 0.4rem calc(0.85rem + var(--depth, 0) * 0.95rem);
    background: transparent;
    border: none;
    border-left: none;
    display: block;
    font-size: 0.82rem;
    min-width: 0;
    border-radius: 0;
    box-shadow: none;
  }
  .stack-tree > li:hover { box-shadow: none; border-color: transparent; }
  .stack-tree > li::before {
    content: "";
    position: absolute;
    left: calc(0.2rem + var(--depth, 0) * 0.95rem);
    top: 0;
    width: 0.55rem;
    height: 50%;
    border-left: 1px solid var(--line);
    border-bottom: 1px solid var(--line);
  }
  .stack-tree > li::after {
    content: "";
    position: absolute;
    left: calc(0.2rem + var(--depth, 0) * 0.95rem);
    top: 50%;
    bottom: 0;
    border-left: 1px solid var(--line);
  }
  .stack-tree > li:first-child::before { border-left: none; width: 0; }
  .stack-tree > li:last-child::after { display: none; }
  .stack-tree .layer-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.55rem;
    align-items: baseline;
  }
  .stack-tree .layer-idx {
    font-family: var(--mono);
    font-size: 0.68rem;
    font-weight: 650;
    color: var(--muted);
  }
  .stack-tree .layer-title { font-weight: 550; color: var(--ink); }
  .stack-tree .layer-status {
    font-family: var(--mono);
    font-size: 0.68rem;
    color: var(--muted);
  }
  .stack-tree .layer-links {
    width: 100%;
    margin-top: 0.15rem;
    font-size: 0.75rem;
    color: var(--muted);
  }
  .stack-tree .layer-links a.agent {
    font-weight: 650;
    color: var(--ink);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .jobs a { color: var(--accent); }
  .jobs-empty {
    margin: 1rem 0 0;
    font-size: 0.9rem;
    color: var(--muted);
  }
  @media (max-width: 520px) {
    .jobs { grid-template-columns: 1fr; }
  }

  .row { display: flex; flex-wrap: wrap; gap: 0.55rem; align-items: center; }
  .grow { flex: 1; min-width: 140px; }

  .group {
    margin: 0 0 0.75rem;
    padding: 0.95rem 1.05rem;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .group h3 {
    font-size: 1rem;
    font-weight: 650;
    margin: 0 0 0.25rem;
    letter-spacing: -0.02em;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.85rem 1rem;
  }
  @media (max-width: 640px) {
    .grid { grid-template-columns: 1fr; }
    .status-list li { grid-template-columns: 1fr; gap: 0.2rem; }
    .brand-row { flex-direction: column; align-items: flex-start; }
  }

  label {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    font-size: 0.82rem;
    font-weight: 550;
    color: var(--muted);
    text-align: left;
  }
  label input, label select {
    font-size: 0.92rem;
    font-weight: 500;
    color: var(--ink);
    width: 100%;
  }
  input::placeholder { color: #9aa3b2; }
  .field-note {
    font-size: 0.78rem;
    font-weight: 450;
    line-height: 1.4;
    color: var(--muted);
  }
  .field-note.on { color: var(--go); }
  .field-note.off { color: var(--muted); }
  .field-label {
    display: block;
    font-size: 0.82rem;
    font-weight: 550;
    color: var(--muted);
    margin-bottom: 0.35rem;
  }
  .chip-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.55rem 0.65rem;
  }
  .label-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.32rem 0.75rem;
    background: var(--accent-soft);
    border: 1px solid var(--accent-line);
    border-radius: 999px;
    color: var(--ink);
    font-size: 0.84rem;
    font-weight: 600;
    font-family: var(--mono);
    letter-spacing: -0.02em;
    user-select: none;
    pointer-events: none;
  }
  .label-chip-fixed {
    font-size: 0.68rem;
    font-weight: 600;
    font-family: var(--font);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
    padding: 0.22rem 0.5rem;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--panel-2);
  }
  .chip-help {
    flex: 1 1 14rem;
    font-size: 0.8rem;
    font-weight: 450;
    color: var(--muted);
    line-height: 1.35;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0,0,0,0);
    border: 0;
  }
  .dep, #depGithubRepos {
    display: none;
    grid-column: 1 / -1;
    gap: 0.85rem;
  }
  .dep.is-open, #depGithubRepos.is-open {
    display: grid;
  }
  #depGithubRepos { margin-top: 0.15rem; }
  code {
    font-family: var(--mono);
    font-size: 0.84em;
    background: var(--panel-2);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 0.05rem 0.3rem;
  }
  .form-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.55rem;
    align-items: center;
    margin-top: 0.35rem;
  }
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin: 1.15rem 0 0.35rem;
  }
  .tab-help {
    margin: 0 0 1rem;
    max-width: 40rem;
    color: var(--muted);
    font-size: 0.9rem;
    line-height: 1.45;
  }
  .tab {
    border: 1px solid var(--line);
    background: transparent;
    color: var(--muted);
    border-radius: 999px;
    padding: 0.32rem 0.85rem;
    font: 600 0.9rem var(--font);
    cursor: pointer;
  }
  .tab.is-on { background: var(--ink); color: #fff; border-color: var(--ink); }
  .env-chip {
    font-family: var(--mono);
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    border-radius: 999px;
    padding: 0.16rem 0.48rem;
    border: 1px solid var(--accent-line);
    background: var(--accent-soft);
    color: var(--accent);
  }
  .env-chip.production {
    border-color: var(--pause-line);
    background: var(--pause-soft);
    color: var(--pause);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9.2rem, 1fr));
    gap: 0.55rem;
    margin: 0.8rem 0 1.1rem;
  }
  .tile {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.7rem 0.8rem;
    box-shadow: var(--shadow);
  }
  .tile .n {
    font-family: var(--mono);
    font-size: 1.28rem;
    font-weight: 600;
    letter-spacing: -0.03em;
  }
  .tile .l { color: var(--muted); font-size: 0.76rem; margin-top: 0.12rem; }
  .bar-row {
    display: grid;
    grid-template-columns: 8.6rem 1fr auto;
    gap: 0.5rem;
    align-items: center;
    margin: 0.32rem 0;
    font-size: 0.84rem;
  }
  .bar { height: 0.5rem; background: var(--panel-2); border-radius: 999px; overflow: hidden; }
  .bar > span { display: block; height: 100%; background: var(--accent); border-radius: 999px; }
  .bar-row.is-bottleneck .bar > span { background: var(--warn); }
  .bar-row .meta { font-family: var(--mono); font-size: 0.75rem; color: var(--muted); }
  .trend {
    display: flex;
    align-items: flex-end;
    gap: 0.35rem;
    height: 7.2rem;
    margin-top: 0.6rem;
  }
  .trend .col {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    gap: 0.2rem;
    height: 100%;
  }
  .trend .col i {
    display: block;
    width: 100%;
    max-width: 2.2rem;
    background: var(--accent);
    border-radius: 4px 4px 0 0;
    min-height: 2px;
  }
  .trend .col em {
    font-style: normal;
    font-family: var(--mono);
    font-size: 0.66rem;
    color: var(--muted);
  }
  .usage-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
  }
  .usage-head h2 { margin-bottom: 0; }
  .usage-range { display: flex; gap: 0.3rem; }
  .usage-range button {
    border: 1px solid var(--line);
    background: transparent;
    color: var(--muted);
    border-radius: 999px;
    padding: 0.22rem 0.65rem;
    font: 600 0.8rem var(--font);
    cursor: pointer;
  }
  .usage-range button.is-on { background: var(--ink); color: #fff; border-color: var(--ink); }
  .face-rail { display: flex; flex-wrap: wrap; gap: 0.3rem; margin: 0.15rem 0 0.55rem; }
  .face-rail button {
    border: 1px solid var(--line);
    background: transparent;
    color: var(--muted);
    border-radius: 999px;
    padding: 0.22rem 0.7rem;
    font: 600 0.8rem var(--font);
    cursor: pointer;
  }
  .face-rail button.is-on { background: var(--ink); color: #fff; border-color: var(--ink); }
  .usage-chart {
    height: 480px;
    width: 100%;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }
  .front-plane { min-height: 3rem; margin-top: 0.75rem; }
  .front-plane h3 { margin: 0 0 0.3rem; font-size: 1rem; }
  .mark-value {
    font-family: var(--mono);
    font-size: 0.72rem;
    color: var(--ink-soft);
    white-space: nowrap;
  }
  .proposal-card {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }
  .fact {
    display: flex;
    justify-content: space-between;
    gap: 0.6rem;
    padding: 0.28rem 0;
    border-top: 1px solid var(--line);
    font-size: 0.82rem;
  }
  .fact b { font-weight: 600; }
  .proposal-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 0.75rem;
  }
  .proposal-card { padding: 0.85rem 0.95rem; display: flex; flex-direction: column; gap: 0.35rem; }
  .proposal-card h3 { margin: 0; font-size: 1rem; }
  .proposal-card .env {
    font-family: var(--mono);
    font-size: 0.72rem;
    color: var(--muted);
  }
  .proposal-card .actions { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.35rem; }
  .proposal-card.is-settled { opacity: 0.72; }
  .trend-fetch { margin: -0.35rem 0 1rem; }
  .trend-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.85rem;
    align-items: stretch;
  }
  .trend-grid > .why { grid-column: 1 / -1; margin: 0; }
  @media (max-width: 720px) {
    .trend-grid { grid-template-columns: 1fr; }
  }
  .skill-point {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    padding: 0.95rem 1rem 1rem;
    margin-bottom: 0.85rem;
  }
  .skill-point h3 { margin: 0 0 0.85rem; font-size: 1.05rem; }
  .skill-block + .skill-block {
    margin-top: 0.95rem;
    padding-top: 0.95rem;
    border-top: 1px solid var(--line);
  }
  .skill-point .point { margin: 0 0 0.75rem; color: var(--ink-soft); }
  .skill-actions { margin-top: 0.85rem; }
  .skill-compare {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.85rem;
    align-items: stretch;
  }
  @media (max-width: 720px) {
    .skill-compare { grid-template-columns: 1fr; }
  }
  .skill-side {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    background: var(--panel-2);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    padding: 0.75rem 0.8rem;
  }
  .skill-side .k {
    margin: 0;
    font-size: 0.78rem;
    color: var(--muted);
  }
  .skill-score {
    margin: 0;
    font-family: var(--mono);
    font-size: 1.15rem;
    font-weight: 600;
    letter-spacing: -0.03em;
  }
  .skill-score.is-clean { color: var(--go); }
  .skill-score.is-miss { color: var(--stop); }
  .skill-rows { list-style: none; margin: 0.2rem 0 0; padding: 0; display: flex; flex-direction: column; gap: 0.45rem; }
  .skill-row {
    display: flex;
    flex-direction: column;
    gap: 0.12rem;
    padding-top: 0.4rem;
    border-top: 1px solid var(--line);
  }
  .skill-row .top { display: flex; justify-content: space-between; gap: 0.5rem; align-items: baseline; }
  .skill-row .ticket { font-family: var(--mono); font-size: 0.78rem; }
  .skill-row .note { margin: 0; font-size: 0.84rem; color: var(--ink-soft); }
  .skill-chip {
    font-family: var(--mono);
    font-size: 0.68rem;
    font-weight: 600;
    border-radius: 999px;
    padding: 0.08rem 0.4rem;
    border: 1px solid var(--go-line);
    background: var(--go-soft);
    color: var(--go);
  }
  .skill-chip.is-miss {
    border-color: #f0c4c4;
    background: var(--stop-soft);
    color: var(--stop);
  }
  .trend-card {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.45rem;
    height: 100%;
    padding: 1rem 1.05rem 0.9rem;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }
  .trend-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    min-height: 1.4rem;
  }
  .trend-source { color: var(--muted); font-size: 0.82rem; }
  .trend-wild {
    color: var(--accent);
    background: var(--accent-soft);
    border-radius: 999px;
    padding: 0.12rem 0.5rem;
    font-size: 0.75rem;
    font-weight: 600;
  }
  .trend-card h3 {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1.3;
  }
  .trend-card .trend-why { margin: 0; color: var(--ink-soft); font-size: 0.88rem; line-height: 1.4; }
  .trend-card .trend-summary {
    margin: 0;
    color: var(--muted);
    font-size: 0.9rem;
    line-height: 1.45;
    display: -webkit-box;
    -webkit-line-clamp: 4;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .trend-actions {
    display: flex;
    gap: 0.45rem;
    margin-top: auto;
    padding-top: 0.7rem;
  }
  .trend-actions .trend-read,
  .trend-actions button {
    flex: 1 1 0;
    text-align: center;
    text-decoration: none;
  }
  .trend-read {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-weight: 600;
    font-size: 0.9rem;
    line-height: 1.2;
    color: var(--ink);
    background: var(--panel-2);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    padding: 0.58rem 0.95rem;
  }
  .trend-read:hover { border-color: var(--ink-soft); background: var(--panel); }
  .trend-read:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  #improveCopy {
    width: 100%;
    margin-top: 0.75rem;
    font: inherit;
    font-size: 0.85rem;
    padding: 0.6rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--panel);
    color: var(--ink);
  }
</style>
</head>
<body>
<main>
  <div class="brand-row">
    <div>
      <h1 class="brand">agent-sdlc</h1>
      <p class="product-role">Software factory manager</p>
    </div>
  </div>
  <p class="lede">Finds labeled tickets, decides what is safe to build, has coding agents open pull requests, and messages you only when a real decision needs you.</p>

  <nav class="tabs" aria-label="Sections">
    <button type="button" class="tab is-on" id="tabDeskBtn">Desk</button>
    <button type="button" class="tab" id="tabUsageBtn">Usage</button>
    <button type="button" class="tab" id="tabImproveBtn">Improvements</button>
    <button type="button" class="tab" id="tabTrendBtn">Trends</button>
    <button type="button" class="tab" id="tabSkillsBtn">Skills</button>
  </nav>
  <p id="tabHelp" class="tab-help">Tickets in flight, and the controls that start or stop the factory.</p>
  <div id="panelDesk">
  <div class="control">
    <div class="control-top">
      <span id="runState" class="state stopped">stopped</span>
      <span id="runtimeEnv" class="env-chip" hidden>dev</span>
      <span id="wsName" class="profile-name"></span>
      <div class="actions">
        <button type="button" class="go" id="btnStart">Start</button>
        <button type="button" class="pause" id="btnPause">Pause</button>
        <button type="button" class="stop" id="btnStop">Stop</button>
        <button type="button" class="primary" id="btnIntake" title="Look for newly labeled tickets right now">Find new tickets</button>
      </div>
    </div>
    <p class="hint">Start lets it pick up tickets. Find new tickets checks GitHub now. Pause or Stop stops new tickets from starting; work already in progress can finish.</p>
    <div id="runMsg" class="msg"></div>
  </div>

  <section>
    <h2>Right now</h2>
    <p class="why">How this profile is set up. Hover the ? if a line is unclear. If something looks empty, finish it in Settings below.</p>
    <div class="status-panel">
      <ul id="plugs" class="status-list"><li><span class="k">Status</span><span class="v">Loading…</span></li></ul>
    </div>
    <h3 class="subhead">Remembered jobs</h3>
    <p class="why">Past and current tickets for this profile. Archive hides a ticket from the live list (and its coding session if one exists). Open Archived to see those again.</p>
    <div class="jobs-toolbar">
      <div id="jobsFilters" class="jobs-filters" role="toolbar" aria-label="Job filters"></div>
      <div class="jobs-actions">
        <button type="button" class="danger" id="btnArchiveAll" title="Archive every non-archived job and its Cloud Agent">Archive all</button>
      </div>
    </div>
    <div id="jobsList" class="jobs-board"></div>
    <p id="jobsEmpty" class="jobs-empty" hidden>Nothing in this filter — press Start or pick another filter.</p>
    <div id="jobsMsg" class="msg"></div>
  </section>

  <section>
    <h2>Profiles</h2>
    <p class="why">One profile is enough for most people. Add another only when you need a different ticket source or alert channel. Switching stops work first.</p>
    <div class="row" style="margin-bottom:0.75rem">
      <select id="wsSelect" class="grow" aria-label="Profile"></select>
      <button type="button" id="btnActivate">Use this profile</button>
    </div>
    <div class="row">
      <input id="newName" class="grow" placeholder="Name (e.g. side-project)" />
      <input id="newRepo" class="grow" placeholder="Seed repo URL (optional)" title="Optional. GitHub intake uses the repo allowlist in Settings." />
      <button type="button" class="primary" id="btnCreate">Add profile</button>
    </div>
    <div id="wsMsg" class="msg"></div>
  </section>

  <section>
    <h2>Settings</h2>
    <p class="why">These belong to the active profile. For secrets, leave the box empty to keep whatever is already saved.</p>
    <form id="settingsForm">
      <div class="group">
        <h3>This profile</h3>
        <p class="why">Name it something you will recognize in the list above.</p>
        <div class="grid">
          <label>Name <input name="name" required /></label>
          <label>Concurrent Cloud Agent seats
            <input name="maxCloudAgentSeats" type="number" min="1" max="5" step="1" value="3" />
            <span class="field-note">How many tickets may code at once (1–5). Priority still decides which tickets sit down.</span>
          </label>
        </div>
      </div>

      <div class="group">
        <h3>Tickets</h3>
        <p class="why">Where new work comes from. On GitHub, only issues with the watched label are picked up.</p>
        <div class="grid">
          <label>Ticket source
            <select name="tracker" id="trackerSelect">
              <option value="github">GitHub Issues</option>
              <option value="jira">Jira</option>
              <option value="none">None</option>
            </select>
          </label>
          <div id="labelTrackerLabel">
            <span class="field-label">Issue label to watch</span>
            <div class="chip-row" role="group" aria-label="Issue label to watch">
              <span class="label-chip" id="trackerLabelChip">agent</span>
              <span class="label-chip-fixed">fixed</span>
              <span class="chip-help">Kept stable on purpose. Changing it would leave old issues behind unless you retag them all.</span>
            </div>
            <input class="sr-only" name="trackerLabel" id="trackerLabelInput" value="agent" readonly tabindex="-1" aria-hidden="true" />
          </div>
          <div id="depGithubRepos" class="is-open" style="display:grid">
            <div>
              <span class="field-label">Repos to watch</span>
              <p class="why" style="margin:0 0 0.65rem">Only these repos are scanned for that label. Connecting a repo does not mean it already has labeled issues. The list loads once from your GitHub access — use Reload list if you added repos on GitHub, or type <code>owner/repo</code> below.</p>
              <div class="repo-picker">
                <div id="repoSelected" class="repo-selected" aria-label="Selected repos"></div>
                <div class="row">
                  <input id="repoFilter" class="grow" type="search" placeholder="Filter repos…" autocomplete="off" />
                  <button type="button" id="btnRefreshRepos">Reload list</button>
                </div>
                <div id="repoChecklist" class="repo-checklist" role="group" aria-label="GitHub repos"></div>
                <div class="row">
                  <input id="repoAddManual" class="grow" placeholder="Add owner/repo" autocomplete="off" />
                  <button type="button" id="btnAddRepo">Add</button>
                </div>
                <p id="repoPickerMsg" class="field-note"></p>
                <p id="repoNextStep" class="field-note repo-next" hidden></p>
              </div>
            </div>
          </div>
          <div class="dep" id="depJira" hidden>
            <label>Jira site URL <input name="trackerBaseUrl" placeholder="https://….atlassian.net" autocomplete="off" /></label>
            <label>Jira account email <input name="trackerEmail" type="email" placeholder="you@company.com" autocomplete="username" /></label>
            <label>Jira API token <input name="trackerApiToken" type="password" autocomplete="off" placeholder="Paste a new token only to replace the saved one" />
              <span class="field-note" data-flag="hasTrackerApiToken"></span>
              <span class="field-note">Used only for Jira. GitHub Issues uses <code>GITHUB_TOKEN</code> in <code>.env</code>.</span>
            </label>
            <label>Jira query (JQL) <input name="trackerQuery" placeholder="assignee = currentUser() AND statusCategory != Done" /></label>
          </div>
        </div>
      </div>

      <div class="group">
        <h3>Alerts</h3>
        <p class="why">How you hear about a ready PR or a question that needs you.</p>
        <div class="grid">
          <label>Send alerts to
            <select name="notifier" id="notifierSelect">
              <option value="console">This computer’s terminal only</option>
              <option value="telegram">Telegram</option>
              <option value="slack">Slack</option>
              <option value="webhook">A webhook URL</option>
            </select>
          </label>
          <div class="dep" id="depTelegram" hidden>
            <label>Telegram bot token <input name="notifierBotToken" type="password" autocomplete="off" placeholder="Paste a new bot token only to replace the saved one" />
              <span class="field-note" data-flag="hasNotifierBotToken"></span>
            </label>
            <label>Telegram chat id <input name="notifierChatId" placeholder="e.g. 123456789" inputmode="numeric" />
              <span class="field-note" data-flag="hasNotifierChatId"></span>
              <span class="field-note">Find yours with <code>npx tsx src/telegramChatId.ts</code>.</span>
            </label>
          </div>
          <div class="dep" id="depNotifierWebhook" hidden>
            <label>Webhook URL <input name="notifierWebhookUrl" type="password" autocomplete="off" placeholder="Paste a new URL only to replace the saved one" />
              <span class="field-note" data-flag="hasNotifierWebhookUrl"></span>
            </label>
          </div>
        </div>
      </div>

      <div class="group">
        <h3>Pull request checks</h3>
        <p class="why">Whether GitHub CI must pass before a pull request is treated as ready.</p>
        <div class="grid">
          <label>CI mode
            <select name="ciMode">
              <option value="github">Use GitHub Checks</option>
              <option value="permissive">Skip checks (always treat as pass)</option>
            </select>
          </label>
        </div>
      </div>

      <div class="group">
        <h3>API keys</h3>
        <p class="why">Needed to code (Cursor) and decide (Judge). Paste here only when this profile should use different keys than the app default.</p>
        <div class="grid">
          <label>Cloud Agent Coder API key <input name="cloudAgentCoderApiKey" type="password" autocomplete="off" placeholder="Paste a new key only to replace the saved one" />
              <span class="field-note" data-flag="hasCloudAgentCoderApiKey"></span>
            </label>
          <label>Judge API key <input name="judgeApiKey" type="password" autocomplete="off" placeholder="Paste a new key only to replace the saved one" />
              <span class="field-note" data-flag="hasJudgeApiKey"></span>
            </label>
        </div>
      </div>

      <div class="form-actions">
        <button type="submit" class="primary">Save settings</button>
        <button type="button" id="btnTestNotify">Send a test alert</button>
      </div>
      <div id="settingsMsg" class="msg"></div>
    </form>
  </section>
  </div>
  <div id="panelUsage" hidden>
  <section class="usage-page">
    <div class="usage-head">
      <h2>Usage</h2>
      <div class="usage-range" role="group" aria-label="Window">
        <button type="button" id="usageDay1" data-days="1">24h</button>
        <button type="button" id="usageDay7" data-days="7" class="is-on">7 days</button>
      </div>
    </div>
    <p id="usageNote" class="why"></p>
    <div class="face-rail" role="tablist" aria-label="Chart axis">
      <button type="button" id="faceTicket" class="is-on">Tickets</button>
      <button type="button" id="faceTool">Tools</button>
      <button type="button" id="faceStage">Time in stage</button>
      <button type="button" id="faceModel">Models</button>
      <button type="button" id="faceRoute">Jev routing</button>
      <button type="button" id="faceOutcome">Outcomes</button>
    </div>
    <div id="usageChart" class="usage-chart" aria-label="Three-dimensional spend chart. Drag to turn, scroll to zoom, click a bar for the rows."></div>
    <div id="usageFront" class="front-plane"></div>
  </section>
  </div>
  <div id="panelImprove" hidden>
  <section class="usage-page">
    <h2>Improvements</h2>
    <p id="improveNote" class="why"></p>
    <div id="improveGrid" class="proposal-grid"></div>
    <textarea id="improveCopy" hidden readonly rows="6"></textarea>
    <div id="improveMsg" class="msg"></div>
  </section>
  </div>
  <div id="panelTrend" hidden>
  <section class="usage-page">
    <h2>Trends</h2>
    <p id="trendNote" class="why"></p>
    <div class="actions trend-fetch">
      <button type="button" class="primary" id="btnTrendFetch">Fetch now</button>
    </div>
    <div id="trendGrid" class="trend-grid"></div>
    <textarea id="trendCopy" hidden readonly rows="8"></textarea>
    <div id="trendMsg" class="msg"></div>
  </section>
  </div>
  <div id="panelSkills" hidden>
  <section class="usage-page">
    <h2>Skills</h2>
    <p id="skillNote" class="why"></p>
    <div id="skillList"></div>
    <div id="skillMsg" class="msg"></div>
  </section>
  </div>
</main>
<script src="/vendor/echarts.min.js"></script>
<script src="/vendor/echarts-gl.min.js"></script>
<script>
async function api(path, opts) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(opts?.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || res.statusText);
  return data;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Rich HTML for Tickets from — bold repo count + label chip when watching GitHub. */
function ticketsPlugHtml(ws, plain) {
  const text = String(plain || "");
  // Setup/error copy stays plain. (Avoid \\d in this template string — it collapses.)
  if (ws?.tracker !== "github" || /GITHUB_TOKEN|gh auth|Demo mode/i.test(text)) {
    return escapeHtml(text);
  }
  const label = escapeHtml((ws.trackerLabel || "agent").trim() || "agent");
  const chip = '<span class="plug-label-chip">' + label + "</span>";
  const n = Array.isArray(ws.githubTrackerRepos) ? ws.githubTrackerRepos.length : 0;
  if (n === 0) {
    return "GitHub — choose repos in Settings to watch for the " + chip + " label";
  }
  return (
    "Watching <strong class=\\"plug-repo-count\\">" +
    n +
    "</strong> repo" +
    (n === 1 ? "" : "s") +
    " for the " +
    chip +
    " label"
  );
}

function setMsg(id, text, ok) {
  const el = document.getElementById(id);
  el.textContent = text || "";
  el.className = "msg " + (ok === true ? "ok" : ok === false ? "err" : "");
}

function syncDeps() {
  const tracker = document.getElementById("trackerSelect").value;
  const notifier = document.getElementById("notifierSelect").value;
  function setOpen(el, open) {
    if (!el) return;
    el.classList.toggle("is-open", open);
    el.hidden = !open;
    el.style.display = open ? "grid" : "none";
    if (open) el.removeAttribute("inert");
    else el.setAttribute("inert", "");
  }
  // Jira-only fields. GitHub Issues uses GITHUB_TOKEN in .env — no token field.
  setOpen(document.getElementById("depJira"), tracker === "jira");
  setOpen(document.getElementById("depGithubRepos"), tracker === "github");
  const labelBlock = document.getElementById("labelTrackerLabel");
  if (labelBlock) {
    labelBlock.hidden = tracker !== "github";
    labelBlock.style.display = tracker === "github" ? "" : "none";
  }
  setOpen(document.getElementById("depTelegram"), notifier === "telegram");
  setOpen(
    document.getElementById("depNotifierWebhook"),
    notifier === "slack" || notifier === "webhook",
  );
}

/** Selected owner/repo for GitHub intake (allowlist). */
window.__githubTrackerRepos = [];
/** Catalog from GET /api/operator/github-repos (plus any selected not in catalog). */
window.__githubRepoCatalog = [];
/** True while the settings form has unsaved local edits (drives Next-step copy). */
window.__settingsDirty = false;

function markSettingsDirty() {
  window.__settingsDirty = true;
}

function selectedGithubRepos() {
  return Array.isArray(window.__githubTrackerRepos)
    ? window.__githubTrackerRepos.slice()
    : [];
}

function setSelectedGithubRepos(repos) {
  const uniq = [];
  const seen = new Set();
  for (const r of repos || []) {
    const t = String(r || "").trim();
    if (!t || !t.includes("/")) continue;
    const lower = t.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    uniq.push(t);
  }
  window.__githubTrackerRepos = uniq;
}

function removeSelectedGithubRepo(name) {
  window.__githubTrackerRepos = selectedGithubRepos().filter(
    (r) => r.toLowerCase() !== String(name || "").toLowerCase(),
  );
  markSettingsDirty();
  renderRepoChecklist();
}

function renderRepoChecklist() {
  const box = document.getElementById("repoChecklist");
  if (!box) return;
  const picks = selectedGithubRepos();
  const selected = new Set(picks.map((r) => r.toLowerCase()));
  const catalog = Array.isArray(window.__githubRepoCatalog)
    ? window.__githubRepoCatalog.slice()
    : [];
  for (const s of picks) {
    if (!catalog.some((c) => c.toLowerCase() === s.toLowerCase())) catalog.push(s);
  }
  catalog.sort((a, b) => {
    const aOn = selected.has(a.toLowerCase()) ? 0 : 1;
    const bOn = selected.has(b.toLowerCase()) ? 0 : 1;
    if (aOn !== bOn) return aOn - bOn;
    return a.localeCompare(b);
  });
  const filter = (document.getElementById("repoFilter")?.value || "")
    .trim()
    .toLowerCase();
  box.innerHTML = catalog
    .map((name) => {
      const checked = selected.has(name.toLowerCase()) ? " checked" : "";
      const hide =
        filter && !name.toLowerCase().includes(filter) ? " hidden" : "";
      return (
        '<label class="repo-row' +
        (hide ? " hidden" : "") +
        '"><input type="checkbox" data-repo="' +
        escapeHtml(name) +
        '"' +
        checked +
        ' /><span class="repo-name">' +
        escapeHtml(name) +
        "</span></label>"
      );
    })
    .join("");

  const selectedBox = document.getElementById("repoSelected");
  if (selectedBox) {
    selectedBox.innerHTML = picks
      .map(
        (name) =>
          '<span class="repo-chip"><span title="' +
          escapeHtml(name) +
          '">' +
          escapeHtml(name) +
          '</span><button type="button" data-remove-repo="' +
          escapeHtml(name) +
          '" aria-label="Remove ' +
          escapeHtml(name) +
          '">×</button></span>',
      )
      .join("");
  }

  const msg = document.getElementById("repoPickerMsg");
  const next = document.getElementById("repoNextStep");
  const n = picks.length;
  if (msg) {
    msg.textContent = n
      ? n + " repo" + (n === 1 ? "" : "s") + " selected."
      : "No repos selected yet — check some below, or add owner/repo.";
  }
  if (next) {
    if (n > 0 && window.__settingsDirty) {
      next.hidden = false;
      next.textContent =
        "Next: scroll down and click Save settings. Then use Find new tickets (or Start) to pull work.";
    } else if (n > 0) {
      next.hidden = false;
      next.textContent =
        "Saved. Use Find new tickets (or Start) when you want to pull labeled issues from these repos.";
    } else {
      next.hidden = true;
      next.textContent = "";
    }
  }
}

async function loadGithubRepoCatalog(force) {
  const msg = document.getElementById("repoPickerMsg");
  if (!force && window.__githubRepoCatalog?.length) {
    renderRepoChecklist();
    return;
  }
  try {
    if (msg) msg.textContent = "Loading repos from GitHub…";
    const data = await api("/api/operator/github-repos");
    window.__githubRepoCatalog = Array.isArray(data.repos) ? data.repos : [];
    renderRepoChecklist();
  } catch (e) {
    if (msg) msg.textContent = e.message || "Could not list repos";
    renderRepoChecklist();
  }
}
// Apply visibility before the first status refresh returns.
syncDeps();


function fillSettings(ws) {
  const form = document.getElementById("settingsForm");
  for (const key of ["name","tracker","trackerLabel","trackerBaseUrl","trackerEmail","trackerQuery","notifier","ciMode"]) {
    if (form[key]) form[key].value = ws[key] ?? "";
  }
  if (form.maxCloudAgentSeats) {
    const n = Number(ws.maxCloudAgentSeats);
    form.maxCloudAgentSeats.value = Number.isFinite(n) ? String(n) : "3";
  }
  if (form.notifierChatId) form.notifierChatId.value = ws.notifierChatIdPublic || "";
  for (const flag of form.querySelectorAll("[data-flag]")) {
    const k = flag.getAttribute("data-flag");
    const on = Boolean(ws[k]);
    flag.className = "field-note " + (on ? "on" : "off");
    flag.textContent = on
      ? "A value is already saved here — leave the box empty to keep it."
      : "Nothing saved here yet — a shared app default may be used if one exists.";
  }
  form.trackerApiToken.value = "";
  form.notifierBotToken.value = "";
  form.notifierWebhookUrl.value = "";
  form.cloudAgentCoderApiKey.value = "";
  form.judgeApiKey.value = "";
  const label = (ws.trackerLabel || "agent").trim() || "agent";
  form.trackerLabel.value = label;
  const chip = document.getElementById("trackerLabelChip");
  if (chip) chip.textContent = label;
  form.dataset.id = ws.id;
  setSelectedGithubRepos(
    Array.isArray(ws.githubTrackerRepos) ? ws.githubTrackerRepos : [],
  );
  window.__settingsDirty = false;
  syncDeps();
  if (document.getElementById("trackerSelect").value === "github") {
    loadGithubRepoCatalog(false);
  } else {
    renderRepoChecklist();
  }
}

function clsForPlug(key, value) {
  const v = String(value || "");
  // Color only problems — healthy plugs stay ink so the board stays calm.
  if (/^missing |not connected|add it in settings|set GITHUB_TOKEN|add site URL/i.test(v)) {
    return "bad";
  }
  if (key === "Tickets from" && /choose repos/i.test(v)) return "warn";
  if (key === "Finding work" && /choose repos/i.test(v)) return "warn";
  if (key === "Alerts" && (/terminal/i.test(v) || /not set up/i.test(v))) return "warn";
  return "";
}

let jobsFilter = "live";
window.__jobsCache = { jobs: [], stacks: [] };

const JOB_FILTERS = [
  {
    id: "live",
    label: "Live",
    match: (s) =>
      s === "needs_you" ||
      s === "running" ||
      s === "queued" ||
      s === "pr_opened" ||
      s === "pr_paused" ||
      s === "paused_budget" ||
      s === "ci_green" ||
      s === "needs_review",
  },
  { id: "needs", label: "Needs you", match: (s) => s === "needs_you" },
  {
    id: "running",
    label: "Running",
    match: (s) => s === "running" || s === "queued",
  },
  {
    id: "review",
    label: "Review",
    match: (s) => s === "pr_opened" || s === "ci_green" || s === "needs_review",
  },
  {
    id: "paused",
    label: "Paused",
    match: (s) => s === "pr_paused" || s === "paused_budget",
  },
  {
    id: "closed",
    label: "Closed",
    match: (s) =>
      s === "pr_closed" || s === "merged" || /^ignored_/.test(s) || s === "abandoned",
  },
  { id: "archived", label: "Archived", match: (s) => s === "archived" },
  { id: "all", label: "All", match: () => true },
];

function jobCssClass(status) {
  const s = String(status || "");
  if (s === "needs_you") return "g-needs";
  if (s === "running" || s === "queued") return "g-active";
  if (s === "pr_opened" || s === "ci_green" || s === "needs_review") return "g-review";
  if (s === "pr_paused" || s === "paused_budget") return "g-paused";
  if (s === "pr_closed" || s === "merged") return "g-done";
  if (s === "archived") return "g-archived";
  if (/^ignored_/.test(s) || s === "abandoned") return "g-noise";
  return "g-done";
}

function jobMatchesFilter(status, filterId) {
  const f = JOB_FILTERS.find((x) => x.id === filterId) || JOB_FILTERS[0];
  return f.match(String(status || ""));
}

function stackAttentionStatus(relatedJobs, stack) {
  const statuses = relatedJobs.map((j) => String(j.status || ""));
  if (stack && Array.isArray(stack.layers)) {
    for (const layer of stack.layers) {
      const ls = String(layer.status || "");
      if (ls === "coding") statuses.push("running");
      else if (ls === "blocked") statuses.push("needs_you");
      else if (ls === "ci_green" || ls === "needs_review" || ls === "pr_opened") statuses.push(ls);
      else if (ls === "merged") statuses.push("merged");
      else if (ls === "archived") statuses.push("archived");
    }
  }
  if (statuses.some((s) => s === "archived") && statuses.every((s) => s === "archived")) {
    return "archived";
  }
  for (const id of ["needs", "running", "review", "paused", "closed", "archived"]) {
    const f = JOB_FILTERS.find((x) => x.id === id);
    if (f && statuses.some((s) => f.match(s))) return id;
  }
  return "review";
}

function archivePayloadForJob(job) {
  if (job.ticketId) return { ticketId: String(job.ticketId) };
  if (job.eventId) return { eventId: String(job.eventId) };
  return null;
}

function renderJobsBoard() {
  const jobs = window.__jobsCache.jobs || [];
  const stacks = window.__jobsCache.stacks || [];
  const stackByTicket = {};
  for (const s of stacks) {
    if (s && s.ticketId) stackByTicket[s.ticketId] = s;
  }
  const list = document.getElementById("jobsList");
  const empty = document.getElementById("jobsEmpty");
  const filtersEl = document.getElementById("jobsFilters");

  const counts = {};
  for (const f of JOB_FILTERS) counts[f.id] = 0;
  function bumpFilters(showFor) {
    for (const f of JOB_FILTERS) {
      if (showFor(f.id)) counts[f.id]++;
    }
  }
  const countedTickets = new Set();
  for (const stack of stacks) {
    if (!stack || !stack.ticketId) continue;
    const related = jobs.filter((j) => j.ticketId === stack.ticketId);
    const attn = stackAttentionStatus(related, stack);
    countedTickets.add(stack.ticketId);
    // One ticket → one bucket (latest attention only — never archived+live).
    bumpFilters((fid) => {
      if (fid === "all") return true;
      if (fid === "live") return ["needs", "running", "review", "paused"].includes(attn);
      return fid === attn;
    });
  }
  for (const job of jobs) {
    if (job.ticketId && countedTickets.has(job.ticketId)) continue;
    if (job.ticketId && stackByTicket[job.ticketId]) continue;
    const attn = stackAttentionStatus([job], null);
    bumpFilters((fid) => {
      if (fid === "all") return true;
      if (fid === "live") return ["needs", "running", "review", "paused"].includes(attn);
      return fid === attn;
    });
  }

  filtersEl.innerHTML = JOB_FILTERS.map((f) => {
    const n = counts[f.id] || 0;
    return (
      '<button type="button" data-filter="' +
      f.id +
      '" aria-pressed="' +
      (jobsFilter === f.id ? "true" : "false") +
      '">' +
      escapeHtml(f.label) +
      '<span class="n">' +
      n +
      "</span></button>"
    );
  }).join("");

  function ticketIdHtml(ticketId, ticketUrl) {
    const who = ticketId || "untitled";
    if (ticketUrl) {
      return (
        '<a class="id" href="' +
        escapeHtml(ticketUrl) +
        '" target="_blank" rel="noopener" title="Open issue">' +
        escapeHtml(who) +
        "</a>"
      );
    }
    return '<span class="id">' + escapeHtml(who) + "</span>";
  }

  function jobLinkRow(job) {
    const links = [];
    if (job.ticketUrl && job.ticketId) {
      links.push(
        '<a class="issue" href="' +
          escapeHtml(job.ticketUrl) +
          '" target="_blank" rel="noopener">Issue</a>',
      );
    }
    if (job.agentUrl) {
      links.push(
        '<a class="agent" href="' +
          escapeHtml(job.agentUrl) +
          '" target="_blank" rel="noopener">Cloud Agent</a>',
      );
    }
    if (job.prUrl) {
      const label = job.prNumber ? "PR #" + job.prNumber : "PR";
      links.push(
        '<a class="pr" href="' +
          escapeHtml(job.prUrl) +
          '" target="_blank" rel="noopener">' +
          escapeHtml(label) +
          "</a>",
      );
    }
    return links.length ? '<div class="link-row">' + links.join("") + "</div>" : "";
  }

  function renderSoloJob(job) {
    const status = String(job.status || "").replace(/_/g, " ");
    const title = job.title ? String(job.title) : "";
    const blurb = job.blurb ? String(job.blurb) : "";
    const cls = jobCssClass(job.status);
    const st = String(job.status || "");
    const payload = archivePayloadForJob(job);
    let actionBtn = "";
    if (payload && st === "archived") {
      actionBtn =
        '<button type="button" class="unarchive" data-unarchive-ticket="' +
        escapeHtml(job.ticketId || "") +
        '" data-unarchive-event="' +
        escapeHtml(job.eventId || "") +
        '">Unarchive</button>';
    } else if (payload && st !== "archived") {
      actionBtn =
        '<button type="button" class="archive" data-archive-ticket="' +
        escapeHtml(job.ticketId || "") +
        '" data-archive-event="' +
        escapeHtml(job.eventId || "") +
        '">Archive</button>';
    }
    return (
      '<li class="' + cls + '">' +
      '<div class="card-head">' +
      '<div class="ticket">' +
      ticketIdHtml(job.ticketId, job.ticketUrl) +
      (title ? '<span class="title">' + escapeHtml(title) + "</span>" : "") +
      "</div>" +
      '<span class="status-chip">' + escapeHtml(status) + "</span>" +
      "</div>" +
      '<div class="body">' +
      (blurb ? '<p class="blurb">' + escapeHtml(blurb) + "</p>" : "") +
      jobLinkRow(job) +
      (actionBtn ? '<div class="card-actions">' + actionBtn + "</div>" : "") +
      "</div></li>"
    );
  }

  function renderStackCard(stack, relatedJobs) {
    const titled = relatedJobs.find((j) => j.title) || relatedJobs[0];
    const title = titled && titled.title ? String(titled.title) : "";
    const blurb = titled && titled.blurb ? String(titled.blurb) : "";
    const ticketUrl = titled && titled.ticketUrl ? titled.ticketUrl : null;
    const attn = stackAttentionStatus(relatedJobs, stack);
    const cls = jobCssClass(
      relatedJobs[0] && relatedJobs[0].status ? relatedJobs[0].status : attn,
    );
    const stackNum = stack.githubStackedPrNumber
      ? "GitHub stack #" + stack.githubStackedPrNumber
      : "Native stack";
    const layers = Array.isArray(stack.layers) ? stack.layers.slice() : [];
    layers.sort((a, b) => (a.index || 0) - (b.index || 0));
    const tree = layers.map((layer, i) => {
      const st = String(layer.status || "").replace(/_/g, " ");
      const links = [];
      if (layer.agentUrl) {
        links.push(
          '<a class="agent" href="' + escapeHtml(layer.agentUrl) + '" target="_blank" rel="noopener">Cloud Agent</a>',
        );
      }
      if (layer.prUrl) {
        const m = String(layer.prUrl).match(/\\/pull\\/(\\d+)/);
        const label = m ? "PR #" + m[1] : "PR";
        links.push(
          '<a class="pr" href="' + escapeHtml(layer.prUrl) + '" target="_blank" rel="noopener">' + label + "</a>",
        );
      }
      return (
        '<li style="--depth:' + i + '">' +
        '<div class="layer-row">' +
        '<span class="layer-idx">L' + escapeHtml(String(layer.index)) + "/" + layers.length + "</span>" +
        '<span class="layer-title">' + escapeHtml(layer.title || "layer") + "</span>" +
        '<span class="layer-status">' + escapeHtml(st) + "</span>" +
        "</div>" +
        (links.length ? '<div class="link-row">' + links.join("") + "</div>" : "") +
        "</li>"
      );
    }).join("");
    const headlineStatus = String(
      relatedJobs[0] && relatedJobs[0].status
        ? relatedJobs[0].status
        : (layers.find((l) => l.status !== "merged" && l.status !== "planned") || layers[layers.length - 1] || {}).status || "stack",
    ).replace(/_/g, " ");
    const head = relatedJobs[0];
    let actionBtn = "";
    if (head && archivePayloadForJob(head)) {
      const hst = String(head.status || "");
      if (hst === "archived") {
        actionBtn =
          '<button type="button" class="unarchive" data-unarchive-ticket="' +
          escapeHtml(head.ticketId || "") +
          '" data-unarchive-event="' +
          escapeHtml(head.eventId || "") +
          '">Unarchive</button>';
      } else {
        actionBtn =
          '<button type="button" class="archive" data-archive-ticket="' +
          escapeHtml(head.ticketId || "") +
          '" data-archive-event="' +
          escapeHtml(head.eventId || "") +
          '">Archive</button>';
      }
    }
    return (
      '<li class="' + cls + ' stack-card">' +
      '<div class="card-head">' +
      '<div class="ticket">' +
      ticketIdHtml(stack.ticketId, ticketUrl) +
      (title ? '<span class="title">' + escapeHtml(title) + "</span>" : "") +
      "</div>" +
      '<span class="status-chip">' + escapeHtml(headlineStatus) + "</span>" +
      "</div>" +
      '<div class="body">' +
      '<div class="stack-meta">' + escapeHtml(stackNum) + " · " + layers.length + " layers</div>" +
      (blurb ? '<p class="blurb">' + escapeHtml(blurb) + "</p>" : "") +
      (titled ? jobLinkRow(titled) : "") +
      '<ul class="stack-tree">' + tree + "</ul>" +
      (actionBtn ? '<div class="card-actions">' + actionBtn + "</div>" : "") +
      "</div></li>"
    );
  }

  const items = [];
  const usedJobs = new Set();
  const usedStacks = new Set();
  function repoGroupKey(ticketId, repoUrl) {
    const m = String(ticketId || "").match(
      new RegExp("^([^/]+/[^/#]+)#\\\\d+$"),
    );
    if (m) return m[1];
    const fromUrl = String(repoUrl || "").match(
      new RegExp("github\\\\.com/([^/]+/[^/.]+)(?:\\\\.git)?", "i"),
    );
    return fromUrl ? fromUrl[1] : "_other";
  }
  /** @type {{ key: string, html: string }[]} */
  const groupedItems = [];

  for (const stack of stacks) {
    if (!stack || !stack.ticketId || usedStacks.has(stack.ticketId)) continue;
    const related = jobs.filter((j) => j.ticketId === stack.ticketId);
    const attn = stackAttentionStatus(related, stack);
    const show =
      jobsFilter === "all" ||
      (jobsFilter === "live" && ["needs", "running", "review", "paused"].includes(attn)) ||
      jobsFilter === attn;
    if (!show) continue;
    usedStacks.add(stack.ticketId);
    related.forEach((j) => usedJobs.add(j));
    const headRepo =
      (related.find((j) => j.repoUrl) || related[0] || {}).repoUrl || "";
    groupedItems.push({
      key: repoGroupKey(stack.ticketId, headRepo),
      html: renderStackCard(stack, related),
    });
  }

  for (const job of jobs) {
    if (usedJobs.has(job)) continue;
    if (job.ticketId && stackByTicket[job.ticketId]) continue;
    const attn = stackAttentionStatus([job], null);
    const show =
      jobsFilter === "all" ||
      (jobsFilter === "live" && ["needs", "running", "review", "paused"].includes(attn)) ||
      jobsFilter === attn;
    if (!show) continue;
    usedJobs.add(job);
    groupedItems.push({
      key: repoGroupKey(job.ticketId, job.repoUrl),
      html: renderSoloJob(job),
    });
  }

  if (groupedItems.length === 0) {
    list.innerHTML = "";
    empty.hidden = false;
  } else {
    empty.hidden = true;
    const groups = new Map();
    for (const item of groupedItems) {
      if (!groups.has(item.key)) groups.set(item.key, []);
      groups.get(item.key).push(item.html);
    }
    const ordered = [...groups.keys()].sort((a, b) => {
      if (a === "_other") return 1;
      if (b === "_other") return -1;
      return a.localeCompare(b);
    });
    const parts = [];
    for (const key of ordered) {
      const title = key === "_other" ? "Other" : key;
      parts.push(
        '<li class="repo-group" style="list-style:none;margin:0.85rem 0 0.35rem;padding:0;border:none;background:transparent;box-shadow:none"><h4 style="margin:0;font-size:0.85rem;font-weight:650;letter-spacing:-0.01em;color:var(--muted,#5c6570)">' +
          escapeHtml(title) +
          "</h4></li>",
      );
      parts.push(...groups.get(key));
    }
    list.innerHTML = '<ul class="jobs">' + parts.join("") + "</ul>";
  }
}

function renderStatus(data, opts = {}) {
  const st = data.active.runState;
  const badge = document.getElementById("runState");
  badge.textContent = st;
  badge.className = "state " + st;
  document.getElementById("wsName").textContent = data.workspace.name;
  const envEl = document.getElementById("runtimeEnv");
  if (envEl && data.runtimeEnv) {
    envEl.hidden = false;
    envEl.textContent = data.runtimeEnv;
    envEl.className = "env-chip " + data.runtimeEnv;
  }
  const p = data.plugs;
  const rows = [
    ["Tickets from", p.tickets, "Repos you chose to watch, and the issue label intake looks for there. Connecting a repo does not mean it already has labeled issues."],
    ["Finding work", p.ticketIntake, "How often new tickets are looked for. You can check now with Find new tickets; a backup check runs every 4 hours. Open pull requests are watched every 5 minutes."],
    ["Who codes", p.cloudAgentCoder, "The coding agents that write the change and open the pull request on the ticket’s repo."],
    ["Who decides", p.judgment, "Reviews each ticket and later comments so coding only starts when it should."],
    ["Alerts", p.alerts, "Where you get a message when a pull request is ready or a choice needs you."],
    ["PR ready when", p.checks, "Whether automated checks on the pull request must pass before it is treated as ready."],
  ];
  document.getElementById("plugs").innerHTML = rows.map(([k, v, tip]) => {
    const c = clsForPlug(k, v);
    const rich = k === "Tickets from";
    const valueHtml = rich
      ? ticketsPlugHtml(data.workspace, p.tickets)
      : escapeHtml(v);
    return (
      "<li><span class=\\"k\\">" +
      k +
      ' <button type="button" class="tip" data-tip="' +
      tip.replace(/"/g, "&quot;") +
      '" aria-label="About ' +
      k +
      '">?</button></span><span class="v' +
      (c ? " " + c : "") +
      (rich ? " tickets-rich" : "") +
      '">' +
      valueHtml +
      "</span></li>"
    );
  }).join("");

  window.__jobsCache = {
    jobs: Array.isArray(data.recentJobs) ? data.recentJobs : [],
    stacks: Array.isArray(data.stacks) ? data.stacks : [],
  };
  renderJobsBoard();

  const form = document.getElementById("settingsForm");
  const sameProfile = form && form.dataset.id === data.workspace.id;
  // Status poll is for jobs / plugs / run state only — never re-fetch or wipe the repo list.
  // Fill the settings form only on first load, workspace switch, or an explicit refill (e.g. after Save).
  if (!sameProfile || opts.fillSettings) {
    fillSettings(data.workspace);
  }
  document.getElementById("btnStart").disabled = st === "running";
  document.getElementById("btnPause").disabled = st !== "running";
  document.getElementById("btnStop").disabled = st === "stopped";
}

async function refreshWorkspaces(activeId) {
  const data = await api("/api/operator/workspaces");
  const sel = document.getElementById("wsSelect");
  sel.innerHTML = "";
  for (const w of data.workspaces) {
    const opt = document.createElement("option");
    opt.value = w.id;
    opt.textContent = w.name + (w.id === data.active.workspaceId ? " — active" : "");
    if (w.id === (activeId || data.active.workspaceId)) opt.selected = true;
    sel.appendChild(opt);
  }
}

async function refresh(opts) {
  const data = await api("/api/operator/status");
  renderStatus(data, opts);
  await refreshWorkspaces(data.active.workspaceId);
}

document.getElementById("trackerSelect").onchange = () => {
  syncDeps();
  if (document.getElementById("trackerSelect").value === "github") {
    loadGithubRepoCatalog(false);
  }
};

document.getElementById("repoChecklist").onchange = (ev) => {
  const input = ev.target.closest('input[type="checkbox"][data-repo]');
  if (!input) return;
  const name = input.getAttribute("data-repo");
  if (input.checked) {
    if (
      !selectedGithubRepos().some((r) => r.toLowerCase() === name.toLowerCase())
    ) {
      window.__githubTrackerRepos = selectedGithubRepos().concat([name]);
    }
  } else {
    window.__githubTrackerRepos = selectedGithubRepos().filter(
      (r) => r.toLowerCase() !== name.toLowerCase(),
    );
  }
  markSettingsDirty();
  renderRepoChecklist();
};

document.getElementById("repoSelected").onclick = (ev) => {
  const btn = ev.target.closest("button[data-remove-repo]");
  if (!btn) return;
  removeSelectedGithubRepo(btn.getAttribute("data-remove-repo"));
};

document.getElementById("repoFilter").oninput = () => renderRepoChecklist();

document.getElementById("btnRefreshRepos").onclick = () =>
  loadGithubRepoCatalog(true);

document.getElementById("btnAddRepo").onclick = () => {
  const input = document.getElementById("repoAddManual");
  let raw = (input.value || "").trim();
  if (raw.startsWith("https://github.com/")) raw = raw.slice(19);
  else if (raw.startsWith("http://github.com/")) raw = raw.slice(18);
  if (raw.endsWith(".git")) raw = raw.slice(0, -4);
  if (!new RegExp("^[^/]+/[^/]+$").test(raw)) {
    const msg = document.getElementById("repoPickerMsg");
    if (msg) msg.textContent = "Use owner/repo (e.g. acme/widget)";
    return;
  }
  if (!selectedGithubRepos().some((r) => r.toLowerCase() === raw.toLowerCase())) {
    window.__githubTrackerRepos = selectedGithubRepos().concat([raw]);
  }
  if (
    !window.__githubRepoCatalog.some((r) => r.toLowerCase() === raw.toLowerCase())
  ) {
    window.__githubRepoCatalog = window.__githubRepoCatalog.concat([raw]);
  }
  input.value = "";
  markSettingsDirty();
  renderRepoChecklist();
};

document.getElementById("settingsForm").addEventListener("input", () => {
  markSettingsDirty();
});
document.getElementById("settingsForm").addEventListener("change", () => {
  markSettingsDirty();
});
document.getElementById("notifierSelect").onchange = syncDeps;

document.getElementById("btnIntake").onclick = async () => {
  try {
    setMsg("runMsg", "");
    const data = await api("/api/operator/intake", { method: "POST", body: "{}" });
    const n = data.tickets && typeof data.tickets.count === "number" ? data.tickets.count : 0;
    const skipped = data.tickets && typeof data.tickets.skippedCount === "number" ? data.tickets.skippedCount : 0;
    setMsg(
      "runMsg",
      n
        ? "Queued " + n + " new ticket(s)" + (skipped ? " (" + skipped + " already known)." : ".")
        : "No new labeled tickets found" + (skipped ? " (" + skipped + " already known)." : "."),
      true,
    );
    if (data.recentJobs) renderStatus(data);
    else await refresh();
  } catch (e) {
    setMsg("runMsg", e.message, false);
  }
};

document.getElementById("btnStart").onclick = async () => {
  try {
    setMsg("runMsg", "");
    const data = await api("/api/operator/run", { method: "POST", body: JSON.stringify({ action: "start" }) });
    renderStatus(data);
    setMsg("runMsg", "Listening for tickets and reviews.", true);
  } catch (e) { setMsg("runMsg", e.message, false); }
};
document.getElementById("btnPause").onclick = async () => {
  try {
    const data = await api("/api/operator/run", { method: "POST", body: JSON.stringify({ action: "pause" }) });
    renderStatus(data);
    setMsg("runMsg", "Paused — no new work accepted.", true);
  } catch (e) { setMsg("runMsg", e.message, false); }
};
document.getElementById("btnStop").onclick = async () => {
  try {
    const data = await api("/api/operator/run", { method: "POST", body: JSON.stringify({ action: "stop" }) });
    renderStatus(data);
    setMsg("runMsg", "Stopped.", true);
  } catch (e) { setMsg("runMsg", e.message, false); }
};

document.getElementById("btnActivate").onclick = async () => {
  try {
    setMsg("wsMsg", "");
    const id = document.getElementById("wsSelect").value;
    const data = await api("/api/operator/workspaces/" + id + "/activate", { method: "POST", body: "{}" });
    renderStatus(data);
    await refreshWorkspaces(id);
    setMsg("wsMsg", "Switched. Previous profile’s job history is still on disk.", true);
  } catch (e) { setMsg("wsMsg", e.message, false); }
};

document.getElementById("btnCreate").onclick = async () => {
  try {
    setMsg("wsMsg", "");
    const name = document.getElementById("newName").value.trim();
    const codingRepoUrl = document.getElementById("newRepo").value.trim();
    if (!name) throw new Error("Give the profile a name");
    await api("/api/operator/workspaces", {
      method: "POST",
      body: JSON.stringify({ name, codingRepoUrl }),
    });
    document.getElementById("newName").value = "";
    document.getElementById("newRepo").value = "";
    await refreshWorkspaces();
    setMsg("wsMsg", "Added. Select it and click “Use this profile” when you want it active.", true);
  } catch (e) { setMsg("wsMsg", e.message, false); }
};

document.getElementById("settingsForm").onsubmit = async (ev) => {
  ev.preventDefault();
  try {
    setMsg("settingsMsg", "");
    const form = ev.target;
    const id = form.dataset.id;
    const body = {
      name: form.name.value,
      maxCloudAgentSeats: Number(form.maxCloudAgentSeats && form.maxCloudAgentSeats.value),
      tracker: form.tracker.value,
      trackerLabel: form.trackerLabel.value,
      trackerBaseUrl: form.trackerBaseUrl.value,
      trackerEmail: form.trackerEmail.value,
      trackerQuery: form.trackerQuery.value,
      notifier: form.notifier.value,
      ciMode: form.ciMode.value,
      notifierChatId: form.notifierChatId.value.trim(),
    };
    if (form.trackerApiToken.value.trim()) body.trackerApiToken = form.trackerApiToken.value.trim();
    if (form.notifierBotToken.value.trim()) body.notifierBotToken = form.notifierBotToken.value.trim();
    if (form.notifierWebhookUrl.value.trim()) body.notifierWebhookUrl = form.notifierWebhookUrl.value.trim();
    if (form.cloudAgentCoderApiKey.value.trim()) body.cloudAgentCoderApiKey = form.cloudAgentCoderApiKey.value.trim();
    if (form.judgeApiKey.value.trim()) body.judgeApiKey = form.judgeApiKey.value.trim();
    if (form.tracker.value === "github") {
      body.githubTrackerRepos = selectedGithubRepos();
    }
    await api("/api/operator/workspaces/" + id, { method: "PUT", body: JSON.stringify(body) });
    window.__settingsDirty = false;
    await refresh({ fillSettings: true });
    setMsg("settingsMsg", "Saved. You can Find new tickets (or Start) to pull from the selected repos.", true);
  } catch (e) { setMsg("settingsMsg", e.message, false); }
};

document.getElementById("btnTestNotify").onclick = async () => {
  try {
    setMsg("settingsMsg", "");
    const data = await api("/api/operator/test-notify", { method: "POST", body: "{}" });
    setMsg("settingsMsg", "Test sent via " + data.alerts + ".", true);
  } catch (e) { setMsg("settingsMsg", e.message, false); }
};

document.getElementById("jobsFilters").onclick = (ev) => {
  const btn = ev.target.closest("button[data-filter]");
  if (!btn) return;
  jobsFilter = btn.getAttribute("data-filter") || "live";
  renderJobsBoard();
};

document.getElementById("jobsList").onclick = async (ev) => {
  const archiveBtn = ev.target.closest("button.archive");
  const unarchiveBtn = ev.target.closest("button.unarchive");
  const btn = archiveBtn || unarchiveBtn;
  if (!btn) return;
  const isUnarchive = Boolean(unarchiveBtn);
  const ticketId = (
    btn.getAttribute(isUnarchive ? "data-unarchive-ticket" : "data-archive-ticket") || ""
  ).trim();
  const eventId = (
    btn.getAttribute(isUnarchive ? "data-unarchive-event" : "data-archive-event") || ""
  ).trim();
  if (!ticketId && !eventId) return;
  btn.disabled = true;
  try {
    setMsg("jobsMsg", "");
    const body = ticketId ? { ticketId } : { eventId };
    const data = await api(
      isUnarchive ? "/api/operator/jobs/unarchive" : "/api/operator/jobs/archive",
      { method: "POST", body: JSON.stringify(body) },
    );
    renderStatus(data);
    if (isUnarchive) {
      setMsg(
        "jobsMsg",
        data.alreadyActive
          ? "Already active."
          : "Unarchived" + (data.agentUnarchived ? " (Cloud Agent too)." : "."),
        true,
      );
      jobsFilter = "live";
      renderJobsBoard();
    } else {
      setMsg(
        "jobsMsg",
        data.alreadyArchived
          ? "Already archived."
          : "Archived" + (data.agentArchived ? " (Cloud Agent too)." : "."),
        true,
      );
    }
  } catch (e) {
    setMsg("jobsMsg", e.message, false);
    btn.disabled = false;
  }
};

document.getElementById("btnArchiveAll").onclick = async () => {
  if (!confirm("Archive all remembered jobs and their Cloud Agents?")) return;
  try {
    setMsg("jobsMsg", "");
    const data = await api("/api/operator/jobs/archive-all", {
      method: "POST",
      body: "{}",
    });
    jobsFilter = "archived";
    renderStatus(data);
    setMsg(
      "jobsMsg",
      "Archived " + (data.archived || 0) + " job(s). Showing Archived filter.",
      true,
    );
  } catch (e) {
    setMsg("jobsMsg", e.message, false);
  }
};

refresh().catch((e) => setMsg("runMsg", e.message, false));
setInterval(() => refresh().catch(() => {}), 15000);

function usd(n) {
  var v = Number(n || 0);
  if (v !== 0 && Math.abs(v) < 0.01) return "$" + v.toFixed(4);
  return "$" + v.toFixed(v >= 10 ? 0 : 2);
}
function dur(ms) {
  if (ms == null) return "—";
  var m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return m + "m";
  return Math.floor(m / 60) + "h " + (m % 60) + "m";
}
var FACT_LABEL = {
  coder_run: "Cloud Agent run",
  coder_start: "Agent started",
  job_status: "Ticket update",
};
var STAGE_LABEL = {
  intake: "Intake",
  classify: "Classify",
  waiting_on_you: "Waiting on you",
  seat_wait: "Waiting for a seat",
  coding: "Coding",
  pr_checks: "PR checks",
  ready: "Ready for you",
  post_pr: "After the PR",
};
var usageDays = 7;
var usageData = null;
var improveData = null;
var trendData = null;
var skillData = null;
var usagePick = null;
var usageChart = null;
var usageChartKind = "";
var usageCube = null;
var usageMix = [];
var usageFace = "ticket";

function el(tag, className, text) {
  var node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
function shortId(id) {
  var i = id.lastIndexOf("/");
  return i >= 0 ? id.slice(i + 1) : id;
}
function rowMatches(f, rowKey) {
  if (usageFace === "ticket") {
    if (rowKey === "__untagged__") return !f.ticketId && f.kind === "coder_run";
    return f.ticketId === rowKey;
  }
  if (usageFace === "stage") return f.stage === rowKey;
  if (rowKey === "Judge") return f.kind.indexOf("judge") === 0;
  return f.kind.indexOf("coder") === 0;
}
function factsFor(day, rowKey) {
  return (usageData.facts || []).filter(function (f) {
    if (day && f.at.slice(0, 10) !== day) return false;
    return rowMatches(f, rowKey);
  });
}
function buildCube() {
  var data = usageData;
  var days = data.trend.map(function (d) { return d.day; });
  var rows = [];
  if (usageFace === "ticket") {
    data.byTicket.forEach(function (t) {
      rows.push({ key: t.ticketId, label: shortId(t.ticketId), total: t.usd });
    });
    data.facts.forEach(function (f) {
      if (!f.ticketId || rows.some(function (r) { return r.key === f.ticketId; })) return;
      rows.push({ key: f.ticketId, label: shortId(f.ticketId), total: 0 });
    });
    if (data.facts.some(function (f) { return f.kind === "coder_run" && !f.ticketId && f.usd; })) {
      rows.push({ key: "__untagged__", label: "Untagged", total: 0 });
    }
  } else if (usageFace === "tool") {
    data.tools.forEach(function (t) {
      rows.push({ key: t.name, label: t.name, total: t.name === "Judge" ? 0 : t.costUsd });
    });
  }
  var bars = [];
  var untimed = false;
  rows.forEach(function (row, yi) {
    var placed = 0;
    days.forEach(function (day, xi) {
      var matched = factsFor(day, row.key);
      var value = matched.reduce(function (sum, f) { return sum + (f.usd || 0); }, 0);
      if (value > 0) {
        bars.push({ value: [xi, yi, value], day: day, rowKey: row.key });
        placed += value;
      }
    });
    if (usageFace === "ticket" && placed === 0 && row.total > 0) {
      untimed = true;
      bars.push({
        value: [days.length, yi, row.total],
        day: "",
        rowKey: row.key,
        untimed: true,
      });
    }
  });
  return { days: untimed ? days.concat(["recorded"]) : days, rows: rows, bars: bars };
}
function barValueText(n) {
  return usd(n);
}
function paintFact(box, f) {
  var line = el("div", "fact");
  var left = el("span");
  var who = el("b", "", f.ticketId || FACT_LABEL[f.kind] || f.kind);
  left.appendChild(who);
  left.appendChild(document.createTextNode(" " + (f.status || f.reason || "")));
  line.appendChild(left);
  var bits = [f.at.slice(5, 16).replace("T", " ")];
  if (f.usd) bits.push(usd(f.usd));
  if (f.minutes) bits.push(f.minutes + "m");
  if (f.modelId) bits.push(f.modelId);
  line.appendChild(el("span", "mark-value", bits.join(" · ")));
  box.appendChild(line);
}
function ensureChart(kind) {
  var node = document.getElementById("usageChart");
  if (usageChart && usageChartKind !== kind) {
    usageChart.dispose();
    usageChart = null;
  }
  usageChartKind = kind;
  usageChart = usageChart || echarts.init(node);
  return usageChart;
}
function paintFront() {
  var box = document.getElementById("usageFront");
  box.innerHTML = "";
  if (!usageData) return;
  if (!usagePick) {
    if (usageFace === "stage") {
      var bn = usageData.bottleneck;
      var o = usageData.outcomes || {};
      var w = usageData.waste || {};
      var line = "Started " + (o.ticketsStarted || 0) + ", finished " + (o.ticketsFinished || 0) + ".";
      if (o.needsYouStops) line += " Stopped for you " + o.needsYouStops + " times.";
      if (w.extraAgents) line += " " + w.extraAgents + " extra agents.";
      line += bn
        ? " " + (STAGE_LABEL[bn.stage] || bn.stage) + " is where tickets are waiting. Click a step to see them."
        : " No ticket has moved through these steps in this window. A run can still cost money without being tied to a ticket.";
      box.appendChild(el("p", "why", line));
    } else if (usageFace === "model" || usageFace === "route" || usageFace === "outcome") {
      box.appendChild(el("p", "why", mixCaption()));
    } else {
      box.appendChild(el("p", "why", "Drag to turn the chart. Scroll to zoom. Click a bar to read the rows behind that day and ticket."));
    }
    return;
  }
  if (usageFace === "model" || usageFace === "route" || usageFace === "outcome") {
    var picked = (usageMix || []).filter(function (r) { return r.key === usagePick.rowKey; })[0];
    if (!picked) return;
    box.appendChild(el("h3", "", picked.label));
    box.appendChild(el("p", "why", picked.note));
    var mixFacts = factsFor("", picked.key).filter(function (f) {
      if (usageFace === "model") return f.modelId === picked.key;
      if (usageFace === "route" && picked.by === "model") {
        return f.kind === "coder_model" && (f.modelId || "account default") === picked.modelId && f.reason === picked.reason;
      }
      if (usageFace === "route") return f.reason === picked.key;
      return false;
    });
    mixFacts.slice().reverse().slice(0, 12).forEach(function (f) { paintFact(box, f); });
    return;
  }
  if (usageFace === "stage") {
    var stage = (usageData.stages || []).filter(function (s) { return s.stage === usagePick.rowKey; })[0];
    if (!stage) return;
    box.appendChild(el("h3", "", STAGE_LABEL[stage.stage] || stage.stage));
    var summary = dur(stage.waitMs) + " waiting · " + stage.entered + " entered";
    if (stage.failures) summary += " · " + stage.failures + " failed";
    box.appendChild(el("p", "why", summary));
    var stageFacts = factsFor("", stage.stage);
    if (!stageFacts.length) {
      box.appendChild(el("p", "why", stage.entered ? "No journal rows for this step." : "Nothing has entered this step."));
      return;
    }
    stageFacts.slice().reverse().slice(0, 12).forEach(function (f) { paintFact(box, f); });
    return;
  }
  var row = (usageCube.rows || []).filter(function (r) { return r.key === usagePick.rowKey; })[0];
  box.appendChild(el("h3", "", (row ? row.label : usagePick.rowKey) + (usagePick.day ? " · " + usagePick.day : "")));
  if (usagePick.untimed && row) {
    box.appendChild(el("p", "why", usd(row.total) + " is recorded on this ticket. The journal has no day for it, so the bar sits under recorded."));
  }
  var facts = factsFor(usagePick.untimed ? "" : usagePick.day, usagePick.rowKey);
  if (!facts.length) {
    if (!usagePick.untimed) box.appendChild(el("p", "why", "No rows for this bar."));
    return;
  }
  facts.slice().reverse().slice(0, 12).forEach(function (f) { paintFact(box, f); });
}
function reasonLabel(reason) {
  if (reason === "start") return "First agent";
  if (reason === "fresh_follow_up") return "New agent after the last one was archived";
  if (reason === "cursor-account-default") return "Cursor account default";
  if (reason.indexOf("judge:model-fallback:") === 0) return "Jev fell back to this model";
  if (reason.indexOf("judge:model:") === 0) return "Jev picked this model";
  if (reason.indexOf("judge:") === 0) return "Jev chose the " + reason.slice(6) + " band";
  return reason;
}
function mixCaption() {
  var o = usageData.outcomes || {};
  var w = usageData.waste || {};
  if (usageFace === "model") {
    var share = usageData.tiles.cheapestShare == null ? "" : " " + Math.round(usageData.tiles.cheapestShare * 100) + "% of picks were a cheap model.";
    return "Each bar is a coder model Jev can choose. The label is picks and dollars." + share;
  }
  if (usageFace === "route") return "Each bar is a model Jev chose, or why a new Cloud Agent was started. Click a bar for the picks.";
  var time = o.medianTimeToPrMs == null ? "no pull request yet" : dur(o.medianTimeToPrMs) + " median to a pull request";
  var cost = o.costPerFinishedUsd == null ? "no finished ticket" : usd(o.costPerFinishedUsd) + " per finished ticket";
  var agents = o.agentsPerTicket == null ? "" : " " + o.agentsPerTicket + " agents per ticket.";
  return "Started against finished, plus the waste around them. " + time + ". " + cost + "." + agents + (w.unfinishedCostUsd ? " Unfinished spend " + usd(w.unfinishedCostUsd) + "." : "");
}
function mixRows() {
  if (usageFace === "model") {
    var hasUsd = (usageData.modelMix || []).some(function (r) { return r.usd > 0; });
    return {
      xName: hasUsd ? "USD" : "Picks",
      rows: (usageData.modelMix || []).map(function (r) {
        return {
          key: r.modelId,
          label: r.modelId,
          value: hasUsd ? r.usd : r.calls,
          by: "model",
          note: r.calls + (r.calls === 1 ? " pick" : " picks") + " · " + usd(r.usd),
        };
      }),
    };
  }
  if (usageFace === "route") {
    var routed = usageData.routing || [];
    if (routed.length) {
      return {
        xName: "Picks",
        rows: routed.map(function (r) {
          return {
            key: r.modelId + "\\n" + r.reason,
            label: r.modelId,
            value: r.count,
            by: "model",
            modelId: r.modelId,
            reason: r.reason,
            note: r.count + (r.count === 1 ? " pick" : " picks") + " · " + reasonLabel(r.reason) + (r.band ? " · " + r.band : ""),
          };
        }),
      };
    }
    return {
      xName: "Starts",
      rows: (usageData.byReason || []).map(function (r) {
        return { key: r.reason, label: reasonLabel(r.reason), value: r.count, by: "reason", note: r.count + (r.count === 1 ? " start" : " starts") };
      }),
    };
  }
  var o = usageData.outcomes || {};
  var w = usageData.waste || {};
  return {
    xName: "Count",
    rows: [
      { key: "started", label: "Started", value: o.ticketsStarted || 0, by: "outcome", note: "Tickets that entered coding or a seat." },
      { key: "finished", label: "Finished", value: o.ticketsFinished || 0, by: "outcome", note: "Tickets that opened or closed a pull request." },
      { key: "needs_you", label: "Stopped for you", value: o.needsYouStops || 0, by: "outcome", note: "Times a ticket paused because it needed you." },
      { key: "extra", label: "Extra agents", value: w.extraAgents || 0, by: "outcome", note: "Agents beyond the first one on a ticket." },
      { key: "no_pr", label: "No pull request", value: w.ticketsWithoutPr || 0, by: "outcome", note: "Tickets that started an agent and have not opened a pull request." },
    ],
  };
}
function paintMixChart() {
  var chart = ensureChart("2d");
  var spec = mixRows();
  usageMix = spec.rows;
  chart.setOption({
    backgroundColor: "transparent",
    grid: { left: 148, right: 64, top: 16, bottom: 36 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: function (items) {
        var row = spec.rows[items[0].dataIndex];
        return row ? row.label + "<br>" + row.note : "";
      },
    },
    xAxis: {
      type: "value",
      name: spec.xName,
      min: 0,
      axisLabel: { color: "#667084", fontFamily: "IBM Plex Mono, monospace", fontSize: 11 },
      nameTextStyle: { color: "#667084", fontFamily: "Outfit, sans-serif" },
      splitLine: { lineStyle: { color: "#e3e6ec" } },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: spec.rows.length ? spec.rows.map(function (r) { return r.label; }) : ["—"],
      axisLabel: { color: "#16181d", fontFamily: "Outfit, sans-serif", fontSize: 13, width: 132, overflow: "truncate" },
      axisTick: { show: false },
      axisLine: { show: false },
    },
    graphic: spec.rows.length ? [] : [{
      type: "text",
      left: "center",
      top: "middle",
      style: { text: "Nothing recorded in this window yet.", fill: "#667084", font: "15px Outfit, sans-serif" },
    }],
    series: spec.rows.length ? [{
      type: "bar",
      barWidth: 16,
      data: spec.rows.map(function (r) {
        return { value: r.value, itemStyle: { color: "#0f766e", borderRadius: [0, 4, 4, 0] } };
      }),
      label: {
        show: true,
        position: "right",
        color: "#2a2f3a",
        fontFamily: "IBM Plex Mono, monospace",
        fontSize: 12,
        formatter: function (p) {
          var row = spec.rows[p.dataIndex];
          if (!row) return "";
          return spec.xName === "USD" ? usd(row.value) : String(row.value);
        },
      },
    }] : [],
  }, true);
  chart.off("click");
  chart.on("click", function (params) {
    var row = spec.rows[params.dataIndex];
    if (!row) return;
    usagePick = { day: "", rowKey: row.key, untimed: false };
    paintFront();
  });
  chart.resize();
}
function paintStageChart() {
  var chart = ensureChart("2d");
  var stages = usageData.stages || [];
  var bottleneck = usageData.bottleneck && usageData.bottleneck.stage;
  chart.setOption({
    backgroundColor: "transparent",
    grid: { left: 148, right: 130, top: 16, bottom: 36 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: function (items) {
        var s = stages[items[0].dataIndex];
        if (!s) return "";
        var text = (STAGE_LABEL[s.stage] || s.stage) + "<br>" + dur(s.waitMs) + " waiting<br>" + s.entered + " entered";
        if (s.failures) text += "<br>" + s.failures + " failed";
        return text;
      },
    },
    xAxis: {
      type: "value",
      name: "Minutes waiting",
      min: 0,
      axisLabel: { color: "#667084", fontFamily: "IBM Plex Mono, monospace", fontSize: 11 },
      nameTextStyle: { color: "#667084", fontFamily: "Outfit, sans-serif" },
      splitLine: { lineStyle: { color: "#e3e6ec" } },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: stages.map(function (s) { return STAGE_LABEL[s.stage] || s.stage; }),
      axisLabel: { color: "#16181d", fontFamily: "Outfit, sans-serif", fontSize: 13 },
      axisTick: { show: false },
      axisLine: { show: false },
    },
    series: [{
      type: "bar",
      barWidth: 16,
      data: stages.map(function (s) {
        return {
          value: Math.round(s.waitMs / 60000),
          itemStyle: { color: s.stage === bottleneck ? "#9a3412" : "#0f766e", borderRadius: [0, 4, 4, 0] },
        };
      }),
      label: {
        show: true,
        position: "right",
        color: "#2a2f3a",
        fontFamily: "IBM Plex Mono, monospace",
        fontSize: 12,
        formatter: function (p) {
          var s = stages[p.dataIndex];
          if (!s || (!s.entered && !s.waitMs && !s.failures)) return "0";
          var bits = [dur(s.waitMs)];
          if (s.entered) bits.push(s.entered + (s.entered === 1 ? " ticket" : " tickets"));
          if (s.failures) bits.push(s.failures + " failed");
          return bits.join(" · ");
        },
      },
    }],
  }, true);
  chart.off("click");
  chart.on("click", function (params) {
    var s = stages[params.dataIndex];
    if (!s) return;
    usagePick = { day: "", rowKey: s.stage, untimed: false };
    paintFront();
  });
  chart.resize();
}
function paintChart() {
  var node = document.getElementById("usageChart");
  if (typeof echarts === "undefined") {
    node.textContent = "The 3D chart library did not load.";
    return;
  }
  if (usageFace === "stage") {
    paintStageChart();
    return;
  }
  if (usageFace === "model" || usageFace === "route" || usageFace === "outcome") {
    paintMixChart();
    return;
  }
  usageCube = buildCube();
  var cube = usageCube;
  var chart = ensureChart("3d");
  usageChart = chart;
  var axisText = { color: "#667084", fontFamily: "Outfit, sans-serif", fontSize: 11 };
  var option = {
    backgroundColor: "transparent",
    tooltip: {
      formatter: function (p) {
        var bar = cube.bars[p.dataIndex];
        if (!bar) return "";
        var row = cube.rows[bar.value[1]];
        var when = bar.untimed ? "Not tied to one day" : bar.day;
        return (row ? row.label : "") + "<br>" + when + "<br><b>" + barValueText(bar.value[2]) + "</b>";
      },
    },
    xAxis3D: {
      type: "category",
      name: "Day",
      data: cube.days.map(function (d) { return d === "recorded" ? "recorded" : d.slice(5); }),
      axisLabel: axisText,
      nameTextStyle: axisText,
    },
    yAxis3D: {
      type: "category",
      name: usageFace === "tool" ? "Tool" : "Ticket",
      data: cube.rows.length ? cube.rows.map(function (r) { return r.label; }) : ["—"],
      axisLabel: { color: "#16181d", fontFamily: "Outfit, sans-serif", fontSize: 12 },
      nameTextStyle: axisText,
    },
    zAxis3D: {
      type: "value",
      name: "USD",
      min: 0,
      axisLabel: {
        color: "#667084",
        fontFamily: "IBM Plex Mono, monospace",
        fontSize: 11,
        formatter: function (v) { return barValueText(v); },
      },
      nameTextStyle: axisText,
    },
    grid3D: {
      boxWidth: 150,
      boxDepth: Math.max(48, Math.min(120, cube.rows.length * 36)),
      boxHeight: 80,
      environment: "#ffffff",
      axisPointer: { show: true, lineStyle: { color: "#0f766e" } },
      light: { main: { intensity: 1.15, shadow: true }, ambient: { intensity: 0.45 } },
      viewControl: {
        projection: "perspective",
        distance: 200,
        alpha: 24,
        beta: 38,
        minDistance: 100,
        maxDistance: 400,
      },
    },
    series: cube.bars.length ? [{
      type: "bar3D",
      data: cube.bars.map(function (b) { return { value: b.value }; }),
      shading: "lambert",
      bevelSize: 0.3,
      bevelSmoothness: 2,
      itemStyle: { color: "#0f766e" },
      label: {
        show: true,
        distance: 2,
        formatter: function (p) { return barValueText(p.value[2]); },
        textStyle: { fontSize: 12, fontFamily: "IBM Plex Mono, monospace", color: "#16181d" },
      },
      emphasis: { itemStyle: { color: "#115e59" } },
    }] : [],
  };
  if (!cube.bars.length) {
    option.graphic = [{
      type: "text",
      left: "center",
      top: "middle",
      style: { text: "Nothing measured on this face yet.", fill: "#667084", font: "15px Outfit, sans-serif" },
    }];
  }
  chart.setOption(option, true);
  chart.off("click");
  chart.on("click", function (params) {
    if (!params || params.componentType !== "series" || !params.value) return;
    var bar = cube.bars[params.dataIndex];
    if (!bar) return;
    usagePick = { day: bar.day, rowKey: bar.rowKey, untimed: !!bar.untimed };
    paintFront();
  });
  chart.resize();
}
function arguePrompt(p, envName) {
  return [
    "Environment: " + envName + ". This proposal belongs only to that data set.",
    "Title: " + p.title,
    "Evidence: " + p.evidence,
    "Id: " + p.id,
    "Discuss whether to implement this. Do not invent evidence, and do not mix dev with production.",
  ].join("\\n");
}
function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  var area = document.createElement("textarea");
  area.value = text;
  document.body.appendChild(area);
  area.select();
  try {
    var copied = document.execCommand("copy");
    return copied ? Promise.resolve() : Promise.reject(new Error("copy failed"));
  } finally {
    area.remove();
  }
}
function trendPrompt(n, envName) {
  return [
    "Environment: " + envName + ". This trend belongs only to that data set.",
    "Title: " + n.title,
    "Why it was listed: " + n.why,
    "Summary: " + (n.summary || ""),
    "URL: " + n.url,
    "Discuss this read. Do not invent evidence, and do not mix dev with production.",
  ].join("\\n");
}
function sourceName(source) {
  if (source === "hn") return "Hacker News";
  if (source === "arxiv") return "arXiv";
  if (source === "github") return "GitHub";
  return source || "Web";
}
function verifiedTrend(n) {
  return n && n.title && n.why && n.why.indexOf("Verified from the ") === 0 && n.url && (n.url.indexOf("https://") === 0 || n.url.indexOf("http://") === 0);
}
function paintTrends() {
  var box = document.getElementById("trendCopy");
  box.hidden = true;
  box.value = "";
  var root = document.getElementById("trendGrid");
  root.innerHTML = "";
  var envName = (trendData && trendData.runtimeEnv) || "unknown";
  document.getElementById("trendNote").textContent =
    "Reading " + envName + " data. Refreshed Friday at 07:00, or when you fetch now. At most three reads, plus one wildcard. A piece is listed only after its article or summary shows it is about building software with agents. This tab does not message you.";
  var list = ((trendData && trendData.radar) || []).filter(verifiedTrend);
  if (!list.length) {
    root.appendChild(el("p", "why", "No verified trend is waiting."));
    return;
  }
  list.forEach(function (n) {
    var card = el("article", "trend-card");
    var top = el("div", "trend-top");
    top.appendChild(el("span", "trend-source", sourceName(n.source)));
    if (n.wildcard) top.appendChild(el("span", "trend-wild", "Wildcard"));
    card.appendChild(top);
    card.appendChild(el("h3", "", n.title));
    card.appendChild(el("p", "trend-why", n.why));
    if (n.summary) card.appendChild(el("p", "trend-summary", n.summary));
    var actions = el("div", "trend-actions");
    var a = el("a", "trend-read", "Read");
    a.href = n.url;
    a.target = "_blank";
    a.rel = "noreferrer";
    actions.appendChild(a);
    var copy = el("button", "", "Copy");
    copy.type = "button";
    copy.onclick = function () {
      var prompt = trendPrompt(n, envName);
      copyText(prompt).then(function () {
        box.hidden = true;
        box.value = "";
        setMsg("trendMsg", "Copied. Paste it into Telegram or this chat.", true);
      }).catch(function () {
        box.hidden = false;
        box.value = prompt;
        box.focus();
        box.select();
        setMsg("trendMsg", "Clipboard was blocked. The prompt is selected below.", false);
      });
    };
    actions.appendChild(copy);
    card.appendChild(actions);
    root.appendChild(card);
  });
}
function paintProposals() {
  var box = document.getElementById("improveCopy");
  box.hidden = true;
  box.value = "";
  var root = document.getElementById("improveGrid");
  root.innerHTML = "";
  var envName = (improveData && improveData.runtimeEnv) || "unknown";
  document.getElementById("improveNote").textContent =
    "Each card is one suggested fix. Implement opens a GitHub issue, Dismiss drops it, Argue copies a prompt you can talk through. At most five stay open. This list is " + envName + " only. Nothing is sent to you.";
  var list = (improveData && improveData.proposals) || [];
  if (!list.length) {
    root.appendChild(el("p", "why", "No suggested fix yet."));
    return;
  }
  list.slice().reverse().forEach(function (p) {
    var settled = p.status !== "open";
    var card = el("article", "proposal-card" + (settled ? " is-settled" : ""));
    card.appendChild(el("p", "env", envName));
    card.appendChild(el("h3", "", p.title));
    card.appendChild(el("p", "why", p.evidence));
    var state = p.status === "agreed" ? "Queued" : p.status === "rejected" ? "Dismissed" : p.status === "built" ? "Built" : "Open";
    var line = el("p", "why", state + (p.verdictNote ? " — " + p.verdictNote : ""));
    if (p.issueUrl) {
      var a = el("a", "", p.issueUrl);
      a.href = p.issueUrl;
      a.target = "_blank";
      a.rel = "noreferrer";
      line.appendChild(document.createTextNode(" "));
      line.appendChild(a);
    }
    card.appendChild(line);
    if (p.status === "open") {
      var actions = el("div", "actions");
      var go = el("button", "primary", "Implement");
      go.type = "button";
      go.onclick = function () { decide(p.id, "implement", go); };
      var no = el("button", "", "Dismiss");
      no.type = "button";
      no.onclick = function () { decide(p.id, "dismiss", no); };
      var argue = el("button", "", "Argue");
      argue.type = "button";
      argue.onclick = function () {
        var prompt = arguePrompt(p, envName);
        var box = document.getElementById("improveCopy");
        copyText(prompt).then(function () {
          box.hidden = true;
          box.value = "";
          setMsg("improveMsg", "Copied. Paste it into Telegram or this chat.", true);
        }).catch(function () {
          box.hidden = false;
          box.value = prompt;
          box.focus();
          box.select();
          setMsg("improveMsg", "Clipboard was blocked. The prompt is selected below.", false);
        });
      };
      actions.appendChild(go);
      actions.appendChild(no);
      actions.appendChild(argue);
      card.appendChild(actions);
    }
    root.appendChild(card);
  });
}
async function decide(id, action, btn) {
  btn.disabled = true;
  setMsg("improveMsg", "");
  try {
    var result = await api("/api/operator/proposals/" + encodeURIComponent(id) + "/decide", {
      method: "POST",
      body: JSON.stringify({ action: action }),
    });
    setMsg("improveMsg", result.issueError || (action === "implement" ? "Queued." : "Dismissed."), !result.issueError);
    await renderImprovements();
  } catch (e) {
    setMsg("improveMsg", e.message, false);
    btn.disabled = false;
  }
}
async function renderImprovements() {
  improveData = await api("/api/operator/usage?days=7");
  paintProposals();
}
async function renderTrends() {
  trendData = await api("/api/operator/usage?days=7");
  paintTrends();
}
async function renderUsage() {
  usageData = await api("/api/operator/usage?days=" + usageDays);
  var windowLabel = usageDays === 1 ? "24 hours" : "7 days";
  document.getElementById("usageNote").textContent =
    "Run cost over " + windowLabel + " is " + usd(usageData.tiles.costUsd) +
    ". Cursor this month " + usd(usageData.tiles.monthCursorUsd) +
    ". Judge this month " + usd(usageData.tiles.monthTypesafeUsd) +
    ". A run with no reported charge is minutes × $0.20.";
  paintChart();
  paintFront();
}
function skillScore(rows) {
  var missed = 0;
  for (var i = 0; i < rows.length; i++) if (rows[i].missed) missed++;
  return { missed: missed, total: rows.length };
}
function paintSkillSide(side) {
  var box = el("div", "skill-side");
  box.appendChild(el("p", "k", side.label));
  var score = skillScore(side.rows || []);
  var scoreText = score.total === 0 ? "No tickets yet" : score.missed + " of " + score.total + " missed";
  var scoreClass = "skill-score";
  if (score.total > 0) scoreClass += score.missed === 0 ? " is-clean" : " is-miss";
  box.appendChild(el("p", scoreClass, scoreText));
  var list = el("ul", "skill-rows");
  (side.rows || []).forEach(function (row) {
    var item = el("li", "skill-row");
    var top = el("div", "top");
    top.appendChild(el("span", "ticket", row.ticket + " · " + row.text));
    top.appendChild(el("span", "skill-chip" + (row.missed ? " is-miss" : ""), row.missed ? "Missed" : "Held"));
    item.appendChild(top);
    item.appendChild(el("p", "note", row.note));
    list.appendChild(item);
  });
  box.appendChild(list);
  return box;
}
function paintSkills() {
  var envName = (skillData && skillData.runtimeEnv) || "unknown";
  var root = document.getElementById("skillList");
  root.innerHTML = "";
  var points = (skillData && skillData.points) || [];
  if (!points.length) {
    document.getElementById("skillNote").textContent = "Nothing recorded in " + envName + " yet. When a skill runs, each row is one ticket, the skill text that was loaded, and whether the point happened.";
    root.appendChild(el("p", "why", "No skill runs yet."));
    return;
  }
  document.getElementById("skillNote").textContent = "Recorded rows in " + envName + ". Each row is one ticket, the skill text that was loaded, and whether the point happened.";
  var bySkill = [];
  points.forEach(function (point) {
    var card = null;
    for (var i = 0; i < bySkill.length; i++) {
      if (bySkill[i].skill === point.skill) card = bySkill[i];
    }
    if (!card) {
      card = { skill: point.skill, points: [] };
      bySkill.push(card);
    }
    card.points.push(point);
  });
  bySkill.forEach(function (group) {
    var card = el("article", "skill-point");
    card.appendChild(el("h3", "", group.skill));
    var canRevert = false;
    group.points.forEach(function (point) {
      if (point.canRevert) canRevert = true;
      var block = el("div", "skill-block");
      block.appendChild(el("p", "point", point.point));
      var grid = el("div", "skill-compare");
      grid.appendChild(paintSkillSide(point.previous));
      grid.appendChild(paintSkillSide(point.current));
      block.appendChild(grid);
      card.appendChild(block);
    });
    if (canRevert) {
      var actions = el("div", "skill-actions");
      var button = el("button", "", "Put the old text back");
      button.type = "button";
      button.setAttribute("data-skill", group.skill);
      actions.appendChild(button);
      card.appendChild(actions);
    }
    root.appendChild(card);
  });
}
async function renderSkills() {
  skillData = await api("/api/operator/skills");
  paintSkills();
}
async function revertSkill(skill) {
  setMsg("skillMsg", "");
  try {
    var result = await api("/api/operator/skills/revert", {
      method: "POST",
      body: JSON.stringify({ skill: skill }),
    });
    setMsg("skillMsg", result.message || "The old text is back. The next ticket uses it.", true);
    await renderSkills();
  } catch (e) {
    setMsg("skillMsg", e.message, false);
  }
}
document.getElementById("skillList").onclick = function (event) {
  var button = event.target.closest ? event.target.closest("button[data-skill]") : null;
  if (!button) return;
  revertSkill(button.getAttribute("data-skill"));
};
var TAB_HELP = {
  desk: "Tickets in flight, and the controls that start or stop the factory.",
  usage: "Where spend and time went over the last day or week.",
  improve: "Suggested fixes for what keeps going wrong. You choose what to do with each one.",
  trend: "Friday reads on building software with agents. A piece is listed only after it is checked.",
  skills: "Whether a skill change is doing its job. Each row is a ticket that ran that skill text."
};
function showSection(name) {
  document.getElementById("panelDesk").hidden = name !== "desk";
  document.getElementById("panelUsage").hidden = name !== "usage";
  document.getElementById("panelImprove").hidden = name !== "improve";
  document.getElementById("panelTrend").hidden = name !== "trend";
  document.getElementById("panelSkills").hidden = name !== "skills";
  document.getElementById("tabDeskBtn").classList.toggle("is-on", name === "desk");
  document.getElementById("tabUsageBtn").classList.toggle("is-on", name === "usage");
  document.getElementById("tabImproveBtn").classList.toggle("is-on", name === "improve");
  document.getElementById("tabTrendBtn").classList.toggle("is-on", name === "trend");
  document.getElementById("tabSkillsBtn").classList.toggle("is-on", name === "skills");
  var help = document.getElementById("tabHelp");
  if (help) help.textContent = TAB_HELP[name] || "";
}
document.getElementById("tabDeskBtn").onclick = function () { showSection("desk"); };
document.getElementById("tabUsageBtn").onclick = function () {
  showSection("usage");
  renderUsage().catch(function (e) {
    document.getElementById("usageNote").textContent = e.message;
  });
};
document.getElementById("tabImproveBtn").onclick = function () {
  showSection("improve");
  renderImprovements().catch(function (e) {
    document.getElementById("improveNote").textContent = e.message;
  });
};
document.getElementById("tabTrendBtn").onclick = function () {
  showSection("trend");
  renderTrends().catch(function (e) {
    document.getElementById("trendNote").textContent = e.message;
  });
};
document.getElementById("tabSkillsBtn").onclick = function () {
  showSection("skills");
  renderSkills().catch(function (e) {
    document.getElementById("skillNote").textContent = e.message;
  });
};
document.getElementById("btnTrendFetch").onclick = async function () {
  var btn = document.getElementById("btnTrendFetch");
  if (btn.disabled) return;
  btn.disabled = true;
  setMsg("trendMsg", "Fetching…");
  try {
    var result = await api("/api/operator/radar/read", { method: "POST", body: "{}" });
    await renderTrends();
    var envName = (trendData && trendData.runtimeEnv) || "this environment";
    if (result.sourcesOk > 0) {
      setMsg(
        "trendMsg",
        result.listed
          ? "Listed " + result.listed + " in " + envName + "."
          : "Feeds responded. Nothing read as software work with agents, so the " + envName + " list is empty.",
        result.listed > 0
      );
    } else {
      setMsg("trendMsg", "Feeds did not respond. The " + envName + " list was kept.", false);
    }
  } catch (e) {
    setMsg("trendMsg", e.message, false);
  }
  btn.disabled = false;
};
document.getElementById("usageDay1").onclick = function () {
  usageDays = 1;
  usagePick = null;
  document.getElementById("usageDay1").classList.add("is-on");
  document.getElementById("usageDay7").classList.remove("is-on");
  renderUsage().catch(function (e) { document.getElementById("usageNote").textContent = e.message; });
};
document.getElementById("usageDay7").onclick = function () {
  usageDays = 7;
  usagePick = null;
  document.getElementById("usageDay7").classList.add("is-on");
  document.getElementById("usageDay1").classList.remove("is-on");
  renderUsage().catch(function (e) { document.getElementById("usageNote").textContent = e.message; });
};
function setUsageFace(face) {
  usageFace = face;
  usagePick = null;
  ["faceTicket", "faceTool", "faceStage", "faceModel", "faceRoute", "faceOutcome"].forEach(function (id) {
    document.getElementById(id).classList.remove("is-on");
  });
  var faceBtn = { ticket: "faceTicket", tool: "faceTool", stage: "faceStage", model: "faceModel", route: "faceRoute", outcome: "faceOutcome" };
  document.getElementById(faceBtn[face] || "faceTicket").classList.add("is-on");
  if (usageData) {
    paintChart();
    paintFront();
  }
}
document.getElementById("faceTicket").onclick = function () { setUsageFace("ticket"); };
document.getElementById("faceTool").onclick = function () { setUsageFace("tool"); };
document.getElementById("faceStage").onclick = function () { setUsageFace("stage"); };
document.getElementById("faceModel").onclick = function () { setUsageFace("model"); };
document.getElementById("faceRoute").onclick = function () { setUsageFace("route"); };
document.getElementById("faceOutcome").onclick = function () { setUsageFace("outcome"); };
window.addEventListener("resize", function () {
  if (usageChart) usageChart.resize();
});
</script>
</body>
</html>
`;
