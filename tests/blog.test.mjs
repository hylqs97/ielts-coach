import test from 'node:test'
import assert from 'node:assert/strict'
import { notebook } from '../blog.mjs'

const id = '12345678-1234-4321-8123-123456789abc'
const entry = {
  id,
  subject: '写作',
  date: '2026-12-22',
  kind: '计划',
  title: 'Task 2',
  notes: '第一段\n\n第二段\nIELTS1 {}',
}
function body(text) {
  return {
    root: {
      type: 'root',
      children: [
        { type: 'paragraph', children: [{ type: 'text', text, format: 1 }] },
      ],
    },
  }
}
function mock({ afterWrite, beforeRead } = {}) {
  const live = [
    {
      id: 1,
      title: 'Other',
      _status: 'published',
      categories: [4],
      content: body('unrelated'),
    },
    {
      id: 5,
      title: '雅思小作文｜表达',
      slug: 'x',
      _status: 'published',
      content: body('published'),
      categories: [1],
    },
  ]
  const drafts = [
    { ...live[1], _status: 'draft', content: body('newer') },
    {
      id: 6,
      title: '用词',
      categories: [1],
      _status: 'draft',
      content: body('word'),
    },
  ]
  let writes = 0
  const call = notebook(async (path, method = 'GET', data) => {
    const url = new URL(path, 'https://example.org')
    const page = Number(url.searchParams.get('page'))
    const list = url.searchParams.get('draft') === 'true' ? drafts : live
    if (url.pathname === '/categories')
      return {
        docs: [
          { id: 1, slug: 'ielts-writing-task-1' },
          { id: 2, slug: 'ielts-writing' },
          { id: 3, slug: 'ielts-review' },
        ],
      }
    if (method === 'GET') {
      if (url.pathname === '/posts')
        return structuredClone({
          docs: list.slice(page - 1, page),
          hasNextPage: page < list.length,
        })
      beforeRead?.(drafts)
      return structuredClone(
        [...drafts, ...live].find((p) => url.pathname === '/posts/' + p.id),
      )
    }
    // HTTP serialization separates the server's copy from the client's expectation.
    data = structuredClone(data)
    writes++
    assert.equal(url.searchParams.get('draft'), 'true')
    assert.equal(data._status, 'draft')
    assert.equal(data.generateSlug, false)
    const updatedAt = '2026-12-22T00:00:0' + writes + '.000Z'
    if (method === 'POST') {
      const doc = { ...data, id: drafts.length + 10, updatedAt }
      drafts.push(doc)
      return { doc }
    }
    assert.equal(method, 'PATCH')
    const original = [...drafts, ...live].find(
      (p) => url.pathname === '/posts/' + p.id,
    )
    if (!drafts.includes(original))
      drafts.push({ ...original, ...data, updatedAt })
    else Object.assign(original, data, { updatedAt })
    afterWrite?.(drafts)
  })
  for (const p of [...drafts, ...live]) p.updatedAt = '2026-12-21T00:00:00.000Z'
  return { call, drafts, live, count: () => writes }
}
test('manual articles, preferred draft, matching title, rich text and duplicate suppression', async () => {
  const { call, drafts, live, count } = mock()
  const { entries, revision } = await call('list_entries', { subject: '写作' })
  assert.equal(entries.length, 2)
  assert.equal(entries.find((e) => e.postId === 5).notes, 'newer')
  const note = {
    ...entry,
    kind: '笔记',
    task: 1,
    title: '表达',
    revision,
    newTopic: true,
  }
  const saved = await call('add_entry', note)
  assert.equal(saved.postId, 5)
  assert.equal(
    (await call('add_entry', { ...note, id: id.replace('1', '2') })).unchanged,
    true,
  )
  assert.equal(count(), 1)
  assert.equal(drafts[0].content.root.children[0].children[0].format, 1)
  assert.equal(live[1].content.root.children[0].children[0].text, 'published')
  await assert.rejects(
    call('add_entry', { ...note, title: 'different', notes: 'stale' }),
    /revision/,
  )
  const fresh = await call('list_entries')
  await assert.rejects(
    call('add_entry', { ...entry, revision: fresh.revision, postId: 1 }),
  )
  await assert.rejects(
    call('add_entry', { ...entry, revision: fresh.revision }),
  )
  assert.equal(count(), 1)
})
test('published-only articles get draft changes without editing the published copy', async () => {
  const { call, drafts, live } = mock()
  drafts.shift()
  const { revision } = await call('list_entries')
  await call('add_entry', {
    ...entry,
    kind: '笔记',
    title: '补充',
    postId: 5,
    revision,
  })
  assert.equal(live[1]._status, 'published')
  assert.equal(drafts.at(-1)._status, 'draft')
  assert.equal(drafts.at(-1).slug, 'x')
})
test('one topic, separate attempts, plan completion and retry', async () => {
  const { call, drafts, count } = mock()
  const current = async () => (await call('list_entries')).revision
  const plan = { ...entry, revision: await current(), newTopic: true }
  const saved = await call('add_entry', plan)
  assert.deepEqual(await call('add_entry', plan), saved)
  assert.deepEqual(drafts.at(-1).categories, [2, 3])
  const exercise = {
    ...entry,
    kind: '练习',
    score: 7.5,
    source: 'AI 估分',
    id: id.replace('1', '2'),
    revision: await current(),
    postId: saved.postId,
  }
  const practice = await call('add_entry', exercise)
  assert.equal(practice.score, 7.5)
  await assert.rejects(call('finish_plan', { id: practice.id }))
  const done = await call('finish_plan', { id })
  assert.equal(done.done, true)
  assert.deepEqual(await call('finish_plan', { id }), done)
  assert.equal((await call('list_entries', { postId: saved.postId })).total, 2)
  assert.equal(
    (await call('list_entries', { kind: '练习' })).entries[0].score,
    7.5,
  )
  assert.equal(
    (await call('list_entries', { offset: 1, limit: 1 })).entries.length,
    1,
  )
  assert.equal((await call('list_entries', { since: '2026-12-23' })).total, 0)
  assert.equal(drafts.length, 3)
  assert.equal(count(), 3)
})
test('legacy records still readable and completable', async () => {
  const { call, drafts } = mock()
  drafts.push({
    id: 23,
    slug: 'ielts-coach-' + id,
    title: '【雅思｜2026-12-22｜写作｜计划｜待完成】Task 2',
    content: body('legacy'),
    _status: 'draft',
    updatedAt: '2026-12-21T00:00:00.000Z',
  })
  assert.equal((await call('finish_plan', { id })).done, true)
  assert.equal(
    (await call('list_entries', { kind: '计划' })).entries[0].notes,
    'legacy',
  )
})
test('invalid inputs never call the blog', async () => {
  let requests = 0
  const call = notebook(() => {
    requests++
  })
  for (const patch of [
    { id: 'bad' },
    { kind: '练习', score: 7.2, source: '自评' },
    { revision: '' },
    { kind: '计划', score: 8, source: '模考' },
    { task: 2, subject: '口语' },
    { notes: '  ' },
    { title: '【雅思｜错误标题' },
    { postId: 5, newTopic: true },
    { score: 7 },
    { date: '2026-02-30' },
    { _status: 'published' },
    { subject: '其他' },
  ]) {
    await assert.rejects(
      call('add_entry', { ...entry, revision: 'valid', ...patch }),
    )
  }
  await assert.rejects(call('delete', { id }))
  assert.equal(requests, 0)
})

