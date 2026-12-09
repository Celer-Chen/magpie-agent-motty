import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSelectionPayload, mapModelItem } from '../motty.agent.mjs';

const gateway = { v1: 'http://127.0.0.1:3425/v1', key: 'must-not-be-forwarded' };

test('maps labels and keeps only distinct usable Motty CSV efforts', () => {
  assert.deepEqual(mapModelItem({
    id: 'wire-id', name: ' Display name ',
    efforts: ['low', '', ' high ', 'no,comma', null, 'low', '   '],
  }), { name: 'wire-id', label: 'Display name', efforts: ['low', 'high'] });
  assert.deepEqual(mapModelItem({ id: 'same', name: 'same', efforts: [] }), { name: 'same' });
  assert.equal(mapModelItem({ id: '   ' }), null);
});

test('selected model is first when absent and model identifiers are deduplicated', () => {
  const payload = buildSelectionPayload({
    gateway,
    model: { id: 'chosen', name: 'Chosen display', efforts: ['high'] },
    models: [
      { id: 'other', name: 'Other' },
      { id: 'other', name: 'second duplicate' },
    ],
  });
  assert.equal(payload.model, 'chosen');
  assert.deepEqual(payload.models, [
    { name: 'chosen', label: 'Chosen display', efforts: ['high'] },
    { name: 'other', label: 'Other' },
  ]);
});

test('normalizes a /v1 input to the dedicated keyless Motty endpoint', () => {
  const payload = buildSelectionPayload({ gateway, model: { id: 'm' }, models: [{ id: 'm' }] });
  assert.equal(payload['gateway.url'], 'http://127.0.0.1:3425/agent/motty/v1');
  assert.equal(Object.hasOwn(payload, 'gateway.key'), false);
  assert.deepEqual(payload.models, [{ name: 'm' }]);
  assert.equal(
    buildSelectionPayload({ gateway: { v1: 'https://[::1]:8443/' }, model: { id: 'm' } })['gateway.url'],
    'https://[::1]:8443/agent/motty/v1',
  );
});

test('rejects missing selections and non-loopback or ambiguous gateway URLs', () => {
  assert.throws(() => buildSelectionPayload({ gateway, model: { id: ' ' } }), /selected model/i);
  for (const v1 of [
    '', 'file:///tmp', 'http://example.com/v1', 'http://user@localhost/v1',
    'http://localhost:65536/v1', 'http://localhost/v1?token=x',
    'http://localhost/v1#frag', 'http://localhost/prefix/v1',
  ]) {
    assert.throws(() => buildSelectionPayload({ gateway: { v1 }, model: { id: 'm' } }), undefined, v1);
  }
});
