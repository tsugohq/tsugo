import { afterAll, expect, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { openPort } from '@tsugo/core/adapters/port'

import { type Files, FILES, makeApp, removeApps, serve, writeFiles } from '@test/app'
import { BOARD } from '@test/board'
import { LIVE } from '@test/live'

afterAll(removeApps)

type Shop = { orders: string[]; paid: number; outside: string; notes: string[] }

const inBrowser = test.if(process.platform === 'darwin')

/** A browser, with the address of the app. */
async function open(address: string) {
  const view = new Bun.WebView({ width: 800, height: 600 })
  const read = <T>(code: string) => view.evaluate(code) as Promise<T>

  const until = async (code: string) => {
    for (let i = 0; i < 150; i++) {
      if (await read(`Boolean(${code})`).catch(() => false)) return

      await Bun.sleep(20)
    }

    throw new Error(`Never true: ${code}\n${await read('location.href + document.documentElement.outerHTML')}`)
  }

  await view.navigate(address)
  await until('window.Turbo && document.querySelector("#menu-button")')
  await until(started)

  // A page that loads again does not have this value.
  await read(`(() => {
    window.isSame = true
    window.errors = []
    addEventListener('error', ({ message }) => errors.push(message))
    addEventListener('unhandledrejection', ({ reason }) => errors.push(String(reason)))
    document.addEventListener('securitypolicyviolation', ({ violatedDirective }) => errors.push(violatedDirective))
    const log = console.error
    console.error = (...values) => { errors.push(values.join(' ')); log(...values) }
  })()`)

  return { view, read, until, click: (name: string) => read(`document.querySelector(${JSON.stringify(name)}).click()`) }
}

const started = `[...document.querySelectorAll('tsugo-island')].every(element => Object.keys(element).some(key => key.startsWith('__reactContainer')))`
const text = (name: string) => `document.querySelector(${JSON.stringify(name)})?.textContent`

/** Without "hasSocket", the server is behind a proxy that does not permit a WebSocket. */
async function start(files: Files = {}, hasSocket = true) {
  const root = await makeApp(files)
  const { answer, socketFor, leave } = await serve(root)
  const visits: string[] = []

  const outside = Bun.serve({
    port: 0,
    hostname: 'localhost',

    fetch(request) {
      visits.push(new URL(request.url).pathname)

      return new Response('<h1>outside</h1>', { headers: { 'content-type': 'text/html' } })
    },
  })

  const requests: string[] = []
  const sockets: string[] = []

  const server = openPort({
    port: 0,
    hostname: 'localhost',
    idleTimeout: 0,

    fetch(request) {
      requests.push([new URL(request.url).pathname, request.headers.get('x-tsugo-visit') ?? []].flat().join(' '))

      return answer(request)
    },

    socketFor(request) {
      sockets.push(new URL(request.url).pathname)

      return hasSocket ? socketFor(request) : new Response(null, { status: 502 })
    },
  })

  const shop = (globalThis as unknown as { shop: Shop }).shop

  Object.assign(shop, { orders: ['pen', 'paper', 'pencil'], paid: 0, outside: outside.url.origin, notes: [] })

  return { server, shop, visits, requests, sockets, leave, [Symbol.dispose]: () => void [server, outside].map(one => one.stop(true)) }
}

inBrowser('links, back and forward change the page without a load, and the islands work', async () => {
  using app = await start()
  const { view, read, until, click } = await open(app.server.url.href)

  await click('#menu-button')
  await click('.count')
  await click('.count')
  await until(`${text('.count')} === 'orders 3 2'`)
  await read('scrollTo(0, 900)')
  await until('scrollY === 900')
  await click('#to-orders-below')
  await until(`${text('main .count')} === 'page two 0' && ${started} && life.length === 5`)

  expect(await read<object>(`({ isSame, title: document.title, path: location.pathname, y: scrollY, menu: ${text('#menu-button')}, life })`)).toEqual({
    isSame: true,
    title: 'Orders',
    path: '/orders',
    y: 0,
    menu: '/orders 1',
    life: ['start', 'start', 'stop', 'stop', 'start'],
  })

  await click('.count')
  await until(`${text('.count')} === 'page two 1'`)
  await until(`${text('tsugo-announcer')} === 'Orders'`)

  // Turbo writes the scroll in the entry of the current address, and the event comes with the next frame. A person does not go back before it.
  await read('void requestAnimationFrame(() => requestAnimationFrame(() => { window.isDrawn = true }))')
  await until('window.isDrawn')

  // The islands of a page that comes back start again from their props.
  await read('history.back()')
  await until(`${text('.count')} === 'orders 3 0' && ${started}`)
  await until('scrollY === 900')
  await until(`${text('#menu-button')} === '/ 1'`)
  await click('.count')
  await until(`${text('.count')} === 'orders 3 1'`)
  await click('.children .count')
  await until(`${text('.children .count')} === 'inside 1'`)

  await read('history.forward()')
  await until(`${text('.count')} === 'page two 0' && location.pathname === '/orders'`)

  expect(await read<object>('({ isSame, errors, announcers: document.querySelectorAll("tsugo-announcer").length })')).toEqual({ isSame: true, errors: [], announcers: 1 })

  view.close()
})

inBrowser('a form changes the same page, and the person keeps their text, their modal and the islands', async () => {
  using app = await start()
  const { view, read, until, click } = await open(app.server.url.href)

  await click('.count')
  await click('.open')
  await until('document.querySelector(".modal")')

  await read(`(() => {
    document.querySelector('#free').value = 'writing'
    document.querySelector('#check').checked = true
    document.querySelector('#size').selectedIndex = 1
    document.querySelector('details').open = true
    document.querySelector('#name').value = 'ruler'
    document.querySelector('#add button').click()
  })()`)

  await until(`${text('#notice')} === 'Saved' && ${text('.count')} === 'orders 4 1'`)

  const state = `({
    isSame,
    errors,
    free: document.querySelector('#free').value,
    check: document.querySelector('#check').checked,
    size: document.querySelector('#size').value,
    details: document.querySelector('details').open,
    name: document.querySelector('#name').value,
    modals: document.querySelectorAll('.modal').length,
    last: ${text('.last')},
    items: document.querySelectorAll('#list li').length,
    life,
  })`

  expect(await read<object>(state)).toEqual({ isSame: true, errors: [], free: 'writing', check: true, size: 'M', details: true, name: '', modals: 1, last: 'ruler', items: 4, life: ['start', 'start'] })

  // React still owns the modal.
  await click('.open')
  await until('!document.querySelector(".modal")')

  // A change from another person, while this one writes in the form.
  app.shop.orders.push('eraser')

  await read(`(() => { document.querySelector('#name').value = 'half'; Turbo.session.refresh(location.href) })()`)
  await until(`${text('.count')} === 'orders 5 1' && ${text('.last')} === 'eraser'`)

  expect(await read<object>(`({ name: document.querySelector('#name').value, notice: ${text('#notice')}, errors })`)).toEqual({ name: 'half', notice: '', errors: [] })

  view.close()
})

const BOXES: Files = {
  'app/views/boxes.tsx': `
    import type { Page } from '@tsugo/core'
    import { shop } from '@/data'
    export const load = () => ({ orders: [...shop.orders] })
    export default function Boxes({ orders }: Page<typeof load>) {
      return (
        <main>
          <ul id="orders">{orders.map(name => <li key={name} id={'order_' + name} className={orders.length > 3 ? 'row busy' : 'row'}>{name}</li>)}</ul>
          <div id="plain" className={orders.length > 3 ? undefined : 'first'} hidden><p>{orders.length} orders</p></div>
          <button id="save" title={'save ' + orders.length} aria-expanded="false">Save</button>
          <div id="wide"><table><tbody><tr><td>{orders.length}</td></tr></tbody></table></div>
        </main>
      )
    }`,
}

inBrowser('a refresh keeps the classes, the attributes and the elements of a script, and changes what the server changed', async () => {
  using app = await start(BOXES)
  const { view, read, until } = await open(`${app.server.url}boxes`)

  const refresh = async (orders: string[]) => {
    app.shop.orders = orders

    await read('Turbo.session.refresh(location.href)')
    await until(`${text('#plain p')} === '${orders.length} orders'`)
  }

  await read(`(() => {
    const get = name => document.querySelector(name)

    document.body.classList.add('menu-open')
    get('#order_pen').classList.add('is-chosen')
    get('#order_paper').classList.remove('row')
    get('#order_paper').insertAdjacentHTML('beforeend', '<i class="mark">new</i>')
    get('#orders').insertAdjacentHTML('afterbegin', '<li class="hint">hint</li>')
    get('#plain').hidden = false
    get('#plain').style.width = '40px'
    get('#save').setAttribute('aria-expanded', 'true')
    get('#save').title = 'by a script'
    get('#save').insertAdjacentHTML('afterend', '<div class="menu">menu</div>')
  })()`)

  // Turbo brings an element of the server, and the next page does not have it.
  await read(`Turbo.renderStreamMessage('<turbo-stream action="append" target="orders"><template><li id="order_old"><b>old</b></li></template></turbo-stream>')`)
  await until(`document.querySelector('#order_old b')`)

  await refresh(['pen', 'paper', 'pencil', 'ruler'])

  const state = `(() => {
    const get = name => document.querySelector(name)

    return {
      isSame, errors,
      body: document.body.className,
      items: [...document.querySelectorAll('#orders > li')].map(({ textContent, className }) => [textContent, className].join(':')),
      plain: [get('#plain').hidden, get('#plain').style.width, get('#plain').className],
      save: [get('#save').title, get('#save').getAttribute('aria-expanded')],
      menu: document.querySelectorAll('.menu').length,
      names: document.querySelectorAll('[id^=tsugo-added]').length,
    }
  })()`

  expect(await read<object>(state)).toEqual({
    isSame: true,
    errors: [],
    body: 'menu-open',
    items: ['hint:hint', 'pen:row busy is-chosen', 'papernew:busy', 'pencil:row busy', 'ruler:row busy'],
    plain: [false, '40px', ''],
    save: ['save 4', 'true'],
    menu: 1,
    names: 0,
  })

  // The second time is the same, and an element that the server removes takes the ones inside it.
  await refresh(['pen', 'pencil'])

  expect(await read<object>(state)).toMatchObject({
    errors: [],
    body: 'menu-open',
    items: ['hint:hint', 'pen:row is-chosen', 'pencil:row'],
    plain: [false, '40px', 'first'],
    save: ['save 2', 'true'],
    menu: 1,
  })

  view.close()
})

inBrowser('a script can put an element around one of the server, and a refresh does not show it two times', async () => {
  using app = await start(BOXES)
  const { view, read, until } = await open(`${app.server.url}boxes`)

  await read(`(() => {
    const table = document.querySelector('table')
    const box = document.createElement('div')

    table.replaceWith(box)
    box.append(table)
  })()`)

  app.shop.orders = ['pen']

  await read('Turbo.session.refresh(location.href)')
  await until(`${text('#plain p')} === '1 orders'`)

  expect(await read<object>(`({ errors, wide: document.querySelector('#wide').textContent, tables: document.querySelectorAll('table').length })`)).toEqual({ errors: [], wide: '1', tables: 1 })

  view.close()
})

inBrowser('another site opens with a normal load, and the action runs one time', async () => {
  using app = await start()
  const { view, read, until, click } = await open(app.server.url.href)

  await click('#pay button')
  await until(`document.body.textContent === 'outside' && location.pathname === '/checkout'`)

  expect(app.shop.paid).toBe(1)

  await view.navigate(app.server.url.href)
  await until('window.Turbo')

  // The pointer on the link must not open it.
  await read(`document.querySelector('#to-outside').dispatchEvent(new MouseEvent('mouseenter'))`)
  await Bun.sleep(400)

  expect(app.visits).toEqual(['/checkout'])

  await click('#to-outside')
  await until(`location.pathname === '/from-link'`)

  expect(app.visits).toEqual(['/checkout', '/from-link'])

  view.close()
})

inBrowser('a filter changes only its frame, keeps the focus, and is in the address', async () => {
  using app = await start()
  const { view, read, until, click } = await open(`${app.server.url}orders`)

  await click('.count')
  await until(`${text('.count')} === 'page two 1'`)

  await read(`(() => { const field = document.querySelector('#q'); field.focus(); field.value = 'pen'; field.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await until(`document.querySelectorAll('#names li').length === 2 && location.search === '?q=pen'`)
  await until(started)
  await click('.other')
  await until(`${text('.other')} === 'other 1' && ${text('#menu-button')} === '/orders?q=pen 0'`)

  expect(await read<object>(`({ isSame, errors, focus: document.activeElement.id, value: document.querySelector('#q').value, count: ${text('.count')} })`)).toEqual({ isSame: true, errors: [], focus: 'q', value: 'pen', count: 'page two 1' })

  view.close()
})

inBrowser('an island in a stream starts, and the others stay', async () => {
  using app = await start()
  const { view, read, until, click } = await open(app.server.url.href)

  await click('.count')

  await read(`(async () => {
    const html = await (await fetch('/orders')).text()
    const island = new DOMParser().parseFromString(html, 'text/html').querySelector('tsugo-island[data-name^="other"]').outerHTML
    const script = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(([, src]) => src)

    await Promise.all(script.filter(src => src.includes('other')).map(src => import(src)))
    Turbo.renderStreamMessage('<turbo-stream action="append" target="list"><template><li id="new">' + island + '</li></template></turbo-stream>')
  })()`)

  await until(`document.querySelector('#new') && ${started}`)
  await click('#new .other')
  await until(`${text('#new .other')} === 'other 1' && ${text('.count')} === 'orders 3 1'`)

  await read(`Turbo.renderStreamMessage('<turbo-stream action="remove" target="new"></turbo-stream>')`)
  await until(`!document.querySelector('#new')`)

  expect(await read<object>('({ isSame, errors })')).toEqual({ isSame: true, errors: [] })

  view.close()
})

inBrowser('a form changes only the parts that its action returns', async () => {
  using app = await start()
  const { view, read, until, click } = await open(`${app.server.url}notes`)

  const write = (name: string, value: string) => read(`document.querySelector(${JSON.stringify(name)}).value = ${JSON.stringify(value)}`)

  // The errors arrive, and the text stays.
  await write('#other', 'writing')
  await write('#new input', 'no')
  await click('#new button')
  await until(`document.querySelector('#new i').textContent !== ''`)

  const state = `({ isSame, errors, text: document.querySelector('#new input').value, other: document.querySelector('#other').value, path: location.pathname })`

  expect(await read<object>(state)).toEqual({ isSame: true, errors: [], text: 'no', other: 'writing', path: '/notes' })
  expect(await read<string>(`document.querySelector('#new input').getAttribute('aria-invalid')`)).toBe('true')

  // The page had no note, so it did not have the script of the island in a note.
  await write('#new input', 'first')
  await click('#new button')
  await until(`${text('#note_0 p')} === 'first' && ${started}`)
  await click('#note_0 .star')
  await until(`${text('#note_0 .star')} === 'first on'`)

  expect(await read<object>(state)).toEqual({ isSame: true, errors: [], text: '', other: 'writing', path: '/notes' })
  expect(await read<string>(text('#new i'))).toBe('')

  // Two clicks, and a script that sends the form again.
  await write('#new input', 'slow')
  await read(`(() => { const form = document.querySelector('#new'); const button = form.querySelector('button'); button.click(); button.click(); form.requestSubmit() })()`)
  await until(`document.querySelectorAll('#notes turbo-frame').length === 2`)
  await Bun.sleep(300)

  expect(app.shop.notes).toEqual(['first', 'slow'])
  expect(await read<string>(text('#note_0 .star'))).toBe('first on')
  expect(await read<number>(`new Set([...document.querySelectorAll('.star')].map(({ id }) => id)).size`)).toBe(2)

  view.close()
})

inBrowser('a form in a frame shows its errors there, and then the new value', async () => {
  using app = await start()

  app.shop.notes.push('first', 'second')

  const { view, read, until, click } = await open(`${app.server.url}notes`)
  const write = (value: string) => read(`document.querySelector('#note_1 input[name=text]').value = ${JSON.stringify(value)}`)

  await click('#note_1 a')
  await until(`document.querySelector('#note_1 input[name=text]')?.value === 'second'`)
  await write('no')
  await click('#note_1 button')
  await until(`(${text('#note_1 i')} ?? '') !== ''`)

  expect(await read<string>(`document.querySelector('#note_1 input[name=text]').value`)).toBe('no')

  await write('changed')
  await click('#note_1 button')
  await until(`${text('#note_1 p')} === 'changed' && ${started}`)
  await click('#note_1 .star')
  await until(`${text('#note_1 .star')} === 'changed on'`)

  expect(app.shop.notes).toEqual(['first', 'changed'])
  expect(await read<object>(`({ isSame, errors, path: location.pathname, first: ${text('#note_0 p')} })`)).toEqual({ isSame: true, errors: [], path: '/notes', first: 'first' })

  view.close()
})

inBrowser('a page with only the frame of another page loads the script of its island', async () => {
  using app = await start()

  app.shop.notes.push('first')

  const { view, until, click } = await open(`${app.server.url}notes/0/edit`)

  await click('#note_0 button')
  await until(`${text('#note_0 p')} === 'first' && ${started}`)
  await click('#note_0 .star')
  await until(`${text('#note_0 .star')} === 'first on'`)

  view.close()
})

inBrowser('a page that does not exist shows the 404 page, and the progress bar keeps its style', async () => {
  using app = await start()
  const { view, read, until, click } = await open(app.server.url.href)

  await click('#to-missing')
  await until(`location.pathname === '/missing' && ${started}`)
  await read('Turbo.session.adapter.progressBar.show()')

  expect(await read<object>(`({ isSame, errors, position: getComputedStyle(document.querySelector('.turbo-progress-bar')).position })`)).toEqual({ isSame: true, errors: [], position: 'fixed' })

  view.close()
})

inBrowser('"back" after setSearchParams changes only the address', async () => {
  using app = await start()
  const { view, read, until, click } = await open(app.server.url.href)

  await click('.count')
  await click('#tab')
  await until(`${text('#menu-button')} === '/?tab=b 0'`)
  await read('history.back()')
  await until(`${text('#menu-button')} === '/ 0'`)
  await read('history.forward()')
  await until(`${text('#menu-button')} === '/?tab=b 0'`)

  // The page and its islands stayed.
  expect(await read<object>(`({ isSame, errors, count: ${text('.count')}, life })`)).toEqual({ isSame: true, errors: [], count: 'orders 3 1', life: ['start', 'start'] })

  // From another page, "back" shows the address with the change.
  await click('#to-orders')
  await until(`${text('main .count')} === 'page two 0'`)
  await read('history.back()')
  await until(`${text('main .count')} === 'orders 3 0' && ${text('#menu-button')} === '/?tab=b 0'`)

  view.close()
})

inBrowser('after a deploy, the next link does a normal load', async () => {
  using app = await start()
  const { view, read, until, click } = await open(app.server.url.href)

  const root = await makeApp({ 'app/counter.client.tsx': FILES['app/counter.client.tsx']!.replace('{label} {count}', '{label} v2 {count}') })
  const { answer } = await serve(root)

  app.server.reload({ fetch: answer })

  await click('#to-orders')
  await until(`${text('main .count')} === 'page two v2 0' && ${started}`)

  expect(await read<object>(`({ isSame: window.isSame ?? false, path: location.pathname })`)).toEqual({ isSame: false, path: '/orders' })

  view.close()
})

inBrowser('the page that the pointer loads is the one that opens, and a file has a normal load', async () => {
  using app = await start()
  const { view, read, until, click } = await open(app.server.url.href)

  await read(`document.querySelector('#to-orders').dispatchEvent(new MouseEvent('mouseenter'))`)
  await until(`performance.getEntriesByName(location.origin + '/orders').length === 1`)
  await click('#to-orders')
  await until(`${text('main .count')} === 'page two 0'`)

  expect(await read<number>(`performance.getEntriesByName(location.origin + '/orders').length`)).toBe(1)

  await click('#to-home')
  await until(`${text('main .count')} === 'orders 3 0'`)

  await click('#to-file')
  await until(`location.pathname === '/file.csv'`)

  expect(app.requests.filter(line => line.startsWith('/file.csv'))).toEqual(['/file.csv'])

  view.close()
})

inBrowser('the hot reload of dev works on a page that Turbo opened', async () => {
  const root = await makeApp()
  const dev = await createDev(root, () => {})
  const server = openPort({ port: 0, hostname: 'localhost', idleTimeout: 0, fetch: dev.fetch, socketFor: dev.socketFor })
  const { view, read, until, click } = await open(server.url.href)

  await click('#to-orders')
  await until(`${text('main .count')} === 'page two 0' && ${started}`)
  await click('.count')
  await until(`${text('.count')} === 'page two 1'`)

  await writeFiles(root, { 'app/views/orders.tsx': FILES['app/views/orders.tsx']!.replace('page two', 'changed').replace('<title>Orders', '<title>New') })
  await until(`${text('.count')} === 'changed 1' && document.title === 'New'`)

  await writeFiles(root, { 'app/counter.client.tsx': FILES['app/counter.client.tsx']!.replace('{label} {count}', '{label}: {count}') })
  await until(`${text('.count')} === 'changed: 1'`)

  await click('#to-home')
  await until(`${text('.count')} === 'orders 3: 0' && ${started}`)
  await click('.count')
  await until(`${text('.count')} === 'orders 3: 1'`)

  expect(await read<object>(`({ isSame, errors, titles: document.querySelectorAll('title').length, style: document.head.querySelectorAll('[data-tsugo-keep]').length })`)).toEqual({ isSame: true, errors: [], titles: 1, style: 1 })

  // An error in a page that Turbo opens, and then the correction.
  const orders = await Bun.file(`${root}/app/views/orders.tsx`).text()

  await writeFiles(root, { 'app/views/orders.tsx': orders.replace("query.get('q')", "query.get('q').none") })
  await until(`document.querySelector('.count').textContent === 'orders 3: 1'`)
  await Bun.sleep(300)
  await read(`Turbo.visit('/orders')`)
  await until(`document.querySelector('pre[data-tsugo-error]')`)
  await writeFiles(root, { 'app/views/orders.tsx': orders })
  await until(`${text('main .count')} === 'changed: 0' && ${started}`)

  view.close()
  server.stop(true)

  await dev.close()
})

const chat = ((globalThis as unknown as { chat?: Record<string, string[]> }).chat ??= {})

/** A person of a team, with the chat open. */
async function join(address: string, team: string) {
  const page = await open(`${address}enter`)

  await page.read(`fetch('/enter', { method: 'POST', body: new URLSearchParams({ team: '${team}' }) }).then(() => { Turbo.visit('/chat') })`)
  await page.until(`document.querySelector('turbo-channel')?.hasAttribute('connected') && ${started}`)
  await page.read(`document.querySelector('#other').value = 'writing'`)

  const count = () => page.read<number>(`document.querySelectorAll('#messages li').length`)
  const state = () => page.read<object>(`({ isSame, errors, other: document.querySelector('#other').value, isConnected: document.querySelector('turbo-channel').hasAttribute('connected') })`)

  return { ...page, count, state }
}

const GOOD = { isSame: true, errors: [], other: 'writing', isConnected: true }

inBrowser.each(['a WebSocket', 'HTTP'])('with %s, a message shows for the two people who have the page open', async way => {
  using app = await start(LIVE, way === 'a WebSocket')

  const address = app.server.url.href
  const [ana, bia] = await Promise.all([join(address, way), join(address, way)])

  await ana.read(`(() => { document.querySelector('#new input').value = 'hello'; document.querySelector('#new button').click() })()`)
  await Promise.all([ana, bia].map(({ until }) => until(`${text('#message_0 .star')} === 'hello off' && ${started}`)))
  await bia.click('#message_0 .star')
  await bia.until(`${text('#message_0 .star')} === 'hello on'`)
  await ana.until(`document.querySelector('#new input').value === ''`)

  expect([await ana.count(), await ana.state()]).toEqual([1, GOOD])
  expect([await bia.count(), await bia.state()]).toEqual([1, GOOD])

  // The page changes, and its element leaves.
  await ana.read(`Turbo.visit('/enter')`)
  await ana.until(`document.title === 'Enter'`)
  await bia.read(`(() => { document.querySelector('#new input').value = 'again'; document.querySelector('#new button').click() })()`)
  await bia.until(`${text('#message_1 .star')} === 'again off'`)

  expect(await ana.read<string[]>('errors')).toEqual([])
  expect(await bia.read<string>(text('#message_0 .star'))).toBe('hello on')

  // Each tab has one connection, and the page that comes back uses it again.
  await ana.read(`Turbo.visit('/chat')`)
  await ana.until(`document.querySelectorAll('#messages li').length === 2 && document.querySelector('turbo-channel').hasAttribute('connected')`)

  expect(app.sockets).toEqual(['/_channels', '/_channels'])

  ana.view.close()
  bia.view.close()
})

inBrowser.each(['a WebSocket', 'HTTP'])('with %s, after a lost connection or a hidden tab, the page has the new data', async way => {
  using app = await start(LIVE, way === 'a WebSocket')

  const ana = await join(app.server.url.href, `lost ${way}`)
  const connected = `document.querySelector('turbo-channel').hasAttribute('connected')`

  // For example a deploy.
  app.leave()
  chat[`lost ${way}`]!.push('while it was away')

  await ana.until(`${text('#message_0 .star')} === 'while it was away off' && ${connected}`)

  expect(await ana.state()).toEqual(GOOD)

  const show = (state: string) => ana.read(`(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => '${state}' }); document.dispatchEvent(new Event('visibilitychange')) })()`)

  await show('hidden')
  await ana.until(`!${connected}`)

  chat[`lost ${way}`]!.push('while it was hidden')

  await Bun.sleep(700)

  expect(await ana.count()).toBe(1)

  await show('visible')
  await ana.until(`${text('#message_1 .star')} === 'while it was hidden off' && ${connected}`)

  expect(await ana.state()).toEqual(GOOD)

  ana.view.close()
})

inBrowser('when the session ends, the page goes to the sign-in', async () => {
  using app = await start(LIVE)

  const ana = await join(app.server.url.href, 'end')

  // For example in another tab.
  await ana.read(`fetch('/leave', { method: 'POST' }).then(() => true)`)
  app.leave()
  await ana.until(`document.title === 'Enter' && location.pathname === '/enter'`)

  expect(await ana.read<object>(`({ isSame, errors, path: location.pathname })`)).toEqual({ isSame: true, errors: [], path: '/enter' })

  ana.view.close()
})

inBrowser('another person who enters in the same tab gets only their own channel', async () => {
  using app = await start(LIVE)

  const ana = await join(app.server.url.href, 'first')

  await ana.click('#leave button')
  await ana.until(`document.title === 'Enter'`)
  await ana.read(`fetch('/enter', { method: 'POST', body: new URLSearchParams({ team: 'second' }) }).then(() => { Turbo.visit('/chat') })`)
  await ana.until(`document.querySelector('turbo-channel')?.hasAttribute('connected')`)

  const [first, second] = await Promise.all([join(app.server.url.href, 'first'), join(app.server.url.href, 'second')])

  for (const [{ read }, name] of [[first, 'secret'], [second, 'for all']] as const) await read(`fetch('/chat', { method: 'POST', body: new URLSearchParams({ text: '${name}' }) }).then(() => true)`)

  await ana.until(`document.querySelectorAll('#messages li').length === 1`)
  await Bun.sleep(200)

  expect(await ana.read<string>(text('#messages'))).toContain('for all')
  expect(await ana.count()).toBe(1)
  expect(app.sockets).toHaveLength(3)

  for (const { view } of [ana, first, second]) view.close()
})

inBrowser('a slow page shows the last of many changes, with few loads', async () => {
  using app = await start(LIVE)

  const ana = await join(app.server.url.href, 'full')
  const loads = () => app.requests.filter(request => request === '/chat page').length
  const before = loads()

  // Each load takes 400 milliseconds, so many refreshes arrive while the page loads.
  await ana.read(`fetch('/chat/many', { method: 'POST' }).then(() => true)`)
  await ana.until(`document.querySelectorAll('#messages li').length === 100`)

  expect(loads() - before).toBeLessThan(6)
  expect(await ana.state()).toEqual(GOOD)

  ana.view.close()
})

type Board = { total: number; wait: number; tasks: Record<string, string> }

/** The dashboard, with all that its boxes show from now on. */
async function openBoard(app: Awaited<ReturnType<typeof start>>, team: string, values: Partial<Board> = {}) {
  const board = (globalThis as unknown as { board: Board }).board

  Object.assign(board, { total: 1, wait: 0, tasks: {}, ...values })

  const person = await join(app.server.url.href, team)

  await person.read(`Turbo.visit('/chat/board')`)
  await person.until(`document.title === 'Board' && document.querySelector('turbo-channel').hasAttribute('connected')`)

  await person.read(`(() => {
    window.seen = {}
    const look = () => document.querySelectorAll('turbo-frame').forEach(({ id, textContent }) => { const all = seen[id] ??= []; if (all.at(-1) !== textContent) all.push(textContent) })
    look()
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true })
  })()`)

  return { ...person, board, post: (path: string) => person.read(`fetch('${path}', { method: 'POST' }).then(() => true)`) }
}

const loaded = `document.querySelector('#sales[complete]') && ${started}`

inBrowser('a page opens before its slow frame, and a lazy frame loads when the person sees it', async () => {
  using app = await start(BOARD)

  const ana = await openBoard(app, 'frames', { wait: 500 })

  expect(await ana.read<string>(text('#sales'))).toBe('Loading')

  await ana.until(loaded)
  await ana.click('#sales .star')
  await ana.until(`${text('#sales .star')} === 'sales on'`)

  // The hooks of the chat gave the team. The frame below is not on the screen.
  expect(await ana.read<string>(text('#sales b'))).toBe('frames 1')
  expect(app.requests).not.toContain('/chat/below frame')

  await ana.read(`document.querySelector('#below').scrollIntoView()`)
  await ana.until(`${text('#below')} === 'below 1'`)

  expect(app.requests.filter(line => line === '/chat/below frame')).toHaveLength(1)
  expect(await ana.read<object>('({ isSame, errors })')).toEqual({ isSame: true, errors: [] })

  ana.view.close()
})

inBrowser('a message changes only one box, and the box keeps its old content until the new one arrives', async () => {
  using app = await start(BOARD)

  const people = [await openBoard(app, 'box'), await openBoard(app, 'box')]
  const [ana, bia] = people as [typeof people[0], typeof people[0]]

  for (const { until, click, read } of people) {
    await until(loaded)
    await read(`document.querySelector('#other').value = 'writing'`)
    await click('#page .star')
    await click('#sales .star')
    await until(`${text('#sales .star')} === 'sales on'`)
  }

  app.requests.length = 0

  Object.assign(ana.board, { total: 2, wait: 300 })

  await ana.post('/chat/sales')

  for (const { until } of people) await until(`${text('#sales b')} === 'box 2'`)

  // Nobody loads the page.
  expect(app.requests).toEqual(['/chat/sales', '/chat/sales frame', '/chat/sales frame'])

  for (const { read, state } of people) {
    expect((await read<string[]>('seen.sales')).slice(-2)).toEqual(['box 1sales onAgain', 'box 2sales onAgain'])
    expect(await read<string>(text('#page .star'))).toBe('page on')
    expect(await state()).toEqual(GOOD)
  }

  // Many changes while the box loads: it always shows the last one.
  for (let total = 3; total <= 20; total++) {
    ana.board.total = total

    await ana.post('/chat/sales')
    await Bun.sleep(30)
  }

  for (const { until } of people) await until(`${text('#sales b')} === 'box 20'`)

  expect(app.requests.filter(line => line === '/chat/sales frame').length).toBeLessThan(14)
  expect(await bia.state()).toEqual(GOOD)

  ana.view.close()
  bia.view.close()
})

inBrowser('a refresh of the page keeps the boxes, and the form that is open in a frame', async () => {
  using app = await start(BOARD)

  const ana = await openBoard(app, 'refresh', { tasks: { a: 'first' } })
  const field = `document.querySelector('#task_a input[name=text]')`

  await ana.until(loaded)
  await ana.click('#task_a a')
  await ana.until(field)
  await ana.read(`${field}.value = 'typing'`)

  Object.assign(ana.board, { total: 2, wait: 200 })

  await ana.post('/chat/reload')
  await ana.until(`${text('#sales b')} === 'refresh 2' && !document.querySelector('turbo-frame[busy]')`)

  expect(await ana.read<object>(`({ sales: seen.sales.slice(-2), below: seen.below, field: ${field}.value })`)).toEqual({ sales: ['refresh 1sales offAgain', 'refresh 2sales offAgain'], below: ['Loading'], field: 'typing' })

  await ana.click('#task_a button')
  await ana.until(`${text('#task_a p')} === 'typing'`)

  expect(ana.board.tasks).toEqual({ a: 'typing' })
  expect(await ana.read<object>('({ isSame, errors })')).toEqual({ isSame: true, errors: [] })

  ana.view.close()
})

inBrowser('a redirect to a page without the frame opens the complete page', async () => {
  using app = await start(BOARD)

  const ana = await openBoard(app, 'leave', { tasks: { a: 'first', b: 'second' } })

  await ana.until(loaded)
  await ana.read(`document.querySelector('#other').value = 'writing'`)

  // The list is the same page, without the item, and only its different parts change.
  await ana.click('#task_a button')
  await ana.until(`!document.querySelector('#task_a') && ${text('#notice')} === 'Removed'`)

  expect(await ana.state()).toEqual(GOOD)
  expect(await ana.read<string>(text('#task_b p'))).toBe('second')

  // A form in a box goes to the page of the box. There the box has only "Loading".
  ana.board.total = 2

  await ana.until(`document.querySelector('#again button')`)
  await ana.click('#again button')
  await ana.until(`${text('#sales b')} === 'leave 2'`)

  expect(await ana.read<string>('location.pathname')).toBe('/chat/board')

  // The session ended, for example in another tab.
  await ana.post('/leave')
  await ana.click('#task_b a')
  await ana.until(`document.title === 'Enter' && location.pathname === '/enter'`)

  expect(await ana.read<object>(`({ isSame, errors, missing: JSON.stringify(seen).includes('missing') })`)).toEqual({ isSame: true, errors: [], missing: false })

  ana.view.close()
})

inBrowser('a wrong id in a frame shows the mistake', async () => {
  using app = await start(BOARD)

  const ana = await openBoard(app, 'wrong')

  await ana.click('#wrong a')
  await ana.until(`${text('#wrong')} === 'Content missing'`)

  expect(await ana.read<string>('errors.join()')).toContain('did not contain the expected <turbo-frame id="wrong">')
  expect(await ana.read<string>('location.pathname')).toBe('/chat/board')

  ana.view.close()
})

const MOVES: Files = {
  'app/moves.client.tsx': `
    import { useMatch, useNavigate, useNavigation } from '@tsugo/core/location'
    const all = globalThis as unknown as { states?: string[]; last?: string; go?: ReturnType<typeof useNavigate> }
    export default function Moves() {
      const { state } = useNavigation()
      all.go = useNavigate()
      if (all.last !== state) (all.states ??= []).push(state)
      all.last = state
      return <p id="moves">{state} {useMatch('/orders/*') ? 'orders' : 'other'} {useMatch('/notes/:id/edit')?.params.id}</p>
    }`,
  'app/menu.client.tsx': `${FILES['app/menu.client.tsx']!.replace('<><button id="tab"', '<><Moves /><button id="tab"')}`.replace('import { useState }', "import Moves from '@/moves.client'\n    import { useState }"),
}

inBrowser('useNavigate opens a page without a load, and useNavigation says what the page waits for', async () => {
  using app = await start(MOVES)
  const { view, read, until, click } = await open(app.server.url.href)
  const states = async () => read<string[]>('states.splice(0)')
  const shows = (value: string) => until(`${text('#moves')} === '${value}'`)

  await shows('idle other ')
  await states()

  await read("go('/orders?q=pen')")
  await shows('idle orders ')

  expect(await states()).toEqual(['loading', 'idle'])
  expect(await read<object>('({ isSame, search: location.search, names: document.querySelectorAll("#names li").length })')).toEqual({ isSame: true, search: '?q=pen', names: 2 })

  // A frame changes only its part.
  await read(`(() => { const field = document.querySelector('#q'); field.value = 'paper'; field.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await until('location.search === "?q=paper" && document.querySelectorAll("#names li").length === 1')
  await Bun.sleep(100)

  expect(await states()).toEqual([])

  // "replace" leaves no step for "back".
  await read("go('/notes', { replace: true })")
  await until('document.title === "Notes"')
  await read('go(-1)')
  await until('document.title === "Home"')
  await shows('idle other ')
  await states()

  await read('document.querySelector("#add").requestSubmit()')
  await until(`${text('#notice')} === 'Saved'`)
  await shows('idle other ')

  expect(await states()).toEqual(['submitting', 'loading', 'idle'])

  // This action gives streams, and not a page.
  await read("go('/notes')")
  await until('document.title === "Notes"')
  await shows('idle other ')
  await states()
  await read(`(() => { document.querySelector('#new input').value = 'slow'; document.querySelector('#new').requestSubmit() })()`)
  await until('document.querySelector("#note_0")')
  await shows('idle other ')

  expect(await states()).toEqual(['submitting', 'idle'])

  // An address with a wrong value is an error of the page, and a file or a part of the page is not a visit.
  await read("go('/nothing')")
  await until('document.title !== "Notes"')

  expect(await read<object>('({ isSame, errors })')).toEqual({ isSame: true, errors: [] })

  await view.navigate(app.server.url.href)
  await until('window.go && window.Turbo')
  await read('window.isSame = true')
  await read("go('#list')")
  await until('location.hash === "#list"')
  await shows('idle other ')

  expect(await read<boolean>('isSame')).toBe(true)

  await click('#to-outside')
  await until('document.body.textContent === "outside"')

  expect(app.visits).toContain('/from-link')

  view.close()
}, 30_000)

inBrowser('without the plugin, useNavigate does a normal load', async () => {
  using app = await start({
    ...MOVES,
    'tsugo.config.ts': "import { defineConfig } from '@tsugo/core'\nexport default defineConfig({ name: 'Shop', url: 'http://localhost', output: 'server', csp: true })",
  })

  const view = new Bun.WebView({ width: 800, height: 600 })
  const read = <T>(code: string) => view.evaluate(code) as Promise<T>

  const until = async (code: string) => {
    for (let i = 0; i < 150 && !(await read(`Boolean(${code})`).catch(() => false)); i++) await Bun.sleep(20)
  }

  await view.navigate(app.server.url.href)
  await until('window.go')
  await read('window.isOld = true')
  await read("go('/orders')")
  await until('!window.isOld && window.go && document.title === "Orders"')

  expect(await read<object>(`({ path: location.pathname, isOld: Boolean(window.isOld), moves: ${text('#moves')} })`)).toEqual({ path: '/orders', isOld: false, moves: 'idle orders ' })

  view.close()
})
