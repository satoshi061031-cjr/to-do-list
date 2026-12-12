// Inline copies of the supplied SVGs inherit currentColor in browsers and native WebViews.
// tests/design-tokens.test.js checks the paths and paint against the standalone files.
window.DayflyGhost = Object.freeze({
  outline: `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
  <path d="M14 4.5c-4.6 0-7.8 3.4-7.8 8v9.4c0 .7.8 1.1 1.4.7l2-1.4c.5-.4 1.2-.4 1.7 0l1.9 1.4c.5.4 1.1.4 1.6 0l1.9-1.4c.5-.4 1.2-.4 1.7 0l2 1.4c.6.4 1.4 0 1.4-.7v-9.4c0-4.6-3.2-8-7.8-8Z"/>
  <circle cx="11.5" cy="12.2" r="1.1" fill="currentColor" stroke="none"/>
  <circle cx="16.5" cy="12.2" r="1.1" fill="currentColor" stroke="none"/>
</svg>`,
  assistant: `<svg class="todo-agent-portrait" width="48" height="48" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
  <path d="M24 8c-7.8 0-13.2 5.7-13.2 13.5v15.4c0 1.2 1.3 1.9 2.3 1.2l3.4-2.4c.9-.6 2.1-.6 3 0l3.2 2.3c.8.6 1.8.6 2.6 0l3.2-2.3c.9-.6 2.1-.6 3 0l3.4 2.4c1 .7 2.3 0 2.3-1.2V21.5C37.2 13.7 31.8 8 24 8Z" fill="currentColor" fill-opacity="0.08"/>
  <circle cx="19.6" cy="21" r="1.6" fill="currentColor" stroke="none"/>
  <circle cx="28.4" cy="21" r="1.6" fill="currentColor" stroke="none"/>
  <path d="M22.2 25.4c1 .8 2.6.8 3.6 0" stroke-width="1.35" opacity="0.62"/>
</svg>`,
});
