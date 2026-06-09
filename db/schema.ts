/**
 * DataSync — Control Plane Schema (Drizzle)
 *
 * This is the source of truth for the platform's own metadata.
 * Every user "App Project" can have zero or one primary DatabaseInstance (Neon-backed).
 * All schema changes to *user* databases happen via the migrations table + engine (never direct).
 *
 * Isolation: app_projects are owned by a user (from Supabase auth or dev session).
 * database_instances are 1:1 with an app_project for v1 (strict).
 */

import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  boolean,
  jsonb,
  pgEnum,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const dbStatusEnum = pgEnum('db_status', [
  'not_created',
  'provisioning',
  'active',
  'paused',
  'error',
  'deleting',
]);

export const migrationStatusEnum = pgEnum('migration_status', [
  'pending',
  'reviewing',
  'applying',
  'applied',
  'failed',
  'rolled_back',
]);

export const auditActionEnum = pgEnum('audit_action', [
  // Provisioning & lifecycle
  'database.created',
  'database.provisioned',
  'database.paused',
  'database.resumed',
  'database.deleted',
  'database.error',
  // Schema & migrations
  'migration.created',
  'migration.applied',
  'migration.failed',
  'migration.rolled_back',
  'schema.inspected',
  // Data
  'row.inserted',
  'row.updated',
  'row.deleted',
  // SQL
  'sql.executed',
  // Storage
  'storage.bucket.created',
  'storage.bucket.deleted',
  'storage.file.uploaded',
  // Auth templates
  'auth.enabled',
  'auth.disabled',
  'rls.policy.created',
  // AI
  'ai.proposal.created',
  'ai.proposal.applied',
  // Admin / security
  'admin.suspended',
  'secret.accessed',
  'secret.rotated',
  // Generic
  'project.created',
  'project.updated',
]);

export const actorTypeEnum = pgEnum('actor_type', ['user', 'ai', 'system', 'admin']);

// ---------------------------------------------------------------------------
// Core tables
// ---------------------------------------------------------------------------

/**
 * Platform users (synced from Supabase auth.users on login, or dev users).
 * Keep minimal; most identity lives in Supabase JWT.
 */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  name: text('name'),
  avatarUrl: text('avatar_url'),
  role: text('role').notNull().default('user'), // user | admin
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  emailIdx: uniqueIndex('users_email_idx').on(t.email),
}));

/**
 * An "App Project" in the builder. This is the thing the user is building.
 * One AppProject can request one primary database (for foundation v1).
 */
export const appProjects = pgTable('app_projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  slug: text('slug').notNull(), // for nice URLs, unique per user
  description: text('description'),
  plan: text('plan').notNull().default('free'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  userSlugUnique: uniqueIndex('app_projects_user_slug_idx').on(t.userId, t.slug),
  userIdx: index('app_projects_user_idx').on(t.userId),
}));

/**
 * The actual provisioned database for an app project.
 * In foundation: 1:1 with app_project (strict isolation via separate Neon project).
 * Connection strings are stored ENCRYPTED (see lib/crypto + secrets table).
 */
export const databaseInstances = pgTable('database_instances', {
  id: uuid('id').primaryKey().defaultRandom(),
  appProjectId: uuid('app_project_id').notNull().unique().references(() => appProjects.id, { onDelete: 'cascade' }),

  // Provider + external IDs
  provider: text('provider').notNull().default('neon'), // 'neon' | future 'planetscale' etc.
  neonProjectId: text('neon_project_id'),               // real Neon project id when not mocked
  neonBranchId: text('neon_branch_id'),
  neonEndpointId: text('neon_endpoint_id'),

  // Human + status
  name: text('name').notNull().default('main'),
  status: dbStatusEnum('status').notNull().default('not_created'),
  errorMessage: text('error_message'),

  // Region / config snapshot
  region: text('region'),
  computeSize: text('compute_size'), // e.g. 'small', 'medium' — placeholder for billing

  // Encrypted connection details live in the secrets table (keyed by this id + 'DATABASE_URL' etc.)
  // We still store non-secret metadata here for quick display.
  databaseName: text('database_name'),
  roleName: text('role_name'),
  host: text('host'),

  // Usage placeholders (populated by provider + background jobs)
  storageBytes: integer('storage_bytes').default(0),
  computeSeconds: integer('compute_seconds').default(0), // rough

  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
  pausedAt: timestamp('paused_at', { withTimezone: true }),
}, (t) => ({
  appProjectIdx: uniqueIndex('db_instances_app_project_idx').on(t.appProjectId),
  neonProjectIdx: index('db_instances_neon_project_idx').on(t.neonProjectId),
  statusIdx: index('db_instances_status_idx').on(t.status),
}));

