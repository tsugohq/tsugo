import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { ApiExample, ApiIndex, ApiNoExample, ApiOperation } from '@tsugo/plugins/openapi/components'

test('an operation shows only the parts that it has', () => {
  const small = renderToStaticMarkup(<ApiOperation method="GET" path="/a" server="https://example.com">The examples</ApiOperation>)

  expect(small).toContain('The examples')
  expect(small).not.toContain('<h2')

  const large = renderToStaticMarkup(
    <ApiOperation
      method="PUT"
      path="/a"
      server="https://example.com"
      text="See https://example.com/more"
      auth={[[{ name: 'token', how: 'A token', text: 'From the settings.' }]]}
      groups={[{ id: 'headers', title: 'Headers', fields: [{ name: 'X-A', type: 'string', isDeprecated: true, values: ['a', 'b'], facts: ['Default: a'], fields: [{ name: 'inside', type: 'any' }] }] }]}
      body={{ text: 'What to send.', contents: [{ type: 'image/png' }] }}
      responses={[{ status: '200', text: 'Good', headers: [{ name: 'X-B', type: 'string' }] }, { status: '204' }]}
    >
      <ApiExample kind="response">
        <ApiNoExample />
      </ApiExample>
    </ApiOperation>,
  )

  expect(large).toContain('<a href="https://example.com/more">')
  expect(large).toContain('<strong data-deprecated="true">X-A</strong><span>string</span><em>deprecated</em>')
  expect(large).toContain('<code>a</code><code>b</code>')
  expect(large).toContain('<summary>1 field</summary>')
  expect(large).toContain('<details><summary class="api-response"><strong id="200"')
  expect(large).toContain('<div class="api-response"><strong id="204"')
  expect(large).not.toContain('Use one of these')
})

test('the first page has a link to each operation', () => {
  const lines = [{ method: 'GET', path: '/a', title: 'Read', href: '/docs/api/a/read', isDeprecated: true }]
  const page = renderToStaticMarkup(<ApiIndex version="1" servers={[{ url: 'https://a.com', text: 'Production' }, { url: 'https://b.com' }]} auth={[[{ name: 'key', how: 'A key' }], []]} folders={[{ id: 'things', title: 'Things', href: '/docs/api/a', text: 'All *things*.', lines }, { lines: [] }]} />)

  expect(page).toContain('Version 1')
  expect(page).toContain('<li><code>https://a.com</code><span>Production</span></li><li><code>https://b.com</code></li>')
  expect(page).toContain('<h2 id="things"><a href="/docs/api/a">Things</a></h2>')
  expect(page).toContain('All <em>things</em>.')
  expect(page).toContain('<a href="/docs/api/a/read" data-deprecated="true">')
  expect(page).toContain('The request is also good without it.')
})
