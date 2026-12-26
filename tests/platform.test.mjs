import { test } from 'node:test';
import { assertConsumerPin } from '../shared/dust-wave-platform/packages/test-core/src/consumer-pin.js';
import { fileURLToPath } from 'node:url';

test('Platform and Test Core remain pinned together', () => {
  assertConsumerPin({
    root: fileURLToPath(new URL('../', import.meta.url)),
    expectedCommit: 'e23c15d45bffb0f3a3b2305816e6fb094be22536',
    packages: { 'form-core': '0.2.0', 'site-shell': '0.11.0', 'test-core': '0.9.0', 'worker-core': '0.25.0', 'admin-shell': '0.27.0', 'design-core': '0.4.0' },
    lockfiles: [{
      path: 'workers/forms/package-lock.json',
      packages: { '../../shared/dust-wave-platform/packages/worker-core': '0.25.0' }
    }, { path: 'package-lock.json', packages: { 'node_modules/@playwright/test': '1.64.1' } }],
  });
});
