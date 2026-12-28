import { EXPRESSIVE_CSS } from "./expressive";
const STYLE_ELEMENT_ID = "spotify-liberty-styles";

export function injectLibertyStyles(): void {
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ELEMENT_ID;
  style.textContent = `
    .sl-overlay {
      position: fixed;
      inset: 0;
      z-index: 9999;
      background: rgba(0, 0, 0, 0.72);
      backdrop-filter: blur(6px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      font-family: var(--sl-font-family, var(--font-family, "Spotify Mix UI", system-ui, -apple-system, sans-serif));
      color: var(--sl-text, var(--spice-text, #ffffff));
    }

    body.sl-no-blur .sl-overlay {
      backdrop-filter: none !important;
    }

    body.sl-no-transitions *,
    body.sl-no-transitions *::before,
    body.sl-no-transitions *::after {
      transition-duration: 0.001ms !important;
      animation-duration: 0.001ms !important;
    }

    .sl-modal {
      width: min(960px, 100%);
      max-height: min(88vh, 800px);
      background: var(--sl-bg, var(--spice-main, #121212));
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 12px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
    }

    .sl-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 18px;
      background: var(--sl-surface, var(--spice-card, #181818));
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }

    .sl-title-group {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }

    .sl-logo {
      width: 24px;
      height: 24px;
      color: var(--sl-accent, var(--spice-button, #1db954));
      flex-shrink: 0;
    }

    .sl-title {
      font-size: 16px;
      font-weight: 700;
      margin: 0;
    }

    .sl-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: color-mix(in srgb, var(--sl-accent, #1db954) 18%, transparent);
      color: var(--sl-accent, var(--spice-button-active, #1ed760));
      white-space: nowrap;
    }

    .sl-badge-muted {
      background: rgba(255, 255, 255, 0.09);
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
    }

    .sl-badge-warn {
      background: rgba(245, 158, 11, 0.18);
      color: #fbbf24;
    }

    .sl-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      padding: 10px 18px 0;
      background: var(--sl-surface, var(--spice-card, #181818));
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }

    .sl-tab {
      background: transparent;
      border: none;
      border-bottom: 2px solid transparent;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
      padding: 8px 12px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      border-radius: 6px 6px 0 0;
      transition: color 0.15s ease, background 0.15s ease;
    }

    .sl-tab:hover {
      color: var(--sl-text, var(--spice-text, #ffffff));
      background: rgba(255, 255, 255, 0.06);
    }

    .sl-tab[aria-selected="true"] {
      color: var(--sl-text, var(--spice-text, #ffffff));
      border-bottom-color: var(--sl-accent, var(--spice-button, #1db954));
    }

    .sl-body {
      flex: 1;
      overflow-y: auto;
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .sl-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sl-input, .sl-select, .sl-textarea {
      background: rgba(255, 255, 255, 0.07);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 6px;
      color: var(--sl-text, var(--spice-text, #ffffff));
      padding: 7px 10px;
      font-size: 13px;
      min-height: 34px;
      box-sizing: border-box;
      font-family: inherit;
    }

    .sl-input-grow {
      flex: 1;
      min-width: 180px;
    }

    .sl-select option {
      background: var(--sl-surface, #181818);
      color: var(--sl-text, #ffffff);
    }

    .sl-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 7px 12px;
      min-height: 34px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.08);
      color: var(--sl-text, var(--spice-text, #ffffff));
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      font-family: inherit;
      transition: background 0.15s ease, transform 0.1s ease;
    }

    .sl-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.16);
    }

    .sl-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .sl-btn-primary {
      background: var(--sl-accent, var(--spice-button, #1db954));
      border-color: transparent;
      color: var(--sl-accent-fg, #000000);
    }

    .sl-btn-primary:hover:not(:disabled) {
      background: var(--sl-accent-hover, var(--spice-button-active, #1ed760));
    }

    .sl-btn-danger {
      background: rgba(239, 68, 68, 0.18);
      border-color: rgba(239, 68, 68, 0.4);
      color: #fca5a5;
    }

    .sl-btn-danger:hover:not(:disabled) {
      background: rgba(239, 68, 68, 0.3);
    }

    .sl-btn-sm {
      padding: 4px 10px;
      min-height: 28px;
      font-size: 11px;
    }

    .sl-overlay button:focus-visible,
    .sl-overlay input:focus-visible,
    .sl-overlay select:focus-visible,
    .sl-overlay textarea:focus-visible,
    .sl-lyric-line:focus-visible {
      outline: 2px solid var(--sl-accent, var(--spice-button-active, #1ed760));
      outline-offset: 2px;
    }

    .sl-card {
      background: var(--sl-surface, var(--spice-card, #181818));
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 8px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .sl-track-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .sl-track-row {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 12px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.07);
      border-radius: 8px;
    }

    .sl-track-row.sl-active-row {
      border-color: var(--sl-accent, var(--spice-button, #1db954));
      background: color-mix(in srgb, var(--sl-accent, #1db954) 12%, transparent);
    }

    .sl-cover {
      width: 42px;
      height: 42px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.08);
      object-fit: cover;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
      overflow: hidden;
    }

    .sl-cover img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .sl-track-info {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }

    .sl-track-title {
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sl-track-sub {
      font-size: 12px;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sl-track-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
      margin-top: 2px;
    }

    .sl-track-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
      flex-wrap: wrap;
    }

    .sl-form-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 10px;
    }

    .sl-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .sl-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
    }

    .sl-hint {
      font-size: 11px;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
    }

    .sl-error-box {
      padding: 10px 12px;
      border-radius: 8px;
      background: rgba(239, 68, 68, 0.16);
      border: 1px solid rgba(239, 68, 68, 0.45);
      color: #fecaca;
      font-size: 12px;
    }

    .sl-ok-box {
      padding: 10px 12px;
      border-radius: 8px;
      background: color-mix(in srgb, var(--sl-accent, #1db954) 15%, transparent);
      border: 1px solid color-mix(in srgb, var(--sl-accent, #1db954) 45%, transparent);
      color: var(--sl-text, #ffffff);
      font-size: 12px;
    }

    .sl-empty {
      padding: 28px 16px;
      text-align: center;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
      font-size: 13px;
      border: 1px dashed rgba(255, 255, 255, 0.12);
      border-radius: 8px;
    }

    .sl-switch-label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      cursor: pointer;
      user-select: none;
    }

    .sl-swatch {
      width: 24px;
      height: 24px;
      border-radius: 999px;
      border: 2px solid rgba(255, 255, 255, 0.25);
      cursor: pointer;
      padding: 0;
    }

    .sl-swatch[aria-pressed="true"] {
      border-color: #ffffff;
      transform: scale(1.12);
    }

    .sl-preview-box {
      border-radius: 10px;
      padding: 14px 16px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    /* Native Spotify /lyrics synced replacement styles */
    .sl-lyrics-container {
      display: flex;
      flex-direction: column;
      gap: 14px;
      padding: 24px 8px 64px;
      width: 100%;
    }

    .sl-lyric-line {
      font-size: clamp(22px, 2.5vw, 34px);
      font-weight: 700;
      line-height: 1.35;
      letter-spacing: -0.01em;
      transition: color 0.18s ease, opacity 0.18s ease, transform 0.18s ease;
      border-radius: 6px;
      padding: 4px 8px;
    }

    .sl-lyric-passed {
      color: var(--lyrics-color-passed, rgba(255, 255, 255, 0.45));
      cursor: pointer;
    }

    .sl-lyric-active {
      color: var(--lyrics-color-active, #ffffff);
      text-shadow: 0 2px 16px rgba(0, 0, 0, 0.25);
      cursor: pointer;
    }

    .sl-lyric-upcoming {
      color: var(--lyrics-color-inactive, rgba(255, 255, 255, 0.65));
      cursor: pointer;
    }

    .sl-lyric-passed:hover,
    .sl-lyric-upcoming:hover {
      color: var(--lyrics-color-active, #ffffff);
      background: rgba(255, 255, 255, 0.06);
    }

    .sl-lyric-unsynced {
      color: var(--lyrics-color-active, #ffffff);
      opacity: 0.92;
      font-weight: 600;
    }

    .sl-lyrics-footer {
      margin-top: 20px;
      font-size: 12px;
      font-weight: 500;
      opacity: 0.65;
    }
    .sl-overlay { --ink: var(--sl-text, #fff); --accent: var(--sl-accent, #1ed760); }
    .sl-modal { width: min(1080px,100%); border-radius: 20px; max-height: 90vh; }
    .sl-header { padding: 18px 22px; border-bottom: 0;
      background: linear-gradient(115deg, color-mix(in srgb,var(--accent) 10%,transparent),transparent 65%), var(--sl-surface,#181818); }
    .sl-title { font-size: 19px; letter-spacing: -.5px; }
    .sl-tabs { padding: 6px 16px 12px; }
    details.sl-card summary { cursor: pointer; font-weight: 600; }
    details.sl-card p { margin: 8px 0 0; overflow-wrap: anywhere; }
    .sl-overlay .sl-hint { overflow-wrap: anywhere; }
    .sl-tab { border: 0; border-radius: 10px; }
    .sl-tab[aria-selected="true"] { border: 0; color: var(--accent); background: color-mix(in srgb,var(--accent) 12%,transparent); }
    .sl-body { padding: 16px 22px; gap: 12px; scrollbar-width: thin; }
    .sl-body > * { flex-shrink: 0; }
    .sl-input, .sl-card, .sl-select { border-radius: 12px; }
    .sl-btn:focus-visible, .sl-tab:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
    .sl-pager { font-variant-numeric: tabular-nums; color: var(--sl-subtext,#aaa); font-size:12px; }
    .sl-pager span { margin-right:auto; }
    .sl-track-list { gap: 2px; }
    .sl-track-row { border-color: transparent; background: transparent; border-radius: 12px; padding: 10px; }
    .sl-track-row:hover, .sl-track-row:focus-within { background: color-mix(in srgb,var(--ink) 6%,transparent); }
    .sl-track-title { font-size: 14px; }
    .sl-track-meta { font-size: 11px; color: var(--sl-subtext,#aaa); }
    .sl-track-meta .sl-badge { background: transparent; padding: 0 4px 0 0; }
    .sl-track-actions { max-width: 53%; justify-content: flex-end; }
    .sl-cover { position: relative; width: 56px; height: 56px; border-radius: 10px;
      color: var(--accent); font-weight: 700; font-size: 22px;
      background: linear-gradient(135deg,color-mix(in srgb,var(--accent) 23%,transparent),color-mix(in srgb,var(--accent) 4%,transparent)); }
    .sl-cover img { position: absolute; inset: 0; }
    .sl-pencil:not([data-censored])[aria-pressed=false] { opacity:0; }
    .sl-track-row:hover .sl-pencil, .sl-track-row:focus-within .sl-pencil { opacity:1; }
    .sl-pencil[data-censored=true] { background:#ffc35c; color:#161616; }
    .sl-pencil[aria-pressed=true] { background:var(--accent); color:var(--sl-accent-fg,#111); }
    .sl-pencil { border:0; padding:0; position: absolute; right: 0; bottom: 0; border-radius: 8px 0 0;
      background: #101013ed; color: #ffce75; font: bold 18px/22px system-ui; width: 22px; text-align: center; cursor: pointer; }
    @media (max-width: 760px) {
      .sl-track-row { flex-wrap: wrap; }
      .sl-track-actions { width: 100%; max-width: none; justify-content: flex-start; }
      .sl-header .sl-badge { display:none; }
      .sl-overlay { padding: 6px; }
      .sl-modal .sl-tabs { flex-wrap: nowrap; overflow-x: auto; padding-inline: 8px; }
      .sl-modal .sl-tab { flex: none; white-space: nowrap; }
    }
    @keyframes sl-fade { from { opacity:0; } }
    @keyframes sl-arrive { from { translate:0 24px; scale:.94; } }
    @keyframes sl-view { from { opacity:0; translate:var(--sl-from, 0) 0; } }
    @media (prefers-reduced-motion: no-preference) {
      body:not(.sl-no-transitions) .sl-overlay { animation: sl-fade .2s cubic-bezier(.34,.8,.34,1); }
      .sl-pencil { transition:opacity .15s ease; }
      body:not(.sl-no-transitions) :is(.sl-track-row, .sl-cover img) { transition: background-color .18s, transform .35s var(--spring), color .18s; }
      body:not(.sl-no-transitions) .sl-track-row:hover .sl-cover img { transform:scale(1.06); }
      .sl-btn:active { transform:scale(.96); }
    }
    /* Long titles are ellipsized; the pencil after them stays visible. */
    [data-sl-progress] .progress-bar { --progress-bar-transform:var(--sl-progress) !important; --progress-bar-duration:var(--sl-progress-duration) !important; }
    :is(.main-trackList-rowMainContentTitle, a):has(> .sl-track-pencil) { position:relative; padding-inline-end:22px; }
    .sl-track-pencil { color:var(--sl-accent,#ffca66); position:absolute; inset-inline-end:0; top:50%; translate:0 -50%; font:16px/1 "Segoe UI Symbol",sans-serif; cursor:help; }
    [data-sl-lyrics-host] > :not(.sl-lyrics-container) { display:none !important; }
    #sl-native-lyrics-overlay-sidebar { max-height:380px; overflow-y:auto; padding:16px; }
    #sl-native-lyrics-overlay-sidebar .sl-lyric-line { font-size:20px; line-height:1.5; padding:6px 0; }

    /* Material 3 Expressive layer: tonal surfaces, shape morphing, spring motion */
    .sl-overlay {
      --tone-1: color-mix(in srgb, var(--accent) 5%, var(--sl-surface, #181818));
      --tone-2: color-mix(in srgb, var(--accent) 11%, var(--sl-surface, #181818));
      --tone-3: color-mix(in srgb, var(--ink) 12%, var(--tone-1));
      --outline: color-mix(in srgb, var(--ink) 48%, var(--sl-surface, #181818));
      --spring: linear(0, 0.147, 0.44, 0.726, 0.934, 1.05, 1.092, 1.088, 1.063, 1.035, 1.012, 0.998, 0.992, 0.991, 0.993, 0.996, 1);
      --spring-default: linear(0, 0.112, 0.332, 0.554, 0.733, 0.86, 0.94, 0.985, 1.007, 1.014, 1.015, 1.012, 1.009, 1.005, 1.003, 1.002, 1);
      accent-color: var(--accent);
    }
    .sl-modal { border: 0; border-radius: 28px; }
    .sl-header { background: var(--sl-bg, #121212); padding: 20px 24px 12px; }
    .sl-title { font-size: 22px; letter-spacing: 0; }
    .sl-tabs { background: var(--sl-bg, #121212); border: 0; gap: 6px; padding: 4px 20px 14px; }
    .sl-tab { min-height: 40px; padding: 8px 16px; border-radius: 20px; background: var(--tone-1); }
    .sl-tab:hover { background: var(--tone-3); }
    .sl-tab[aria-selected="true"] { background: var(--accent); color: var(--sl-accent-fg, #000); border-radius: 12px; }
    .sl-body { padding: 4px 20px 24px; scrollbar-color: var(--outline) transparent; }
    .sl-card { background: var(--tone-1); border: 0; border-radius: 24px; padding: 18px 20px; gap: 14px; }
    .sl-card > strong { font-size: 16px; }
    .sl-label, .sl-hint, .sl-track-meta { font-size: 12px; }
    /* Filled fields with the label inside; the outline marks the boundary, focus thickens it */
    .sl-input, .sl-select, .sl-textarea {
      min-height: 48px; padding: 10px 16px; border: 0; border-radius: 16px; font-size: 14px;
      background-color: var(--tone-3); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ink) 38%, transparent);
    }
    .sl-input::placeholder, .sl-textarea::placeholder { color: color-mix(in srgb, var(--ink) 62%, transparent); }
    :is(.sl-input, .sl-select, .sl-textarea):hover { background-color: color-mix(in srgb, var(--ink) 17%, var(--tone-1)); }
    .sl-overlay :is(.sl-input, .sl-select, .sl-textarea):focus-visible { outline: 2px solid transparent; box-shadow: inset 0 0 0 2px var(--accent); }
    .sl-select {
      appearance: none; padding-inline-end: 44px; cursor: pointer; text-overflow: ellipsis;
      background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(-45deg, transparent 50%, currentColor 50%);
      background-size: 6px 6px; background-position: right 24px center, right 18px center; background-repeat: no-repeat;
    }
    .sl-field:has(> :is(.sl-input, .sl-select, .sl-textarea)) { position: relative; }
    .sl-field:has(> :is(.sl-input, .sl-select, .sl-textarea)) > .sl-label:first-child {
      position: absolute; inset: 9px 16px auto; z-index: 1; pointer-events: none;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; line-height: 14px;
    }
    .sl-field > .sl-label:first-child ~ :is(.sl-input, .sl-select, .sl-textarea) { min-height: 58px; padding-top: 25px; padding-bottom: 8px; }
    .sl-field:focus-within > .sl-label { color: var(--accent); }
    .sl-field > .sl-hint { padding-inline: 16px; }
    .sl-card > .sl-btn { align-self: flex-start; }
    .sl-btn { min-height: 40px; padding: 8px 18px; border: 0; border-radius: 20px; font-size: 13px; background: var(--tone-3); }
    .sl-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--ink) 20%, var(--tone-1)); }
    .sl-btn-sm { min-height: 32px; padding: 6px 14px; border-radius: 16px; font-size: 12px; }
    .sl-btn-primary, .sl-btn[aria-pressed="true"] { background: var(--accent); color: var(--sl-accent-fg, #000); }
    .sl-btn[aria-pressed="true"] { border-radius: 10px; }
    .sl-btn-primary:hover:not(:disabled), .sl-btn[aria-pressed="true"]:hover:not(:disabled) { background: var(--sl-accent-hover, #1ed760); }
    .sl-btn-danger { color: color-mix(in srgb, #ef4444 45%, var(--ink)); background: color-mix(in srgb, #ef4444 18%, var(--tone-1)); }
    .sl-error-box { color: var(--ink); border-radius: 16px; }
    .sl-ok-box { border-radius: 16px; }
    .sl-badge-warn { color: color-mix(in srgb, #f59e0b 55%, var(--ink)); }
    .sl-track-row { background: var(--tone-1); border-radius: 6px; }
    .sl-track-row:first-child { border-radius: 20px 20px 6px 6px; }
    .sl-track-row:last-child { border-radius: 6px 6px 20px 20px; }
    .sl-track-row:only-child { border-radius: 20px; }
    .sl-track-row:hover, .sl-track-row:focus-within { background: var(--tone-2); }
    .sl-cover { border-radius: 14px; background: var(--tone-2); }
    .sl-pencil { width: 24px; height: 24px; }
    .sl-empty { border: 0; border-radius: 24px; background: var(--tone-1); }
    .sl-swatch { width: 32px; height: 32px; border-color: transparent; }
    .sl-swatch[aria-pressed="true"] { border: 3px solid var(--ink); border-radius: 12px; transform: none; }
    .sl-switch-label { min-height: 32px; gap: 14px; }
    .sl-overlay input[type="checkbox"] {
      appearance: none; flex: none; box-sizing: border-box; width: 52px; height: 32px; margin: 0; cursor: pointer;
      border: 2px solid var(--outline); border-radius: 16px; background: var(--tone-1); position: relative;
    }
    .sl-overlay input[type="checkbox"]::before {
      content: ""; position: absolute; left: 2px; top: 2px; width: 24px; height: 24px;
      border-radius: 50%; background: var(--outline); scale: .667;
    }
    .sl-overlay input[type="checkbox"]:checked { background: var(--accent); border-color: var(--accent); }
    .sl-overlay input[type="checkbox"]:checked::before { background: var(--sl-accent-fg, #000); translate: 20px 0; scale: 1; }
    .sl-overlay input[type="checkbox"]:active:not(:disabled)::before { scale: 1.167; }
    .sl-overlay input[type="range"] { appearance: none; width: 100%; height: 44px; margin: 0; background: transparent; cursor: pointer; }
    .sl-overlay input[type="range"]::-webkit-slider-runnable-track {
      height: 16px; border-radius: 8px;
      --rest: color-mix(in srgb, var(--accent) 28%, var(--sl-surface, #181818));
      /* The gap around the handle stays clear of both parts. */
      background:
        linear-gradient(90deg, transparent calc(var(--pos) - 8px), var(--tone-1) 0 calc(var(--pos) + 8px), transparent 0),
        linear-gradient(90deg, var(--rest) var(--from), var(--accent) 0 var(--to), var(--rest) 0);
    }
    .sl-overlay input[type="range"]::-webkit-slider-thumb { appearance: none; width: 4px; height: 44px; margin-top: -14px; border-radius: 2px; background: var(--accent); }
    .sl-overlay input[type="range"]:active::-webkit-slider-thumb { transform: scaleX(.5); }
    .sl-festive .sl-header { position: relative; padding-top: 34px; }
    .sl-festive .sl-header::before {
      content: ""; position: absolute; inset: 0 0 auto; height: 26px; pointer-events: none;
      background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='26'%3E%3Cpath d='M0 3Q40 17 80 3T160 3' fill='none' stroke='%23527365' stroke-width='2'/%3E%3Cpath d='M80 3Q120 17 160 3' fill='none' stroke='%23527365' stroke-width='2'/%3E%3Cg%3E%3Cellipse cx='20' cy='14' rx='4' ry='6' fill='%23f2b84b'/%3E%3Cellipse cx='60' cy='14' rx='4' ry='6' fill='%23e5533d'/%3E%3Cellipse cx='100' cy='14' rx='4' ry='6' fill='%2369b7a8'/%3E%3Cellipse cx='140' cy='14' rx='4' ry='6' fill='%23f6f1e4'/%3E%3C/g%3E%3C/svg%3E") 0 0 repeat-x;
    }
    @media (prefers-reduced-motion: no-preference) {
      body:not(.sl-no-transitions) :is(.sl-btn, .sl-tab, .sl-swatch) { transition: border-radius .35s var(--spring), background-color .18s, color .18s; }
      body:not(.sl-no-transitions) :is(.sl-input, .sl-select, .sl-textarea) { transition: box-shadow .15s, background-color .15s; }
      body:not(.sl-no-transitions) .sl-overlay input[type="checkbox"] { transition: background-color .15s, border-color .15s; }
      body:not(.sl-no-transitions) .sl-overlay input[type="checkbox"]::before { transition: translate .35s var(--spring), scale .35s var(--spring), background-color .15s; }
      body:not(.sl-no-transitions) .sl-overlay input[type="range"]::-webkit-slider-thumb { transition: transform .35s var(--spring); }
      body:not(.sl-no-transitions) .sl-opening { animation: sl-arrive .45s var(--spring-default); }
      body:not(.sl-no-transitions) .sl-enter > * { animation: sl-view .45s var(--spring-default) backwards; }
      .sl-enter > :nth-child(2) { animation-delay: 30ms; }
      .sl-enter > :nth-child(3) { animation-delay: 60ms; }
      .sl-enter > :nth-child(n+4) { animation-delay: 90ms; }
      .sl-btn:active:not(:disabled), .sl-tab:active { transform: none; border-radius: 8px; }
    }
    @media (forced-colors: active) {
      .sl-overlay input[type="checkbox"], .sl-btn, .sl-tab, .sl-input, .sl-select, .sl-textarea { border: 1px solid ButtonText; }
      .sl-overlay input[type="range"] { forced-color-adjust: none; }
      .sl-overlay input[type="checkbox"]::before { background: ButtonText; }
    }
    @media (prefers-reduced-motion: reduce) { .sl-overlay * { animation:none!important; transition:none!important; } }
  ` + EXPRESSIVE_CSS;
  document.head.appendChild(style);
}
