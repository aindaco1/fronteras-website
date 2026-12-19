import { test } from 'node:test';
import { assertConsumerPin } from '../shared/dust-wave-platform/packages/test-core/src/consumer-pin.js';
import { fileURLToPath } from 'node:url';

test('Platform and Test Core remain pinned together', () => {
  assertConsumerPin({
    root: fileURLToPath(new URL('../', import.meta.url)),
    expectedCommit: '5009d9deea1d9d3a958d00e6ccbc2786f9fdd2e1',
    packages: { 'site-shell': '0.11.0', 'test-core': '0.9.0', 'worker-core': '0.23.0' },
    lockfiles: [{ path: 'package-lock.json', packages: { 'node_modules/@playwright/test': '1.64.1' } }],
  });
});
