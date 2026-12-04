import assert from 'node:assert/strict'
import test from 'node:test'
import { FOLLOW_UP_PREFERENCES_PATH, deliveryFor, getFollowUpBehavior, readFollowUpBehavior, refreshFollowUpBehavior, rememberFollowUpBehavior, subscribeFollowUpBehavior } from '../../web/src/followUpBehavior.ts'

test('a message sent while the conversation is working steers or queues by the setting', () => {
  rememberFollowUpBehavior('queue')
  assert.equal(deliveryFor(false, 0, 'steer'), 'send')
  assert.equal(deliveryFor(false, 1, 'steer'), 'queue', 'messages already waiting keep their turn')
  assert.equal(deliveryFor(true, 0, 'steer'), 'steer')
  assert.equal(deliveryFor(true, 2, 'steer'), 'steer')
  assert.equal(deliveryFor(true, 0, 'queue'), 'queue')
  assert.equal(deliveryFor(true, 0), 'queue', 'the last known setting is the default')
})

test('the setting is read only when Aside states it', () => {
  assert.equal(readFollowUpBehavior({ followUpBehavior: 'steer' }), 'steer')
  assert.equal(readFollowUpBehavior({ followUpBehavior: 'queue' }), 'queue')
  assert.equal(readFollowUpBehavior({ followUpBehavior: 'later' }), undefined)
  assert.equal(readFollowUpBehavior({}), undefined)
  assert.equal(readFollowUpBehavior(null), undefined)
  assert.equal(readFollowUpBehavior('steer'), undefined)
})

test('a failed read keeps the last known setting and listeners hear each change once', async () => {
  rememberFollowUpBehavior('queue')
  let changes = 0
  const unsubscribe = subscribeFollowUpBehavior(() => { changes += 1 })
  await refreshFollowUpBehavior(async path => {
    assert.equal(path, FOLLOW_UP_PREFERENCES_PATH)
    return new Response(JSON.stringify({ followUpBehavior: 'steer' }))
  })
  assert.equal(getFollowUpBehavior(), 'steer')
  assert.equal(changes, 1)
  await refreshFollowUpBehavior(async () => { throw new Error('offline') })
  await refreshFollowUpBehavior(async () => new Response('not json'))
  assert.equal(getFollowUpBehavior(), 'steer', 'a failed read changes nothing')
  rememberFollowUpBehavior('steer')
  assert.equal(changes, 1, 'writing the same value again is not a change')
  unsubscribe()
  rememberFollowUpBehavior('queue')
  assert.equal(changes, 1, 'an unsubscribed listener hears nothing')
})

test('reads asked for at the same time share one request', async () => {
  rememberFollowUpBehavior('queue')
  let requests = 0
  const request = async () => { requests += 1; return new Response(JSON.stringify({ followUpBehavior: 'steer' })) }
  await Promise.all([refreshFollowUpBehavior(request), refreshFollowUpBehavior(request), refreshFollowUpBehavior(request)])
  assert.equal(requests, 1)
  assert.equal(getFollowUpBehavior(), 'steer')
  rememberFollowUpBehavior('queue')
})
