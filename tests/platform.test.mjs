import { test } from 'node:test';
import { assertConsumerPin } from '../shared/dust-wave-platform/packages/test-core/src/consumer-pin.js';
import { fileURLToPath } from 'node:url';

test('Platform and Test Core remain pinned together', () => {
  assertConsumerPin({
    root: fileURLToPath(new URL('../', import.meta.url)),
    expectedCommit: 'bfb34dbf37106917ead381bccd5e194d9481722c',
    packages: { 'form-core': '0.2.0', 'site-shell': '0.11.0', 'test-core': '0.9.0', 'worker-core': '0.25.0', 'admin-shell': '0.28.0', 'design-core': '0.4.0' },
    lockfiles: [{
      path: 'workers/forms/package-lock.json',
      packages: { '../../shared/dust-wave-platform/packages/worker-core': '0.25.0' }
    }, { path: 'package-lock.json', packages: { 'node_modules/@playwright/test': '1.64.1' } }],
  });
});
