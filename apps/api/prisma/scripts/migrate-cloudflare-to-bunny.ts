/**
 * One-off migration of existing Cloudflare Stream videos to Bunny Stream.
 * Runbook: docs/BUNNY_STREAM_MIGRATION.md.
 *
 *   tsx --env-file=.env.migration prisma/scripts/migrate-cloudflare-to-bunny.ts <command>
 *
 * Commands
 *   plan                     Count what would be copied. Read-only.
 *   copy                     Copy every Cloudflare video to Bunny (server-to-server
 *                            fetch, no bytes through this machine). Safe to re-run:
 *                            finished videos are skipped and in-flight ones re-checked.
 *   status                   Re-check copies on Bunny and print a summary.
 *   cutover [--allow-partial]
 *                            Swap DB ids Cloudflare → Bunny in one transaction.
 *   rollback                 Swap DB ids back Bunny → Cloudflare in one transaction.
 *   purge-cloudflare --yes   Delete migrated videos from Cloudflare (after cutover).
 *
 * Options
 *   --state <file>           Progress file (default ./bunny-migration-state.json).
 *                            Keep it: cutover, rollback and purge read it.
 *   --concurrency <n>        Parallel copies (default 4).
 *   --limit <n>              copy: only start this many (canary run).
 *
 * Env: DATABASE_URL, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_STREAM_TOKEN,
 *      BUNNY_STREAM_LIBRARY_ID, BUNNY_STREAM_API_KEY
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient, UploadStatus } from "@prisma/client";
import {
  BunnyApiError,
  bunnyApi,
  resolveBunnyVideoState,
  type BunnyCredentials,
} from "../../src/modules/media/bunny-stream";

// ─── Args & env ──────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
const command = argv[0];
const flag = (name: string) => argv.includes(`--${name}`);
const option = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const STATE_FILE = resolve(option("state", "bunny-migration-state.json"));
const CONCURRENCY = Math.max(1, Number(option("concurrency", "4")) || 4);
const LIMIT = Math.max(0, Number(option("limit", "0")) || 0);
/** Lengths may differ by a rounding second or two after re-encoding. */
const DURATION_TOLERANCE_SEC = 2;
const HTTP_TIMEOUT_MS = 30_000;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing env ${name}`);
    process.exit(1);
  }
  return value;
}

/** Cloudflare Stream UIDs are 32 lowercase hex chars; Bunny GUIDs are UUIDs. */
const isCloudflareUid = (uid: string) => /^[0-9a-f]{32}$/.test(uid);
const migrationTag = (cfUid: string) => `cf:${cfUid}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ─── State file ──────────────────────────────────────────────────────────────

type EntryState = "pending" | "copying" | "ready" | "failed";

interface Entry {
  cfUid: string;
  title: string;
  state: EntryState;
  bunnyId: string | null;
  cfDurationSec: number | null;
  bunnyDurationSec: number | null;
  error: string | null;
  updatedAt: string;
}

interface State {
  entries: Record<string, Entry>;
  cutoverAt: string | null;
}

function loadState(): State {
  if (!existsSync(STATE_FILE)) return { entries: {}, cutoverAt: null };
  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as State;
}

