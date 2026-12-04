#!/usr/bin/env node
/**
 * Unit tests for the working-hours calendar in `client.js`.
 *
 * The calendar helpers are lifted verbatim out of the shipped client bundle and
 * evaluated in isolation, so a regression in `client.js` fails here instead of
 * waking the user at 3 a.m. Times are asserted in Asia/Shanghai; CI runs this
 * with TZ=UTC on purpose, which proves the code ignores the machine time zone.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(join(root, 'client.js'), 'utf8')

const start = source.indexOf("const TZ = 'Asia/Shanghai';")
const end = source.indexOf('function poolOf(')
if (start < 0 || end < 0 || end <= start) {
  console.error('FAIL could not locate the calendar block in client.js')
  process.exit(1)
}

const MINUTE = 60000
const calendar = new Function(
  'MINUTE',
  `${source.slice(start, end)}\nreturn { shanghaiClock, isWorkday, shiftAt, nextShiftStart, alignToShift, shiftEndOf };`,
)(MINUTE)

const at = (iso) => Date.parse(iso)
const shanghai = (ms) => new Date(ms + 8 * 60 * MINUTE).toISOString().replace('T', ' ').slice(0, 16)

let failures = 0
function check(name, condition, detail) {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : `  ${detail}`}`)
}
const landsIn = (ms, iso, slackMinutes) =>
  calendar.shiftAt(ms) !== null && ms >= at(iso) && ms <= at(iso) + slackMinutes * MINUTE

console.log(`process TZ = ${process.env.TZ ?? '(system)'}\n`)

// Weekday windows: Monday/Tuesday/Thursday run to 21:00, other workdays to 19:00.
const thursday = calendar.shiftAt(at('2026-12-03T10:00:00+08:00'))
check('Thursday is a long shift', thursday !== null && thursday.end === 21 * 60, JSON.stringify(thursday))
check('Thursday 20:59 still on shift', calendar.shiftAt(at('2026-12-03T20:59:00+08:00')) !== null)
check('Thursday 21:00 off shift', calendar.shiftAt(at('2026-12-03T21:00:00+08:00')) === null)
check('Thursday 09:29 off shift', calendar.shiftAt(at('2026-12-03T09:29:00+08:00')) === null)
const friday = calendar.shiftAt(at('2026-12-04T18:00:00+08:00'))
check('Friday is a short shift', friday !== null && friday.end === 19 * 60, JSON.stringify(friday))
check('Friday 19:00 off shift', calendar.shiftAt(at('2026-12-04T19:00:00+08:00')) === null)
check('Tuesday is a long shift', calendar.shiftAt(at('2026-12-08T20:00:00+08:00')) !== null)
check('Wednesday is a short shift', calendar.shiftAt(at('2026-12-09T19:30:00+08:00')) === null)

// Weekends and statutory holidays are silent.
check('Saturday off', calendar.shiftAt(at('2026-12-05T10:00:00+08:00')) === null)
check('Sunday off', calendar.shiftAt(at('2026-12-06T10:00:00+08:00')) === null)
check('Spring Festival day off', calendar.shiftAt(at('2026-02-17T10:00:00+08:00')) === null)
check('National Day off', calendar.shiftAt(at('2026-10-02T10:00:00+08:00')) === null)
let holidayWeekSilent = true
for (let day = 15; day <= 23; day += 1) {
  const stamp = `2026-02-${String(day).padStart(2, '0')}`
  if (calendar.shiftAt(at(`${stamp}T10:00:00+08:00`)) !== null) holidayWeekSilent = false
}
check('whole Spring Festival week is silent', holidayWeekSilent)
check('work resumes on 2026-02-24', calendar.shiftAt(at('2026-02-24T10:00:00+08:00')) !== null)

// 调休: weekend days moved into the work week count as workdays (short shift).
for (const stamp of ['2026-02-14', '2026-10-10', '2027-02-14', '2027-05-08']) {
  const shift = calendar.shiftAt(at(`${stamp}T10:00:00+08:00`))
  check(`makeup workday ${stamp} is a short shift`, shift !== null && shift.end === 19 * 60, JSON.stringify(shift))
}
check('2027 Spring Festival day off', calendar.shiftAt(at('2027-02-08T10:00:00+08:00')) === null)

// Outside the shift a deadline is pushed to the next shift start.
check('Friday 19:05 lands on Monday 09:30-09:40',
  landsIn(calendar.alignToShift(at('2026-12-04T19:05:00+08:00')), '2026-12-07T09:30:00+08:00', 10))
check('Thursday 21:05 lands on Friday 09:30-09:40',
  landsIn(calendar.alignToShift(at('2026-12-03T21:05:00+08:00')), '2026-12-04T09:30:00+08:00', 10))
check('07:00 lands on the same day 09:30-09:40',
  landsIn(calendar.alignToShift(at('2026-12-03T07:00:00+08:00')), '2026-12-03T09:30:00+08:00', 10))
check('Saturday afternoon lands on Monday 09:30-09:40',
  landsIn(calendar.alignToShift(at('2026-12-05T15:00:00+08:00')), '2026-12-07T09:30:00+08:00', 10))
check('Spring Festival eve lands on the makeup Saturday 09:30-09:40',
  landsIn(calendar.alignToShift(at('2026-02-13T21:30:00+08:00')), '2026-02-14T09:30:00+08:00', 10))
check('after the makeup Saturday it lands on 2026-02-24',
  landsIn(calendar.alignToShift(at('2026-02-14T19:05:00+08:00')), '2026-02-24T09:30:00+08:00', 10))
check('a moment inside working hours is left alone',
  calendar.alignToShift(at('2026-12-03T20:30:00+08:00')) === at('2026-12-03T20:30:00+08:00'))

let alwaysInside = true
for (let index = 0; index < 200; index += 1) {
  if (!landsIn(calendar.alignToShift(at('2026-12-04T19:05:00+08:00')), '2026-12-07T09:30:00+08:00', 10)) alwaysInside = false
}
check('200 consecutive draws stay inside the next shift', alwaysInside)

// The Shanghai clock must not follow the machine time zone.
const clock = calendar.shanghaiClock(at('2026-12-03T13:45:00Z'))
check('Shanghai clock reads 2026-12-03 21:45 Thursday for 13:45Z',
  clock.stamp === '2026-12-03' && clock.minutes === 21 * 60 + 45 && clock.weekday === 4,
  `${clock.stamp} ${String(Math.floor(clock.minutes / 60)).padStart(2, '0')}:${String(clock.minutes % 60).padStart(2, '0')}`)
check('next shift start is Monday 09:30 Shanghai after a Friday evening',
  new Date(calendar.nextShiftStart(at('2026-12-04T18:50:00+08:00'))).toISOString() === '2026-12-07T01:30:00.000Z',
  shanghai(calendar.nextShiftStart(at('2026-12-04T18:50:00+08:00'))))

console.log(failures === 0 ? '\nALL CALENDAR TESTS PASSED' : `\n${failures} CALENDAR TEST(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
