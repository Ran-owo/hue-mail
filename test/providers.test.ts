import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectProvider, preset } from '../src/shared/providers.ts'
import { authorizeMicrosoft, exchange } from '../src/core/microsoft.ts'

test('识别学校、Google 和微软地址，未知域名手动配置', () => {
  assert.equal(detectProvider('student'), 'school')
  assert.equal(detectProvider('student@hue.edu.cn'), 'school')
  assert.equal(detectProvider(' a@GMAIL.COM '), 'gmail')
  assert.equal(detectProvider('a@googlemail.com'), 'gmail')
  assert.equal(detectProvider('a@hotmail.com'), 'outlook')
  assert.equal(detectProvider('a@outlook.com'), 'outlook')
  assert.equal(detectProvider('a@gmail.com.example.org'), 'custom')
  assert.equal(preset('gmail').imapHost, 'imap.gmail.com')
  assert.equal(preset('outlook').smtpPort, 587)
  assert.equal(preset('outlook').smtpSecure, false)
})

test('微软授权拒绝无效应用 ID，回调校验 state，刷新沿用有效的刷新令牌', async (t) => {
  const clientId = '00000000-0000-4000-8000-000000000000'
  const email = 'test@example.invalid'
  await assert.rejects(authorizeMicrosoft('bad', email, async () => assert.fail()), /客户端/)
  const request = globalThis.fetch
  const grants: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'https://login.microsoftonline.com/common/oauth2/v2.0/token')
    const body = options.body as URLSearchParams
    grants.push(body.get('grant_type')!)
    assert.equal(body.get('client_id'), clientId)
    if (body.has('code')) {
      assert.equal(body.get('code'), 'local-test')
      assert.ok(body.get('code_verifier'))
      return Response.json({ access_token: 'first', refresh_token: 'refresh', expires_in: 3600 })
    }
    assert.equal(body.get('refresh_token'), 'refresh')
    return Response.json({ access_token: 'next', expires_in: 3600 })
  })
  const tokens = await authorizeMicrosoft(clientId, email, async (url) => {
    const params = new URL(url).searchParams
    const callback = params.get('redirect_uri')
    assert.match(callback!, /^http:\/\/localhost:\d+$/)
    assert.equal(params.get('code_challenge_method'), 'S256')
    const invalid = await request(callback + '/?state=wrong&code=invalid')
    assert.equal(invalid.status, 400)
    await request(callback + '/?state=' + params.get('state') + '&code=local-test')
  })
  assert.equal(tokens.access, 'first')
  const refreshed = await exchange(clientId, { grant_type: 'refresh_token', refresh_token: tokens.refresh })
  assert.equal(refreshed.access, 'next')
  assert.equal(refreshed.refresh, 'refresh')
  assert.deepEqual(grants, ['authorization_code', 'refresh_token'])
})