/**
 * Secrets vault (encrypted at rest).
 * One row per (databaseInstanceId + key) or (appProjectId + key) for non-DB secrets.
 * value_encrypted is the envelope-encrypted payload (see lib/crypto.ts).
 */
export const secrets = pgTable('secrets', {
  id: uuid('id').primaryKey().defaultRandom(),
  databaseInstanceId: uuid('database_instance_id').references(() => databaseInstances.id, { onDelete: 'cascade' }),
  appProjectId: uuid('app_project_id').references(() => appProjects.id, { onDelete: 'cascade' }),

  key: text('key').notNull(), // 'DATABASE_URL' | 'SUPABASE_SERVICE_ROLE' | 'NEON_API_KEY' etc.
  valueEncrypted: text('value_encrypted').notNull(), // base64 or json envelope
  dekId: text('dek_id'), // future: per-secret data encryption key id for rotation

  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  instanceKeyUnique: uniqueIndex('secrets_instance_key_idx').on(t.databaseInstanceId, t.key),
  projectKeyUnique: uniqueIndex('secrets_project_key_idx').on(t.appProjectId, t.key),
}));

/**
 * Migrations for a specific database instance.
 * Every table creation, column change, RLS policy, etc. creates a row here.
 * sql_up is the exact executable SQL shown to the user and applied.
 */
export const migrations = pgTable('migrations', {
  id: uuid('id').primaryKey().defaultRandom(),
  databaseInstanceId: uuid('database_instance_id').notNull().references(() => databaseInstances.id, { onDelete: 'cascade' }),

  name: text('name').notNull(), // e.g. "20250609_143022_create_todos"
  description: text('description'),

  sqlUp: text('sql_up').notNull(),
  sqlDown: text('sql_down'),

  checksum: text('checksum').notNull(), // sha256 of sql_up for idempotency / safety

  status: migrationStatusEnum('status').notNull().default('pending'),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  durationMs: integer('duration_ms'),
  errorMessage: text('error_message'),

  // Who / what caused it
  actorType: actorTypeEnum('actor_type').notNull().default('user'),
  actorId: uuid('actor_id'), // user id or null for system/ai

  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  instanceIdx: index('migrations_instance_idx').on(t.databaseInstanceId),
  statusIdx: index('migrations_status_idx').on(t.status),
}));

/**
 * Unified audit log for everything important.
 * Powers the Logs tab, admin views, and "who did what when".
 */
export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  databaseInstanceId: uuid('database_instance_id').references(() => databaseInstances.id, { onDelete: 'set null' }),
  appProjectId: uuid('app_project_id').references(() => appProjects.id, { onDelete: 'cascade' }),

  action: auditActionEnum('action').notNull(),
  actorType: actorTypeEnum('actor_type').notNull(),
  actorId: text('actor_id'), // user uuid or 'ai' or 'system'
  actorEmail: text('actor_email'),

  // Structured context (table name, migration id, row count, error snippet, etc.)
  metadata: jsonb('metadata'),

  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  instanceIdx: index('audit_instance_idx').on(t.databaseInstanceId),
  projectIdx: index('audit_project_idx').on(t.appProjectId),
  actionIdx: index('audit_action_idx').on(t.action),
  createdIdx: index('audit_created_idx').on(t.createdAt),
}));

