import type { Load, Page } from 'tsugo'

export function load({ user }: Load<'/notes'>) {
  return { email: user.email }
}

export default function NotesPage({ email }: Page<typeof load>) {
  return <p>{`Notes of ${email}`}</p>
}
