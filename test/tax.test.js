import assert from 'node:assert/strict';
import test from 'node:test';
import { BOND_ID, EXEMPT_ITEMS, geTax, taxStatus } from '../lib/tax.js';

const NORMAL = 4151; // Abyssal whip

test('tax is 2% rounded down', () => {
  const cases = [
    [1, 0],
    [49, 0],
    [50, 1],
    [99, 1],
    [100, 2],
    [149, 2],
    [1_000_000, 20_000],
    [123_456_789, 2_469_135],
  ];
  for (const [price, tax] of cases) assert.equal(geTax(price, NORMAL), tax, `${price} gp`);
});

test('tax is capped at 5M from 250M gp', () => {
  assert.equal(geTax(249_999_999, NORMAL), 4_999_999);
  assert.equal(taxStatus(249_999_999, NORMAL), null);
  for (const price of [250_000_000, 250_000_001, 1_600_000_000]) {
    assert.equal(geTax(price, NORMAL), 5_000_000);
    assert.equal(taxStatus(price, NORMAL), 'capped');
  }
});

test('exempt items pay nothing', () => {
  assert.equal(EXEMPT_ITEMS.size, 48);
  assert.equal(geTax(14_000_000, BOND_ID), 0);
  assert.equal(geTax(200, 379), 0); // Lobster
  assert.equal(taxStatus(300_000_000, BOND_ID), 'exempt');
});
