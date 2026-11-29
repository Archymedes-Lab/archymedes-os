#!/usr/bin/env bun
/**
 * Prints a fresh VAPID key pair for Web Push (phone notifications from the vault). Run once per deployment:
 *
 *   bun scripts/vapid-keys.ts
 *
 * then store both as Worker secrets (never commit them):
 *
 *   cd apps/vault
 *   wrangler secret put VAPID_PUBLIC_KEY    # the "public" line
 *   wrangler secret put VAPID_PRIVATE_KEY   # the "private" line
 *   wrangler secret put VAPID_SUBJECT       # e.g. mailto:ops@archymedes.xyz
 *
 * Rotating the pair invalidates every device's subscription: people turn notifications on again.
 */
import { generateVapidKeys } from "../packages/vault/src/push";

const { publicKey, privateKey } = await generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.error("\nKeep the private key secret: store it with `wrangler secret put`, never in git.");
