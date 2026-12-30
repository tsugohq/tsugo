import * as Ndb from '@thadeu/ndb'
import { RedisClient } from 'bun'

import Turbo, { type Messenger } from '@tsugo/plugins/turbo'
import * as All from '@tsugo/plugins/turbo'
import { ndb } from '@tsugo/plugins/turbo/ndb'
import { redis } from '@tsugo/plugins/turbo/redis'

const options = { name: 'a' }

/** The real clients fit. Only the typecheck reads this file. */
export const all: Messenger[] = [
  ndb(Ndb.connect(), options),
  Turbo.ndb(Ndb.connect(), options),
  All.ndb(Ndb.connect(), options),

  redis(new RedisClient(), options),
  Turbo.redis(new RedisClient(), options),
  All.redis(new RedisClient(), options),
]
