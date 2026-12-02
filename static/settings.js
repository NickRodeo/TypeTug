// Player preferences for sound and effects. Saved in this browser only, so they work before and after logging in.
const STORAGE_KEY = "tugtype.settings";

const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const DEFAULT_SETTINGS = {
  keySound: "classic",                          // which typing sound pack to use (see sound.js)
  volume: 0.7,                                  // 0 to 1
  effects: prefersReducedMotion ? "off" : "normal",   // "off", "normal" or "max": particles, word zoom, combo effects
  shake: !prefersReducedMotion,                 // camera shake on the arena
  chat: true,                                   // show the match chat and the speech bubbles
};

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export const settings = loadSettings();

export function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private mode can refuse to save. The settings still work until the page is closed.
  }
}
