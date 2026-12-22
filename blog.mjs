import { createInterface } from 'node:readline'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const subjects = ['听力', '阅读', '写作', '口语']
const kinds = ['练习', '错题', '笔记', '计划']
const sources = ['自评', 'AI 估分', '模考', '实考']
const prefix = 'ielts-coach-'
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const date = { type: 'string', format: 'date' }
const id = { type: 'string', pattern: uuid.source }
const filters = {
  subject: { type: 'string', enum: subjects },
  kind: { type: 'string', enum: kinds },
}
function tool(name, description, properties, required = []) {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties,
      required,
      additionalProperties: false,
    },
  }
}
export const tools = [
  tool('list_entries', '查询博客中的雅思草稿', {
    ...filters,
    since: date,
    offset: { type: 'integer', minimum: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  }),
  tool(
    'add_entry',
    '创建雅思文章草稿，重试时复用相同 UUID',
    {
      ...filters,
      id,
      date,
      title: { type: 'string', maxLength: 140 },
      notes: { type: 'string', maxLength: 40000 },
      score: { type: 'number', minimum: 0, maximum: 9, multipleOf: 0.5 },
      source: { type: 'string', enum: sources },
    },
    ['id', 'subject', 'kind', 'date', 'title'],
  ),
  tool('finish_plan', '标记雅思计划草稿为已完成', { id }, ['id']),
]
function check(ok, message = '请检查记录字段') {
  if (!ok) throw new Error(message)
}
function validate(name, x) {
  const schema = tools.find((t) => t.name === name)?.inputSchema
  check(
    schema &&
      x &&
      typeof x === 'object' &&
      schema.required.every((k) => Object.hasOwn(x, k)),
  )
  for (const [k, v] of Object.entries(x)) {
    const f = schema.properties[k]
    check(
      Object.hasOwn(schema.properties, k) &&
        (f.type === 'integer' ? Number.isSafeInteger(v) : typeof v === f.type),
    )
    if (f.enum) check(f.enum.includes(v))
    if (f.maxLength) check(v.length <= f.maxLength)
    if (f.minimum != null) check(v >= f.minimum && v <= (f.maximum ?? Infinity))
    if (f.format === 'date')
      check(
        /^\d{4}-\d\d-\d\d$/.test(v) &&
          Number.isFinite(Date.parse(v)) &&
          new Date(v).toISOString().startsWith(v),
      )
    if (k === 'id') check(uuid.test(v))
  }
  if (name === 'add_entry') {
    check(x.title.trim() && !/[\r\n]/.test(x.title))
    check(
      (x.score === undefined && x.source === undefined) ||
        (Number.isInteger(x.score * 2) && x.source),
    )
  }
}
function heading(x) {
  const status = x.kind === '计划' ? (x.done ? '已完成' : '待完成') : '记录'
  const score = x.score == null ? '' : '｜' + x.score + ' ' + x.source
  return (
    '【雅思｜' +
    [x.date, x.subject, x.kind, status].join('｜') +
    score +
    '】' +
    x.title.trim()
  )
}
function content(notes = '') {
  const base = { version: 1, direction: null, format: '', indent: 0 }
  return {
    root: {
      ...base,
      type: 'root',
      children: notes.split(/\r?\n/).map((text) => ({
        ...base,
        type: 'paragraph',
        children: text
          ? [
              {
                type: 'text',
                version: 1,
                text,
                format: 0,
                detail: 0,
                mode: 'normal',
                style: '',
              },
            ]
          : [],
      })),
    },
  }
}
function plain(node) {
  if (node.type === 'linebreak') return '\n'
  return (
    node.text ??
    node.children
      ?.map(plain)
      .join(['root', 'list'].includes(node.type) ? '\n' : '') ??
    ''
  )
}
function parse(post) {
  const key = post.slug.slice(prefix.length)
  check(
    post._status === 'draft' &&
      post.slug.startsWith(prefix) &&
      uuid.test(key) &&
      Number.isSafeInteger(post.id),
    '草稿标识无效',
  )
  const m =
    /^【雅思｜([^｜]+)｜([^｜]+)｜([^｜]+)｜(已完成|待完成|记录)(?:｜([\d.]+) ([^】]+))?】(.+)$/.exec(
      post.title,
    )
  check(
    m && (m[4] === '记录') === (m[3] !== '计划') && post.content?.root,
    '雅思草稿标题或正文格式已更改，请检查文章 ' + post.id,
  )
  const entry = {
    id: key,
    date: m[1],
    subject: m[2],
    kind: m[3],
    title: m[7],
    notes: plain(post.content.root),
  }
  if (m[5]) Object.assign(entry, { score: Number(m[5]), source: m[6] })
  validate('add_entry', entry)
  return {
    ...entry,
    done: m[4] === '已完成',
    updated: Date.parse(post.updatedAt),
    postId: post.id,
  }
}
export function notebook(api) {
  async function read(key) {
    const rows = []
    for (let page = 1; ; page++) {
      const query = new URLSearchParams({
        'where[_status][equals]': 'draft',
        [key ? 'where[slug][equals]' : 'where[slug][like]']:
          prefix + (key || ''),
        sort: '-id',
        limit: '25',
        page: String(page),
        draft: 'true',
        depth: '0',
      })
      const data = await api('/posts?' + query)
      for (const post of data.docs) {
        if (
          post._status === 'draft' &&
          post.slug?.startsWith(prefix) &&
          (!key || post.slug === prefix + key)
        )
          rows.push(parse(post))
      }
      if (!data.hasNextPage) return rows
    }
  }
  return async (name, x = {}) => {
    validate(name, x)
    const rows = await read(x.id)
    if (name === 'list_entries') {
      const matches = rows
        .filter(
          (e) =>
            (!x.subject || x.subject === e.subject) &&
            (!x.kind || x.kind === e.kind) &&
            (!x.since || e.date >= x.since),
        )
        .sort((a, b) => b.date.localeCompare(a.date) || b.postId - a.postId)
      const start = x.offset ?? 0
      return {
        total: matches.length,
        entries: matches.slice(start, start + (x.limit ?? 20)),
      }
    }
    check(rows.length <= 1, '重复的草稿标识')
    const old = rows[0]
    if (name === 'add_entry') {
      if (old) {
        check(
          heading({ ...x, done: old.done }) === heading(old) &&
            (x.notes ?? '').replaceAll('\r\n', '\n') === old.notes,
          'ID 已被其他内容使用',
        )
        return old
      }
      await api('/posts?draft=true&depth=0', 'POST', {
        title: heading(x),
        slug: prefix + x.id,
        generateSlug: false,
        content: content(x.notes),
        _status: 'draft',
      })
    } else {
      check(old?.kind === '计划', '没有匹配的计划草稿')
      if (old.done) return old
      const where = new URLSearchParams({
        'where[id][equals]': String(old.postId),
        'where[slug][equals]': prefix + x.id,
        'where[_status][equals]': 'draft',
        'where[updatedAt][equals]': new Date(old.updated).toISOString(),
        draft: 'true',
        depth: '0',
      })
      await api('/posts?' + where, 'PATCH', {
        title: heading({ ...old, done: true }),
        generateSlug: false,
        _status: 'draft',
      })
    }
    const saved = await read(x.id)
    check(
      saved.length === 1 &&
        (old
          ? saved[0].done
          : heading(saved[0]) === heading(x) &&
            saved[0].notes === (x.notes ?? '').replaceAll('\r\n', '\n')),
      '写入未确认，请查回草稿',
    )
    return saved[0]
  }
}

function client(origin) {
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
