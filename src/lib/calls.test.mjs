import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCallDuration } from '../models/calls.js';

test('call duration formats sub-hour calls', () => {
  assert.equal(formatCallDuration(0), '0:00');
  assert.equal(formatCallDuration(65), '1:05');
  assert.equal(formatCallDuration(3599), '59:59');
});

test('call duration formats hour-long calls and rejects invalid values', () => {
  assert.equal(formatCallDuration(3600), '1:00:00');
  assert.equal(formatCallDuration(3661), '1:01:01');
  assert.equal(formatCallDuration(-10), '0:00');
  assert.equal(formatCallDuration(Number.NaN), '0:00');
});
