import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createHandler } from '../api/rehearsal.mjs';

const examinationId = '12345678-1234-1234-1234-123456789abc';
const bytes = Buffer.from('SQLite format 3\0test snapshot bytes');
const expectedSha256 = createHash('sha256').update(bytes).digest('hex');
const databaseBase64 = bytes.toString('base64');
const manifest = `${expectedSha256}  clean.sqlite\n`;

function fixture({ reviewer = false, phase = 'draft', files = {}, visible = true } = {}) {
  const writes = [];
  const handler = createHandler({
    env: { SUPABASE_URL: 'https://studio.test', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' },
    async fetcher(url, options) {
      assert.equal(options.headers.authorization, 'Bearer session');
      const path = url.pathname;
      if (path === '/auth/v1/user') return Response.json({ id: reviewer ? 'reviewer' : 'owner' });
      if (path === '/rest/v1/ts_examinations') return Response.json(visible ? [{ owner_id: 'owner' }] : []);
      if (path === '/rest/v1/rpc/ts_lifecycle') {
        assert.deepEqual(JSON.parse(options.body), { exam: examinationId, operation: 'read', payload: {} });
        return Response.json({ phase });
      }
      if (path.includes('/object/list/')) return Response.json(Object.keys(files).map(name => ({ name })));
      const name = path.split('/').at(-1);
      assert.ok(path.includes(`/${examinationId}/REHEARSAL-01/CLEAN/`));
      if (options.method === 'POST') {
        assert.equal(options.headers['x-upsert'], 'false');
        assert.ok(!Object.hasOwn(files, name));
        writes.push(name);
        files[name] = options.body;
        return new Response(null, { status: 201 });
      }
      return Object.hasOwn(files, name) ? new Response(files[name]) : new Response(null, { status: 404 });
    },
  });
  return {
    writes,
    async call(operation, overrides = {}, authorization = 'Bearer session') {
      let result;
      const response = { setHeader() {}, status(status) { this.code = status; return this; },
        json(body) { result = { status: this.code, ...body }; } };
      await handler({ method: 'POST', headers: { authorization },
        body: { examinationId, operation, expectedSha256, databaseBase64, ...overrides } }, response);
      return result;
    },
  };
}

test('owner publishes manifest last, reads back, and can repeat safely', async () => {
  const api = fixture();
  assert.equal((await api.call('status')).published, false);
  const published = await api.call('publish');
  assert.equal(published.status, 200);
  assert.equal(published.verified, true);
  assert.equal(published.sha256, expectedSha256);
  assert.equal((await api.call('publish')).verified, true);
  assert.deepEqual(api.writes, ['clean.sqlite', 'SHA256SUMS']);
});

test('reviewer can verify published bytes but cannot publish', async () => {
  const api = fixture({ reviewer: true, files: { 'clean.sqlite': bytes, SHA256SUMS: manifest } });
  assert.equal((await api.call('verify')).verified, true);
  assert.equal((await api.call('publish')).status, 403);
  assert.deepEqual(api.writes, []);
});

test('missing session and inaccessible examination cannot read evidence', async () => {
  const api = fixture({ visible: false });
  assert.equal((await api.call('status', {}, '')).status, 401);
  assert.equal((await api.call('verify')).status, 404);
});

test('wrong digest and non-draft publication fail before writes', async () => {
  const api = fixture();
  assert.equal((await api.call('publish', { expectedSha256: 'a'.repeat(64) })).status, 422);
  assert.deepEqual(api.writes, []);
  const frozen = fixture({ phase: 'frozen' });
  assert.equal((await frozen.call('publish')).status, 409);
  assert.deepEqual(frozen.writes, []);
});

test('partial upload resumes only when the stored bytes match', async () => {
  const matching = fixture({ files: { 'clean.sqlite': bytes } });
  assert.equal((await matching.call('publish')).verified, true);
  assert.deepEqual(matching.writes, ['SHA256SUMS']);
  const wrong = fixture({ files: { 'clean.sqlite': 'different' } });
  assert.equal((await wrong.call('publish')).status, 409);
  assert.deepEqual(wrong.writes, []);
});

test('verified download rejects a replaced snapshot', async () => {
  const api = fixture({ files: { 'clean.sqlite': 'different', SHA256SUMS: manifest } });
  assert.equal((await api.call('verify')).status, 409);
});
