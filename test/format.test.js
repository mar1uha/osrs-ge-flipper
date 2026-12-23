import assert from 'node:assert/strict';
import test from 'node:test';
import { age, gp, parseGp } from '../public/format.js';

test('parses gp shorthand', () => {
  assert.equal(parseGp('10m'), 10_000_000);
  assert.equal(parseGp(' 1.5B '), 1_500_000_000);
  assert.equal(parseGp('1,250'), 1250);
  assert.equal(parseGp('0'), 0);
  assert.equal(parseGp(''), null);
  for (const bad of ['abc', '-5', '10mm', '1e5']) assert.ok(Number.isNaN(parseGp(bad)), bad);
});

test('formats gp and ages', () => {
  assert.equal(gp(null), '-');
  assert.equal(gp(0), '0');
  assert.equal(gp(-1234567), '-1,234,567');
  assert.equal(gp(12_345_678), '12.35M');
  assert.equal(gp(1_600_000_000), '1.60B');
  assert.equal(age(null), '-');
  assert.equal(age(1000, 1_000_000 + 125_000), '2m ago');
  assert.equal(age(1000, 1_000_000 + 7_200_000), '2h ago');
});
