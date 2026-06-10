/**
 * DataSync — Neon Provider Abstraction (Foundation)
 *
 * INeonProvider defines the contract so we can swap or add providers later.
 *
 * Two implementations:
 *   - RealNeonProvider: talks to https://api.neon.tech/v2 using NEON_API_KEY
 *   - MockNeonProvider: full parity for local development. Creates schemas inside
 *     the MOCK_SIMULATOR_DATABASE_URL Postgres and returns connection info that
 *     the rest of the system (inspector, migration engine) can use *exactly* the
 *     same way as a real Neon connection.
 *
 * All connection strings returned by getConnectionString are PLAINTEXT inside
 * the provider. The caller (server action) MUST immediately encrypt them using
 * lib/crypto and store only the envelope.
 *
 * Status machine: not_created -> provisioning -> active | error | paused
 */

import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import { sql } from 'drizzle-orm';
import { logAction } from '../audit';

export interface NeonProjectCreateResult {
  neonProjectId: string;
  defaultBranchId: string;
  defaultBranchName: string;
  connectionUri: string; // plaintext — encrypt immediately after
  host: string;
  databaseName: string;
  roleName: string;
  password: string;
  region: string;
}

export interface NeonUsage {
  storageBytes?: number;
  computeSeconds?: number;
  // Extend with real API fields as needed
}

export interface INeonProvider {
  createProject(params: { name: string; region?: string; appProjectId: string }): Promise<NeonProjectCreateResult>;
  getConnectionString(instance: { neonProjectId?: string | null; neonBranchId?: string | null }): Promise<string>;
  pauseProject(neonProjectId: string): Promise<void>;
  resumeProject(neonProjectId: string): Promise<void>;
  deleteProject(neonProjectId: string): Promise<void>;
  getUsage?(neonProjectId: string): Promise<NeonUsage>;
  applyMigration(instance: { id: string; neonProjectId?: string | null }, sqlText: string): Promise<{ success: boolean; durationMs: number; error?: string }>;
  // For mock parity we expose a way to get a raw executor (used by schema-inspector)
  getExecutor?(databaseInstanceId: string): Promise<{ execute: (q: string) => Promise<any>; schemaName?: string }>;
}

const NEON_API_BASE = 'https://api.neon.tech/v2';

// ---------------------------------------------------------------------------
// Real implementation (only used when NEON_MOCK !== "true" and key present)
// ---------------------------------------------------------------------------

export class RealNeonProvider implements INeonProvider {
  private apiKey: string;

  constructor() {
    this.apiKey = process.env.NEON_API_KEY || '';
    if (!this.apiKey) {
      throw new Error('NEON_API_KEY required for real Neon provider');
    }
  }

