import 'tsugo/types'

import type { ClowkFlow, ClowkSession } from '@tsugo/clowk/client'

declare global {
  namespace Tsugo {
    interface Session {
      clowk: ClowkSession
      clowkFlow: ClowkFlow
    }
  }
}

export { callback, signIn, signOut, signUp } from '@tsugo/clowk/actions'
export { type Clowk, type ClowkOptions, ClowkUnavailable, type ClowkUser, connectClowk } from '@tsugo/clowk/client'
export { findUser, signedIn } from '@tsugo/clowk/user'
