import { createHash } from 'node:crypto';

const bucket = 'ts-shared-evidence';
const database = 'clean.sqlite';
const manifest = 'SHA256SUMS';
const maxBytes = 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const sqliteHeader = Buffer.from('SQLite format 3\0');
const checkpoint = { run: 'REHEARSAL-01', checkpoint: 'CLEAN' };

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createHandler({ fetcher = fetch, env = process.env } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ message: 'POST required.' });
    }
    try {
      const authorization = req.headers.authorization;
      if (typeof authorization !== 'string' || !/^Bearer [\w.-]{1,8192}$/.test(authorization)) {
        throw new RequestError(401, 'A Studio session bearer token is required.');
      }
      const { operation, examinationId, expectedSha256, databaseBase64 } = req.body || {};
      if (typeof examinationId !== 'string' ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(examinationId) ||
          !['status', 'publish', 'verify'].includes(operation)) {
        throw new RequestError(400, 'Supply an examination UUID and status, publish, or verify.');
      }
      if (operation !== 'status' && !isDigest(expectedSha256)) {
        throw new RequestError(400, 'Supply the lowercase Annex A SHA-256.');
      }
      if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) {
        throw new RequestError(503, 'Studio storage is not configured.');
      }
      const base = new URL(env.SUPABASE_URL);
      if (base.protocol !== 'https:') throw new RequestError(503, 'Studio storage requires HTTPS.');
      const upstream = (path, options = {}) => fetcher(new URL(path, base), {
        ...options, redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, authorization, ...options.headers },
      });
      const required = async (path, options) => {
        const response = await upstream(path, options);
        if (response.ok) return response;
        if ([401, 403, 404, 429].includes(response.status)) {
          throw new RequestError(response.status, 'Studio denied the request or the record is unavailable.');
        }
        throw new RequestError(502, 'Studio storage or examination lookup failed.');
      };
      const postJson = body => ({
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const user = await required('/auth/v1/user').then(r => r.json());
      const [exam] = await required(
        `/rest/v1/ts_examinations?id=eq.${examinationId}&select=id,owner_id`,
      ).then(r => r.json());
      if (!exam) throw new RequestError(404, 'Examination unavailable to this account.');
      const owner = exam.owner_id === user.id;
      if (operation === 'publish' && !owner) throw new RequestError(403, 'Examination owner required.');

      const state = await required('/rest/v1/rpc/ts_lifecycle', postJson({
        exam: examinationId, operation: 'read', payload: {},
      })).then(r => r.json());
      const prefix = `${examinationId}/${checkpoint.run}/${checkpoint.checkpoint}`;
      const object = (name, authenticated = true) =>
        `/storage/v1/object/${authenticated ? 'authenticated/' : ''}${bucket}/${prefix}/${name}`;
      const list = () => required(`/storage/v1/object/list/${bucket}`, postJson({ prefix, limit: 3 }))
        .then(r => r.json());
      const result = { examinationId, ...checkpoint, phase: state.phase, role: owner ? 'owner' : 'reviewer' };
      const files = await list();
      const hasFile = name => files.some(file => file.name === name);
      if (operation === 'status') {
        return res.status(200).json({ ...result, published: hasFile(database) && hasFile(manifest) });
      }

      const expectedManifest = `${expectedSha256}  ${database}\n`;
      const readDatabase = () => required(object(database)).then(r => r.arrayBuffer()).then(Buffer.from);
      if (operation === 'publish') {
        if (typeof databaseBase64 !== 'string' || databaseBase64.length > 4 * Math.ceil(maxBytes / 3)) {
          throw new RequestError(400, 'Supply a base64-encoded SQLite snapshot up to 1 MiB.');
        }
        const bytes = Buffer.from(databaseBase64, 'base64');
        if (bytes.length > maxBytes || bytes.toString('base64') !== databaseBase64 ||
            !bytes.subarray(0, sqliteHeader.length).equals(sqliteHeader) || digest(bytes) !== expectedSha256) {
          throw new RequestError(422, 'Snapshot format or Annex A digest mismatch.');
        }
        if (!hasFile(manifest)) {
          if (state.phase !== 'draft') throw new RequestError(409, 'The rehearsal can only be published in draft.');
          const put = async (name, body) => {
            const response = await upstream(object(name, false), {
              method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'false' },
            });
            if (!response.ok) {
              throw new RequestError(response.status === 409 ? 409 : 502,
                'Publication was not acknowledged. Check status and retry with the same snapshot.');
            }
          };
          if (!hasFile(database)) await put(database, bytes);
          if (digest(await readDatabase()) !== expectedSha256) {
            throw new RequestError(409, 'Stored snapshot differs from the expected digest.');
          }
          await put(manifest, expectedManifest);
        }
      } else if (!hasFile(database) || !hasFile(manifest)) {
        throw new RequestError(404, 'Complete rehearsal checkpoint is unavailable.');
      }
      const actualManifest = await required(object(manifest)).then(r => r.text());
      const actual = await readDatabase();
      if (actualManifest !== expectedManifest || digest(actual) !== expectedSha256) {
        throw new RequestError(409, 'Published manifest or snapshot differs from the expected digest.');
      }
      return res.status(200).json({ ...result, published: true, verified: true, sha256: expectedSha256, size: actual.length });
    } catch (error) {
      return res.status(error instanceof RequestError ? error.status : 502).json({
        message: error instanceof RequestError ? error.message : 'Studio rehearsal request failed.',
      });
    }
  };
}

export default createHandler();
