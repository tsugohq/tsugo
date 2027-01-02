import { afterAll, expect, test } from 'bun:test'
import { join } from 'node:path'

import { build } from '@tsugo/core/build/build'
import { env } from '@tsugo/core'
import { oidc, openIDConnect, setOIDCProvider } from '@tsugo/plugins/openid-connect'
import { userOf } from '@tsugo/plugins/openid-connect/finish'

import { configWith, makeApp, removeApps } from '@test/app'

afterAll(removeApps)

test('the config names the variables that the server needs', () => {
  expect(oidc().env).toEqual(['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET'])
  expect(oidc({ issuer: 'https://a.com', clientSecret: env('SECRET') }).env).toEqual(['OIDC_CLIENT_ID', 'SECRET'])
  expect(oidc({ clientSecret: false }).env).toEqual(['OIDC_ISSUER', 'OIDC_CLIENT_ID'])
  expect(oidc({ runtime: true }).env).toEqual([])
})

test('the long name is the same function', () => {
  expect(openIDConnect).toBe(oidc)
})

test('a mistake in the options stops the start', () => {
  expect(() => oidc({ clientSecret: 'abc' as never })).toThrow('must not be in the code')
  expect(() => oidc({ path: 'auth/' })).toThrow('"path" is "auth/"')
  expect(() => oidc({ scopes: ['email'] })).toThrow('must have "openid"')
  expect(() => oidc({ afterSignIn: '//evil.com' })).toThrow('"afterSignIn" must be a page of the app')

  const request = new Request('https://a.com') as never

  expect(() => setOIDCProvider({ request }, { issuer: '', clientId: 'a' })).toThrow('needs "issuer"')
  expect(() => setOIDCProvider({ request }, { issuer: 'https://a.com', clientId: 'a', scopes: ['email'] })).toThrow('must have "openid"')
})

test('the name comes from the first claim that has one', () => {
  expect(userOf({ sub: '1', preferred_username: 'ana' }).name).toBe('ana')
  expect(userOf({ sub: '1', nickname: 'aninha', name: ' ' }).name).toBe('aninha')
  expect(userOf({ sub: '1', family_name: 'Lima' }).name).toBe('Lima')
  expect(userOf({ sub: '1', picture: 'javascript:alert(1)' }).picture).toBeNull()
})

test('an app builds, its types are correct, and the browser gets only the path', async () => {
  const root = await makeApp({ 'tsugo.config.ts': configWith("{ issuer: 'https://issuer.example.com', path: '/conta' }") })

  await build(root)

  const files = [...new Bun.Glob('**/_tsugo/*.js').scanSync(join(root, 'out'))]
  const code = (await Promise.all(files.map(file => Bun.file(join(root, 'out', file)).text()))).join('\n')

  expect(code).toContain('/conta')
  expect(code).not.toContain('issuer.example.com')
  expect(code).not.toContain('OIDC_')
})
