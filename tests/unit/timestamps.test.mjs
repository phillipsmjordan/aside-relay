import assert from 'node:assert/strict'
import test from 'node:test'
import { formatFullTime, formatMessageTime, toMillis } from '../../web/src/timestamps.ts'

const now = new Date(2026, 11, 8, 15, 30)
const at = (year, month, day, hour, minute) => new Date(year, month - 1, day, hour, minute).getTime()

test('a message from today shows only its time', () => {
  assert.equal(formatMessageTime(at(2026, 12, 8, 14, 41), now), '2:41 PM')
  assert.equal(formatMessageTime(at(2026, 12, 8, 0, 5), now), '12:05 AM')
})

test('older messages carry the day, and the year once it differs', () => {
  assert.equal(formatMessageTime(at(2026, 12, 7, 9, 3), now), 'Yesterday 9:03 AM')
  assert.equal(formatMessageTime(at(2026, 11, 30, 18, 7), now), 'Nov 30, 6:07 PM')
  assert.equal(formatMessageTime(at(2025, 12, 31, 23, 59), now), 'Dec 31, 2025, 11:59 PM')
})

test('a message stamped later today still reads as a time', () => {
  assert.equal(formatMessageTime(at(2026, 12, 8, 23, 0), now), '11:00 PM')
})

test('missing or unusable stamps render nothing', () => {
  for (const value of [undefined, null, '', NaN, 0, -5, Infinity, '1796765973106', {}]) {
    assert.equal(formatMessageTime(value, now), '')
    assert.equal(formatFullTime(value), '')
  }
})

test('second-based stamps are read as seconds', () => {
  assert.equal(toMillis(1796765973), 1796765973000)
  assert.equal(toMillis(1796765973106), 1796765973106)
  assert.equal(formatMessageTime(Math.floor(at(2026, 12, 8, 14, 39) / 1000), now), '2:39 PM')
})

test('the tooltip form always names the day', () => {
  assert.match(formatFullTime(at(2026, 12, 8, 14, 41)), /Dec 8, 2026.*2:41\s?PM/)
})
