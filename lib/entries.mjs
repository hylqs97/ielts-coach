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
      revision: {
        type: 'string',
        description: '分页时传第一页的 revision，版本不符时从第一页重查',
      },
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
function validate(name, x, reading = false) {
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

    if (!reading) {
      check(x.revision.trim(), '请先查询目录版本')
      check(
        x.kind === '练习' || x.score === undefined,
        '只有整项练习可以填写分数',
      )
      check(
        x.notes.trim() &&
          !x.notes.includes(marker) &&
          !x.title.includes('】') &&
          !x.title.trim().startsWith('【雅思｜') &&
          !x.title.trim().startsWith(marker),
      )
    }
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
  validate('add_entry', { ...entry, revision: '' }, true)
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
  const inferred = post.title?.match(
    /^(?:雅思|IELTS)\s*(听力|阅读|写作|小作文|大作文|口语)/i,
  )?.[1]
  const categoryTask = [1, 2].filter((n) => tags.includes(category('写作', n)))
  const titleTask = { 小作文: 1, 大作文: 2 }[inferred]
  const task = categoryTask[0] ?? titleTask
  const subject = task
    ? '写作'
    : subjects.find((_, i) => tags.includes(subjectSlugs[i]))
  if (!legacy && !subject && !inferred) return
  const nodes = post.content?.root?.children
  check(
    Array.isArray(nodes) &&
      post.title &&
      Number.isFinite(Date.parse(post.updatedAt)),
  )
  check(categoryTask.length < 2 && (!titleTask || task === titleTask))
  // A topic keeps its original rich text before any dated training sections.
  const positions = []
  for (const [i, node] of nodes.entries()) {
    const text = plain(node)
    if (node.type === 'heading' && text.startsWith('【雅思｜')) {
      check(nodes[i + 1] && plain(nodes[i + 1]).startsWith(marker))
      positions.push(i)
    } else if (text.startsWith(marker)) {
      check(positions.at(-1) === i - 1)
    }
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
  check(
    rows.every((r) => r.subject === main.subject) &&
      new Set(rows.map((r) => r.id)).size === rows.length,
  )
  return { post, rows, main, positions, first, task }
}

export {
  check,
  validate,
  heading,
  content,
  plain,
  topicKey,
  category,
  block,
  marker,
  decode,
  normalized,
}
