// Copies the contracts from the server (the master copy) to the client.
// Run from the repository root after every change to server/src/contracts:
//   node scripts/sync-contracts.mjs
// Never edit client/src/contracts by hand; CI fails if the two differ (scripts/check-contracts.mjs).
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const from = join('server', 'src', 'contracts');
const to = join('client', 'src', 'contracts');

rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
const files = readdirSync(from).filter((f) => f.endsWith('.ts'));
for (const f of files) copyFileSync(join(from, f), join(to, f));
console.log(`Copied ${files.length} contract files to ${to}.`);
