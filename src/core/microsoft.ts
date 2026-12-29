import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'

const endpoint = 'https://login.microsoftonline.com/common/oauth2/v2.0/'
const scope = 'offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send'

export interface MicrosoftTokens {
  access: string
  refresh: string
  expires: number
}

export async function exchange(clientId: string, grant: Record<string, string>): Promise<MicrosoftTokens> {
  const response = await fetch(endpoint + 'token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ client_id: clientId, scope, ...grant }),
  }).catch(() => { throw new Error('无法连接微软授权服务器，请检查网络后重试。') })
  if (!response.ok) {
    if (response.status >= 500 || response.status === 429) throw new Error('微软授权服务暂时不可用，请稍后再试。')
    throw Object.assign(new Error('微软授权失败，请确认应用 ID、桌面重定向地址和账户权限后重新授权。'), { code: 'ELOCALCREDENTIALS' })
  }
  const data = await response.json() as { access_token?: string; refresh_token?: string; expires_in?: number }
  const refresh = data.refresh_token || grant.refresh_token
  if (!data.access_token || !refresh || !data.expires_in) throw new Error('微软未返回完整的离线授权，请重新登录。')
  return { access: data.access_token, refresh, expires: Date.now() + data.expires_in * 1000 }
}

export async function authorizeMicrosoft(clientId: string, email: string, open: (url: string) => Promise<void>) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(clientId)) throw new Error('请输入有效的 Microsoft 应用（客户端）ID。')
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(32).toString('base64url')
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('无法启动本机授权回调。')
    const redirect = 'http://localhost:' + address.port
    const query = new URLSearchParams({
      client_id: clientId, response_type: 'code', redirect_uri: redirect, scope, state,
      login_hint: email, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    })
    const code = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('授权超时，请重试。')), 180000)
      server.once('close', () => clearTimeout(timer))
      server.on('request', (req, res) => {
        const url = new URL(redirect + (req.url ?? '/'))
        if (req.method !== 'GET' || req.headers.host !== 'localhost:' + address.port || url.pathname !== '/' || url.searchParams.get('state') !== state) {
          res.writeHead(400).end()
          return
        }
        const value = url.searchParams.get('code')
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' })
        res.end(value ? '请返回 Hue Mail 查看登录结果。' : '授权已取消，请返回 Hue Mail。')
        if (value) resolve(value)
        else reject(new Error('微软授权已取消或被拒绝。'))
      })
      open(endpoint + 'authorize?' + query).catch(() => reject(new Error('无法打开系统浏览器，请检查默认浏览器设置。')))
    })
    return await exchange(clientId, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect })
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