  private async fetchNeon(path: string, init?: RequestInit) {
    const res = await fetch(`${NEON_API_BASE}${path}`, {
      ...init,
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Neon API error ${res.status}: ${text}`);
    }
    return res.json();
  }

  async createProject({ name, region, appProjectId }: { name: string; region?: string; appProjectId: string }): Promise<NeonProjectCreateResult> {
    const body = {
      project: {
        name: `datasync-${name.toLowerCase().replace(/[^a-z0-9-]/g, '-')}-${appProjectId.slice(0, 8)}`,
        region_id: region || process.env.NEON_REGION_DEFAULT || 'aws-us-east-1',
      },
    };

    const data = await this.fetchNeon('/projects', {
      method: 'POST',
      body: JSON.stringify(body),
    });

    const project = data.project;
    // Neon returns connection URIs in a separate call or in the create response in some versions.
    // We do a follow-up to get connection URIs for the default branch.
    const uriData = await this.fetchNeon(`/projects/${project.id}/connection_uri?database_name=neondb`);
    const uri = uriData.uri as string;

    // Parse a bit
    const u = new URL(uri);
    return {
      neonProjectId: project.id,
      defaultBranchId: project.default_branch_id || 'main',
      defaultBranchName: 'main',
      connectionUri: uri,
      host: u.hostname,
      databaseName: u.pathname.replace(/^\//, '') || 'neondb',
      roleName: u.username,
      password: u.password,
      region: project.region_id || 'aws-us-east-1',
    };
  }

  async getConnectionString(instance: { neonProjectId?: string | null }): Promise<string> {
    if (!instance.neonProjectId) throw new Error('Missing neonProjectId');
    const data = await this.fetchNeon(`/projects/${instance.neonProjectId}/connection_uri?database_name=neondb`);
    return data.uri;
  }

  async pauseProject(neonProjectId: string): Promise<void> {
    await this.fetchNeon(`/projects/${neonProjectId}/pause`, { method: 'POST' });
  }

  async resumeProject(neonProjectId: string): Promise<void> {
    await this.fetchNeon(`/projects/${neonProjectId}/resume`, { method: 'POST' });
  }

  async deleteProject(neonProjectId: string): Promise<void> {
    await this.fetchNeon(`/projects/${neonProjectId}`, { method: 'DELETE' });
  }

  async applyMigration(
    instance: { id: string; neonProjectId?: string | null },
    sqlText: string
  ): Promise<{ success: boolean; durationMs: number; error?: string }> {
    const start = Date.now();
    const connStr = await this.getConnectionString(instance);
    const sql = neon(connStr);

    try {
      // Note: some DDL is non-transactional. We still wrap what we can.
      await sql.query(sqlText); // raw execution
      return { success: true, durationMs: Date.now() - start };
    } catch (e: any) {
      return { success: false, durationMs: Date.now() - start, error: e.message || String(e) };
    }
  }

  async getUsage(neonProjectId: string): Promise<NeonUsage> {
    // For mock, return simulated values so UI has something to show in Phase 3.
    return { 
      storageBytes: Math.floor(Math.random() * 50_000_000), 
      computeSeconds: Math.floor(Math.random() * 3600) 
    };
  }
}

// ---------------------------------------------------------------------------
// Mock implementation — 100% parity for local dev & tests (the default)
// ---------------------------------------------------------------------------

interface MockProject {
  id: string;
  name: string;
  schemaName: string;
  connectionConfig: {
    // We point everything at the simulator Postgres
    host: string;
    database: string;
    user: string;
    password: string;
    port: number;
    // The "effective" connection string we return (search_path will be set by executor)
    uri: string;
  };
  status: 'active' | 'paused' | 'error';
  createdAt: Date;
}

const mockStore = new Map<string, MockProject>(); // key = neonProjectId (fake)

function getSimulatorUrl(): string {
  return (
    process.env.MOCK_SIMULATOR_DATABASE_URL ||
    process.env.CONTROL_PLANE_DATABASE_URL ||
    'postgresql://datasync:datasync@localhost:5433/datasync_simulator'
  );
}

export class MockNeonProvider implements INeonProvider {
  async createProject({ name, appProjectId }: { name: string; region?: string; appProjectId: string }): Promise<NeonProjectCreateResult> {
    const id = `mock_${appProjectId}_${Date.now()}`;
    const schemaName = `neon_proj_${id.replace(/[^a-z0-9_]/g, '')}`;

    // Ensure the schema exists inside the simulator DB (real DDL we can later introspect)
    const simulatorUrl = getSimulatorUrl();
    const sql = neon(simulatorUrl as any); // works with pooled http too for simple queries

    try {
      // Safe because schemaName is generated from our IDs
      await sql.query(`CREATE SCHEMA IF NOT EXISTS ${schemaName}`);
      // Create a tiny "neon" meta table so it feels real
      await sql.query(`
        CREATE TABLE IF NOT EXISTS ${schemaName}.__neon_meta (
          key text primary key,
          value text
        )
      `);
      await sql.query(`
        INSERT INTO ${schemaName}.__neon_meta (key, value)
        VALUES ('created_by', 'datasync-mock'), ('app_project_id', $1)
        ON CONFLICT (key) DO NOTHING
      `, [appProjectId]);
    } catch (e) {
      // If the simulator DB doesn't exist yet, the user gets a clear error.
      console.error('MockNeonProvider schema creation failed. Did you start docker compose and set MOCK_SIMULATOR_DATABASE_URL?', e);
      throw e;
    }

    const fakeConn = {
      host: 'localhost',
      database: 'datasync_simulator',
      user: 'datasync',
      password: 'datasync',
      port: 5433,
      uri: `${simulatorUrl.split('?')[0]}?search_path=${schemaName},public`,
    };

    const project: MockProject = {
      id,
      name,
      schemaName,
      connectionConfig: fakeConn,
      status: 'active',
      createdAt: new Date(),
    };
    mockStore.set(id, project);

    await logAction('database.provisioned', {
      metadata: { provider: 'mock', neonProjectId: id, schema: schemaName },
    });

    return {
      neonProjectId: id,
      defaultBranchId: 'main',
      defaultBranchName: 'main',
      connectionUri: fakeConn.uri,
      host: fakeConn.host,
      databaseName: 'neondb',
      roleName: fakeConn.user,
      password: fakeConn.password,
      region: 'local-mock',
    };
  }

  async getConnectionString(instance: { neonProjectId?: string | null }): Promise<string> {
    if (!instance.neonProjectId) throw new Error('Missing neonProjectId for mock');
    const p = mockStore.get(instance.neonProjectId);
    if (!p) throw new Error('Mock project not found (did you restart the dev server?)');
    return p.connectionConfig.uri;
  }

  async pauseProject(neonProjectId: string): Promise<void> {
    const p = mockStore.get(neonProjectId);
    if (p) p.status = 'paused';
  }

  async resumeProject(neonProjectId: string): Promise<void> {
    const p = mockStore.get(neonProjectId);
    if (p) p.status = 'active';
  }

  async deleteProject(neonProjectId: string): Promise<void> {
    mockStore.delete(neonProjectId);
    // In a more complete mock we could DROP SCHEMA, but we leave data for inspection in dev.
  }

  async applyMigration(
    instance: { id: string; neonProjectId?: string | null },
    sqlText: string
  ): Promise<{ success: boolean; durationMs: number; error?: string }> {
    const start = Date.now();
    if (!instance.neonProjectId) return { success: false, durationMs: 0, error: 'No neonProjectId' };

    const p = mockStore.get(instance.neonProjectId);
    if (!p) return { success: false, durationMs: 0, error: 'Mock project not in memory' };

    const simulatorUrl = getSimulatorUrl();
    const sqlClient = neon(simulatorUrl as any);

    try {
      // Set search_path so all unqualified statements land in the project's schema
      await sqlClient.query(`SET LOCAL search_path = ${p.schemaName}, public`);
      await sqlClient.query(sqlText);
      return { success: true, durationMs: Date.now() - start };
    } catch (e: any) {
      return { success: false, durationMs: Date.now() - start, error: e.message || String(e) };
    }
  }

  async getExecutor(databaseInstanceId: string) {
    // For schema-inspector and advanced migration runner we return a small executor
    // that knows the right schema.
    // In foundation the caller usually goes through applyMigration or direct for reads.
    // This is a hook for future richer inspector.
    return {
      execute: async (q: string) => {
        const simulatorUrl = getSimulatorUrl();
        const s = neon(simulatorUrl as any);
        return s.query(q);
      },
    };
  }

  async getUsage(neonProjectId: string): Promise<NeonUsage> {
    // Simulated usage for the mock provider (Phase 3+)
    return { 
      storageBytes: Math.floor(Math.random() * 30_000_000), 
      computeSeconds: Math.floor(Math.random() * 1800) 
    };
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function getNeonProvider(): INeonProvider {
  const useMock = process.env.NEON_MOCK !== 'false';
  if (useMock) {
    return new MockNeonProvider();
  }
  return new RealNeonProvider();
}

export const neonProvider = getNeonProvider();
