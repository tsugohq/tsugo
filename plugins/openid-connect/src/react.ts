import { useEffect, useSyncExternalStore } from 'react'

import { path } from '@tsugo/plugins/openid-connect/path'
import type { OIDCUser } from '@tsugo/plugins/openid-connect/types'

export type { OIDCUser } from '@tsugo/plugins/openid-connect/types'

/** "error": the app gave no answer, so nobody knows who the person is. */
export type Status = 'loading' | 'signed-in' | 'signed-out' | 'error'

type State = { status: Status; user: OIDCUser | null }

export type SignInOptions = {
  /** A page of the app. The default is the page of now. */
  returnTo?: string

  /** A name for the hook of the app, which reads it with oidcProviderName(ctx). */
  provider?: string
}

const LOADING: State = { status: 'loading', user: null }

/** All the islands of a page share one answer. */
let state = LOADING
let request: Promise<void> | undefined

const listeners = new Set<() => void>()

const stateOf = (user: OIDCUser | null): State => ({ status: user ? 'signed-in' : 'signed-out', user })

function load() {
  request ??= read().then(next => {
    state = next

    // The next island that appears tries again.
    if (next.status === 'error') request = undefined

    for (const tell of listeners) tell()
  })
}

async function read(): Promise<State> {
  try {
    const response = await fetch(`${path}/user`, { headers: { accept: 'application/json' } })

    if (!response.ok) return { status: 'error', user: null }

    return stateOf(((await response.json()) as { user: OIDCUser | null }).user)
  } catch {
    return { status: 'error', user: null }
  }
}

function subscribe(tell: () => void) {
  listeners.add(tell)

  return () => void listeners.delete(tell)
}

/** The provider is another site, so this is a normal load, also with Turbo. */
export function signIn({ returnTo = location.pathname + location.search, provider }: SignInOptions = {}): void {
  location.assign(`${path}/sign_in?${new URLSearchParams({ return_to: returnTo, ...(provider && { provider }) })}`)
}

/** Sends a form, because the sign-out can end at the page of the provider. */
export function signOut(): void {
  const form = document.createElement('form')

  form.method = 'post'
  form.action = `${path}/sign_out`
  form.dataset.turbo = 'false'

  document.body.append(form)
  form.submit()
}

/**
 * The person who signed in, and the two functions for the buttons.
 *
 * Without a value, it asks the app one time. With the `user` of `load`, the first HTML is already correct, and there is no request.
 *
 * @example
 * const oidc = useOIDC()
 *
 * if (oidc.status === 'signed-out') return <button onClick={() => oidc.signIn()}>Sign in</button>
 */
export function useOIDC(first?: OIDCUser | null) {
  const shared = useSyncExternalStore(subscribe, () => state, () => LOADING)
  const isGiven = first !== undefined

  useEffect(() => {
    if (!isGiven) load()
  }, [isGiven])

  const { status, user } = isGiven ? stateOf(first) : shared

  return { status, user, signIn, signOut }
}
