import type { ReactNode } from 'react'
import type { Errors } from '@tsugo/core'

type Props = { title: string; action: string; button: string; newPassword?: boolean; errors: Errors; children: ReactNode }

/** Works without JavaScript: the server sends the browser back here with the errors. */
export function AccountForm({ title, action, button, newPassword = false, errors, children }: Props) {
  return (
    <section className="card">
      <title>{title}</title>

      <h1>{title}</h1>

      <form method="post" action={action}>
        <Field name="email" type="email" label="Email" autoComplete="email" errors={errors.email} />

        <Field
          name="password"
          type="password"
          label="Password"
          autoComplete={newPassword ? 'new-password' : 'current-password'}
          errors={errors.password}
        />

        <button className="button">{button}</button>
      </form>

      <p className="hint">{children}</p>
    </section>
  )
}

type FieldProps = { name: string; type: string; label: string; autoComplete: string; errors?: string[] }

function Field({ name, type, label, autoComplete, errors }: FieldProps) {
  const errorId = `${name}-error`

  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>

      <input
        id={name}
        name={name}
        type={type}
        autoComplete={autoComplete}
        aria-invalid={Boolean(errors)}
        aria-describedby={errors && errorId}
        required
      />

      {errors && <p id={errorId} className="error">{errors.join('. ')}</p>}
    </div>
  )
}
