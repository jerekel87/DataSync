/**
 * verify:clone-integration (Phase 6)
 *
 * Run with: npm run verify:clone-integration (add to package.json scripts if desired)
 *
 * This is a basic smoke check for the clone host integration surface.
 * It verifies key files from Phases 1-6 exist and some basic invariants.
 * For full E2E, manually run the loop described in examples/bolt-clone-host/README.md
 */

import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');

const requiredFiles = [
  'lib/connection-for-app.ts',
  'app/api/databases/create/route.ts',
  'app/api/databases/[id]/connection-for-app/route.ts',
  'app/api/databases/[id]/propose/route.ts',
  'app/actions/ai.ts',
  'app/projects/[id]/database/ai/page.tsx',
  'app/actions/database.ts', // contains enableAuthTemplate, createStorageBucket, etc.
  'lib/ai-db-agent.ts',
  'lib/migration-engine.ts', // has the generators
  'examples/bolt-clone-host/README.md',
  'lib/supabase.ts',
];

let passed = 0;
let failed = 0;

console.log('=== DataSync Clone Integration Verification (Phase 6) ===\n');

for (const rel of requiredFiles) {
  const full = path.join(ROOT, rel);
  if (fs.existsSync(full)) {
    console.log(`✓ ${rel}`);
    passed++;
  } else {
    console.error(`✗ MISSING: ${rel}`);
    failed++;
  }
}

// Check that writeFile is mentioned in the embed (for Phase 6 injection)
const embedPath = path.join(ROOT, '../mini-blitz/advanced/src/embed/MiniBlitzEmbed.tsx');
if (fs.existsSync(embedPath)) {
  const content = fs.readFileSync(embedPath, 'utf8');
  if (content.includes('writeFile') && content.includes('MiniBlitzHandle')) {
    console.log('✓ mini-blitz embed exposes writeFile on handle (Phase 6 extension)');
    passed++;
  } else {
    console.error('✗ mini-blitz embed does not appear to expose writeFile');
    failed++;
  }
} else {
  console.log('! mini-blitz not found at expected sibling path (ok if using separate repo)');
}

// Basic check for realtime / events mention in docs
const hostReadme = path.join(ROOT, 'examples/bolt-clone-host/README.md');
if (fs.existsSync(hostReadme)) {
  const content = fs.readFileSync(hostReadme, 'utf8');
  if (content.includes('realtime') || content.includes('events') || content.includes('provisioned')) {
    console.log('✓ Host README documents events / realtime integration');
    passed++;
  }
}

console.log(`\nPassed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  console.error('\nSome integration pieces are missing. See above.');
  process.exit(1);
} else {
  console.log('\nBasic clone integration surface looks good.');
  console.log('For full verification: follow the E2E loop in examples/bolt-clone-host/README.md');
  console.log('(provision → inject via writeFile → query in preview → AI propose → apply → data visible)');
}
