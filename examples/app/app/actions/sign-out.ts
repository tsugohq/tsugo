import { type Action, redirect } from '@tsugo/core'

export default function signOut({ session }: Action) {
  session.clear()

  return redirect('/', 303)
}
