import { createHash } from 'node:crypto'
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
  tool(
    'list_entries',
    '查询博客雅思文章和记录，含已发布文章的最新草稿。写入前不限日期查同主题',
    {
      ...filters,
      postId: { type: 'integer', minimum: 1 },
      since: date,
      offset: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 50 },
    },
  ),
  tool(
    'add_entry',
    '优先指定 postId 追加同主题内容，只在无匹配时设置 newTopic，传最近查询的 revision',
    {
      ...filters,
      postId: { type: 'integer', minimum: 1 },
      revision: { type: 'string' },
      task: { type: 'integer', minimum: 1, maximum: 2 },
      newTopic: { type: 'boolean' },
      id,
      date,
      title: { type: 'string', maxLength: 140 },
      notes: { type: 'string', maxLength: 40000 },
      score: { type: 'number', minimum: 0, maximum: 9, multipleOf: 0.5 },
      source: { type: 'string', enum: sources },
    },
    ['id', 'subject', 'kind', 'date', 'title', 'notes', 'revision'],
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
    check(!x.task || x.subject === '写作')
    check(!x.postId || !x.newTopic)

    check(!x.revision || x.kind !== '笔记' || x.score === undefined)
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
  validate('add_entry', { ...entry, revision: '' })
  return {
    ...entry,
    done: m[4] === '已完成',
    updated: Date.parse(post.updatedAt),
    postId: post.id,
  }
}
const subjectSlugs = [
  'ielts-listening',
  'ielts-reading',
  'ielts-writing',
  'ielts-speaking',
]

const hash = (text) =>
  createHash('sha256').update(text).digest('hex').slice(0, 24)
const normalized = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '')
function topicKey(text) {
  const key =
    normalized(text).replace(
      /^(雅思|ielts|小作文|大作文|写作技巧|写作|听力|阅读|口语|task[12])+/,
      '',
    ) || normalized(text)
  if (key.includes('intermsof') || key.includes('比较维度')) return 'intermsof'
  if (/(13|十三)句(写作)?法/.test(key)) return '13句法'
  if (/^图表(描述)?(常用)?(表达|句型)$/.test(key)) return '图表表达'
  return key
}
function category(subject, task) {
  return task
    ? 'ielts-writing-task-' + task
    : subjectSlugs[subjects.indexOf(subject)]
}
function block(text) {
  const node = content(text).root.children[0]
  return { ...node, type: 'heading', tag: 'h3' }
}
const marker = '记录编号 · '
function decode(post, slugs) {
  const tags = (post.categories ?? []).map((id) => slugs.get(id))
  const legacy =
    post.slug?.startsWith(prefix) &&
    uuid.test(post.slug.slice(prefix.length)) &&
    post.title?.startsWith('【雅思｜')
  const task = tags.includes('ielts-writing-task-1')
    ? 1
    : tags.includes('ielts-writing-task-2')
      ? 2
      : undefined
  const subject = task
    ? '写作'
    : subjects.find((_, i) => tags.includes(subjectSlugs[i]))
  const inferred = post.title?.match(
    /^(?:雅思|IELTS)\s*(听力|阅读|写作|小作文|大作文|口语)/i,
  )?.[1]
  if (!legacy && !subject && !inferred) return
  const nodes = post.content?.root?.children
  if (!Array.isArray(nodes) || !post.title) return
  // A topic keeps its original rich text before any dated training sections.
  const positions = []
  for (let i = 0; i < nodes.length - 1; i++) {
    if (
      nodes[i].type === 'heading' &&
      plain(nodes[i]).startsWith('【雅思｜') &&
      plain(nodes[i + 1]).startsWith(marker)
    )
      positions.push(i)
  }
  const first = positions[0] ?? nodes.length
  const meta = {
    postId: post.id,
    updated: Date.parse(post.updatedAt),
    task,
    status: post._status,
  }
  const base = {
    ...post,
    _status: 'draft',
    content: {
      root: { ...post.content.root, children: nodes.slice(0, first) },
    },
  }
  const main = legacy
    ? parse(base)
    : {
        id: 'post-' + post.id,
        subject: subject ?? (inferred.includes('作文') ? '写作' : inferred),
        kind: '笔记',
        date: post.updatedAt.slice(0, 10),
        title: post.title,
        notes: plain(base.content.root),
      }
  const rows = [{ ...main, ...meta }]
  for (const [j, i] of positions.entries()) {
    const key = plain(nodes[i + 1]).slice(marker.length)
    const section = {
      ...base,
      slug: prefix + key,
      title: plain(nodes[i]),
      content: {
        root: {
          ...base.content.root,
          children: nodes.slice(i + 2, positions[j + 1] ?? nodes.length),
        },
      },
    }
    rows.push({ ...parse(section), ...meta })
  }
  return { post, rows, main, positions, first, task }
}

