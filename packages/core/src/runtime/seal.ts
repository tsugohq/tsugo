import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

import { TsugoError } from '@tsugo/core/errors'

const CIPHER = 'aes-256-gcm'
const IV = 12
const TAG = 16

/** Characters. */
const SHORTEST = 32

export type Sealer = {
  seal: (value: unknown) => Promise<string>

  /** Gives null if another key made the text, or if somebody changed it. */
  open: (text: string) => Promise<unknown>
}

/** "place" is a part of the proof, for example the name of a cookie. A text of one place does not open in another. */
type Keeper = { seal: (value: unknown, place?: string) => string; open: (text: string, place?: string) => unknown }

/** During a change of the key, the old one still opens what it made, and only the new one makes values. */
export type Secrets = { now: string; old?: string }

/** Reads the two variables of the environment. */
export function readSecrets({ SESSION_SECRET: now, SESSION_SECRET_OLD: old }: Record<string, string | undefined>): Secrets {
  if (!now) throw new TsugoError('SESSION_SECRET has no value. Make one with: openssl rand -hex 32')

  if (now.length < SHORTEST) throw new TsugoError(`SESSION_SECRET must have ${SHORTEST} characters or more. Make one with: openssl rand -hex 32`)

  if (old && old.length < SHORTEST) throw new TsugoError(`SESSION_SECRET_OLD has less than ${SHORTEST} characters, so it was never a SESSION_SECRET. Write the complete old value, or remove the variable.`)

  return { now, ...(old && { old }) }
}

/** Encrypts values with AES-256-GCM, so that a browser can keep them but cannot read or change them. */
export const createEncrypter = (secrets: Secrets, purpose: string) => withOld(encrypterOf, secrets, purpose)

/** Signs values with HMAC-SHA256. A browser can read them, but it cannot change them. */
export const createSigner = (secrets: Secrets, purpose: string) => withOld(signerOf, secrets, purpose)

function withOld(make: (secret: string, purpose: string) => Keeper, { now, old }: Secrets, purpose: string): Keeper {
  const keeper = make(now, purpose)

  if (!old) return keeper

  const before = make(old, purpose)

  return { seal: keeper.seal, open: (text, place) => keeper.open(text, place) ?? before.open(text, place) }
}

function encrypterOf(secret: string, purpose: string): Keeper {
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

function signerOf(secret: string, purpose: string): Keeper {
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
export async function createSealer(secrets: Secrets, purpose: string): Promise<Sealer> {
  const { seal, open } = createEncrypter(secrets, purpose)

  return { seal: async value => seal(value), open: async text => open(text) }
}

/** Each purpose has its own key, and all of them come from one secret. */
const keyOf = (secret: string, purpose: string) => Buffer.from(hkdfSync('sha256', secret, '', purpose, 32))
