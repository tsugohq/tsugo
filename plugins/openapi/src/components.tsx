import type { ReactNode } from 'react'

import { Tabs } from '@tsugo/plugins/docs/components'
import CopyButton from '@tsugo/plugins/docs/copy.client'

import '@tsugo/plugins/openapi/openapi.css'

import type { Language } from '@tsugo/plugins/openapi/languages'
import { insideOf } from '@tsugo/plugins/openapi/markdown'
import type { Auth, Body, Content, Operation, Response } from '@tsugo/plugins/openapi/operation'
import type { About, Folder, Line } from '@tsugo/plugins/openapi/pages'
import type { Field } from '@tsugo/plugins/openapi/schema'
import TryButton from '@tsugo/plugins/openapi/try.client'

/** The page of an operation: what it does and gets at the left, and the examples at the right. */
export function ApiOperation({ children, languages, ...operation }: Operation & { children: ReactNode; languages?: Language[] }) {
  const { method, path, server, isDeprecated, text, auth, groups = [], body, responses, sandbox } = operation

  return (
    <div className="api-page">
      <div className="api-operation">
        <div className="api-about">
          <div className="api-address">
            <Method name={method} />

            <code>
              <span>{server}</span>

              {path}
            </code>

            <CopyButton text={server + path} />

            {sandbox && <TryButton sandbox={sandbox} languages={languages} />}
          </div>

          {isDeprecated && <p className="api-deprecated">This operation is deprecated.</p>}

          <Prose text={text} />
        </div>

        <div className="api-examples">{children}</div>

        <div className="api-details">
          {auth && <Authorization auth={auth} />}

          {groups.map(({ id, title, fields }) => (
            <section key={id}>
              <h2 id={id}>{title}</h2>

              <Fields fields={fields} />
            </section>
          ))}

          {body && <RequestBody {...body} />}

          {responses && <Responses responses={responses} />}
        </div>
      </div>
    </div>
  )
}

