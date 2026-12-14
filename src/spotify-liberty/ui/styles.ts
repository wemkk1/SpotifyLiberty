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
    }
    @keyframes sl-arrive { from { opacity:0; transform:translateY(12px); } }
    @media (prefers-reduced-motion: no-preference) {
      body:not(.sl-no-transitions) .sl-overlay { animation: sl-arrive 220ms ease-out; }
      .sl-pencil { transition:opacity .15s ease; }
      body:not(.sl-no-transitions) :is(.sl-track-row, .sl-cover img, .sl-tab, .sl-btn) { transition: background-color .18s, transform .2s, color .18s; }
      body:not(.sl-no-transitions) .sl-track-row:hover .sl-cover img { transform:scale(1.06); }
      .sl-btn:active { transform:scale(.96); }
    }
    .sl-track-star { color:var(--sl-accent,#ffca66); margin-inline-start:5px; font-size:12px; cursor:help; flex-shrink:0; }
    #sl-native-lyrics-overlay-sidebar { max-height:380px; overflow-y:auto; padding:16px; }
    #sl-native-lyrics-overlay-sidebar .sl-lyric-line { font-size:20px; line-height:1.5; padding:6px 0; }
    @media (prefers-reduced-motion: reduce) { .sl-overlay * { animation:none!important; transition:none!important; } }
  `;
  document.head.appendChild(style);
}
