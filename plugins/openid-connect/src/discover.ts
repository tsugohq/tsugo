import { allowInsecureRequests, type ClientAuth, ClientSecretBasic, ClientSecretPost, type Configuration, discovery, enableNonRepudiationChecks, None } from 'openid-client'

import type { Chosen } from '@tsugo/plugins/openid-connect/provider'

/** The addresses and the keys of a provider almost never change. */
const LIFE = 60 * 60 * 1000

/** An app for many customers has many providers, and the memory must not grow without an end. */
const MOST = 500

/** Seconds. */
const TIMEOUT = 10

type Known = { until: number; config: Promise<Configuration> }

const known = new Map<string, Known>()

/** Reads the discovery document of the provider, and keeps it for an hour. */
export function discover(provider: Chosen): Promise<Configuration> {
  const { issuer, clientId, clientSecret } = provider
  const key = JSON.stringify([issuer, clientId, clientSecret])
  const old = known.get(key)

  if (old && old.until > Date.now()) return old.config

  const config = read(provider)

  known.delete(key)
  known.set(key, { config, until: Date.now() + LIFE })

  if (known.size > MOST) known.delete(known.keys().next().value!)

  // The next person tries again.
  config.catch(() => {
    if (known.get(key)?.config === config) known.delete(key)
  })

  return config
}

async function read({ issuer, clientId, clientSecret, url }: Chosen): Promise<Configuration> {
  if (!URL.canParse(issuer)) throw new Error(`OpenID Connect: the issuer "${issuer}" is not an address. Write it as in this example: https://login.example.com`)

  const isOpen = new URL(issuer).protocol === 'http:'

  // Another person in the network could read the secret and change the answer.
  if (isOpen && !url.startsWith('http:')) throw new Error(`OpenID Connect: the issuer "${issuer}" needs https. With http, it works only for an app that also has http, as in dev.`)

  const execute = [enableNonRepudiationChecks, ...(isOpen ? [allowInsecureRequests] : [])]

  try {
    return await discovery(new URL(issuer), clientId, undefined, clientSecret ? withSecret(clientSecret) : None(), { execute, timeout: TIMEOUT })
  } catch (cause) {
    throw new Error(`OpenID Connect: ${issuer} gave no correct answer at /.well-known/openid-configuration. Is the issuer correct?`, { cause })
  }
}

/** A provider says where it accepts the secret. Without that, the standard says: in the header. */
function withSecret(secret: string): ClientAuth {
  const basic = ClientSecretBasic(secret)
  const post = ClientSecretPost(secret)

  return (server, ...rest) => (server.token_endpoint_auth_methods_supported?.includes('client_secret_basic') ?? true ? basic : post)(server, ...rest)
}
