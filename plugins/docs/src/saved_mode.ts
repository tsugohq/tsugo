/** Before the first paint, so that a page does not start in the other mode. */
export const SAVED_MODE = `{ const mode = localStorage.getItem('tsugo-docs-mode'); if (mode) document.documentElement.style.colorScheme = mode }`
