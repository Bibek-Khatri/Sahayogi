const http = require('http');
const { app, makeAdmin } = require('./helpers/factory');
const { runSmoke } = require('../scripts/smoke-test');

test('scripts/smoke-test.js full flow passes against the API (every step PASS)', async () => {
  const admin = await makeAdmin();
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const lines = [];
  try {
    const { results, failed } = await runSmoke(`http://127.0.0.1:${server.address().port}/api/v1`, { adminPhone: admin.phone, adminPassword: 'Admin@12345', log: (l) => lines.push(l) });
    expect(failed).toEqual([]);
    expect(results.length).toBeGreaterThanOrEqual(35);
    expect(lines.filter((l) => l.startsWith('PASS')).length).toBe(results.length);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
