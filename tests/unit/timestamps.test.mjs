import assert from 'node:assert/strict'
import test from 'node:test'
import { formatFullTime, formatMessageTime, formatShortDate, toMillis } from '../../web/src/timestamps.ts'

const at = (year, month, day, hour, minute) => new Date(year, month - 1, day, hour, minute).getTime()

test('the short date is the weekday, then the numeric month, day and year', () => {
  assert.equal(formatShortDate(at(2026, 12, 8, 14, 41)), 'Tu. 12/8/2026')
  assert.equal(formatShortDate(at(2026, 12, 6, 9, 3)), 'Su. 12/6/2026')
  assert.equal(formatShortDate(at(2025, 1, 1, 0, 5)), 'We. 1/1/2025')
})

test('every weekday has its two-letter form', () => {
  const week = [6, 7, 8, 9, 10, 11, 12].map(day => formatShortDate(at(2026, 12, day, 12, 0)).split(' ')[0])
  assert.deepEqual(week, ['Su.', 'Mo.', 'Tu.', 'We.', 'Th.', 'Fr.', 'Sa.'])
})

test('a message label is the short date and the clock time', () => {
  assert.equal(formatMessageTime(at(2026, 12, 8, 14, 41)), 'Tu. 12/8/2026 2:41 PM')
  assert.equal(formatMessageTime(at(2026, 12, 8, 0, 5)), 'Tu. 12/8/2026 12:05 AM')
})

test('missing or unusable stamps render nothing', () => {
  for (const value of [undefined, null, '', NaN, 0, -5, Infinity, '1796765973106', {}]) {
    assert.equal(formatMessageTime(value), '')
    assert.equal(formatShortDate(value), '')
    assert.equal(formatFullTime(value), '')
  }
})

test('second-based stamps are read as seconds', () => {
  assert.equal(toMillis(1796765973), 1796765973000)
  assert.equal(toMillis(1796765973106), 1796765973106)
  assert.equal(formatMessageTime(Math.floor(at(2026, 12, 8, 14, 39) / 1000)), 'Tu. 12/8/2026 2:39 PM')
})

test('the tooltip form spells the date out', () => {
  assert.match(formatFullTime(at(2026, 12, 8, 14, 41)), /Dec 8, 2026.*2:41\s?PM/)
})
