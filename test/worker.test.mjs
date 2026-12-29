import test from 'node:test'
import assert from 'node:assert/strict'
import { timingSafeEqual } from 'node:crypto'
import worker from '../cloudflare/worker.js'

test('代理拒绝错误令牌和模型，上游只收到预设地址和密钥', async t => {
  const env = { UPSTREAM_KEY: 'server-only', UPSTREAM_URL: 'https://example.invalid/v1/chat/completions', MODEL: 'test', HUE_TOKEN: 'demo' }
  const url = 'https://worker.example.invalid/v1/chat/completions'
  const options = { model: 'test', messages: [{role:'system',content:'test'}, {role:'user',content:'demo'}], tools: ['ignore'] }
  function send(token, model = 'test') {
    return worker.fetch(new Request(url, {method:'POST', headers: {authorization: 'Bearer ' + token}, body: JSON.stringify({...options, model})}), env)
  }
  crypto.subtle.timingSafeEqual = timingSafeEqual
  t.after(() => { delete crypto.subtle.timingSafeEqual })
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({choices:[{message:{content:'ok'}}],privateData:'secret'}))
  assert.equal((await send('nope')).status, 401)
  assert.equal((await send('demo', 'wrong')).status, 400)
  assert.equal(upstream.mock.calls.length, 0)
  const r = await send('demo')
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), {choices:[{message:{role:'assistant',content:'ok'}}]})
  const [address, init] = upstream.mock.calls[0].arguments
  assert.equal(address.href, env.UPSTREAM_URL)
  assert.equal(init.headers.Authorization, 'Bearer server-only')
  assert.equal(init.redirect, 'error')
  assert.equal(JSON.parse(init.body).tools, undefined)
})
