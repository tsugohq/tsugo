import type { Load, Page } from '@tsugo/core'

export function load({ user }: Load<'/account'>) {
  return { user }
}

export default function Account({ user }: Page<typeof load>) {
  return (
    <>
      <h1>Hello, {user.name ?? user.email}</h1>

      <dl>
        <dt>ID</dt>
        <dd>{user.id}</dd>

        <dt>Email</dt>
        <dd>{user.email ?? 'The provider did not send one'}</dd>

        <dt>Verified</dt>
        <dd>{user.email_verified ? 'Yes' : 'No'}</dd>
      </dl>
    </>
  )
}
