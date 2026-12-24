import { it } from 'node:test';
import assert from 'node:assert/strict';
import { parsePosition } from './timecode.js';

it('parsePosition: 秒・分:秒・時:分:秒を受け付け、それ以外は null', () => {
  const cases: Array<[string, number | null]> = [
    ['0', 0],
    ['90', 90],
    [' 1:30 ', 90],
    ['90:00', 5400],
    ['1:02:03', 3723],
    ['1:60', null],
    ['1:60:00', null],
    ['-5', null],
    ['1.5', null],
    ['1:', null],
    ['abc', null],
    ['', null],
  ];
  for (const [input, expected] of cases) assert.equal(parsePosition(input), expected, input);
});