/** The first page of an API, and the page of a tag. */
export function ApiIndex({ text, version, servers = [], auth = [], folders }: About & { folders: Folder[] }) {
  return (
    <div className="api-page">
      {version && <p className="api-version">Version {version}</p>}

      <Prose text={text} />

      {servers.length > 0 && (
        <section>
          <h2 id="servers">Servers</h2>

          <ul className="api-servers">
            {servers.map(({ url, text }) => (
              <li key={url}>
                <code>{url}</code>

                {text && <span>{text}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {auth.length > 0 && <Authorization auth={auth} />}

      {folders.map(folder => <Lines key={folder.href ?? ''} {...folder} />)}
    </div>
  )
}

function Lines({ id, title, href, text, lines }: Folder) {
  return (
    <section>
      {title && (
        <h2 id={id}>
          <a href={href}>{title}</a>
        </h2>
      )}

      {title && <Prose text={text} />}

      <ul className="api-lines">
        {lines.map(line => <OperationLine key={line.href} {...line} />)}
      </ul>
    </section>
  )
}

function OperationLine({ method, path, title, href, isDeprecated }: Line) {
  return (
    <li>
      <a href={href} data-deprecated={isDeprecated}>
        <Method name={method} />

        <strong>{title}</strong>

        <code>{path}</code>
      </a>
    </li>
  )
}

/** The box around the examples of a request, or of a response. */
export function ApiExample({ kind, children }: { kind: 'request' | 'response'; children: ReactNode }) {
  return (
    <section className="api-example" id={`example-${kind}`} aria-label={`Example ${kind}`}>
      <strong>{kind === 'request' ? 'Request' : 'Response'}</strong>

      <Tabs>{children}</Tabs>
    </section>
  )
}

export function ApiNoExample() {
  return <p className="api-empty">This response has no example.</p>
}

function Authorization({ auth }: { auth: Auth[] }) {
  const ways = auth.filter(way => way.length)
  const isOptional = ways.length < auth.length

  return (
    <section>
      <h2 id="authorization">Authorization</h2>

      {isOptional && <p>The request is also good without it.</p>}

      {ways.length > 1 && <p>Use one of these.</p>}

      <ul className="api-fields">
        {ways.map(way => (
          <li key={way.map(({ name }) => name).join()}>
            {way.map(({ name, how, text }) => (
              <div key={name}>
                <strong>{name}</strong>

                <Prose text={`${how}.${text ? `\n\n${text}` : ''}`} />
              </div>
            ))}
          </li>
        ))}
      </ul>
    </section>
  )
}

function RequestBody({ isRequired, text, contents }: Body) {
  return (
    <section>
      <h2 id="body">
        Body

        {isRequired && <Required />}
      </h2>

      <Prose text={text} />

      <Contents contents={contents} />
    </section>
  )
}

function Responses({ responses }: { responses: Response[] }) {
  return (
    <section>
      <h2 id="responses">Responses</h2>

      <div className="api-responses">
        {responses.map(response => <ResponseLine key={response.status} {...response} />)}
      </div>
    </section>
  )
}

function ResponseLine({ status, text, headers = [], contents }: Response) {
  const line = (
    <>
      <strong id={status} data-status={status[0]}>{status}</strong>

      <Prose text={text} />
    </>
  )

  if (!headers.length && !contents?.length) return <div className="api-response">{line}</div>

  return (
    <details>
      <summary className="api-response">{line}</summary>

      <Contents contents={contents} />

      {headers.length > 0 && (
        <>
          <p className="api-type">Headers</p>

          <Fields fields={headers} />
        </>
      )}
    </details>
  )
}

function Contents({ contents = [] }: { contents?: Content[] }) {
  return contents.map(({ type, schema }) => (
    <div key={type}>
      <p className="api-type">
        <code>{type}</code>

        {schema && <span>{schema.type}</span>}
      </p>

      {schema && <Prose text={schema.text} />}

      {schema && <Values {...schema} />}

      {schema && <Inside field={schema} />}
    </div>
  ))
}

function Fields({ fields }: { fields: Field[] }) {
  return (
    <ul className="api-fields">
      {fields.map(field => <FieldLine key={field.name} field={field} />)}
    </ul>
  )
}

function FieldLine({ field }: { field: Field }) {
  const { name, type, isRequired, isDeprecated, text } = field
  const count = insideOf(field).length

  return (
    <li>
      <div className="api-field">
        <strong data-deprecated={isDeprecated}>{name}</strong>

        <span>{type}</span>

        {isRequired && <Required />}

        {isDeprecated && <em>deprecated</em>}
      </div>

      <Prose text={text} />

      <Values {...field} />

      {count > 0 && (
        <details className="api-inside">
          <summary>{field.options ? `${count} options` : count === 1 ? '1 field' : `${count} fields`}</summary>

          <Inside field={field} />
        </details>
      )}
    </li>
  )
}

function Inside({ field }: { field: Field }) {
  const fields = insideOf(field)

  return fields.length ? <Fields fields={fields} /> : null
}

function Values({ values = [], facts = [] }: Pick<Field, 'values' | 'facts'>) {
  return (
    <>
      {values.length > 0 && (
        <p className="api-values">
          {values.map(value => <code key={value}>{value}</code>)}
        </p>
      )}

      {facts.length > 0 && (
        <p className="api-values">
          {facts.map(fact => <span key={fact}>{fact}</span>)}
        </p>
      )}
    </>
  )
}

const Required = () => <em className="api-required">required</em>

const Method = ({ name }: { name: string }) => <span className="docs-badge" data-badge={name}>{name}</span>

/** The text of the author is Markdown. */
function Prose({ text }: { text?: string }) {
  if (!text) return null

  return <div className="api-prose" dangerouslySetInnerHTML={{ __html: Bun.markdown.html(text, { headings: { ids: true }, autolinks: true, tagFilter: true }) }} />
}
