/**
 * AI Database Agent (Phase 4)
 *
 * Provides guarded schema modification proposals using xAI / Grok.
 * The agent ONLY proposes — it never applies directly.
 * Proposals are turned into pending migrations via the existing engine.
 * All proposals are audited.
 *
 * Strict safety rules in the system prompt:
 * - Only valid PostgreSQL DDL
 * - Prefer additive, non-destructive changes
 * - Output must be parseable JSON
 * - Never include DROP, TRUNCATE, or mass DELETE without WHERE in proposals
 */

import { inspectSchema, type SchemaSnapshot } from './schema-inspector';

export interface DatabaseProposal {
  sqlUp: string;
  description: string;
  tablesAffected?: string[];
  estimatedRisk?: 'low' | 'medium' | 'high';
  rawResponse?: string;
}

const XAI_API_URL = 'https://api.x.ai/v1/chat/completions';
const DEFAULT_MODEL = 'grok-beta'; // or 'grok-2' depending on availability in 2026

function getXaiApiKey(): string {
  const key = process.env.XAI_API_KEY;
  if (!key) {
    throw new Error('XAI_API_KEY is not set. Add it to .env.local for AI Database Agent features.');
  }
  return key;
}

const SYSTEM_PROMPT = `You are an expert PostgreSQL database schema assistant for DataSync (a safe managed DB platform similar to Bolt.new's database features).

Your job is to analyze the current schema snapshot and the user's natural language request, then propose ONLY safe, reviewable SQL changes.

STRICT RULES:
- Output MUST be valid JSON with exactly these fields: { "sqlUp": string, "description": string, "tablesAffected": string[], "estimatedRisk": "low" | "medium" | "high" }
- "sqlUp" must be complete, executable PostgreSQL DDL (CREATE TABLE, ALTER TABLE, CREATE INDEX, CREATE POLICY, etc.). Use IF NOT EXISTS where safe.
- Prefer additive, non-destructive changes. Avoid DROP, TRUNCATE, DELETE without WHERE, or any destructive ALTER unless explicitly requested and low risk.
- All statements must be idempotent or safe to re-run when possible.
- Include helpful comments in the SQL.
- "description" should be a clear, user-friendly explanation of what the change does and why.
- "tablesAffected" is an array of affected table names.
- "estimatedRisk" is your assessment.
- If the request is unsafe or unclear, still output JSON but with a safe no-op sqlUp like "-- Proposal rejected for safety: ..." and explain in description.
- NEVER output anything outside the JSON object.
- Do not invent columns or tables not suggested by the user request or existing schema.
- Use standard PostgreSQL types and syntax compatible with Neon.

Current schema context will be provided as JSON. Use it to make accurate proposals.`;

export async function generateDatabaseProposal(
  prompt: string,
  schemaSnapshot: SchemaSnapshot
): Promise<DatabaseProposal> {
  if (!prompt || prompt.trim().length < 3) {
    throw new Error('Please provide a meaningful description of the change you want.');
  }

  const apiKey = getXaiApiKey();

  const context = {
    tables: schemaSnapshot.tables.map(t => ({
      name: t.name,
      columns: t.columns.map(c => ({
        name: c.name,
        type: c.type,
        isNullable: c.isNullable,
        isPrimaryKey: c.isPrimaryKey,
        defaultValue: c.defaultValue,
      })),
      primaryKeys: t.primaryKeys,
      foreignKeys: t.foreignKeys,
      rowCount: t.rowCount,
    })),
    generatedAt: schemaSnapshot.generatedAt,
  };

  const userMessage = `User request: ${prompt}

Current database schema snapshot (JSON):
${JSON.stringify(context, null, 2)}

Generate a safe proposal as strict JSON only.`;

  const body = {
    model: DEFAULT_MODEL,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userMessage },
    ],
    temperature: 0.2, // low for deterministic DDL
    max_tokens: 2000,
    response_format: { type: 'json_object' }, // helps if the model supports it
  };

  const res = await fetch(XAI_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`xAI API error ${res.status}: ${text}`);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error('No response content from AI');
  }

  let parsed: any;
  try {
    parsed = typeof content === 'string' ? JSON.parse(content) : content;
  } catch (e) {
    // Try to extract JSON from the text
    const match = content.match(/\{[\s\S]*\}/);
    if (match) {
      parsed = JSON.parse(match[0]);
    } else {
      throw new Error('AI did not return valid JSON. Raw response: ' + content.slice(0, 300));
    }
  }

  if (!parsed.sqlUp || !parsed.description) {
    throw new Error('AI response missing required fields (sqlUp, description)');
  }

  // Basic safety post-processing
  const upperSql = parsed.sqlUp.toUpperCase();
  if (upperSql.includes('DROP ') || upperSql.includes('TRUNCATE ')) {
    parsed.estimatedRisk = 'high';
    parsed.description = '[HIGH RISK] ' + parsed.description;
  }

  return {
    sqlUp: parsed.sqlUp.trim(),
    description: parsed.description.trim(),
    tablesAffected: Array.isArray(parsed.tablesAffected) ? parsed.tablesAffected : [],
    estimatedRisk: parsed.estimatedRisk || 'medium',
    rawResponse: content,
  };
}