export function notebook(api) {
  async function pages(path) {
    const docs = []
    for (let page = 1; ; page++) {
      const data = await api(path + '&limit=25&depth=0&sort=-id&page=' + page)
      docs.push(...data.docs)
      if (!data.hasNextPage) return docs
    }
  }
  async function catalog() {
    const [cats, live, drafts] = await Promise.all([
      pages('/categories?select[slug]=true'),
      pages('/posts?draft=false'),
      pages('/posts?draft=true'),
    ])
    const slugs = new Map(cats.map((c) => [c.id, c.slug]))
    // Payload may omit published articles without a version from draft queries.
    const posts = new Map([...live, ...drafts].map((p) => [p.id, p]))
    const topics = [...posts.values()]
      .map((p) => decode(p, slugs))
      .filter(Boolean)
    const rows = topics.flatMap((t) =>
      t.rows.filter((r, i) => i || r.notes || t.rows.length === 1),
    )
    const revision = hash(
      JSON.stringify(
        topics.map((t) => [t.post.id, t.post.updatedAt, t.post.title]),
      ),
    )
    return { topics, rows, revision, slugs }
  }
  async function call(name, x = {}) {
    validate(name, x)
    if (name === 'add_entry')
      check(
        x.notes?.trim() &&
          !x.notes.includes('记录编号 · ') &&
          !x.title.includes('】'),
      )
    const { topics, rows, revision, slugs } = await catalog()
    if (name === 'list_entries') {
      const matches = rows
        .filter(
          (e) =>
            (!x.subject || e.subject === x.subject) &&
            (!x.kind || e.kind === x.kind) &&
            (!x.since || e.date >= x.since) &&
            (!x.postId || e.postId === x.postId),
        )
        .sort((a, b) => b.date.localeCompare(a.date) || b.postId - a.postId)
      const start = x.offset ?? 0
      return {
        revision,
        total: matches.length,
        entries: matches.slice(start, start + (x.limit ?? 20)),
      }
    }
    const existing = rows.filter((r) => r.id === x.id)
    check(existing.length <= 1, '重复的记录编号')
    const old = existing[0]
    const notes = (x.notes ?? '').replaceAll('\r\n', '\n').trim()
    const finishing = name === 'finish_plan'
    if (finishing) {
      check(old?.kind === '计划', '没有匹配的计划')
      if (old.done) return old
    } else if (old) {
      check(
        heading({ ...x, done: old.done }) === heading(old) &&
          notes === old.notes.trim() &&
          (!x.postId || x.postId === old.postId),
        'ID 已被其他内容使用',
      )
      return old
    }
    const target = finishing ? old.postId : x.postId
    const candidates = topics.filter(
      (t) =>
        t.main.subject === x.subject &&
        (!x.task || !t.task || t.task === x.task),
    )
    const matches = finishing
      ? []
      : candidates.filter(
          (t) =>
            t.rows.some((r) => topicKey(r.title) === topicKey(x.title)) ||
            t.post.content.root.children.some(
              (n) =>
                n.type === 'heading' &&
                topicKey(plain(n)) === topicKey(x.title),
            ),
        )
    const topic = target
      ? topics.find((t) => t.post.id === target)
      : matches.length === 1
        ? matches[0]
        : undefined
    check(!target || topic, '目标文章不在雅思目录中')
    check(target || matches.length <= 1, '匹配多篇文章，请指定 postId')
    if (!finishing) {
      check(!topic || candidates.includes(topic), '科目或任务不符')
      check(
        !matches.length || matches.includes(topic),
        '已有同名专题，请核对 postId',
      )
      if (x.kind === '笔记') {
        const duplicate = candidates.find((t) =>
          t.rows.some((r) => r.notes.includes(notes)),
        )
        if (duplicate)
          return {
            ...duplicate.rows.find((r) => r.notes.includes(notes)),
            unchanged: true,
          }
      } else {
        const repeat = topic?.rows.find(
          (r) =>
            r.kind === x.kind &&
            r.date === x.date &&
            r.notes.trim() === notes &&
            r.title === x.title &&
            r.score === x.score &&
            r.source === x.source,
        )
        if (repeat) return { ...repeat, unchanged: true }
      }
      check(
        x.revision === revision,
        '请重新用 list_entries 读取最新专题和 revision',
      )
      check(
        topic || x.newTopic === true,
        '请指定已有 postId，确认没有同主题文章才可设置 newTopic',
      )
    }
    const isNote = !finishing && x.kind === '笔记'
    const entryNodes = () => [
      block(heading(x)),
      ...content(marker + x.id + '\n' + notes).root.children,
    ]
    let postId = topic?.post.id
    if (topic) {
      const { post, rows: items, positions, first } = topic
      const path = '/posts/' + post.id + '?draft=true&depth=0'
      const fresh = await api(path)
      check(
        fresh.id === post.id &&
          fresh.updatedAt === post.updatedAt &&
          JSON.stringify(fresh.content) === JSON.stringify(post.content),
        '文章已变化，请重新读取',
      )
      const patch = { _status: 'draft', generateSlug: false }
      const body = structuredClone(post.content)
      const nodes = body.root.children
      if (finishing) {
        const index = items.indexOf(old)
        const title = heading({ ...old, done: true })
        if (index === 0) patch.title = title
        else nodes[positions[index - 1]] = block(title)
      } else if (isNote && topic.main.kind === '笔记') {
        const added = content(notes).root.children
        const section = nodes
          .slice(0, first)
          .findLastIndex(
            (n) =>
              n.type === 'heading' &&
              normalized(plain(n)) === normalized(x.title),
          )
        if (section < 0 && topicKey(x.title) !== topicKey(topic.main.title))
          added.unshift(block(x.title))
        const next =
          section < 0
            ? -1
            : nodes.findIndex((n, i) => i > section && n.type === 'heading')
        nodes.splice(next < 0 ? first : next, 0, ...added)
      } else nodes.push(...entryNodes())
      if (!patch.title) patch.content = body
      await api(path, 'PATCH', patch)
    } else {
      const tags = [category(x.subject, x.task)]
      if (x.kind === '计划') tags.push('ielts-review')
      const categories = tags.map(
        (tag) => [...slugs].find(([, s]) => s === tag)?.[0],
      )
      check(
        categories.every(Number.isSafeInteger),
        '缺少分类 ' + tags.join(', '),
      )
      const slug =
        'ielts-topic-' +
        hash([x.subject, x.task ?? '', topicKey(x.title)].join('/'))
      const result = await api('/posts?draft=true&depth=0', 'POST', {
        title: x.title.trim(),
        slug,
        categories,
        generateSlug: false,
        _status: 'draft',
        content: isNote
          ? content(notes)
          : { root: { ...content().root, children: entryNodes() } },
      })
      postId = result.doc.id
    }
    const saved = (await catalog()).rows.filter((e) => e.postId === postId)
    const row =
      saved.find((e) => e.id === x.id) ??
      (isNote
        ? saved.find((e) => e.kind === '笔记' && e.notes.includes(notes))
        : undefined)
    check(
      row &&
        row.status === 'draft' &&
        (finishing ? row.done : row.notes.includes(notes)),
      '写入未确认，请先查回原文',
    )
    return row
  }
  let queue = Promise.resolve()
  return (name, x) => {
    const result = queue.then(() => call(name, x))
    queue = result.catch(() => {})
    return result
  }
}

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
