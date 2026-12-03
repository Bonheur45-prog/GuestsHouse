// Fails when client/src/contracts is not an exact copy of server/src/contracts.
// Fix: edit the server copy only, then run `node scripts/sync-contracts.mjs`.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Works from any folder: paths start at the repository root.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const a = join(root, 'server', 'src', 'contracts');
const b = join(root, 'client', 'src', 'contracts');
const list = (d) => readdirSync(d).filter((f) => f.endsWith('.ts')).sort();
const problems = [];
const left = list(a);
const right = list(b);
for (const f of left) {
  if (!right.includes(f)) problems.push(`${f} is missing from the client`);
  else if (readFileSync(join(a, f), 'utf8').replace(/\r\n/g, '\n') !== readFileSync(join(b, f), 'utf8').replace(/\r\n/g, '\n'))
    problems.push(`${f} differs`);
}
for (const f of right) if (!left.includes(f)) problems.push(`${f} is in the client but not the server`);
if (problems.length) {
  console.error(`The contracts are out of step:\n  ${problems.join('\n  ')}\nEdit server/src/contracts, then run: node scripts/sync-contracts.mjs`);
  process.exit(1);
}
console.log(`Contracts match (${left.length} files).`);
