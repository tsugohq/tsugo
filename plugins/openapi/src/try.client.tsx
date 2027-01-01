import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'

import CopyButton from '@tsugo/plugins/docs/copy.client'
import { Glyph } from '@tsugo/plugins/docs/glyph'
import type { Language } from '@tsugo/plugins/openapi/languages'
import { codesOf } from '@tsugo/plugins/openapi/requests'
import type { Input, Key, Sandbox } from '@tsugo/plugins/openapi/sandbox'
import { type Answer, BODY, codeOf, type Filled, idOf, problemOf, reasonOf, send } from '@tsugo/plugins/openapi/send'

type Props = { sandbox: Sandbox; languages?: Language[] }

const TITLES = { path: 'Path parameters', query: 'Query parameters', header: 'Headers' } as const

const SECRETS = { bearer: 'Your token', basic: 'user:password', header: 'Your key', query: 'Your key' }

/** The button of an operation, and the window that sends its request to the sandbox. */
export default function TryButton({ sandbox, languages }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [wasOpened, setWasOpened] = useState(false)
  const title = useId()

  function open() {
    setWasOpened(true)
    dialog.current?.showModal()
  }

  return (
    <>
      <button type="button" className="docs-button api-try" onClick={open}>
        <Glyph name="play" />

        Try it
      </button>

      <dialog ref={dialog} className="api-sandbox" aria-labelledby={title}>
        <header>
          <span className="docs-badge" data-badge={sandbox.method}>{sandbox.method}</span>

          <code id={title}>{sandbox.path}</code>

          <button type="button" className="docs-icon-button" aria-label="Close" onClick={() => dialog.current?.close()}>
            <Glyph name="close" />
          </button>
        </header>

        {wasOpened && <Console sandbox={sandbox} languages={languages} />}
      </dialog>
    </>
  )
}

type State = { answer?: Answer; error?: string; isSending?: boolean }

