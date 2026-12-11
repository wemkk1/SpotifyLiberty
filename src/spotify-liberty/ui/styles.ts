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
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      font-family: var(--font-family, "Spotify Mix UI", system-ui, -apple-system, sans-serif);
      color: var(--spice-text, #ffffff);
    }

    .sl-modal {
      width: min(920px, 100%);
      max-height: min(86vh, 780px);
      background: var(--spice-main, #121212);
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
      background: var(--spice-card, #181818);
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
      color: var(--spice-button, #1db954);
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
      background: rgba(29, 185, 84, 0.16);
      color: var(--spice-button-active, #1ed760);
      white-space: nowrap;
    }

    .sl-badge-muted {
      background: rgba(255, 255, 255, 0.09);
      color: var(--spice-subtext, #b3b3b3);
    }

    .sl-badge-warn {
      background: rgba(245, 158, 11, 0.18);
      color: #fbbf24;
    }

    .sl-tabs {
      display: flex;
      gap: 6px;
      padding: 10px 18px 0;
      background: var(--spice-card, #181818);
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }

    .sl-tab {
      background: transparent;
      border: none;
      border-bottom: 2px solid transparent;
      color: var(--spice-subtext, #b3b3b3);
      padding: 8px 12px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      border-radius: 6px 6px 0 0;
    }

    .sl-tab:hover {
      color: var(--spice-text, #ffffff);
      background: rgba(255, 255, 255, 0.05);
    }

    .sl-tab[aria-selected="true"] {
      color: var(--spice-text, #ffffff);
      border-bottom-color: var(--spice-button, #1db954);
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
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 6px;
      color: var(--spice-text, #ffffff);
      padding: 7px 10px;
      font-size: 13px;
      min-height: 34px;
      box-sizing: border-box;
    }

    .sl-input-grow {
      flex: 1;
      min-width: 180px;
    }

    .sl-select option {
      background: #181818;
      color: #ffffff;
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
      color: var(--spice-text, #ffffff);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }

    .sl-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.15);
    }

    .sl-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .sl-btn-primary {
      background: var(--spice-button, #1db954);
      border-color: transparent;
      color: #000000;
    }

    .sl-btn-primary:hover:not(:disabled) {
      background: var(--spice-button-active, #1ed760);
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
    .sl-dock button:focus-visible,
    .sl-dock input:focus-visible {
      outline: 2px solid var(--spice-button-active, #1ed760);
      outline-offset: 2px;
    }

    .sl-card {
      background: var(--spice-card, #181818);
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
      border-color: var(--spice-button, #1db954);
      background: rgba(29, 185, 84, 0.1);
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
      color: var(--spice-subtext, #b3b3b3);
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
      color: var(--spice-subtext, #b3b3b3);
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
      color: var(--spice-subtext, #b3b3b3);
    }

    .sl-hint {
      font-size: 11px;
      color: var(--spice-subtext, #b3b3b3);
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
      background: rgba(29, 185, 84, 0.14);
      border: 1px solid rgba(29, 185, 84, 0.4);
      color: #bbf7d0;
      font-size: 12px;
    }

    .sl-empty {
      padding: 28px 16px;
      text-align: center;
      color: var(--spice-subtext, #b3b3b3);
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

    .sl-dock {
      position: fixed;
      left: 50%;
      bottom: 94px;
      transform: translateX(-50%);
      z-index: 9500;
      width: min(760px, calc(100vw - 32px));
      background: rgba(24, 24, 24, 0.96);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(29, 185, 84, 0.5);
      border-radius: 12px;
      padding: 10px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
      color: var(--spice-text, #ffffff);
      font-family: var(--font-family, "Spotify Mix UI", system-ui, sans-serif);
    }

    .sl-dock-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sl-dock-controls {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .sl-dock-progress {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 11px;
      color: var(--spice-subtext, #b3b3b3);
      font-variant-numeric: tabular-nums;
    }

    .sl-dock-range {
      flex: 1;
      accent-color: var(--spice-button, #1db954);
      cursor: pointer;
    }
  `;
  document.head.appendChild(style);
}
