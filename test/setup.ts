import { execSync } from 'node:child_process';
import type { TestProject } from 'vitest/node';

export default function setup(project: TestProject) {
  const env = { ...process.env, ...project.config.env };
  execSync('npm run db:create && npm run db:migrate', { env, stdio: 'inherit' });
}
