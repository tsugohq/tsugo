import { type OIDCUser, useOIDC } from '@tsugo/plugins/openid-connect/react'

export default function PersonMenu({ user: first }: { user: OIDCUser | null }) {
  const { user, signIn, signOut } = useOIDC(first)

  if (!user) return <button onClick={() => signIn({ returnTo: '/account' })}>Sign in</button>

  return (
    <div className="person">
      {user.picture && <img src={user.picture} alt="" width={32} height={32} referrerPolicy="no-referrer" />}

      <span>{user.name ?? user.email}</span>

      <button onClick={signOut}>Sign out</button>
    </div>
  )
}
