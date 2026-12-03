const http = require('http');
const { io: connect } = require('socket.io-client');
const { app, request, registerUser, makeHelper, createTask, propose, bearer, bookedFlow, setStatus, clearDb } = require('./helpers/factory');
const socketService = require('../src/services/socketService');

const api = (p) => `/api/v1${p}`;
let server; let url;
const sockets = [];

beforeAll(async () => {
  server = http.createServer(app);
  socketService.init(server);
  await new Promise((r) => server.listen(0, r));
  url = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  sockets.forEach((s) => s.close());
  await socketService.close();
  await new Promise((r) => server.close(r));
});
beforeEach(clearDb);

const open = (token) => new Promise((resolve, reject) => {
  const s = connect(url, { auth: { token }, transports: ['websocket'], reconnection: false });
  sockets.push(s);
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const once = (s, ev, ms = 3000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), ms);
  s.once(ev, (p) => { clearTimeout(t); resolve(p); });
});
const silent = (s, ev, ms = 400) => new Promise((resolve) => { let got = false; s.once(ev, () => { got = true; }); setTimeout(() => resolve(!got), ms); });

describe('Socket.IO (JWT handshake, one room per user)', () => {
  test('rejects missing, invalid and refresh tokens', async () => {
    const u = await registerUser('customer');
    await expect(open('nope')).rejects.toThrow('UNAUTHORIZED');
    await expect(open(u.refresh)).rejects.toThrow('UNAUTHORIZED');
    await expect(open(undefined)).rejects.toThrow('UNAUTHORIZED');
    await expect(open(u.token)).resolves.toBeTruthy();
  });

  test('message:new and notification:new reach the receiver; sender gets message:new; bystanders get nothing', async () => {
    const c = await registerUser('customer'); const h = await makeHelper(); const other = await registerUser('customer');
    const t = await createTask(c); await propose(h, t.id);
    const [sc, sh, so] = await Promise.all([open(c.token), open(h.token), open(other.token)]);
    const gotMsg = once(sh, 'message:new'); const gotNote = once(sh, 'notification:new'); const echo = once(sc, 'message:new'); const quiet = silent(so, 'message:new');
    await request(app).post(api(`/tasks/${t.id}/messages`)).set(bearer(c)).send({ to: h.id, text: 'Hi via socket' });
    expect(await gotMsg).toMatchObject({ text: 'Hi via socket', sender: c.id, receiver: h.id });
    expect(await gotNote).toMatchObject({ type: 'message', readAt: null });
    expect((await echo).text).toBe('Hi via socket');
    expect(await quiet).toBe(true);
  });

  test('proposal:new reaches the customer; booking:updated reaches both parties', async () => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    const sc = await open(c.token);
    const np = once(sc, 'proposal:new');
    const p = (await propose(h, t.id)).body.data;
    expect(await np).toMatchObject({ proposalId: p.id, taskId: t.id });
    const sh = await open(h.token);
    const accepted = once(sh, 'booking:updated');
    const b = (await request(app).post(api(`/proposals/${p.id}/accept`)).set(bearer(c))).body.data.booking;
    expect(await accepted).toMatchObject({ bookingId: b.id, status: 'accepted' });
    const bc = once(sc, 'booking:updated'); const bh = once(sh, 'booking:updated');
    await setStatus(h, b.id, 'on_the_way');
    expect(await bc).toMatchObject({ bookingId: b.id, status: 'on_the_way' });
    expect(await bh).toMatchObject({ status: 'on_the_way' });
  });

  test('suspended users cannot connect', async () => {
    const f = await bookedFlow();
    await require('../src/models').User.updateOne({ _id: f.c.id }, { status: 'suspended' });
    await expect(open(f.c.token)).rejects.toThrow('UNAUTHORIZED');
  });
});
