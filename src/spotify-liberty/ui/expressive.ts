/**
 * Material 3 Expressive look for the Spotify shell. Active only under `body.sl-m3e`,
 * so the classic interface stays untouched.
 */
const WAVE = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='12'%3E%3Cpath d='M-20 6Q-10 0 0 6T20 6T40 6T60 6' fill='none' stroke='%23000' stroke-width='4'/%3E%3C/svg%3E")`;

export const EXPRESSIVE_CSS = `
body.sl-m3e {
  --m3-accent: var(--sl-accent, #1db954);
  --m3-on-accent: var(--sl-accent-fg, #000);
  --m3-bg: color-mix(in srgb, var(--m3-accent) 5%, var(--sl-bg, #121212));
  --m3-panel: color-mix(in srgb, var(--m3-accent) 7%, var(--sl-surface, #181818));
  --m3-high: color-mix(in srgb, var(--m3-accent) 18%, var(--sl-surface, #181818));
  --m3-hover: color-mix(in srgb, var(--sl-text, #fff) 9%, transparent);
  /* M3 Expressive springs sampled into linear(): fast spatial (0.6, 800), default spatial (0.8, 380). */
  --m3-fast: .35s linear(0, 0.147, 0.44, 0.726, 0.934, 1.05, 1.092, 1.088, 1.063, 1.035, 1.012, 0.998, 0.992, 0.991, 0.993, 0.996, 1);
  --m3-default: .45s linear(0, 0.112, 0.332, 0.554, 0.733, 0.86, 0.94, 0.985, 1.007, 1.014, 1.015, 1.012, 1.009, 1.005, 1.003, 1.002, 1);
  /* Colour and opacity use the effects spring, which never overshoots. */
  --m3-effects: .15s cubic-bezier(.31, .94, .34, 1);

  .Root__top-container {
    --panel-gap: 12px;
    background: var(--m3-bg);
  }
  .Root__globalNav, .Root__now-playing-bar, .Root__nav-bar { background: transparent; }

  /* Detached panels */
  .Root__main-view, .Root__nav-bar, .main-yourLibraryX-entryPoints,
  .Root__right-sidebar > :not(.LayoutResizer__resize-bar), .Root__right-sidebar aside {
    border-radius: 28px !important;
  }
  /* Spotify draws a 47% black plate behind the native window buttons; this cancels it out. */
  .Root__globalNav::after {
    content: "";
    position: fixed;
    top: 0;
    right: 0;
    width: 135px;
    height: 64px;
    backdrop-filter: brightness(2.12);
    pointer-events: none;
  }
  .Root__main-view, .Root__nav-bar, .Root__right-sidebar { --background-base: var(--m3-panel) !important; }
  .Root__right-sidebar aside { clip-path: inset(0 round 28px); }
  .Root__cinema-view:not(.Root__cinema-view--controls-hidden) { --cinema-container-radius: 28px; }
  .Root__cinema-view { outline-color: var(--m3-bg); }

  /* Player pill */
  .main-nowPlayingBar-container {
    background: var(--m3-panel);
    border-radius: 44px !important;
    box-shadow: 0 6px 20px rgb(0 0 0 / .28);
  }
  .main-nowPlayingBar-nowPlayingBar { height: 84px !important; padding-inline: 14px 24px; }
  .main-nowPlayingBar-left :is([data-testid="cover-art-image"], .cover-art, .cover-art-image) { border-radius: 16px !important; }

  .player-controls__buttons { gap: 6px; margin-bottom: 4px; align-items: center; }
  .player-controls__left, .player-controls__right { gap: 6px; }
  .player-controls__buttons button {
    min-width: 40px !important;
    height: 40px !important;
    border-radius: 20px !important;
  }
  .player-controls__buttons button:not([data-testid="control-button-playpause"]) { background: var(--m3-high) !important; }
  .player-controls__buttons button[aria-checked="true"], .player-controls__buttons button[aria-checked="mixed"] {
    background: var(--m3-accent) !important;
    color: var(--m3-on-accent) !important;
    border-radius: 12px !important;
  }
  .player-controls__buttons button[aria-checked="true"] svg, .player-controls__buttons button[aria-checked="mixed"] svg { fill: currentColor; color: inherit; }
  [data-testid="control-button-playpause"] > span:first-child {
    --background-base: var(--m3-accent) !important;
    --text-base: var(--m3-on-accent) !important;
    background: var(--m3-accent) !important;
    color: var(--m3-on-accent) !important;
    width: 68px !important;
    height: 40px !important;
    border-radius: 20px !important;
  }
  &.sl-playing [data-testid="control-button-playpause"] > span:first-child { border-radius: 12px !important; }
  /* A pressed button grows and squeezes its neighbours. */
  .player-controls__buttons button:not([data-testid="control-button-playpause"]):active { min-width: 54px !important; border-radius: 8px !important; }
  .player-controls__buttons:has(button:active) button:not(:active) { scale: .9 .96; }
  [data-testid="control-button-playpause"]:active > span:first-child { width: 80px !important; border-radius: 8px !important; }

  /* Wavy progress: the wave is the played part, the line is the rest. */
  .playback-bar .progress-bar { --progress-bar-height: 12px; }
  .playback-bar .x-progressBar-progressBarTrack { background: transparent; }
  .playback-bar .x-progressBar-progressFillColor { display: none; }
  .playback-bar .x-progressBar-fillColor { background: none !important; position: relative; overflow: hidden; }
  .playback-bar .x-progressBar-fillColor::before {
    content: "";
    position: absolute;
    inset: 0 0 0 -40px;
    background: var(--m3-accent);
    opacity: 0;
    scale: 1 .3;
    -webkit-mask: ${WAVE} 0 0 / 40px 12px repeat-x;
    mask: ${WAVE} 0 0 / 40px 12px repeat-x;
  }
  /* On pause the wave settles into a flat line. */
  .playback-bar .x-progressBar-fillColor::after {
    content: "";
    position: absolute;
    inset: 4px 0;
    border-radius: 2px;
    background: var(--m3-accent);
  }
  &.sl-playing .playback-bar .x-progressBar-fillColor::before { opacity: 1; scale: 1; }
  &.sl-playing .playback-bar .x-progressBar-fillColor::after { opacity: 0; }
  /* Lives in Spotify's unused hover layer and moves with the same transition as the wave. */
  .playback-bar .x-progressBar-sliderArea:first-child::before {
    content: "";
    position: absolute;
    left: 4px;
    top: 4px;
    width: 100%;
    transform: translateX(var(--progress-bar-transform));
    transition: transform var(--progress-bar-duration, 0ms) linear;
    height: 4px;
    border-radius: 2px;
    background: color-mix(in srgb, var(--sl-text, #fff) 28%, transparent);
  }

  .playback-bar .x-progressBar-sliderArea::after {
    content: "";
    position: absolute;
    right: 0;
    top: 4px;
    width: 4px;
    height: 4px;
    border-radius: 2px;
    background: var(--m3-accent);
  }

  /* Library: tonal rows, tightly grouped */
  .main-yourLibraryX-header { box-shadow: none !important; background: transparent; }
  .main-yourLibraryX-listItem { padding-block: 1px; }
  .main-yourLibraryX-listItem [data-encore-id="listRow"] {
    background: color-mix(in srgb, var(--m3-high) 45%, transparent);
    border-radius: 8px !important;
    overflow: hidden;
  }
  .main-yourLibraryX-listItem [data-encore-id="listRow"]:is(:hover, :active) { background: var(--m3-high); border-radius: 16px !important; }
  .main-yourLibraryX-listItem[aria-selected="true"] [data-encore-id="listRow"] {
    background: color-mix(in srgb, var(--m3-accent) 28%, var(--m3-panel));
    border-radius: 16px !important;
  }
  .main-yourLibraryX-listItem img:not([class*="circular"], [style*="50%"]) { border-radius: 8px; }

  /* Chips: a selected chip turns from a pill into a rounded square */
  [data-encore-id="chip"] > span:first-child, [data-encore-id="chip"][class*="chip__inner"] {
    background: var(--m3-high);
    border-radius: 18px;
  }
  [data-encore-id="chip"][aria-checked="true"] > span:first-child, [data-encore-id="chip"][aria-pressed="true"] > span:first-child {
    background: var(--m3-accent) !important;
    color: var(--m3-on-accent) !important;
    border-radius: 12px;
  }

  /* Home: shortcuts, cards, covers */
  .main-home-homeHeader { background-image: linear-gradient(color-mix(in srgb, var(--m3-accent) 22%, transparent), var(--background-base)); }
  .view-homeShortcutsGrid-shortcut { background: var(--m3-high); border-radius: 16px; }
  .view-homeShortcutsGrid-shortcut:is(:hover, :focus-within) { background: color-mix(in srgb, var(--m3-accent) 32%, var(--m3-panel)); }
  .view-homeShortcutsGrid-shortcut .view-homeShortcutsGrid-imageWrapper { box-shadow: none; }
  .main-card-card, [data-encore-id="card"] { border-radius: 20px !important; }
  [data-encore-id="card"]:hover { background: var(--m3-hover); }
  .main-cardImage-imageWrapper { --card-image-radius: 12px; box-shadow: none; }
  :is(.main-cardImage-imageWrapper, .main-cardImage-image, [data-encore-id="cardImage"], [data-encore-id="card"] img):not(.main-cardImage-circular, .main-cardImage-circular *, [class*="circular"]) { border-radius: 12px; }
  .main-entityHeader-image:not(.main-entityHeader-circle), .main-entityHeader-imageContainer:not(:has(.main-entityHeader-circle)) { border-radius: 28px; }

  /* Lists, search */
  .main-trackList-trackListRow { border-radius: 16px; }
  .main-trackList-trackListRow:hover { background: var(--m3-hover); }
  .main-globalNav-searchContainer form > * { border-radius: 28px; }

  @media (prefers-reduced-motion: no-preference) {
    &:not(.sl-no-transitions) {
      .player-controls__buttons button {
        transition: min-width var(--m3-fast), scale var(--m3-fast), border-radius var(--m3-fast), background-color var(--m3-effects), color var(--m3-effects) !important;
      }
      [data-testid="control-button-playpause"] > span:first-child {
        transition: width var(--m3-fast), border-radius var(--m3-fast), background-color var(--m3-effects) !important;
      }
      :is(.Root__globalNav, .main-nowPlayingBar-right, .main-nowPlayingBar-left, .Root__nav-bar, .Root__right-sidebar, .Root__main-view) button {
        transition: scale var(--m3-fast), color var(--m3-effects), background-color var(--m3-effects), opacity var(--m3-effects);
      }
      :is(.Root__globalNav, .main-nowPlayingBar-right, .main-nowPlayingBar-left, .Root__nav-bar, .Root__right-sidebar, .Root__main-view) button:active { scale: .88; }
      .main-yourLibraryX-listItem [data-encore-id="listRow"], .view-homeShortcutsGrid-shortcut, [data-encore-id="card"], .main-card-card {
        transition: scale var(--m3-fast), border-radius var(--m3-fast), background-color var(--m3-effects);
      }
      :is(.main-yourLibraryX-listItem [data-encore-id="listRow"], .view-homeShortcutsGrid-shortcut, [data-encore-id="card"], .main-card-card):active { scale: .96; }
      [data-encore-id="chip"] > span:first-child { transition: border-radius var(--m3-fast), background-color var(--m3-effects); }
      .main-trackList-trackListRow { transition: scale var(--m3-fast), background-color var(--m3-effects); }
      .main-trackList-trackListRow:active { scale: .985; }
      .Root__right-sidebar aside { animation: sl-m3e-side var(--m3-default) backwards; }
      .main-nowPlayingBar-container { animation: sl-m3e-rise var(--m3-default) backwards; }
      .playback-bar .x-progressBar-fillColor::before { animation: sl-m3e-wave 2s linear infinite paused; transition: scale var(--m3-default), opacity var(--m3-effects); }
      .playback-bar .x-progressBar-fillColor::after { transition: opacity var(--m3-effects); }
      &.sl-playing .playback-bar .x-progressBar-fillColor::before { will-change: transform; animation-play-state: running; }
      .main-view-container__scroll-node-child main > * { animation: sl-m3e-page var(--m3-default) backwards; }
      .main-contextMenu-menu { animation: sl-m3e-menu var(--m3-fast) backwards; }
    }
  }
}
@keyframes sl-m3e-side { from { opacity: 0; translate: 32px 0; } }
@keyframes sl-m3e-page { from { opacity: 0; translate: 0 24px; } }
@keyframes sl-m3e-menu { from { opacity: 0; scale: .9; } }
@keyframes sl-m3e-rise { from { opacity: 0; translate: 0 40px; } }
/* One wavelength, transform only: runs on the compositor and never repaints. */
@keyframes sl-m3e-wave { to { transform: translateX(40px); } }
`;
