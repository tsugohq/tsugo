import { type Action, redirect } from 'tsugo'

export default function signOut({ session }: Action) {
  session.clear()

  return redirect('/', 303)
}
