# Temporal Standing Examination Studio

This package administers the shared SQLite receiver examination using the existing Vercel site and Supabase project. Run the receiver locally. The portal records approvals, controls evidence publication, and preserves participants' findings. Examination status starts in Draft.

## Install or upgrade

1. For a fresh environment, apply `setup-storage.sql` and then `migrations/001-lifecycle.sql`. For an existing Studio with the examination and membership tables installed, apply only the lifecycle migration. The migration is transactional and intended to run once. Check on a disposable Supabase environment first. Existing examinations and reviewer memberships are retained. Existing snapshots remain readable to authorized participants. A new freeze is required for further publication and checkpoints from before that freeze do not satisfy the review gate.
2. Set the trusted `ts_admin` app metadata flag to true on Tim's verified Supabase account using the Auth Admin API. Preserve the account's other app metadata. Sign out and back in to obtain a fresh token. The flag grants examination creation. Owners manage only examinations they own. Reviewer provisioning and revocation are handled in the portal and require no reviewer UUID or SQL.
3. Keep `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Vercel. Add `SUPABASE_SECRET_KEY` as a server environment variable and `TS_PORTAL_URL` as the exact HTTPS portal URL. Add that URL to the existing Supabase Auth redirect allowlist. The secret is used by the invitation function only and must stay server-side. The static build includes the publishable key only.
4. Confirm that the existing Supabase Auth email configuration can deliver to the intended reviewer. A new reviewer receives an invite, while a confirmed account receives a sign-in link or code. Inviting and resending use the same scoped authorization. If an email request fails, the membership remains authorized and the owner can resend or revoke it. No global signup change is needed. Auth provider rate limits and delivery still apply. Set server-only `TS_RESEND_API_KEY` and `TS_INVITATION_FROM` together to use Resend for examination invitations. The sender must be on the verified domain authorized for that key. Keep click tracking disabled for the sender domain. Studio generates a one-time Supabase token and sends a link on the Studio domain directly to the authorized address through Resend. The reviewer selects Accept invitation to verify the token with Supabase. The email link does not rely on Supabase redirect settings.
5. Deploy to existing Vercel using `node build.mjs`. Remove the old tracked receiver ZIP and `portal/1` if they still exist in the Git tree. Keep the receiver package outside Git. Repository history and previously downloaded copies retain any bytes already shared.

## Administrator password sign-in

Set these Vercel **Production** environment variables, then redeploy.

| Variable | Value |
| --- | --- |
| `TS_ADMIN_EMAIL` | Email of the existing confirmed Studio administrator in Supabase Auth |
| `TS_ADMIN_PASSWORD` | That account's Supabase Auth password. Store it as a sensitive server-only variable. |

Use the same email and password in the portal and click **Sign in as administrator**. This uses Supabase password authentication to obtain the usual session and requires trusted `ts_admin` app metadata. It sends no email and uses no Supabase service secret. The environment variables configure the administrator sign-in route. They do not create a Supabase account or change its password. For an account without a password, configure one in Supabase Auth first. This sign-in addition requires no further schema migration after the lifecycle migration.

### Forgot your Studio password

Enter your email and click **Forgot password?**. Open the Supabase recovery link, set and confirm your new password, then use **Sign in**. A confirmed account with `ts_admin` already enters as an administrator through this button. Supabase must allow the Production Studio origin as an Auth redirect and its recovery email must deliver successfully. To continue using the dedicated administrator button, update `TS_ADMIN_PASSWORD` to the new password and redeploy.

## Administer an examination

1. Create the examination, enter its scope, and authorize the reviewer. Confirm that the reviewer can sign in, open the correct examination, and has no access to unrelated examinations.
2. Verify the original `Refund-Receiver-v0.2-Review.zip` using SHA-256 `760f3cc5e74a62baa1efea2e97bc62ca402d482675ea53f5628d1b14fe1ffdf9`. Follow its README and the supplied `verify-build.sh` for the reviewed bundle. Register the checked commit, reviewed manifest digest and package digest in the portal.
3. Download the freeze template and fill in the host, receiver configuration, access verification, clean-state digest and the four copy digests, fixture and operation details, timing, control manifest digest and UTC cutoff. Use JSON boolean `true` for the verified-access field. The owner proposes and approves the record. The designated reviewer checks the receiver identity and proposal before approving the exact version. Download the approved record to keep with the local run. The portal gates publication. The operator controls when the local receiver process starts.
4. Preserve the original process exits and clean database copies. At the agreed checkpoints run `python publish.py state A held-v1 state/A.sqlite`, appending process record paths as needed. Upload with `python upload.py state/published/A/held-v1 EXAMINATION_UUID A held-v1`. Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `TS_OPERATOR_EMAIL` locally. The script prompts for the owner's password. Publish the manifest last. If an upload partially fails, document the deviation and use a new checkpoint name. Verify downloads in both accounts. Collect the independent pre-retry observations before retrying. Count effects separately from event attribution.
5. After publishing and verifying final checkpoints, the owner opens independent review. Opening requires at least one published manifest per run A–D since joint approval and ends further uploads. The portal checks manifest existence at this gate. Participants still verify the downloaded bytes and the adequacy of the checkpoint sequence.
6. Each signatory uploads their completed findings worksheet. The database accepts one final submission per signatory. Each signatory can see their own submission immediately. Both can compare the records after the second submission. The owner records the closure, including any disagreement. Closure keeps records available to authorized users. Revoke reviewer access separately when the agreed access window ends. If the reviewer is revoked before submitting, restore access for the same Auth identity to resume that review.

## Verification

Run `python -m unittest discover -s tests -p test_infrastructure.py` for the local tooling and `python tests/test_portal_browser.py` with Playwright and a working Chromium for the mocked portal smoke test. Before using formal evidence, exercise a disposable examination with an owner, reviewer and unrelated account. Check reviewer isolation, revocation, stale freeze approval rejection, blocked uploads before freeze and after review opens, sealed findings visibility, and closure. Use synthetic evidence only for setup checks. Supabase service administrators retain database access. The application records actions under the authenticated account and does not produce cryptographic signatures or an external timestamp.

## Authenticated rehearsal API

`POST /api/rehearsal` accepts an existing, short-lived Supabase access token from a Studio session as an Authorization bearer token. The API uses the Studio publishable key, authenticates the caller with Supabase, and forwards the caller's token so the existing examination and storage policies apply. Apply migration `002-clean-rehearsal.sql` if it has not already been applied.

| Operation | JSON fields in addition to `operation` and `examinationId` | Access |
| --- | --- | --- |
| `status` | None | Examination participants. Reports role, phase and whether both clean checkpoint objects exist. |
| `publish` | `expectedSha256`, `databaseBase64` | Owner. Creates the draft rehearsal checkpoint at `REHEARSAL-01/CLEAN`. An identical completed upload can be verified again. |
| `verify` | `expectedSha256` | Examination participants. Reads and checks the manifest and database bytes. |

Use the independent Annex A digest as `expectedSha256`. Publish accepts a SQLite file up to 1 MiB. If a transfer is interrupted, retry with the same bytes and digest. This endpoint covers the clean rehearsal checkpoint. Formal A–D publication continues through the existing frozen examination workflow.

For CLI access, provide the Studio origin in `TS_STUDIO_URL` and the existing session token in `TS_STUDIO_ACCESS_TOKEN` through the local secret environment. Keep tokens out of chat, files and command arguments.

```sh
node scripts/studio-rehearsal.mjs status EXAMINATION_UUID
node scripts/studio-rehearsal.mjs publish EXAMINATION_UUID ANNEX_A_SHA256 clean.sqlite
node scripts/studio-rehearsal.mjs verify EXAMINATION_UUID ANNEX_A_SHA256
node --test tests/test-rehearsal.mjs
```

A successful publish includes a verified readback under the caller's account. The independent reviewer verifies using their own session and records their own acknowledgment. To use this interface from an agent session, deploy it and provide that session with authorized HTTPS access and a Studio session token through its secret configuration.
