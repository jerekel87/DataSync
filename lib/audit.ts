/**
 * Audit logging helper — used for every important action.
 * Writes to audit_logs table with strong typing for action.
 */

import { db } from './db';
import { auditLogs, NewAuditLog, auditActionEnum } from '../db/schema';
import { nanoid } from 'nanoid';

export type AuditContext = {
  appProjectId?: string;
  databaseInstanceId?: string;
  actorType?: 'user' | 'ai' | 'system' | 'admin';
  actorId?: string;
  actorEmail?: string;
  metadata?: Record<string, any>;
};

export async function logAction(
  action: (typeof auditActionEnum.enumValues)[number],
  ctx: AuditContext = {}
) {
  try {
    const entry: NewAuditLog = {
      id: nanoid(),
      action: action as any,
      appProjectId: ctx.appProjectId,
      databaseInstanceId: ctx.databaseInstanceId,
      actorType: (ctx.actorType || 'system') as any,
      actorId: ctx.actorId,
      actorEmail: ctx.actorEmail,
      metadata: ctx.metadata || {},
      createdAt: new Date(),
    };

    await db.insert(auditLogs).values(entry);
  } catch (err) {
    // Never let audit failures break the main flow in foundation.
    // In production you would have better fallback (queue, stderr + retry).
    console.error('[audit] failed to write log:', action, err);
  }
}
