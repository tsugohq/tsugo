import type { Load, Page } from '@tsugo/core'

import { AccountForm } from '@/lib/account_form'

export function load({ errors }: Load) {
  return { errors }
}

export default function SignUpPage({ errors }: Page<typeof load>) {
  return (
    <AccountForm title="Make an account" action="/sign-up" button="Make the account" errors={errors} newPassword>
      You have an account? <a href="/sign-in">Sign in</a>
    </AccountForm>
  )
}