/** Atomic write: a crash mid-write never corrupts the progress file. */
function saveState(state: State) {
  const tmp = `${STATE_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, STATE_FILE);
}

function update(state: State, cfUid: string, patch: Partial<Entry>) {
  state.entries[cfUid] = {
    ...state.entries[cfUid],
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  saveState(state);
}

// ─── Cloudflare ──────────────────────────────────────────────────────────────

class CloudflareError extends Error {
  constructor(readonly httpStatus: number, message: string) {
    super(message);
  }
}

function cloudflare() {
  const accountId = requireEnv("CLOUDFLARE_ACCOUNT_ID");
  const token = requireEnv("CLOUDFLARE_STREAM_TOKEN");
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/stream`;

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      result?: T;
      errors?: { message?: string }[];
    };
    if (!res.ok || !json.success) {
      const msg = json.errors?.map((e) => e.message).join("; ") || `HTTP ${res.status}`;
      throw new CloudflareError(res.status, `Cloudflare ${path}: ${msg}`);
    }
    return json.result as T;
  }

  return {
    video: (uid: string) =>
      call<{ readyToStream: boolean; duration: number }>(`/${uid}`),

    /** Creates (or returns) the MP4 download and waits until it's ready. */
    async waitForDownload(uid: string): Promise<string> {
      type Downloads = { default?: { status: string; url: string; percentComplete?: number } };
      let downloads = await call<Downloads>(`/${uid}/downloads`, { method: "POST" });
      const deadline = Date.now() + 30 * 60_000;
      while (downloads.default?.status !== "ready") {
        if (downloads.default?.status === "error") {
          throw new Error("Cloudflare could not generate the MP4 download");
        }
        if (Date.now() > deadline) throw new Error("Timed out waiting for MP4 download");
        await sleep(5_000);
        downloads = await call<Downloads>(`/${uid}/downloads`);
      }
      return downloads.default.url;
    },

    /** Videos require signed URLs, so the download URL needs a token too. */
    async signedDownloadUrl(uid: string, url: string): Promise<string> {
      const { token: signed } = await call<{ token: string }>(`/${uid}/token`, {
        method: "POST",
        body: JSON.stringify({
          downloadable: true,
          exp: Math.floor(Date.now() / 1000) + 6 * 3600,
        }),
      });
      if (!url.includes(`/${uid}/`)) throw new Error(`Unexpected download URL shape: ${url}`);
      return url.replace(`/${uid}/`, `/${signed}/`);
    },

    async remove(uid: string): Promise<void> {
      try {
        await call<unknown>(`/${uid}`, { method: "DELETE" });
      } catch (err) {
        if (err instanceof CloudflareError && err.httpStatus === 404) return;
        throw err;
      }
    },
  };
}

// ─── Bunny ───────────────────────────────────────────────────────────────────

function bunnyCreds(): BunnyCredentials {
  return {
    libraryId: requireEnv("BUNNY_STREAM_LIBRARY_ID"),
    apiKey: requireEnv("BUNNY_STREAM_API_KEY"),
  };
}

/** Fetch returns no id, so copies are found by the unique tag in their title. */
async function findBunnyCopy(creds: BunnyCredentials, cfUid: string) {
  const tag = migrationTag(cfUid);
  const matches = await bunnyApi.searchVideos(creds, tag);
  return matches.find((v) => v.title.includes(tag)) ?? null;
}

async function startBunnyFetch(creds: BunnyCredentials, url: string, title: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await bunnyApi.fetchVideo(creds, { url, title });
    } catch (err) {
      // 429 = Bunny's fetch queue is full; wait and retry.
      if (err instanceof BunnyApiError && err.httpStatus === 429 && attempt < 20) {
        await sleep(30_000);
        continue;
      }
      throw err;
    }
  }
}

// ─── Commands ────────────────────────────────────────────────────────────────

const prisma = new PrismaClient();

/** Every Cloudflare UID the app can still play or attach. */
async function collectCloudflareUids(): Promise<Map<string, string>> {
  const lessons = await prisma.lesson.findMany({
    where: { cfVideoUid: { not: null } },
    select: { cfVideoUid: true, title: true },
  });
  const uploads = await prisma.upload.findMany({
    where: { cloudflareUid: { not: null }, status: UploadStatus.READY },
    select: { cloudflareUid: true, filename: true },
  });

  const titles = new Map<string, string>();
  for (const l of lessons) {
    if (isCloudflareUid(l.cfVideoUid!)) titles.set(l.cfVideoUid!, l.title);
  }
  for (const u of uploads) {
    if (isCloudflareUid(u.cloudflareUid!) && !titles.has(u.cloudflareUid!)) {
      titles.set(u.cloudflareUid!, u.filename);
    }
  }
  return titles;
}

function ensureEntries(state: State, titles: Map<string, string>) {
  for (const [cfUid, title] of titles) {
    if (state.entries[cfUid]) continue;
    state.entries[cfUid] = {
      cfUid,
      title,
      state: "pending",
      bunnyId: null,
      cfDurationSec: null,
      bunnyDurationSec: null,
      error: null,
      updatedAt: new Date().toISOString(),
    };
  }
  saveState(state);
}

