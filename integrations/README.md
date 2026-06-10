# DataSync + Bolt Clone Integration (Phase 1)

This folder contains the concrete glue patterns for a bolt.new-style clone to use DataSync for managed Neon (or mock) databases.

## 1. Provision a Database from the Clone

From your clone's server (after the user is authenticated with Supabase):

```ts
// In your clone backend / server action / API route
const DATASYNC_BASE = process.env.DATASYNC_URL || 'http://localhost:3000';

async function ensureDatabaseForProject(cloneProjectId: string, userAccessToken: string) {
  const res = await fetch(`${DATASYNC_BASE}/api/databases/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${userAccessToken}`,   // Supabase access token for the end user
    },
    body: JSON.stringify({
      appProjectId: cloneProjectId,           // reuse your project id as DataSync's appProjectId
      name: 'Main DB',
    }),
  });

  const json = await res.json();
  if (!json.success) throw new Error(json.error);

  return json.instance; // { id, status, appProjectId, ... }
}
```

The route ensures the `appProject` row exists for this Supabase user and delegates to the guarded provisioning flow (encryption, audit, status machine, Neon provider).

## 2. Retrieve Safe Connection + Example Code

```ts
async function getConnectionPackage(databaseInstanceId: string, userAccessToken: string) {
  const res = await fetch(
    `${DATASYNC_BASE}/api/databases/${databaseInstanceId}/connection-for-app`,
    {
      headers: { Authorization: `Bearer ${userAccessToken}` },
    }
  );

  const { info } = await res.json();
  return info; // SafeConnectionInfo with .serverOnly + .examples + public metadata
}
```

**Never** send `info.serverOnly.databaseUrl` to the browser. Only use it on the server to build files for the preview.

## 3. Inject into MiniBlitzEmbed / WebContainer (the live preview)

The clone should hold a ref to the embed:

```tsx
import { MiniBlitzEmbed, type MiniBlitzHandle } from 'mini-blitz'; // or relative import from your copy

const embedRef = useRef<MiniBlitzHandle>(null);

// After getting the connection package from DataSync...
async function injectDatabaseIntoPreview(info: any) {
  const handle = embedRef.current;
  if (!handle) return;

  const serverFileContent = info.examples.neonHttpServer
    // Replace the placeholder with the real (decrypted) URL at injection time
    .replace('process.env.DATABASE_URL!', JSON.stringify(info.serverOnly.databaseUrl));

  // Preferred: direct write (if you expose writeFile on the handle / via postMessage)
  if (typeof handle.writeFile === 'function') {
    await handle.writeFile('app/lib/db.server.ts', serverFileContent);
  } else {
    // Fallback: use AI-style patch (the embed already supports this well)
    await handle.applyPatch(
      `Add a server-only database client using this connection string. ` +
      `Create app/lib/db.server.ts with the following content and make sure it uses import 'server-only':\n\n${serverFileContent}`
    );
  }

  // Optional: also write a .env.server or update existing env for the server side of the preview
  await handle.writeFile?.('.env', `DATABASE_URL=${info.serverOnly.databaseUrl}\n`); // if your template reads it server-side only

  // Tell the user / UI that the DB is ready
  // The preview should now be able to import from 'app/lib/db.server' in server code and run queries.
}
```

### Important Safety Rules (enforced by the design)
- The real `DATABASE_URL` only ever exists in server memory inside DataSync (during decrypt) and momentarily inside the clone's server when building the file for the WebContainer.
- In the generated app, the file that receives the URL **must** start with `import 'server-only'`.
- Client components should use Supabase (anon key + RLS) or a server proxy after you apply an Auth template (Phase 5).

## 4. Full Minimal Flow in Clone (pseudocode)

```ts
const projectId = currentProject.id; // your clone's project
const token = supabase.auth.getSession()...access_token;

const dbInstance = await ensureDatabaseForProject(projectId, token);
const connectionInfo = await getConnectionPackage(dbInstance.id, token);

await injectDatabaseIntoPreview(connectionInfo);

// Optionally open a "Manage Database" link or embed the DataSync dashboard:
// window.open(`${DATASYNC_BASE}/projects/${projectId}/database`, '_blank');
```

## 5. Local Testing (Foundation Mode)

While developing the clone you can still use the dev session:

- Call the endpoints without Authorization header (or with a dev cookie set via /api/dev-login).
- Or use the `ensureDevSupabaseUserForTesting` helper inside DataSync for simulation.

## Files of Interest (in DataSync)

- `app/api/databases/create/route.ts`
- `app/api/databases/[id]/connection-for-app/route.ts`
- `lib/connection-for-app.ts` — the rich safe payload generator
- `lib/auth.ts` + `lib/supabase.ts` — the auth that accepts clone tokens
- Existing `app/actions/database.ts` and migration engine are reused unchanged (all safety preserved)

## Next (later phases)

- Phase 2: Full Supabase session swap (mostly done)
- Phase 4: AI agent callable from clone (done)
- Phase 5: Auth templates that also return updated example code with RLS + profiles (done)
- Phase 6: Full host example + bidirectional events + production polish — see `examples/bolt-clone-host/README.md` for the reference implementation.

This Phase 1 surface is the minimum that lets a clone deliver "add a real isolated Postgres DB that works in the live preview" with excellent security properties.
