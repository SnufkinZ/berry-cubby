// Exports the public site (design_agent §4.10): the web app with the site flag,
// so a first visit opens the demo. Output: dist/, with public/_headers.
import { spawnSync } from 'node:child_process';

const result = spawnSync('npx', ['expo', 'export', '-p', 'web', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, EXPO_PUBLIC_DEMO_SITE: '1' },
});
process.exit(result.status ?? 1);
