import { encrypt, LARGEST } from '@tsugo/plugins/push-notifications/encrypt'
import { createSigner } from '@tsugo/plugins/push-notifications/sign'
import type { Device, Message, Result } from '@tsugo/plugins/push-notifications/types'

type Fetch = (url: string, init: BunFetchRequestInit) => Promise<Response>

const DAY = 24 * 60 * 60
const TIMEOUT = 10_000

/** Bytes. */
const LONGEST_REASON = 200

/** So many requests at the same time. */
const LANES = 50

/** "read" gives the environment. It runs at each send, so an app without the keys can start. */
export function createPush(read: () => Record<string, string | undefined>, send: Fetch = fetch) {
  return {
    /** Sends a message to one device or to many. A device that fails does not stop the others. */
    async send<D extends Device>(to: D | D[], message: Message): Promise<Result<D>> {
      const { PUSH_PRIVATE_KEY, PUSH_CONTACT } = read()

      if (!PUSH_PRIVATE_KEY || !PUSH_CONTACT) throw new Error('PUSH_PRIVATE_KEY and PUSH_CONTACT must have a value. Make the keys with: push-notifications keys')

      const { ttl = DAY, urgency = 'high', ...content } = message
      const text = JSON.stringify(content)

      if (Buffer.byteLength(text) > LARGEST) throw new Error(`The message is too large: ${Buffer.byteLength(text)} bytes, and the limit is ${LARGEST}`)

      const authorize = createSigner(PUSH_PRIVATE_KEY, PUSH_CONTACT)
      const result: Result<D> = { sent: [], gone: [], failed: [] }

      const sendOne = async (device: D) => {
        checkAddress(device.endpoint)

        const response = await send(device.endpoint, {
          method: 'POST',
          headers: { 'authorization': authorize(device.endpoint), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', 'ttl': String(ttl), urgency },
          body: encrypt(text, device),
          redirect: 'manual',

          // The address is from a person. A small compressed answer can be very large.
          decompress: false,
          signal: AbortSignal.timeout(TIMEOUT),
        })

        const isGone = response.status === 404 || response.status === 410

        if (!response.ok && !isGone) throw new Error(`The push service answered ${response.status}: ${await readStart(response)}`)

        void response.body?.cancel()

        return (isGone ? result.gone : result.sent).push(device)
      }

      const queue = (Array.isArray(to) ? to : [to]).values()

      const work = async () => {
        for (const device of queue) {
          try {
            await sendOne(device)
          } catch (error) {
            result.failed.push({ device, error: error as Error })
          }
        }
      }

      await Promise.all(Array.from({ length: LANES }, work))

      return result
    },
  }
}

/** The first letters of an answer. The rest never arrives. */
async function readStart({ body }: Response): Promise<string> {
  const reader = body?.getReader()
  const { value } = (await reader?.read()) ?? {}

  void reader?.cancel()

  return new TextDecoder().decode(value?.slice(0, LONGEST_REASON))
}

/** The address comes from a browser, so it must not bring this server to a private network. */
function checkAddress(endpoint: string) {
  const url = URL.canParse(endpoint) ? new URL(endpoint) : undefined

  if (url?.protocol !== 'https:' || url.port || !/\.[a-z][a-z\d-]*$/.test(url.hostname) || /\.(local|localhost|internal)$/.test(url.hostname)) throw new Error('The address of the device is not one of a push service')
}
