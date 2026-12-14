import { readFile } from 'node:fs/promises';

try {
  const [operation, examinationId, expectedSha256, filename] = process.argv.slice(2);
  const url = new URL('/api/rehearsal', process.env.TS_STUDIO_URL);
  const token = process.env.TS_STUDIO_ACCESS_TOKEN;
  if (url.protocol !== 'https:' || !token) throw Error('Set a Studio HTTPS origin and session token.');
  if (!['status', 'publish', 'verify'].includes(operation) || !examinationId ||
      (operation !== 'status' && !/^[a-f0-9]{64}$/.test(expectedSha256 || '')) ||
      (operation === 'publish' && !filename)) {
    throw Error('Usage: node scripts/studio-rehearsal.mjs status|publish|verify EXAM_UUID [ANNEX_A_SHA256] [clean.sqlite]');
  }
  const databaseBase64 = operation === 'publish' ? (await readFile(filename)).toString('base64') : undefined;
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation, examinationId, expectedSha256, databaseBase64 }),
  });
  const result = await response.json();
  if (!response.ok) throw Error(`Studio returned ${response.status}: ${result.message || 'Request failed'}`);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
