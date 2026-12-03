import assert from 'node:assert/strict'
import test from 'node:test'
import { NO_PROJECT_ID, filterLabel, nativeQueryKey, nativeSessionsUrl, pinnedVisible, toggleValue } from '../../web/src/sidebarFilters.ts'

const names = new Map([['p1', 'soapbox'], ['p2', 'personal']])

test('picking and unpicking keeps the order the rest were picked in', () => {
  assert.deepEqual(toggleValue([], 'a'), ['a'])
  assert.deepEqual(toggleValue(['a'], 'b'), ['a', 'b'])
  assert.deepEqual(toggleValue(['a', 'b', 'c'], 'b'), ['a', 'c'])
  assert.deepEqual(toggleValue(['a'], 'a'), [])
})

test('a filter button names what is picked', () => {
  assert.equal(filterLabel([], names, 'All projects', 'projects'), 'All projects')
  assert.equal(filterLabel(['p2'], names, 'All projects', 'projects'), 'personal')
  assert.equal(filterLabel(['p1', 'p2'], names, 'All projects', 'projects'), '2 projects')
  assert.equal(filterLabel(['running', 'idle'], new Map([['running', 'Running']]), 'All statuses', 'statuses'), '2 statuses')
})

test('each picked value is sent to the list separately', () => {
  const url = nativeSessionsUrl({ view: 'active', sort: 'newest', projectIds: ['p1', 'p2'], statuses: ['running', 'suspended'], query: ' bill ', cursor: 0, limit: 50 })
  const params = new URL(url, 'http://relay').searchParams
  assert.deepEqual(params.getAll('projectId'), ['p1', 'p2'])
  assert.deepEqual(params.getAll('status'), ['running', 'suspended'])
  assert.equal(params.get('q'), 'bill')
  assert.equal(params.get('archived'), 'exclude')
  const plain = new URL(nativeSessionsUrl({ view: 'archived', sort: 'oldest', projectIds: [], statuses: [], query: '', cursor: 100, limit: 50 }), 'http://relay').searchParams
  assert.equal(plain.has('projectId'), false)
  assert.equal(plain.has('status'), false)
  assert.equal(plain.get('archived'), 'only')
})

test('the query key changes with the set of values picked', () => {
  const base = { view: 'active', sort: 'newest', query: '' }
  assert.notEqual(nativeQueryKey({ ...base, projectIds: ['p1'], statuses: [] }), nativeQueryKey({ ...base, projectIds: ['p1', 'p2'], statuses: [] }))
  assert.notEqual(nativeQueryKey({ ...base, projectIds: [], statuses: ['idle'] }), nativeQueryKey({ ...base, projectIds: [], statuses: ['running'] }))
})

test('the "No project" tick becomes a noProject flag, not a project id', () => {
  const url = nativeSessionsUrl({ view: 'active', sort: 'newest', projectIds: [NO_PROJECT_ID], statuses: [], query: '', cursor: 0, limit: 50 })
  const params = new URL(url, 'http://relay').searchParams
  assert.equal(params.get('noProject'), '1')
  assert.equal(params.has('projectId'), false)
  const mixed = new URL(nativeSessionsUrl({ view: 'active', sort: 'newest', projectIds: ['p1', NO_PROJECT_ID], statuses: [], query: '', cursor: 0, limit: 50 }), 'http://relay').searchParams
  assert.deepEqual(mixed.getAll('projectId'), ['p1'])
  assert.equal(mixed.get('noProject'), '1')
})

test('a running or unread pinned chat is always shown, even with pinned hidden', () => {
  const pinnedRead = { isPinned: true, unread: false }
  const pinnedUnread = { isPinned: true, unread: true }
  const pinnedRunning = { isPinned: true, unread: false, status: 'running' }
  const pinnedIdle = { isPinned: true, unread: false, status: 'idle' }
  const plain = { isPinned: false, unread: false }
  assert.equal(pinnedVisible(pinnedRead, true), true)
  assert.equal(pinnedVisible(pinnedRead, false), false)
  assert.equal(pinnedVisible(pinnedUnread, false), true)
  assert.equal(pinnedVisible(pinnedUnread, true), true)
  assert.equal(pinnedVisible(pinnedRunning, false), true)
  assert.equal(pinnedVisible(pinnedRunning, true), true)
  assert.equal(pinnedVisible(pinnedIdle, false), false)
  assert.equal(pinnedVisible(plain, false), true)
})
