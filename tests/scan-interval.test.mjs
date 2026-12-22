import test from 'node:test';
import assert from 'node:assert/strict';
import { parseScanInterval } from '../scan-interval.mjs';

test('parseScanInterval accepts the two short intervals and existing whole-minute range', () => {
    assert.equal(parseScanInterval('0.15'), 0.15);
    assert.equal(parseScanInterval('0.5'), 0.5);
    assert.equal(parseScanInterval('1'), 1);
    assert.equal(parseScanInterval('30'), 30);
});

test('parseScanInterval rejects unsupported fractions and out-of-range values', () => {
    assert.equal(parseScanInterval('0.25'), null);
    assert.equal(parseScanInterval('0'), null);
    assert.equal(parseScanInterval('31'), null);
    assert.equal(parseScanInterval('1.5'), null);
});
