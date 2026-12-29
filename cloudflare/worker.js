// Cloudflare Worker 模块。上游凭据只从 Worker Secrets 读取。
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/v1/chat/completions' || request.method !== 'POST') return new Response(null, { status: 404 })
    if (!env.HUE_TOKEN || !env.UPSTREAM_KEY || !env.MODEL || !env.UPSTREAM_URL) return new Response(null, { status: 503 })
    const expected = new TextEncoder().encode('Bearer ' + env.HUE_TOKEN)
    const supplied = new TextEncoder().encode(request.headers.get('authorization') || '')
    if (expected.length !== supplied.length || !crypto.subtle.timingSafeEqual(expected, supplied)) return new Response(null, { status: 401 })
    try {
      const url = new URL(env.UPSTREAM_URL)
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return new Response(null, { status: 503 })
      const body = await request.text()
      if (body.length > 24000) return new Response(null, { status: 413 })
      const { model, messages } = JSON.parse(body)
      if (model !== env.MODEL || !Array.isArray(messages) || messages.length !== 2 ||
        !messages.every((m, i) => m?.role === (i ? 'user' : 'system') && typeof m.content === 'string')) return new Response(null, { status: 400 })
      const upstream = await fetch(url, {
        method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.UPSTREAM_KEY },
        body: JSON.stringify({ model, messages: messages.map(({role, content}) => ({role, content})), stream: false }),
      })
      if (!upstream.ok) return new Response(null, { status: upstream.status })
      const content = (await upstream.json()).choices[0].message.content
      if (typeof content !== 'string') throw Error()
      return Response.json({ choices: [{ message: { role: 'assistant', content } }] }, { headers: { 'Cache-Control': 'no-store' } })
    } catch { return new Response(null, { status: 502 }) }
  },
}
