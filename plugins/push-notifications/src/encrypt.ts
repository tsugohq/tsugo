import { createCipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto'

import type { Device } from '@tsugo/plugins/push-notifications/types'

/** A push service accepts 4096 bytes. The header, the end mark and the seal use 103 of them. */
export const LARGEST = 4096 - 103

const bytesOf = (text: string) => Buffer.from(text, 'base64url')

/** Encrypts a message for one device, as RFC 8291 says. The push service cannot read it. */
export function encrypt(text: string, { keys }: Device, { salt, privateKey }: { salt: Buffer; privateKey?: Buffer } = { salt: randomBytes(16) }): Uint8Array<ArrayBuffer> {
  const pair = createECDH('prime256v1')

  if (privateKey) {
    pair.setPrivateKey(privateKey)
  } else {
    pair.generateKeys()
  }

  const theirs = bytesOf(keys.p256dh)
  const ours = pair.getPublicKey()

  const derive = (secret: Uint8Array, salt: Uint8Array, info: Uint8Array | string, length: number) => Buffer.from(hkdfSync('sha256', secret, salt, info, length))

  const secret = derive(pair.computeSecret(theirs), bytesOf(keys.auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32)
  const key = derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16)
  const nonce = derive(secret, salt, 'Content-Encoding: nonce\0', 12)

  const cipher = createCipheriv('aes-128-gcm', key, nonce)
  const size = Buffer.alloc(4)

  size.writeUInt32BE(4096)

  // The 2 says that this is the last part.
  const content = [cipher.update(text), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]

  return new Uint8Array(Buffer.concat([salt, size, Buffer.from([ours.length]), ours, ...content]))
}
