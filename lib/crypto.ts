/**
 * DataSync — Envelope Encryption for Secrets
 *
 * All sensitive values (Neon connection strings, service role keys, etc.)
 * are encrypted at rest using AES-256-GCM with envelope encryption.
 *
 * - Master key lives ONLY in SECRET_MASTER_KEY env (32+ bytes, base64 recommended).
 * - Every secret gets a unique random Data Encryption Key (DEK).
 * - The DEK is encrypted by the master key (envelope).
 * - We store only ciphertext + metadata. Plaintext never touches disk or logs.
 *
 * API:
 *   const envelope = await encryptSecret("postgresql://...")
 *   const plaintext = await decryptSecret(envelope)
 *
 * The envelope is a JSON string stored in secrets.value_encrypted.
 */

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;           // recommended for GCM
const TAG_LEN = 16;
const DEK_LEN = 32;
const SALT_LEN = 16;
const KEY_LEN = 32;

export type EncryptedEnvelope = {
  v: 1;                      // version for future rotation/key rotation
  dek: string;               // base64( encrypted DEK )
  dekIv: string;             // base64 iv for DEK encryption
  dekTag: string;            // base64 auth tag for DEK
  salt: string;              // base64 salt used to derive key from master (if we ever need KDF per secret)
  ct: string;                // base64 ciphertext of the actual secret
  iv: string;                // base64 iv for data encryption
  tag: string;               // base64 auth tag for data
};

function getMasterKey(): Buffer {
  const raw = process.env.SECRET_MASTER_KEY;
  if (!raw) {
    throw new Error('SECRET_MASTER_KEY is not set. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"');
  }
  // Accept either raw 32 bytes or base64-encoded 32 bytes
  let key = Buffer.from(raw, 'base64');
  if (key.length !== KEY_LEN) {
    // Try treating as utf8 / hex fallback for dev convenience (not recommended for prod)
    key = Buffer.from(raw);
  }
  if (key.length < KEY_LEN) {
    // Derive a 32-byte key from whatever they gave us (dev convenience)
    key = scryptSync(raw, 'datasync-master', KEY_LEN);
  }
  if (key.length !== KEY_LEN) {
    // Final safety
    key = key.subarray(0, KEY_LEN);
  }
  return key;
}

/**
 * Encrypts a plaintext secret. Returns a storable JSON envelope string.
 */
export async function encryptSecret(plaintext: string): Promise<string> {
  if (!plaintext) throw new Error('Cannot encrypt empty secret');

  const master = getMasterKey();

  // 1. Create a unique DEK for this secret
  const dek = randomBytes(DEK_LEN);

  // 2. Encrypt the DEK with master (envelope)
  const dekIv = randomBytes(IV_LEN);
  const dekCipher = createCipheriv(ALGO, master, dekIv);
  const encryptedDek = Buffer.concat([dekCipher.update(dek), dekCipher.final()]);
  const dekTag = dekCipher.getAuthTag();

  // 3. Encrypt the actual secret with the DEK
  const dataIv = randomBytes(IV_LEN);
  const dataCipher = createCipheriv(ALGO, dek, dataIv);
  const ciphertext = Buffer.concat([dataCipher.update(Buffer.from(plaintext, 'utf8')), dataCipher.final()]);
  const dataTag = dataCipher.getAuthTag();

  const envelope: EncryptedEnvelope = {
    v: 1,
    dek: encryptedDek.toString('base64'),
    dekIv: dekIv.toString('base64'),
    dekTag: dekTag.toString('base64'),
    salt: '', // reserved for future per-secret KDF
    ct: ciphertext.toString('base64'),
    iv: dataIv.toString('base64'),
    tag: dataTag.toString('base64'),
  };

  return JSON.stringify(envelope);
}

/**
 * Decrypts an envelope (string or parsed object) back to plaintext.
 * Only call this on the server, right before you need the secret (inside provider).
 */
export async function decryptSecret(envelope: string | EncryptedEnvelope): Promise<string> {
  const master = getMasterKey();

  const env: EncryptedEnvelope = typeof envelope === 'string' ? JSON.parse(envelope) : envelope;

  if (env.v !== 1) {
    throw new Error(`Unsupported envelope version: ${env.v}`);
  }

  // 1. Decrypt the DEK
  const dekIv = Buffer.from(env.dekIv, 'base64');
  const dekCiphertext = Buffer.from(env.dek, 'base64');
  const dekTag = Buffer.from(env.dekTag, 'base64');

  const dekDecipher = createDecipheriv(ALGO, master, dekIv);
  dekDecipher.setAuthTag(dekTag);
  const dek = Buffer.concat([dekDecipher.update(dekCiphertext), dekDecipher.final()]);

  // 2. Decrypt the actual secret with the DEK
  const dataIv = Buffer.from(env.iv, 'base64');
  const ciphertext = Buffer.from(env.ct, 'base64');
  const dataTag = Buffer.from(env.tag, 'base64');

  const dataDecipher = createDecipheriv(ALGO, dek, dataIv);
  dataDecipher.setAuthTag(dataTag);
  const plaintext = Buffer.concat([dataDecipher.update(ciphertext), dataDecipher.final()]);

  return plaintext.toString('utf8');
}

/**
 * Helper to rotate a secret to a new master key (admin operation).
 * You would read all secrets with the old master, re-encrypt with new master, update.
 */
export async function reencryptSecret(oldEnvelope: string, newMasterKey: string): Promise<string> {
  const originalEnv = process.env.SECRET_MASTER_KEY;
  try {
    // Temporarily swap for decrypt
    process.env.SECRET_MASTER_KEY = originalEnv;
    const plaintext = await decryptSecret(oldEnvelope);

    // Now use the *new* master for encrypt
    process.env.SECRET_MASTER_KEY = newMasterKey;
    return await encryptSecret(plaintext);
  } finally {
    process.env.SECRET_MASTER_KEY = originalEnv;
  }
}

/**
 * Utility: generate a strong master key for .env
 */
export function generateMasterKey(): string {
  return randomBytes(32).toString('base64');
}

// For tests
export const _internal = {
  ALGO,
  getMasterKey,
};
