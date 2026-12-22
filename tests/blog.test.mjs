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
function mock() {
  const posts = [
    { id: 1, slug: 'other', _status: 'draft' },
    { id: 2, slug: 'ielts-coach-' + id, _status: 'published' },
  ]
  const call = notebook(async (path, method = 'GET', data) => {
    const url = new URL(path, 'https://example.org')
    assert.equal(url.pathname, '/posts')
    assert.equal(url.searchParams.get('draft'), 'true')
    if (method === 'GET') {
      assert.equal(url.searchParams.get('where[_status][equals]'), 'draft')
      const page = Number(url.searchParams.get('page'))
      return {
        docs: posts.slice(page - 1, page),
        hasNextPage: page < posts.length,
      }
    }
    assert.equal(data._status, 'draft')
    assert.equal(data.generateSlug, false)
    if (method === 'POST')
      posts.push({
        ...data,
        id: posts.length + 1,
        updatedAt: new Date().toISOString(),
      })
    else {
      assert.equal(method, 'PATCH')
      assert.equal(data.content, undefined)
      const old = posts.find(
        (p) => String(p.id) === url.searchParams.get('where[id][equals]'),
      )
      for (const key of ['slug', '_status', 'updatedAt'])
        assert.equal(
          url.searchParams.get('where[' + key + '][equals]'),
          old[key],
        )
      Object.assign(old, data)
    }
  })
  return { posts, call }
}
test('drafts, retries, pagination, editable notes and plan completion', async () => {
  const { call, posts } = mock()
  assert.equal((await call('list_entries')).total, 0)
  const saved = await call('add_entry', entry)
  assert.equal(saved.notes, entry.notes)
  assert.deepEqual(await call('add_entry', entry), saved)
  await assert.rejects(call('add_entry', { ...entry, title: 'different' }))
  assert.equal(posts.length, 3)
  posts[2].content.root.children[0].children[0].text = '手动修改'
  const done = await call('finish_plan', { id })
  assert.equal(done.done, true)
  assert.ok(done.notes.startsWith('手动修改'))
  assert.deepEqual(await call('finish_plan', { id }), done)
  assert.equal(posts[1]._status, 'published')
  const practice = {
    ...entry,
    id: id.replace('1', '2'),
    kind: '练习',
    score: 7.5,
    source: 'AI 估分',
  }
  assert.equal((await call('add_entry', practice)).score, 7.5)
  await assert.rejects(call('finish_plan', { id: practice.id }))
  assert.equal((await call('list_entries', { kind: '练习' })).total, 1)
  assert.equal(
    (await call('list_entries', { offset: 1, limit: 1 })).entries[0].id,
    id,
  )
  assert.equal((await call('list_entries', { since: '2026-12-23' })).total, 0)
})
test('invalid inputs never call the blog', async () => {
  let requests = 0
  const call = notebook(() => {
    requests++
  })
  for (const patch of [
    { id: 'bad' },
    { score: 7.2, source: '自评' },
    { score: 7 },
    { date: '2026-02-30' },
    { _status: 'published' },
    { subject: '其他' },
  ]) {
    await assert.rejects(call('add_entry', { ...entry, ...patch }))
  }
  await assert.rejects(call('delete', { id }))
  assert.equal(requests, 0)
})
