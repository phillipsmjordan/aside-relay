import assert from 'node:assert/strict'
import test from 'node:test'
import { isMacOnlySuspension, MAC_ONLY_APPROVAL_MESSAGE } from '../../web/src/suspension.ts'
import { formatRequestError } from '../../web/src/errors.ts'

test('Mac app control approvals are recognised as ones Aside refuses from the relay', () => {
  assert.equal(isMacOnlySuspension({ kind: 'approval', toolCallId: 't1', request: { scope: { type: 'computer' } } }), true)
  assert.equal(isMacOnlySuspension({ kind: 'approval', toolCallId: 't1', request: { scope: { type: 'filesystem' } } }), false)
  assert.equal(isMacOnlySuspension({ kind: 'approval', toolCallId: 't1' }), false)
  assert.equal(isMacOnlySuspension({ kind: 'approval', toolCallId: 't1', request: 'Allow opening a tab?' }), false)
  assert.equal(isMacOnlySuspension({ kind: 'ask-user-question', toolCallId: 't1', requestId: 'abc' }), true)
  assert.equal(isMacOnlySuspension({ kind: 'ask-user-question', toolCallId: 't1', request: { questions: [] } }), false)
  assert.equal(isMacOnlySuspension({ kind: 'action-confirmation', toolCallId: 't1' }), false)
})

test('the refusal reason reaches the screen instead of the generic token message', () => {
  assert.equal(formatRequestError({ message: MAC_ONLY_APPROVAL_MESSAGE, status: 403 }), MAC_ONLY_APPROVAL_MESSAGE)
  assert.equal(formatRequestError({ message: 'Something else Aside said', status: 403 }), 'Your access token does not have permission for this action.')
})
