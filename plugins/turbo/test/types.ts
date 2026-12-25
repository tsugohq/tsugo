import { connect } from '@thadeu/ndb'
import { RedisClient } from 'bun'

import { type Messenger, Turbo } from '@tsugo/turbo'
import { ndb } from '@tsugo/turbo/ndb'
import { redis } from '@tsugo/turbo/redis'

/** The real clients fit. Only the typecheck reads this file. */
export const all: Messenger[] = [ndb(connect(), { name: 'a' }), redis(new RedisClient(), { name: 'a' })]
export { Turbo }
