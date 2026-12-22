import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { hostname, networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/panel.css', ['panel.css', 'text/css']],
  ['/panel.mjs', ['panel.mjs', 'text/javascript']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function number(value) {
  return typeof value === 'number' || (typeof value === 'string' && value.trim())
    ? Number(value) : NaN;
}

function publicDetails(value) {
  if (Array.isArray(value)) return value.map(publicDetails);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/pass(word|phrase)?|pwd|psk|token|secret|credential|api.?key|private.?key|^pin$/i.test(key))
    .map(([key, entry]) => [key, publicDetails(entry)]));
}

function normalize(reply) {
  const r = reply.RESULT;
  if (!r || ![0, 1].includes(number(r.ps)) || !Array.isArray(r.a)) {
    throw new RequestError(502, 'The unit returned an unrecognized status.');
  }
  return {
    name: typeof reply.setup?.name === 'string' && reply.setup.name.trim() || 'Unnamed unit',
    power: number(r.ps) === 1,
    mode: ['heating', 'cooling', 'switching', 'dry', 'fan only', 'auto'][number(r.wm)] ?? null,
    room: Number.isFinite(number(r.t)) ? number(r.t) : null,
    setpoint: Number.isInteger(number(r.sp)) && number(r.sp) >= 16 && number(r.sp) <= 31
      ? number(r.sp) : null,
    fan: ['auto', 'silent', 'night', 'max'][number(r.fs)] ?? null,
    alarms: r.a.map((entry) => {
      const code = typeof entry === 'string' || typeof entry === 'number' ? entry : entry?.code;
      return typeof code === 'string' || typeof code === 'number'
        ? String(code).trim().toUpperCase().slice(0, 16) || 'Unknown' : 'Unknown';
    }),
  };
}

function selectCommand(request, state) {
  const { action, value } = request ?? {};
  if (action === 'power' && typeof value === 'boolean') {
    if (state.alarms.length && value) throw new RequestError(409, 'Inspect the alarm before starting the unit.');
    return { path: `power/${value ? 'on' : 'off'}`, field: 'power', value, wait: 4000 };
  }
  if (!state.power || state.alarms.length) {
    throw new RequestError(409, 'Settings cannot be changed in standby or while there is an alarm.');
  }
  if (action === 'mode' && ['cooling', 'heating'].includes(value) && state.mode !== 'switching') {
    return { path: `set/mode/${value}`, field: 'mode', value, wait: 2200 };
  }
  if (action === 'setpoint' && Number.isInteger(value) && value >= 16 && value <= 31) {
    return { path: 'set/setpoint', body: { p_temp: value }, field: 'setpoint', value, wait: 2200 };
  }
  const fan = ['auto', 'night', 'silent', 'max'].indexOf(value);
  if (action === 'fan' && fan !== -1) {
    return { path: 'set/fan', body: { value: fan }, field: 'fan', value, wait: 5500 };
  }
  throw new RequestError(400, 'Invalid or unavailable panel action.');
}

async function readAction(req) {
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length <= 512) chunks.push(chunk);
  }
  if (length > 512) throw new RequestError(413, 'Panel action is too large.');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new RequestError(400, 'Panel action must be valid JSON.');
  }
}