/**
 * Usage metrics (for billing readiness + admin).
 * Collected on key events + periodic sync from provider.
 */
export const usageMetrics = pgTable('usage_metrics', {
  id: uuid('id').primaryKey().defaultRandom(),
  databaseInstanceId: uuid('database_instance_id').notNull().references(() => databaseInstances.id, { onDelete: 'cascade' }),

  metric: text('metric').notNull(), // 'compute_ms' | 'storage_bytes' | 'api_calls' | 'ai_operations' | 'migrations' | 'rows_written'
  value: integer('value').notNull().default(0),
  periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
  periodEnd: timestamp('period_end', { withTimezone: true }),

  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  instanceMetricIdx: index('usage_instance_metric_idx').on(t.databaseInstanceId, t.metric),
}));

/**
 * Storage buckets (Supabase Storage) linked to a database instance / app project.
 * File metadata lives in the *user's* Neon DB (in their schema) after "Connect Storage".
 */
export const storageBuckets = pgTable('storage_buckets', {
  id: uuid('id').primaryKey().defaultRandom(),
  databaseInstanceId: uuid('database_instance_id').notNull().references(() => databaseInstances.id, { onDelete: 'cascade' }),
  appProjectId: uuid('app_project_id').notNull().references(() => appProjects.id, { onDelete: 'cascade' }),

  name: text('name').notNull(), // bucket id in Supabase
  isPublic: boolean('is_public').notNull().default(false),
  provider: text('provider').notNull().default('supabase'),

  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  instanceNameUnique: uniqueIndex('storage_instance_name_idx').on(t.databaseInstanceId, t.name),
}));

// ---------------------------------------------------------------------------
// Relations (for Drizzle queries with .with())
// ---------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many }) => ({
  appProjects: many(appProjects),
}));

export const appProjectsRelations = relations(appProjects, ({ one, many }) => ({
  owner: one(users, { fields: [appProjects.userId], references: [users.id] }),
  databaseInstance: one(databaseInstances, {
    fields: [appProjects.id],
    references: [databaseInstances.appProjectId],
  }),
  auditLogs: many(auditLogs),
  storageBuckets: many(storageBuckets),
}));

export const databaseInstancesRelations = relations(databaseInstances, ({ one, many }) => ({
  appProject: one(appProjects, {
    fields: [databaseInstances.appProjectId],
    references: [appProjects.id],
  }),
  migrations: many(migrations),
  secrets: many(secrets),
  auditLogs: many(auditLogs),
  usage: many(usageMetrics),
  storageBuckets: many(storageBuckets),
}));

export const migrationsRelations = relations(migrations, ({ one }) => ({
  databaseInstance: one(databaseInstances, {
    fields: [migrations.databaseInstanceId],
    references: [databaseInstances.id],
  }),
}));

export const secretsRelations = relations(secrets, ({ one }) => ({
  databaseInstance: one(databaseInstances, {
    fields: [secrets.databaseInstanceId],
    references: [databaseInstances.id],
  }),
  appProject: one(appProjects, {
    fields: [secrets.appProjectId],
    references: [appProjects.id],
  }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  databaseInstance: one(databaseInstances, {
    fields: [auditLogs.databaseInstanceId],
    references: [databaseInstances.id],
  }),
  appProject: one(appProjects, {
    fields: [auditLogs.appProjectId],
    references: [appProjects.id],
  }),
}));

// Type helpers (inferred)
export type AppProject = typeof appProjects.$inferSelect;
export type NewAppProject = typeof appProjects.$inferInsert;
export type DatabaseInstance = typeof databaseInstances.$inferSelect;
export type NewDatabaseInstance = typeof databaseInstances.$inferInsert;
export type Migration = typeof migrations.$inferSelect;
export type NewMigration = typeof migrations.$inferInsert;
export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;
export type Secret = typeof secrets.$inferSelect;
export type NewSecret = typeof secrets.$inferInsert;
