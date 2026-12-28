import { test } from 'bun:test'

/** A test that depends on the computer: its processes, its signals or its speed. "pnpm check" runs it here, and CI does not. */
export const local = test.skipIf(Boolean(process.env.CI))
