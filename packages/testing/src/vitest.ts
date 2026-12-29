import { inject } from 'vitest'

import { createVisitor, findApp, type Visitor } from '@tsugo/testing/app/visitor'

export type { TestSocket } from '@tsugo/testing/app/socket'
export type { Visitor } from '@tsugo/testing/app/visitor'

declare module 'vitest' {
  interface ProvidedContext {
    /** Where a test asks for the app. */
    tsugo: string
  }
}

/** Gives the real app, with its actions in TypeScript and Go. Each call is a new person, without a session. */
export async function tsugo(): Promise<Visitor> {
  const starter = inject('tsugo')

  if (!starter) throw new Error('vitest.config.ts must have the plugin: plugins: [tsugo()], from "@tsugo/testing/vitest/config"')

  return createVisitor(await findApp(starter))
}
