# Moving video from Cloudflare Stream to Bunny Stream

Follow this runbook to move course videos from Cloudflare Stream to Bunny Stream without students losing playback. Do the steps in order.

## What changed in the code

| Area | Before (Cloudflare) | After (Bunny) |
|---|---|---|
| Upload | API asks Cloudflare for a tus URL | API creates the Bunny video once, then signs the tus headers locally. The browser sends the file straight to Bunny |
| Upload confirmation | `HEAD` request on the tus URL | Bunny's video status (status ≥ 1 means the bytes arrived) |
| Encoding result | Webhook signed by Cloudflare, payload trusted | Webhook signed with HMAC (Bunny's Read-Only key). The API then re-reads the status from Bunny, so a replayed or out-of-order event can't set a wrong state |
| Playback | RSA-signed JWT, Cloudflare iframe, Cloudflare SDK script | Embed URL signed with SHA-256 (CPU only, no network call). The page talks to Bunny's player by `postMessage`, with no third-party script |
| Ready to play | When fully encoded | As soon as the first quality finishes encoding; higher qualities appear as they finish |
| Duration limit | Reserved per upload on Cloudflare | Enforced by the API: an over-length video fails and is deleted |

The database columns `Lesson.cfVideoUid` and `Upload.cloudflareUid` keep their names but now hold Bunny video ids. Renaming them would touch about 20 files for no functional gain.

## 1. Set up Bunny (once)

1. Create a **Stream library** in the Bunny dashboard. Pick storage regions close to your learners.
2. **Encoding:** turn on 360p, 480p, 720p and 1080p only. 1440p and 4K cost more storage and bandwidth than course videos need.
3. **Security:**
   - Turn on **Embed view token authentication** and copy the **token authentication key**.
   - Add your web domains to **Allowed referrers**.
   - Turn off **direct play** and **MP4 fallback**.
4. **Player:** set the accent colour to brand indigo `#4F46E5`.
5. **Webhook URL:** `https://<api-host>/api/webhooks/bunny-stream`
6. **API environment variables:**

   ```
   BUNNY_STREAM_LIBRARY_ID=      # Library → API
   BUNNY_STREAM_API_KEY=         # Library → API (full key, server only)
   BUNNY_STREAM_TOKEN_KEY=       # Library → Security → token authentication key
   BUNNY_STREAM_WEBHOOK_SECRET=  # Library → API → Read-Only API key
   ```

Keep the `CLOUDFLARE_*` variables on the machine that runs the migration script until step 5 is finished. The application itself no longer reads them.

## 2. Copy existing videos (production keeps running on Cloudflare)

Run this from a machine with this branch checked out. Put both providers' credentials and the **production** `DATABASE_URL` in `apps/api/.env.migration`:

```
DATABASE_URL=...
CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_STREAM_TOKEN=...
BUNNY_STREAM_LIBRARY_ID=...
BUNNY_STREAM_API_KEY=...
```

```bash
cd apps/api
npx tsx --env-file=.env.migration prisma/scripts/migrate-cloudflare-to-bunny.ts plan
npx tsx --env-file=.env.migration prisma/scripts/migrate-cloudflare-to-bunny.ts copy
npx tsx --env-file=.env.migration prisma/scripts/migrate-cloudflare-to-bunny.ts status   # repeat until all ready
```

How the copy works:
- For each video, `copy` asks Cloudflare for a signed MP4 download link and tells Bunny to fetch it.
- Video data goes directly from Cloudflare to Bunny; nothing passes through your machine.
- Bunny's fetch API doesn't return the new video id, so each copy is titled `… [cf:<uid>]` and the script finds it by that tag.
- You can stop `copy` and run it again at any time. Finished videos are skipped, and failed ones are deleted and retried.
- A copy counts as `ready` only after Bunny finishes encoding it **and** its length is within 2 seconds of the Cloudflare original.
- Progress is saved in `bunny-migration-state.json`. **Keep this file**: the cutover, rollback and purge steps read it.

The script only reads from the database during this step. Students notice nothing.

## 3. Switch over (choose a quiet hour)

1. Run `copy` again to pick up videos uploaded since the last run, then `status`. Every entry should be `ready`.
2. Deploy this branch with the Bunny environment variables set.
3. Immediately run:
   ```bash
   npx tsx --env-file=.env.migration prisma/scripts/migrate-cloudflare-to-bunny.ts cutover
   ```
   - This swaps every lesson and upload id from Cloudflare to Bunny in **one transaction**.
   - It refuses to run if any video is not ready yet. `--allow-partial` overrides that and leaves those lessons on their Cloudflare ids, which then won't play.
   - Uploads that were still in progress on Cloudflare are marked abandoned, so authors re-upload those.
4. **Check:** play a few lessons as a student, upload a short video as an instructor, and confirm it becomes playable.

Between the deploy and the cutover (seconds to minutes), existing lessons show "This video isn't available yet" instead of a broken player. New uploads already work.

## 4. Rollback (if needed during the grace period)

```bash
npx tsx --env-file=.env.migration prisma/scripts/migrate-cloudflare-to-bunny.ts rollback
```

Then redeploy the previous release. Videos uploaded to Bunny after the cutover won't play on the Cloudflare release.

## 5. Clean up (after 1–2 weeks without problems)

```bash
npx tsx --env-file=.env.migration prisma/scripts/migrate-cloudflare-to-bunny.ts purge-cloudflare --yes
```

This deletes the migrated videos from Cloudflare. It skips any video a lesson still points to. After it finishes:
- Cancel the Cloudflare Stream storage plan.
- Remove the `CLOUDFLARE_*` secrets.
- Archive the state file.

## Things to know

- **Cost:** Bunny charges per GB stored and delivered, so unused high resolutions cost money. Keep the resolution list from step 1.
- **Watermark and access control:** unchanged. Lesson access is still checked by `/lessons/:id/playback`, and the overlay watermark still runs.
- **Old upload drafts:** browsers holding an unfinished Cloudflare upload discard it automatically. The author picks the file again.
