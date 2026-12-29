import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Engine } from '../src/core/engine.ts'
import { explain, isAuthError, mustEncrypt } from '../src/core/imap.ts'
import { parseMailto, passwordProtection } from '../src/main/windows.ts'
import { startLocalMail } from './local-mail.ts'

test('mailto 正确处理加号、中文、多收件人、抄送和换行，不读取附件或密送', () => {
  const link = 'MAILTO:one+alias@example.invalid?to=two%40example.invalid&cc=third@example.invalid&subject=%E9%80%9A%E7%9F%A5&body=a%0D%0Ab&attach=local&bcc=hidden'
  assert.deepEqual(parseMailto(link), {
    type: 'compose', to: 'one+alias@example.invalid, two@example.invalid', cc: 'third@example.invalid', subject: '通知', body: 'a\r\nb',
  })
  assert.equal(parseMailto('mailto:?subject=ok%0D%0Atest')?.subject, 'ok test')
  assert.equal(parseMailto('mailto:%ZZ'), null)
  assert.equal(parseMailto('https://example.invalid'), null)
  assert.equal(parseMailto('mailto://unknown.invalid/path'), null)
  assert.equal(parseMailto(`mailto:${'a'.repeat(33_000)}`), null)
})

test('只有本机回环允许不加密，其他邮件主机必须使用 TLS', () => {
  assert.ok(!mustEncrypt('127.0.0.1') && !mustEncrypt('localhost'))
  for (const host of ['smtp.exmail.qq.com', 'imap.exmail.qq.com', 'localhost.invalid', '192.168.1.1']) assert.ok(mustEncrypt(host))
  assert.match(explain({ code: 'CERT_HAS_EXPIRED' }), /已停止连接/)
})

test('加密服务不可用、调用失败或返回空值时均明确提示，不回传底层异常', () => {
  const fail = (): never => { throw new Error('internal error') }
  for (const storage of [
    { isEncryptionAvailable: () => false, encryptString: fail, decryptString: fail },
    { isEncryptionAvailable: fail, encryptString: fail, decryptString: fail },
    { isEncryptionAvailable: () => true, encryptString: fail, decryptString: fail },
    { isEncryptionAvailable: () => true, encryptString: () => Buffer.alloc(0), decryptString: () => '' },
  ]) {
    const p = passwordProtection(storage)
    assert.throws(() => p.encrypt(''), /无法安全加密密码，未保存/)
    assert.throws(() => p.decrypt(''), (e: unknown) => isAuthError(e) && /重新输入邮箱密码/.test(explain(e)) && !explain(e).includes('internal'))
  }
})

test('密钥不可用时不能添加账户；重启后旧密钥丢失能在原账户更新密码', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hue-本机-'))
  const server = await startLocalMail()
  let available = false
  let version = 1
  const protection = passwordProtection({
    isEncryptionAvailable: () => available,
    encryptString: () => Buffer.from([version]),
    decryptString: (token) => {
      if (token[0] !== version) throw new Error('not available')
      return server.account.password
    },
  })
  const create = () => new Engine({ dir, emit: () => {}, ...protection })
  let engine = create()
  t.after(async () => {
    try { await engine.shutdown(500) } finally {
      try { await server.close() } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) }
    }
  })
  await assert.rejects(engine.addAccount(server.account), /未保存新密码/)
  assert.equal(engine.accounts().length, 0)
  available = true
  const { id } = await engine.addAccount(server.account)
  await t.waitFor(() => assert.ok(server.watching), { timeout: 8_000 })
  await engine.shutdown(500)
  version++
  engine = create()
  engine.start()
  await t.waitFor(() => assert.equal(engine.statuses()[0]?.state, 'auth'))
  assert.match(engine.statuses()[0].detail, /无法用当前 Windows 账户解密/)
  await engine.updatePassword(id, server.account.password)
  await t.waitFor(() => assert.equal(engine.statuses()[0]?.state, 'idle'), { timeout: 8_000 })
  assert.deepEqual(engine.accounts().map((a) => a.id), [id])
})
