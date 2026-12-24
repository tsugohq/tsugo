import { afterAll, expect, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'

import { FILES, makeApp, removeApps, serve, writeFiles } from '@test/app'

afterAll(removeApps)

type Shop = { orders: string[]; paid: number; outside: string }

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

async function start() {
  const root = await makeApp()
  const { answer } = await serve(root)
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

  const server = Bun.serve({
    port: 0,
    hostname: 'localhost',

    fetch(request) {
      requests.push([new URL(request.url).pathname, request.headers.get('x-tsugo-visit') ?? []].flat().join(' '))

      return answer(request)
    },
  })

  const shop = (globalThis as unknown as { shop: Shop }).shop

  Object.assign(shop, { orders: ['pen', 'paper', 'pencil'], paid: 0, outside: outside.url.origin })

  return { server, shop, visits, requests, [Symbol.dispose]: () => void [server, outside].map(one => one.stop(true)) }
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
  await until(`${text('main .count')} === 'page two 0' && ${started}`)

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
  const server = Bun.serve({ port: 0, hostname: 'localhost', idleTimeout: 0, fetch: dev.fetch })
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
