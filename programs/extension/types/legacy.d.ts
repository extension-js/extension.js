// Extension.js types for a project that brings an @types/chrome release that
// leaves the browser global untyped. extension-env.d.ts loads both.
/// <reference path="./base.d.ts" />

declare global {
  // Firefox, Safari and Chromium 148 onward ship the browser global natively.
  // The opt-in webextension-polyfill provides it on an older Chromium.
  const browser: typeof import('webextension-polyfill')
}

export {}
