import { test } from 'node:test';
import { assertConsumerPin } from '../shared/dust-wave-platform/packages/test-core/src/consumer-pin.js';
import { fileURLToPath } from 'node:url';

test('Platform and Test Core remain pinned together', () => {
  assertConsumerPin({
    root: fileURLToPath(new URL('../', import.meta.url)),
    expectedCommit: '2e9d35d7bf12cec64160eada9e291b3090ddb4f1',
    packages: { 'form-core': '0.1.0', 'site-shell': '0.11.0', 'test-core': '0.9.0', 'worker-core': '0.24.0', 'admin-shell': '0.26.0' },
    lockfiles: [{
      path: 'workers/forms/package-lock.json',
      packages: { '../../shared/dust-wave-platform/packages/worker-core': '0.24.0' }
    }, { path: 'package-lock.json', packages: { 'node_modules/@playwright/test': '1.64.1' } }],
  });
});
