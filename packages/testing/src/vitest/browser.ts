import { builtinEnvironments } from 'vitest/runtime'

/** Gives this test file a browser, if it has none. It must run before React starts. */
if (typeof document === 'undefined') await builtinEnvironments['happy-dom'].setup(globalThis, {})
