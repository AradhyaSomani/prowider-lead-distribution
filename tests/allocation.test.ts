import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectProviders, type Candidate } from '../lib/allocation';

const provider = (id: number, kind: Candidate['kind'], position: number, extra: Partial<Candidate> = {}): Candidate =>
  ({ id, name: `Provider ${id}`, isActive: true, remaining: 10, kind, position, ...extra });

const service1 = (extra: Record<number, Partial<Candidate>> = {}) => [
  provider(1, 'mandatory', 1, extra[1]),
  provider(2, 'rotating', 1, extra[2]),
  provider(3, 'rotating', 2, extra[3]),
  provider(4, 'rotating', 3, extra[4]),
];

test('the rotation gives every pool provider the same number of leads', () => {
  let cursor = 0;
  const picks: number[][] = [];
  for (let i = 0; i < 3; i++) {
    const result = selectProviders(service1(), cursor);
    assert.ok(result.ok);
    picks.push(result.providerIds);
    cursor = result.cursor;
  }
  assert.deepEqual(picks, [[1, 2, 3], [1, 4, 2], [1, 3, 4]]);
});

test('an unavailable rotating provider is skipped', () => {
  const result = selectProviders(service1({ 3: { remaining: 0 } }), 0);
  assert.deepEqual(result, { ok: true, providerIds: [1, 2, 4], cursor: 3 });
});

test('a full or inactive mandatory provider blocks the lead, with the reason', () => {
  const full = selectProviders(service1({ 1: { remaining: 0 } }), 0);
  assert.ok(!full.ok && full.reason.includes('Provider 1 has used its monthly quota'));
  const inactive = selectProviders(service1({ 1: { isActive: false } }), 0);
  assert.ok(!inactive.ok && inactive.reason.includes('Provider 1 is inactive'));
});

test('too few rotating providers blocks the lead instead of assigning two', () => {
  const result = selectProviders(service1({ 2: { remaining: 0 }, 3: { isActive: false } }), 0);
  assert.ok(!result.ok && result.reason.includes('only 1 available'));
});
