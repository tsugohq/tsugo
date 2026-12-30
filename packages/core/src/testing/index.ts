import { inject } from 'vitest'

import { createVisitor, findApp, type Visitor } from '@tsugo/core/testing/app/visitor'

export { vitest } from '@tsugo/core/testing/vitest/config'
export type { TestSocket } from '@tsugo/core/testing/app/socket'
export type { Visitor } from '@tsugo/core/testing/app/visitor'

declare module 'vitest' {
  interface ProvidedContext {
    /** Where a test asks for the app. */
    tsugo: string
  }
}

/** Gives the real app, with its actions in TypeScript and Go. Each call is a new person, without a session. */
export async function tsugo(): Promise<Visitor> {
  const starter = inject('tsugo')

  if (!starter) throw new Error('vitest.config.ts must have the plugin: plugins: [vitest()], from "@tsugo/core/testing"')

  return createVisitor(await findApp(starter))
}
