import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createPanel } from './server.mjs';

async function start(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function action(origin, action, value, caller = origin) {
  return fetch(`${origin}/api/action`, {
    method: 'POST',
    headers: { Origin: caller, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, value }),
  });
}

test('fan commands use write values and confirm the distinct read values after settling', async (t) => {
  const calls = [];
  const waits = [];
  let fs = '0';
  const unit = await start(t, createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    calls.push([req.method, req.url, body, req.headers['x-uid'], req.headers['x-serial']]);
    if (body === 'value=1') fs = '2';
    if (body === 'value=2') fs = '1';
    res.end(JSON.stringify({ success: true, UID: '00:11:22:33:44:55', setup: { serial: 'TEST01' },
      RESULT: { ps: '1', wm: '1', sp: '23', t: '25', fs, a: [] } }));
  }));
  const origin = await start(t, createPanel({ unit, wait: async (ms) => waits.push(ms) }));
  for (const fan of ['night', 'silent', 'max']) {
    const response = await action(origin, 'fan', fan);
    assert.equal(response.status, fan === 'max' ? 409 : 200);
    const body = await response.json();
    if (fan === 'max') assert.match(body.error, /did not confirm/);
    else assert.equal(body.fan, fan);
  }
  assert.deepEqual(calls.map(([method]) => method), ['GET', 'POST', 'GET', 'GET', 'POST', 'GET', 'GET', 'POST', 'GET']);
  assert.deepEqual(calls.filter(([method]) => method === 'POST'), [1, 2, 3].map((value) =>
    ['POST', '/api/v/1/set/fan', `value=${value}`, '00:11:22:33:44:55', 'TEST01']));
  assert.ok(waits.every((ms) => ms > 5000));
});

test('demo validates temperature bounds, action allowlist and same-origin commands', async (t) => {
  const origin = await start(t, createPanel());
  for (const value of [15, 31.5, 32, '23']) {
    assert.equal((await action(origin, 'setpoint', value)).status, 400);
  }
  assert.equal((await action(origin, 'setpoint', 24, 'http://other.example')).status, 403);
  assert.equal((await action(origin, 'rs485/write', 1)).status, 400);
  for (const value of [16, 31]) {
    const response = await action(origin, 'setpoint', value);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).setpoint, value);
  }
  assert.equal((await action(origin, 'power', false)).status, 200);
  assert.equal((await action(origin, 'mode', 'heating')).status, 409);
  assert.equal((await (await fetch(`${origin}/api/status`)).json()).power, false);
});

test('an alarm is visible and does not prevent switching an active unit off', async (t) => {
  const origin = await start(t, createPanel({ demoAlarm: 'E7' }));
  assert.deepEqual((await (await fetch(`${origin}/api/status`)).json()).alarms, ['E7']);
  assert.equal((await action(origin, 'fan', 'silent')).status, 409);
  assert.equal((await action(origin, 'power', false)).status, 200);
  assert.equal((await action(origin, 'power', true)).status, 409);
});

test('only listed host names are served, so other sites cannot reach the panel through DNS rebinding', async (t) => {
  const origin = await start(t, createPanel({ allowedHosts: ['boat-pi.local', '192.168.1.20'] }));
  const { port } = new URL(origin);
  const { request } = await import('node:http');
  const statusFor = (host) => new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/api/status', headers: { Host: host } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject).end();
  });
  for (const host of [`boat-pi.local:${port}`, `192.168.1.20:${port}`, `BOAT-PI.LOCAL:${port}`, `localhost:${port}`]) {
    assert.equal(await statusFor(host), 200, host);
  }
  for (const host of [`attacker.example:${port}`, 'boat-pi.local:1', 'boat-pi.local']) {
    assert.equal(await statusFor(host), 403, host);
  }
  const response = await fetch(`${origin}/api/action`, {
    method: 'POST',
    headers: { Origin: 'http://attacker.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'power', value: false }),
  });
  assert.equal(response.status, 403);
});

test('status includes the unit name and diagnostics without nested credentials', async (t) => {
  const unit = await start(t, createServer((_req, res) => {
    res.end(JSON.stringify({ success: true, setup: { name: 'Forward cabin', password: 'hidden' },
      RESULT: { ps: 1, wm: 1, sp: 23, t: 25, fs: 0, a: [], pwd: 'hidden',
        vendorFields: [{ diagnostic: 42, accessToken: 'hidden' }] } }));
  }));
  const origin = await start(t, createPanel({ unit }));
  const body = await (await fetch(`${origin}/api/status`)).json();
  assert.equal(body.name, 'Forward cabin');
  assert.deepEqual(body.details.setup, { name: 'Forward cabin' });
  assert.deepEqual(body.details.RESULT.vendorFields, [{ diagnostic: 42 }]);
  assert.equal(Object.hasOwn(body.details.RESULT, 'pwd'), false);
});
