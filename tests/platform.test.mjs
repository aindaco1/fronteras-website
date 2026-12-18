import { test } from 'node:test';
import { assertConsumerPin } from '../shared/dust-wave-platform/packages/test-core/src/consumer-pin.js';
import { fileURLToPath } from 'node:url';

test('Platform and Test Core remain pinned together', () => {
  assertConsumerPin({
    root: fileURLToPath(new URL('../', import.meta.url)),
    expectedCommit: '9896d00f06027e77a16f2a703115f39eef1c8916',
    packages: { 'site-shell': '0.9.0', 'test-core': '0.9.0', 'worker-core': '0.23.0' },
    lockfiles: [{ path: 'package-lock.json', packages: { 'node_modules/@playwright/test': '1.64.1' } }],
  });
});
