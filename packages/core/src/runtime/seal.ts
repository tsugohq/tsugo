import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

import { TsugoError } from '@tsugo/core/errors'

const CIPHER = 'aes-256-gcm'
const IV = 12
const TAG = 16

export type Sealer = {
  seal: (value: unknown) => Promise<string>

  /** Gives null if another key made the text, or if somebody changed it. */
  open: (text: string) => Promise<unknown>
}

/** "place" is a part of the proof, for example the name of a cookie. A text of one place does not open in another. */
type Keeper = { seal: (value: unknown, place?: string) => string; open: (text: string, place?: string) => unknown }

/** Encrypts values with AES-256-GCM, so that a browser can keep them but cannot read or change them. */
export function createEncrypter(secret: string, purpose: string): Keeper {
  const key = keyOf(secret, purpose)

  return {
    seal(value, place = '') {
      const iv = randomBytes(IV)
      const cipher = createCipheriv(CIPHER, key, iv).setAAD(Buffer.from(place))

      return Buffer.concat([iv, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]).toString('base64url')
    },

    open(text, place = '') {
      try {
        const all = Buffer.from(text, 'base64url')
        const decipher = createDecipheriv(CIPHER, key, all.subarray(0, IV), { authTagLength: TAG }).setAAD(Buffer.from(place)).setAuthTag(all.subarray(-TAG))

        return JSON.parse(decipher.update(all.subarray(IV, -TAG)).toString() + decipher.final().toString())
      } catch {
        return null
      }
    },
  }
}

/** Signs values with HMAC-SHA256. A browser can read them, but it cannot change them. */
export function createSigner(secret: string, purpose: string): Keeper {
  const key = keyOf(secret, purpose)
  const proofOf = (text: string, place: string) => createHmac('sha256', key).update(`${place}.${text}`).digest()

  return {
    seal(value, place = '') {
      const text = Buffer.from(JSON.stringify(value)).toString('base64url')

      return `${text}.${proofOf(text, place).toString('base64url')}`
    },

    open(all, place = '') {
      const [text = '', proof = ''] = all.split('.')
      const correct = proofOf(text, place)
      const given = Buffer.from(proof, 'base64url')

      if (given.length !== correct.length || !timingSafeEqual(given, correct)) return null

      return JSON.parse(Buffer.from(text, 'base64url').toString())
    },
  }
}

/** The same work for a plugin. */
export async function createSealer(secret: string, purpose: string): Promise<Sealer> {
  const { seal, open } = createEncrypter(secret, purpose)

  return { seal: async value => seal(value), open: async text => open(text) }
}

/** Each purpose has its own key, and all of them come from one secret. */
function keyOf(secret: string, purpose: string): Buffer {
  if (secret.length < 32) throw new TsugoError('SESSION_SECRET must have 32 characters or more. Make one with: openssl rand -hex 32')

  return Buffer.from(hkdfSync('sha256', secret, '', purpose, 32))
}