async function copyOne(state: State, entry: Entry) {
  const cf = cloudflare();
  const creds = bunnyCreds();
  const { cfUid } = entry;

  const video = await cf.video(cfUid);
  const cfDurationSec = video.duration > 0 ? Math.round(video.duration) : null;

  // Re-runs: a copy may already exist from an earlier, interrupted run.
  const existing = await findBunnyCopy(creds, cfUid);
  if (existing) {
    update(state, cfUid, { state: "copying", bunnyId: existing.guid, cfDurationSec, error: null });
    return;
  }

  if (!video.readyToStream) {
    update(state, cfUid, { error: "Not ready on Cloudflare yet — re-run copy later" });
    return;
  }

  const downloadUrl = await cf.waitForDownload(cfUid);
  const signedUrl = await cf.signedDownloadUrl(cfUid, downloadUrl);
  const title = `${entry.title.slice(0, 180)} [${migrationTag(cfUid)}]`;
  await startBunnyFetch(creds, signedUrl, title);

  // The fetched video appears in search within seconds.
  for (let i = 0; i < 30; i++) {
    const copy = await findBunnyCopy(creds, cfUid);
    if (copy) {
      update(state, cfUid, { state: "copying", bunnyId: copy.guid, cfDurationSec, error: null });
      return;
    }
    await sleep(2_000);
  }
  throw new Error("Bunny accepted the fetch but the video never appeared — re-run copy");
}

/** Settles `copying` entries from Bunny's current status. */
async function verify(state: State) {
  const creds = bunnyCreds();
  for (const entry of Object.values(state.entries)) {
    if (entry.state !== "copying" || !entry.bunnyId) continue;
    const video = await bunnyApi.getVideo(creds, entry.bunnyId).catch(() => undefined);
    if (video === undefined) continue; // transient; next run re-checks
    if (video === null) {
      update(state, entry.cfUid, { state: "pending", bunnyId: null, error: "Copy vanished on Bunny" });
      continue;
    }
    const outcome = resolveBunnyVideoState(video);
    // Only a fully finished encode counts for cutover, not first-rendition-ready.
    if (outcome.kind === "failed") {
      update(state, entry.cfUid, { state: "failed", error: outcome.reason });
    } else if (video.status === 4) {
      const bunnyDurationSec = outcome.kind === "ready" ? outcome.durationSec : null;
      const mismatch =
        entry.cfDurationSec !== null &&
        bunnyDurationSec !== null &&
        Math.abs(entry.cfDurationSec - bunnyDurationSec) > DURATION_TOLERANCE_SEC;
      update(state, entry.cfUid, mismatch
        ? {
            state: "failed",
            bunnyDurationSec,
            error: `Duration mismatch: Cloudflare ${entry.cfDurationSec}s vs Bunny ${bunnyDurationSec}s`,
          }
        : { state: "ready", bunnyDurationSec, error: null });
    }
  }
}

function summary(state: State) {
  const counts: Record<EntryState, number> = { pending: 0, copying: 0, ready: 0, failed: 0 };
  for (const e of Object.values(state.entries)) counts[e.state] += 1;
  console.log(`\nState file: ${STATE_FILE}`);
  console.table(counts);
  for (const e of Object.values(state.entries)) {
    if (e.error && e.state !== "ready") console.log(`  ${e.state.padEnd(7)} ${e.cfUid}  ${e.error}`);
  }
  if (state.cutoverAt) console.log(`Cutover applied at ${state.cutoverAt}`);
}

async function runPool<T>(items: T[], worker: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) await worker(items[next++]);
    }),
  );
}

async function cmdCopy() {
  const state = loadState();
  ensureEntries(state, await collectCloudflareUids());

  // Failed entries get a fresh attempt: delete the bad copy first.
  const creds = bunnyCreds();
  for (const e of Object.values(state.entries)) {
    if (e.state !== "failed") continue;
    if (e.bunnyId) await bunnyApi.deleteVideo(creds, e.bunnyId).catch(() => undefined);
    update(state, e.cfUid, { state: "pending", bunnyId: null });
  }

  const pending = Object.values(state.entries).filter((e) => e.state === "pending");
  const todo = LIMIT > 0 ? pending.slice(0, LIMIT) : pending;
  console.log(`Copying ${todo.length} video(s) with concurrency ${CONCURRENCY}…`);
  let done = 0;
  await runPool(todo, async (entry) => {
    try {
      await copyOne(state, entry);
    } catch (err) {
      update(state, entry.cfUid, { state: "pending", error: (err as Error).message });
    }
    done += 1;
    console.log(`  [${done}/${todo.length}] ${entry.cfUid} → ${state.entries[entry.cfUid].state}`);
  });

  await verify(state);
  summary(state);
  console.log("\nRe-run `status` until every entry is ready (Bunny encodes in the background).");
}

