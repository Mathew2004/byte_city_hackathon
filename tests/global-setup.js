// Build dist/ once before any test file runs, so the bundled entry points (what the Docker image
// runs) are tested as well as the source. One build avoids parallel test files racing on dist/.
import { execFileSync } from 'node:child_process';
import { root } from './helpers.js';

export default function setup() {
  execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'ignore' });
}
