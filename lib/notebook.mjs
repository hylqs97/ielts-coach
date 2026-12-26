import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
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
} from './entries.mjs'

const hash = (text) =>
  createHash('sha256').update(text).digest('hex').slice(0, 24)
const postPath = (id) => '/posts/' + id + '?draft=true&depth=0'
const fields = [
  'title',
  'slug',
  '_status',
  'categories',
  'content',
  'updatedAt',
]
const select = fields.map((key) => '&select[' + key + ']=true').join('')

// An isolated word in a sentence or in a training answer is not a saved note.
function hasPassage(row, notes) {
  return (
    row.kind === '笔记' &&
    ('\n' + row.notes.replaceAll('\r\n', '\n') + '\n').includes(
      '\n' + notes + '\n',
    )
  )
}

function verifyDraft(actual, expected, slugs, x, notes) {
  // Compare the whole tree, including the previous text and formatting. A partial
  // save is not a success even if the added paragraph survived.
  const problem =
    '写入未确认，请先查回文章 ' + expected.id + '，不要另建或直接重试'
  check(
    actual?.id === expected.id &&
      actual._status === 'draft' &&
      ['title', 'slug', 'categories', 'content'].every((k) =>
        isDeepStrictEqual(actual[k], expected[k]),
      ),
    problem,
  )
  const saved = decode(actual, slugs)?.rows ?? []
  const row =
    saved.find((e) => e.id === x.id) ??
    (x.kind === '笔记' ? saved.find((e) => hasPassage(e, notes)) : undefined)
  check(row, problem)
  if (x.kind === '笔记') check(hasPassage(row, notes), problem)
  else if (x.kind) check(row.notes === notes, problem)
  else check(row.done, problem)
  return row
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
      pages('/posts?draft=false' + select),
      pages('/posts?draft=true' + select),
    ])
    const slugs = new Map(cats.map((c) => [c.id, c.slug]))
    // Payload may omit published articles without a version from draft queries.
    const posts = new Map([...live, ...drafts].map((p) => [p.id, p]))
    const topics = [],
      warnings = []
    for (const post of posts.values()) {
      try {
        const topic = decode(post, slugs)
        if (topic) topics.push(topic)
      } catch {
        warnings.push({
          postId: post.id,
          message:
            '雅思文章格式异常，已跳过。请检查正文、分类、记录标题和编号。',
        })
      }
    }
    const rows = topics.flatMap((t) =>
      t.rows.filter((r, i) => i || r.notes || t.rows.length === 1),
    )
    const revision = hash(
      JSON.stringify([
        warnings,
        topics.map(({ post, task, main }) => [
          post.id,
          task,
          main.subject,
          ...fields.map((k) => post[k]),
        ]),
      ]),
    )
    return { topics, rows, revision, slugs, warnings }
  }
  async function call(name, x = {}) {
    validate(name, x)
    const { topics, rows, revision, slugs, warnings } = await catalog()
    if (name === 'list_entries') {
      check(
        x.revision === undefined || x.revision === revision,
        '目录版本已变化，请从第一页重新查询',
      )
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
        warnings,
        total: matches.length,
        entries: matches.slice(start, start + (x.limit ?? 20)),
      }
    }
    if (warnings.length && name === 'add_entry') {
      check(
        x.postId && !warnings.some((w) => w.postId === x.postId),
        '有文章格式异常，仅可指定已核对的有效 postId，禁止新建',
      )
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
        const duplicate = topic?.rows.find((r) => hasPassage(r, notes))
        if (duplicate) return { ...duplicate, unchanged: true }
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
    let expected
    if (topic) {
      const { post, rows: items, positions, first } = topic
      const path = postPath(post.id)
      const fresh = await api(path)
      check(
        fresh?.id === post.id &&
          fields.every((k) => isDeepStrictEqual(fresh[k], post[k])),
        '文章已变化，请重新读取',
      )
      const patch = { _status: 'draft', generateSlug: false }
      const body = structuredClone(post.content)
      const nodes = body.root.children
      if (finishing) {
        const index = items.indexOf(old)
        const title = heading({ ...old, done: true })
        if (index === 0) patch.title = title
        else {
          // Keep manually edited heading level, alignment and marks intact.
          const node = nodes[positions[index - 1]]
          for (const child of node.children) {
            if (child.text?.includes('待完成')) {
              child.text = child.text.replace('待完成', '已完成')
              break
            }
          }
          check(
            plain(node) === title,
            '无法保留此计划标题的格式，请在博客后台核对',
          )
        }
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
      expected = { ...post, ...patch }
      // Don't send an edit that would make the next read quarantine this post.
      check(decode(expected, slugs), '无法解析更新后的文章')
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
      const draft = {
        title: x.title.trim(),
        slug,
        categories,
        generateSlug: false,
        _status: 'draft',
        content: isNote
          ? content(notes)
          : { root: { ...content().root, children: entryNodes() } },
      }
      const preview = decode(
        { ...draft, id: 1, updatedAt: new Date().toISOString() },
        slugs,
      )
      check(preview?.main.subject === x.subject, '新文章标题和科目不一致')
      const result = await api('/posts?draft=true&depth=0', 'POST', draft)
      check(
        Number.isSafeInteger(result?.doc?.id),
        '写入未确认，请先查询文章编号',
      )
      expected = { ...draft, id: result.doc.id }
    }
    const saved = await api(postPath(expected.id))
    return verifyDraft(saved, expected, slugs, x, notes)
  }
  let queue = Promise.resolve()
  return (name, x) => {
    const result = queue.then(() => call(name, x))
    queue = result.catch(() => {})
    return result
  }
}