function requestHostname(host) {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

export function lanHostnames(extra = []) {
  const names = [hostname(), `${hostname()}.local`, ...extra];
  for (const entries of Object.values(networkInterfaces())) {
    for (const { address, family, scopeid } of entries ?? []) {
      if (family === 'IPv4' || family === 4) names.push(address);
      else if (!scopeid) names.push(`[${address}]`);
    }
  }
  return names;
}

export function createPanel({ unit, demoAlarm, wait = sleep, allowedHosts = [] } = {}) {
  const hosts = new Set(['127.0.0.1', 'localhost', ...allowedHosts].map((name) => name.trim().toLowerCase()).filter(Boolean));
  const demo = !unit;
  let state = { name: 'Demo unit', power: true, mode: 'cooling', room: 25, setpoint: 23, fan: 'auto',
    alarms: demoAlarm ? [demoAlarm.trim().toUpperCase()] : [] };
  let identity = {};
  let busy = false;
  let details;

  function snapshot() {
    return { ...state, demo, details: demo ? {
      setup: { name: state.name },
      RESULT: {
        ps: Number(state.power), wm: Number(state.mode === 'cooling'), t: state.room,
        sp: state.setpoint, fs: ['auto', 'silent', 'night', 'max'].indexOf(state.fan), a: state.alarms,
      },
    } : details };
  }

  async function device(path, command) {
    let reply;
    try {
      const response = await fetch(new URL(`/api/v/1/${path}`, unit), {
        method: command ? 'POST' : 'GET',
        headers: identity,
        body: command?.body ? new URLSearchParams(command.body) : undefined,
        signal: AbortSignal.timeout(3000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      reply = await response.json();
    } catch (error) {
      throw new RequestError(502, `Could not read a valid reply from the unit (${error.message}).`);
    }
    if (reply?.success !== true) throw new RequestError(502, 'The unit did not accept the request.');
    return reply;
  }

  async function status() {
    if (!demo) {
      const reply = await device('status');
      const uid = reply.UID;
      const serial = reply.setup?.serial;
      identity = typeof uid === 'string' && /^(?:[\da-f]{2}:){5}[\da-f]{2}$/i.test(uid)
        && typeof serial === 'string' && /^[\w-]{1,40}$/.test(serial)
        ? { 'X-UID': uid, 'X-serial': serial } : {};
      state = normalize(reply);
      details = publicDetails(reply);
    }
    return snapshot();
  }

  return createServer(async (req, res) => {
    const send = (code, data, type = 'application/json') => {
      res.writeHead(code, {
        'Content-Type': `${type}; charset=utf-8`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      });
      res.end(type === 'application/json' ? JSON.stringify(data) : data);
    };
    try {
      const port = req.socket.localPort;
      const host = (req.headers.host ?? '').toLowerCase();
      const name = requestHostname(host);
      const expected = port === 80 ? [name, `${name}:80`] : [`${name}:${port}`];
      if (!hosts.has(name) || !expected.includes(host)) {
        throw new RequestError(403, 'Use one of the panel addresses shown at startup.');
      }
      const asset = assets.get(req.url);
      if (asset && req.method === 'GET') {
        const [file, type] = asset;
        return send(200, await readFile(new URL(`./public/${file}`, import.meta.url)), type);
      }
      const reading = req.url === '/api/status' && req.method === 'GET';
      const writing = req.url === '/api/action' && req.method === 'POST';
      if (!reading && !writing) throw new RequestError(404, 'Not found.');
      if (writing && (req.headers.origin !== `http://${req.headers.host}`
          || req.headers['content-type'] !== 'application/json')) {
        throw new RequestError(403, 'Only this panel can send commands.');
      }
      if (busy) throw new RequestError(409, 'The panel is waiting for the previous request.');
      busy = true;
      try {
        if (reading) return send(200, await status());
        const action = await readAction(req);
        const command = selectCommand(action, await status());
        if (demo) {
          state = { ...state, [command.field]: command.value };
        } else if (state[command.field] !== command.value) {
          if (!identity['X-UID']) throw new RequestError(502, 'The unit did not report a usable identity.');
          try {
            await device(command.path, command);
            await wait(command.wait);
            await status();
          } catch (error) {
            if (!(error instanceof RequestError)) throw error;
            throw new RequestError(502, `Change not verified. ${error.message} Check the panel before trying again.`);
          }
          if (state[command.field] !== command.value) {
            throw new RequestError(409, 'Read-back did not confirm the change. Check the unit for restrictions.');
          }
        }
        send(200, snapshot());
      } finally {
        busy = false;
      }
    } catch (error) {
      if (!(error instanceof RequestError)) console.error(error);
      send(error.status ?? 500, { error: error instanceof RequestError ? error.message : 'Panel server error.' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const unit = process.env.VELAIR_HOST;
  if (unit && !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?)(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)*$/i.test(unit)) {
    throw new Error('VELAIR_HOST must be an IPv4 address or hostname, without a URL, port, or path.');
  }
  const port = Number(process.env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.');
  const bind = process.env.BIND ?? '127.0.0.1';
  const extraHosts = (process.env.ALLOWED_HOSTS ?? '').split(',').map((name) => name.trim()).filter(Boolean);
  const loopbackOnly = ['127.0.0.1', 'localhost', '::1'].includes(bind);
  const allowedHosts = loopbackOnly ? extraHosts : lanHostnames(extraHosts);
  const server = createPanel({ unit: unit ? `http://${unit}` : undefined, demoAlarm: process.env.VELAIR_DEMO_ALARM, allowedHosts });
  server.listen(port, bind, () => {
    const suffix = port === 80 ? '' : `:${port}`;
    console.log(`Velair panel (${unit ? 'live' : 'demo'}), listening on ${bind}. Open one of:`);
    for (const name of new Set(['127.0.0.1', ...allowedHosts])) console.log(`  http://${name}${suffix}/`);
  });
}