test('a differently worded title reuses an existing specific topic', async () => {
  const { call, drafts } = mock()
  drafts[1].title = '雅思小作文｜用 in terms of 引出比较维度'
  const { revision } = await call('list_entries')
  const saved = await call('add_entry', {
    ...entry,
    kind: '笔记',
    title: '比较维度',
    revision,
    newTopic: true,
    task: 1,
  })
  assert.equal(saved.postId, 6)
  assert.equal(drafts.length, 2)
})

const note = {
  ...entry,
  kind: '笔记',
  postId: 5,
  task: 1,
  title: '表达',
  notes: 'figures',
}
test('a word inside a paragraph or another article is not a saved note', async () => {
  const { call, drafts, count } = mock()
  drafts[0].content = body('There were no figures for searches.')
  drafts[1].content = body('figures')
  const { revision } = await call('list_entries')
  const first = await call('add_entry', { ...note, revision })
  assert.equal(first.postId, 5)
  assert.ok(first.notes.endsWith('\nfigures'))
  assert.equal((await call('add_entry', { ...note, revision })).unchanged, true)
  assert.equal(count(), 1)
})
test('practice text must not suppress a knowledge note on the same post', async () => {
  const { call, count } = mock()
  const read = () => call('list_entries', { postId: 5 })
  await call('add_entry', {
    ...note,
    kind: '练习',
    revision: (await read()).revision,
  })
  const saved = await call('add_entry', {
    ...note,
    id: id.replace('1', '2'),
    revision: (await read()).revision,
  })
  assert.equal(saved.kind, '笔记')
  assert.equal(count(), 2)
})
test('malformed records only quarantine the damaged article and prevent blind creation', async () => {
  const { call, drafts, count } = mock()
  drafts[1].content.root.children.push(
    {
      ...body('【雅思｜2026-12-22｜写作｜计划｜待完成】x').root.children[0],
      type: 'heading',
    },
    ...body('记录编号 · abc').root.children,
  )
  const { revision, total, warnings } = await call('list_entries')
  assert.equal(total, 1)
  assert.deepEqual(
    warnings.map((w) => w.postId),
    [6],
  )
  await assert.rejects(
    call('add_entry', { ...note, postId: 6, revision }),
    /格式异常/,
  )
  await assert.rejects(
    call('add_entry', { ...entry, newTopic: true, revision }),
    /禁止新建/,
  )
  assert.equal((await call('add_entry', { ...note, revision })).postId, 5)
  assert.equal(count(), 1)
})
test('a new revision prevents combining pages and saving against stale content', async () => {
  const { call, drafts, count } = mock()
  const { revision } = await call('list_entries', { limit: 1 })
  drafts[0].content = body('concurrent edit')
  await assert.rejects(call('list_entries', { revision, offset: 1 }), /第一页/)
  await assert.rejects(call('add_entry', { ...note, revision }), /revision/)
  assert.equal(count(), 0)
})
test('a last-minute manual edit blocks PATCH even if the timestamp is unchanged', async () => {
  const { call, count } = mock({
    beforeRead: (ds) => {
      ds[0].title = 'edited'
    },
  })
  const { revision } = await call('list_entries')
  await assert.rejects(call('add_entry', { ...note, revision }), /文章已变化/)
  assert.equal(count(), 0)
})
test('readback checks old text and formatting as well as new content', async () => {
  for (const modify of [
    (nodes) => nodes.shift(),
    (nodes) => (nodes[0].children[0].format = 0),
  ]) {
    const { call, count } = mock({
      afterWrite: (ds) => modify(ds[0].content.root.children),
    })
    const { revision } = await call('list_entries')
    await assert.rejects(call('add_entry', { ...note, revision }), /写入未确认/)
    assert.equal(count(), 1)
  }
})
test('a lost response after saving can be retried without duplicating paragraphs', async () => {
  const { call, count } = mock({
    afterWrite: () => {
      throw new Error('timeout')
    },
  })
  const { revision } = await call('list_entries')
  await assert.rejects(call('add_entry', { ...note, revision }), /timeout/)
  const saved = await call('add_entry', { ...note, revision })
  assert.equal(saved.unchanged, true)
  assert.equal(count(), 1)
})
test('parallel requests in one process cannot replace a just-written entry', async () => {
  const { call, count } = mock()
  const { revision } = await call('list_entries')
  const [a, b] = await Promise.allSettled([
    call('add_entry', { ...note, revision }),
    call('add_entry', { ...note, notes: 'different', revision }),
  ])
  assert.equal(a.status, 'fulfilled')
  assert.match(b.reason.message, /revision/)
  assert.equal(count(), 1)
})
test('a title can identify a writing task even without categories', async () => {
  const { call, drafts } = mock()
  drafts[0].categories = []
  const { entries, revision } = await call('list_entries', { postId: 5 })
  assert.equal(entries[0].task, 1)
  await assert.rejects(
    call('add_entry', { ...note, task: 2, revision }),
    /科目或任务/,
  )
})

test('manual plan formatting survives completion', async () => {
  const { call, drafts } = mock()
  const { revision } = await call('list_entries')
  const saved = await call('add_entry', { ...entry, revision, postId: 5 })
  const header = drafts[0].content.root.children[1]
  header.tag = 'h2'
  header.children[0].format = 1
  await call('finish_plan', { id: saved.id })
  const updated = drafts[0].content.root.children[1]
  assert.equal(updated.tag, 'h2')
  assert.equal(updated.children[0].format, 1)
  assert.match(updated.children[0].text, /已完成/)
})
test('inconsistent new task title is rejected before POST', async () => {
  const { call, count } = mock()
  const { revision } = await call('list_entries')
  await assert.rejects(
    call('add_entry', {
      ...entry,
      title: '雅思大作文｜新文章',
      task: 1,
      newTopic: true,
      revision,
    }),
  )
  assert.equal(count(), 0)
})
