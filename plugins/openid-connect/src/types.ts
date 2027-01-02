import type { Secret } from '@tsugo/core/config/define'

/** The person, as the provider describes them. A provider does not always send a name or a picture. */
export type OIDCUser = {
  /** The claim "sub". It stays the same when the person changes the email, so use it to find the account. */
  id: string
  email: string | null

  /** False if the provider does not say it. Do not join accounts by an email that is not verified. */
  email_verified: boolean
  name: string | null

  /** The address of the photo. */
  picture: string | null
}

/** What the session of tsugo keeps. */
export type OIDCSession = {
  user: OIDCUser
  issuer: string
  clientId: string

  /** The name in /auth/sign_in?provider=staff. */
  provider?: string

  /** A hook gave the provider with setOIDCProvider(). */
  isChosen?: true
}

/** A provider that the app knows only when the request arrives, for example from the table of its customers. */
export type OIDCProvider = {
  /** As in its discovery document: https://login.example.com. */
  issuer: string
  clientId: string

  /** Without it, the app is a public client, and only PKCE protects the sign-in. */
  clientSecret?: string

  /** The default is the list in oidc(). */
  scopes?: string[]

  /** More parameters for the page of the provider: { prompt: 'select_account' }. The default is the list in oidc(). */
  params?: Record<string, string>

  /** The public address of the app for this person, if it is not the `url` of the config: https://portal.customer.com. */
  url?: string
}

export type OpenIDConnectOptions = {
  /** The default is env('OIDC_ISSUER'). */
  issuer?: string | Secret

  /** The default is env('OIDC_CLIENT_ID'). */
  clientId?: string | Secret

  /** The default is env('OIDC_CLIENT_SECRET'). Use false for a public client, which has no secret. */
  clientSecret?: Secret | false

  /** The default is ['openid', 'email', 'profile']. */
  scopes?: string[]

  /** More parameters for the page of the provider: { prompt: 'select_account' }. */
  params?: Record<string, string>

  /** Where the routes of the plugin are. The default is '/auth'. */
  path?: string

  /** The page after a sign-in that did not start at a protected page. The default is '/'. */
  afterSignIn?: string

  /** The default is '/'. */
  afterSignOut?: string

  /** The page for a person whose sign-in did not finish. It can show flash.error. The default is '/'. */
  afterError?: string

  /** The sign-out also ends the session at the provider, if it has an address for that. The default is false. */
  endSession?: boolean

  /** No variable of the environment is necessary, because a "before" hook gives the provider of each request with setOIDCProvider(). */
  runtime?: boolean
}

/** The options with their defaults. The build writes them in options.ts, so they have names of variables and never a secret. */
export type Options = Required<OpenIDConnectOptions>

/** An app reads it with session.get("oidc"). */
declare global {
  namespace Tsugo {
    interface Session {
      oidc: OIDCSession
    }
  }
}
