/** The messages of the live pages stay in the memory of the server. With one copy of the server, you need nothing more. */
export default undefined

// With two or more copies, use one of these in place of the line above. A live change then goes to all of them.
// More: https://tsugo.dev/docs/turbo/servers

// Redis. The client comes with Bun, and reads REDIS_URL.
//
// import Turbo from '@tsugo/plugins/turbo'
// import { RedisClient } from 'bun'
//
// export default Turbo.redis(new RedisClient(), { name: 'my-app' })

// ndb. Install @thadeu/ndb. The client reads NDB_URL.
//
// import * as Ndb from '@thadeu/ndb'
// import Turbo from '@tsugo/plugins/turbo'
//
// export default Turbo.ndb(Ndb.connect(), { name: 'my-app' })
