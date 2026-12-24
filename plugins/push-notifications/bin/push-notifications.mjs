#!/usr/bin/env node
import { createECDH } from 'node:crypto'

if (process.argv[2] === 'keys') {
  const pair = createECDH('prime256v1')

  pair.generateKeys()

  process.stdout.write(`Make the keys one time only. With new keys, each person must turn the notifications on again.

In tsugo.config.ts:

  plugins: [pushNotifications({ publicKey: '${pair.getPublicKey('base64url')}' })]

In .env.local, and in the environment of the server:

  PUSH_PRIVATE_KEY=${pair.getPrivateKey().toString('base64url').padStart(43, 'A')}
  PUSH_CONTACT=mailto:you@example.com
`)
} else {
  console.error('Usage: push-notifications keys')

  process.exitCode = 1
}