function Console({ sandbox, languages = [] }: Props) {
  const { server, keys, isOpen, inputs, contents, needsBody } = sandbox

  const [filled, setFilled] = useState(() => startOf(sandbox))
  const [problem, setProblem] = useState<string>()
  const [{ answer, error, isSending }, setState] = useState<State>({})

  const result = useRef<HTMLDivElement>(null)

  // On a phone, the answer is below the form.
  useEffect(() => {
    if (answer || error) result.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [answer, error])

  const change = (part: Partial<Filled>) => setFilled(before => ({ ...before, ...part }))
  const setValue = (input: Input, value: string) => setFilled(before => ({ ...before, values: { ...before.values, [idOf(input)]: value } }))
  const setFiles = (id: string, files: File[]) => setFilled(before => ({ ...before, files: { ...before.files, [id]: files } }))

  function setKey({ name }: Key, value: string) {
    setFilled(before => ({ ...before, keys: { ...before.keys, [name]: value } }))
    keep(server, name, value)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()

    const wrong = problemOf(filled)

    setProblem(wrong)

    if (wrong || isSending) return

    setState({ isSending: true })

    try {
      setState({ answer: await send(sandbox, filled) })
    } catch (error) {
      setState({ error: reasonOf(error, server) })
    }
  }

  const fieldOf = (input: Input) => (
    <Line key={idOf(input)} input={input}>
      {id => <Control id={id} input={input} value={filled.values[idOf(input)] ?? ''} onChange={value => setValue(input, value)} onFiles={files => setFiles(idOf(input), files)} />}
    </Line>
  )

  const { content } = filled

  return (
    <div className="api-console">
      <form onSubmit={submit} autoComplete="off">
        <div className="api-form">
          {keys.length > 0 && (
            <fieldset>
              <legend>Authorization</legend>

              {keys.map(key => (
                <Line key={key.name} input={{ name: key.name, type: key.kind === 'query' ? `query ${key.field}` : key.field, isRequired: !isOpen }}>
                  {id => <input id={id} type="password" autoComplete="off" spellCheck={false} required={!isOpen} placeholder={SECRETS[key.kind]} value={filled.keys[key.name] ?? ''} onChange={event => setKey(key, event.target.value)} />}
                </Line>
              ))}

              <p>{`It stays in this tab, and goes only to ${server}.`}</p>
            </fieldset>
          )}

          {(['path', 'query', 'header'] as const).map(place => {
            const some = inputs.filter(input => input.place === place)

            return some.length > 0 && (
              <fieldset key={place}>
                <legend>{TITLES[place]}</legend>

                {some.map(fieldOf)}
              </fieldset>
            )
          })}

          {content && (
            <fieldset>
              <legend>Body</legend>

              {contents.length > 1 && (
                <select aria-label="Content type" value={content.type} onChange={event => change(bodyStart(contents.find(({ type }) => type === event.target.value)))}>
                  {contents.map(({ type }) => <option key={type}>{type}</option>)}
                </select>
              )}

              {content.inputs?.map(fieldOf)}

              {content.isFile && <input type="file" aria-label="Body" required={needsBody} onChange={event => setFiles(BODY, [...event.target.files ?? []])} />}

              {content.text !== undefined && (
                <textarea
                  aria-label="Body"
                  aria-invalid={problem !== undefined}
                  required={needsBody}
                  spellCheck={false}
                  rows={Math.min(24, Math.max(4, filled.text.split('\n').length + 1))}
                  value={filled.text}
                  onChange={event => change({ text: event.target.value })}
                />
              )}

              {problem && <p role="alert" className="api-problem">{problem}</p>}
            </fieldset>
          )}

          {!keys.length && !inputs.length && !content && <p>This operation needs no values.</p>}
        </div>

        <footer>
          <span>{server}</span>

          <button type="submit" className="docs-button api-send" disabled={isSending}>
            <Glyph name="play" />

            {isSending ? 'Sending' : 'Send'}
          </button>
        </footer>
      </form>

      <div ref={result} className="api-result">
        <Result answer={answer} error={error} isSending={isSending} />

        <Code sandbox={sandbox} filled={filled} languages={languages} />
      </div>
    </div>
  )
}

/** The name and the type of a value, above its field. */
function Line({ input, children }: { input: Pick<Input, 'name' | 'type' | 'isRequired'>; children: (id: string) => ReactNode }) {
  const id = useId()

  return (
    <div className="api-line">
      <label htmlFor={id}>
        <strong>{input.name}</strong>

        <span>{input.type}</span>

        {input.isRequired && <em>required</em>}
      </label>

      {children(id)}
    </div>
  )
}

type ControlProps = { id: string; input: Input; value: string; onChange: (value: string) => void; onFiles: (files: File[]) => void }

function Control({ id, input, value, onChange, onFiles }: ControlProps) {
  const { type, values, isRequired, isList, isFile, hint } = input

  if (isFile) return <input id={id} type="file" required={isRequired} multiple={isList} onChange={event => onFiles([...event.target.files ?? []])} />

  const choices = values ?? (type === 'boolean' ? ['true', 'false'] : undefined)

  if (choices && !isList) {
    return (
      <select id={id} required={isRequired} value={value} onChange={event => onChange(event.target.value)}>
        <option value="">{isRequired ? 'Choose' : 'Not sent'}</option>

        {choices.map(choice => <option key={choice}>{choice}</option>)}
      </select>
    )
  }

  return <input id={id} type="text" required={isRequired} spellCheck={false} placeholder={hint} value={value} onChange={event => onChange(event.target.value)} />
}

function Result({ answer, error, isSending }: State) {
  const { status, ms, headers = [], text, file } = answer ?? {}

  return (
    <section className="api-example" aria-live="polite">
      <div className="api-status">
        <strong>Response</strong>

        {status !== undefined && <b data-status={String(status)[0]}>{status}</b>}

        {ms !== undefined && <span>{`${ms} ms`}</span>}
      </div>

      {error && <p role="alert" className="api-empty api-problem">{error}</p>}

      {!answer && !error && <p className="api-empty">{isSending ? 'Waiting for the answer.' : 'Send the request to see the answer here.'}</p>}

      {file && <Download {...file} />}

      {text && (
        <div className="docs-code">
          <pre tabIndex={0}>{text}</pre>

          <CopyButton text={text} />
        </div>
      )}

      {text === '' && <p className="api-empty">The answer has no body.</p>}

      {headers.length > 0 && (
        <details className="api-headers">
          <summary>{headers.length === 1 ? '1 header' : `${headers.length} headers`}</summary>

          <dl>
            {headers.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>

                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  )
}

function Download({ blob, name }: NonNullable<Answer['file']>) {
  const [href, setHref] = useState<string>()

  useEffect(() => {
    const url = URL.createObjectURL(blob)

    setHref(url)

    return () => URL.revokeObjectURL(url)
  }, [blob])

  return (
    <p className="api-empty">
      <a className="docs-button" href={href} download={name}>
        <Glyph name="file" />

        {`Save ${name}`}
      </a>

      <span>{sizeOf(blob.size)}</span>
    </p>
  )
}

const sizeOf = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 ** 2 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`)

/** The request of the form, in the languages of the page. */
function Code({ sandbox, filled, languages }: { sandbox: Sandbox; filled: Filled; languages: Language[] }) {
  const [chosen, setChosen] = useState('cURL')

  const codes = codesOf(codeOf(sandbox, filled), languages)
  const { label, code } = codes.find(({ label }) => label === chosen) ?? codes[0]!

  return (
    <section className="api-example">
      <div className="api-status">
        <strong>Request</strong>

        {codes.length > 1 && (
          <select aria-label="Language" value={label} onChange={event => setChosen(event.target.value)}>
            {codes.map(({ label }) => <option key={label}>{label}</option>)}
          </select>
        )}
      </div>

      <div className="docs-code">
        <pre tabIndex={0}>{code}</pre>

        <CopyButton text={code} />
      </div>
    </section>
  )
}

const bodyStart = (content?: Filled['content']) => ({ content, text: content?.text ?? '' })

function startOf({ server, inputs, contents, keys }: Sandbox): Filled {
  const all = [...inputs, ...contents.flatMap(({ inputs = [] }) => inputs)]

  return {
    ...bodyStart(contents[0]),
    values: Object.fromEntries(all.flatMap(input => (input.value === undefined ? [] : [[idOf(input), input.value]]))),
    files: {},
    keys: Object.fromEntries(keys.map(({ name }) => [name, kept(server, name)])),
  }
}

/** A token stays until the tab closes, because each operation is another page. A browser can refuse the storage. */
const placeOf = (server: string, name: string) => `tsugo-openapi ${server} ${name}`

function kept(server: string, name: string): string {
  try {
    return sessionStorage.getItem(placeOf(server, name)) ?? ''
  } catch {
    return ''
  }
}

function keep(server: string, name: string, value: string): void {
  try {
    sessionStorage.setItem(placeOf(server, name), value)
  } catch {
    // The field still has it.
  }
}
