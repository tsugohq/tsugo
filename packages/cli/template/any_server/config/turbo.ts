import Turbo from '@tsugo/turbo'
import { RedisClient } from 'bun'

/**
 * How a live change goes to all the copies of the server. One copy needs nothing. For two or more, give REDIS_URL to each one.
 * For ndb or another system: https://tsugo.dev/docs/turbo/servers
 */
export default process.env.REDIS_URL ? Turbo.redis(new RedisClient(), { name: 'my-app' }) : undefined
