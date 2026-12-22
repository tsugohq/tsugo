import type { Action } from 'tsugo'

export default function whoAmI({ user }: Action<undefined, '/notes'>) {
  return { id: user.id, email: user.email }
}
