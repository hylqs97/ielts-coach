import { createInterface } from 'node:readline'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

import { check, tools } from './lib/entries.mjs'
import { notebook } from './lib/notebook.mjs'

export { tools, notebook }

export function client(origin) {
  check(
    new URL(origin).origin === origin && origin.startsWith('https://'),
    '请配置 HTTPS 博客地址',
  )
  let token,
    expires = 0
  async function request(path, method, body) {
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = 'JWT ' + token
    return fetch(origin + '/api' + path, {
      method,
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    })
  }
  return async (path, method = 'GET', body) => {
    if (!token || Date.now() >= expires) {
      try {
        token = execFileSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-File',
            fileURLToPath(new URL('./login.ps1', import.meta.url)),
            origin,
            '-ReadStored',
          ],
          {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            windowsHide: true,
          },
        )
      } catch {
        throw new Error('博客尚未连接，请先运行本机登录脚本 login.ps1')
      }
      check(token, '博客未返回登录令牌')
      expires =
        JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).exp * 1000 -
        60000
    }
    const response = await request(path, method, body)
    if ([401, 403].includes(response.status)) token = undefined
    check(response.ok, '博客请求失败 HTTP ' + response.status)
    return response.json()
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const call = notebook(client(process.argv[2]))
  for await (const line of createInterface({ input: process.stdin })) {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      continue
    }
    if (msg?.id === undefined) continue
    const out = { jsonrpc: '2.0', id: msg.id }
    if (msg.method === 'initialize')
      out.result = {
        protocolVersion: [
          '2025-11-25',
          '2025-06-18',
          '2025-03-26',
          '2024-11-05',
        ].includes(msg.params?.protocolVersion)
          ? msg.params.protocolVersion
          : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'ielts-blog', version: '1.0.0' },
      }
    else if (msg.method === 'ping') out.result = {}
    else if (msg.method === 'tools/list') out.result = { tools }
    else if (msg.method === 'tools/call') {
      try {
        const value = await call(msg.params.name, msg.params.arguments)
        out.result = {
          content: [{ type: 'text', text: JSON.stringify(value) }],
        }
      } catch (e) {
        out.result = {
          isError: true,
          content: [
            {
              type: 'text',
              text:
                e.constructor === Error
                  ? e.message
                  : '无法确认博客操作，请检查连接并重新查询',
            },
          ],
        }
      }
    } else out.error = { code: -32601, message: 'Method not found' }
    console.log(JSON.stringify(out))
  }
}