async function cmdStatus() {
  const state = loadState();
  await verify(state);
  summary(state);
}

async function cmdPlan() {
  const titles = await collectCloudflareUids();
  console.log(`${titles.size} Cloudflare video(s) referenced by lessons or READY uploads.`);
}

async function swapIds(pairs: { from: string; to: string }[]) {
  await prisma.$transaction(
    async (tx) => {
      for (const { from, to } of pairs) {
        await tx.lesson.updateMany({ where: { cfVideoUid: from }, data: { cfVideoUid: to } });
        await tx.upload.updateMany({ where: { cloudflareUid: from }, data: { cloudflareUid: to } });
      }
    },
    { timeout: 300_000, maxWait: 30_000 },
  );
}

async function cmdCutover() {
  const state = loadState();
  await verify(state);
  const entries = Object.values(state.entries);
  const ready = entries.filter((e) => e.state === "ready" && e.bunnyId);
  const notReady = entries.length - ready.length;

  // Catch videos added since the last copy run.
  const missing = [...(await collectCloudflareUids()).keys()].filter((uid) => !state.entries[uid]);
  if ((notReady > 0 || missing.length > 0) && !flag("allow-partial")) {
    summary(state);
    console.error(
      `\nRefusing cutover: ${notReady} not ready, ${missing.length} not yet copied. ` +
        "Run `copy` again, or pass --allow-partial to leave those on Cloudflare ids.",
    );
    process.exit(1);
  }

  await swapIds(ready.map((e) => ({ from: e.cfUid, to: e.bunnyId! })));

  // In-flight Cloudflare uploads can't finish on Bunny; authors re-upload them.
  const inFlight = await prisma.upload.findMany({
    where: {
      status: { in: [UploadStatus.CREATED, UploadStatus.UPLOADING, UploadStatus.PROCESSING] },
      cloudflareUid: { not: null },
    },
    select: { id: true, cloudflareUid: true },
  });
  const abandoned = await prisma.upload.updateMany({
    where: { id: { in: inFlight.filter((u) => isCloudflareUid(u.cloudflareUid!)).map((u) => u.id) } },
    data: { status: UploadStatus.ABANDONED },
  });

  state.cutoverAt = new Date().toISOString();
  saveState(state);
  console.log(`Cutover done: ${ready.length} video id(s) swapped to Bunny, ${abandoned.count} in-flight upload(s) abandoned.`);
}

async function cmdRollback() {
  const state = loadState();
  const pairs = Object.values(state.entries)
    .filter((e) => e.bunnyId)
    .map((e) => ({ from: e.bunnyId!, to: e.cfUid }));
  await swapIds(pairs);
  state.cutoverAt = null;
  saveState(state);
  console.log(`Rollback done: ${pairs.length} id(s) swapped back to Cloudflare.`);
}

async function cmdPurgeCloudflare() {
  const state = loadState();
  if (!state.cutoverAt) {
    console.error("Refusing: no cutover recorded in the state file.");
    process.exit(1);
  }
  if (!flag("yes")) {
    console.error("This permanently deletes the migrated videos from Cloudflare. Re-run with --yes.");
    process.exit(1);
  }
  const cf = cloudflare();
  const targets = Object.values(state.entries).filter((e) => e.state === "ready");
  let deleted = 0;
  await runPool(targets, async (e) => {
    // Never delete a video the database still points at.
    const refs = await prisma.lesson.count({ where: { cfVideoUid: e.cfUid } });
    if (refs > 0) {
      console.warn(`  skip ${e.cfUid}: still referenced by ${refs} lesson(s)`);
      return;
    }
    await cf.remove(e.cfUid);
    deleted += 1;
  });
  console.log(`Deleted ${deleted} video(s) from Cloudflare.`);
}

const commands: Record<string, () => Promise<void>> = {
  plan: cmdPlan,
  copy: cmdCopy,
  status: cmdStatus,
  cutover: cmdCutover,
  rollback: cmdRollback,
  "purge-cloudflare": cmdPurgeCloudflare,
};

const run = commands[command];
if (!run) {
  console.error(`Usage: migrate-cloudflare-to-bunny.ts <${Object.keys(commands).join("|")}> [--state file]`);
  process.exit(1);
}

run()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
