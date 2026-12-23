const byId = (id) => document.getElementById(id);
const panel = byId('panel');
const alarm = byId('alarm');
const help = byId('help');
const error = byId('error');
const connection = byId('connection');
const cabin = byId('cabin');
const target = byId('target');
const unitButton = byId('temperature-unit');
const detailsLink = byId('details-link');
const detailsSection = byId('extra-information');
const detailsTable = byId('details-table');

const restartAdvice = 'If safe, switch the unit off and restart it once. If the fault returns, contact Velair service.';
const lowWater = 'Source water is too cold or seawater circulation is poor. Water below 41 °F (5 °C) can trigger this alarm. Contact Velair service if it persists.';
const highPressure = 'High-pressure alarm. In cooling, visually check the seawater discharge for weak flow. In heating, look for obstructed air outlets or an intake filter that needs service.';
const lowPressure = 'Low-pressure alarm; a refrigerant leak may be present. Stop using the unit and contact qualified service. Do not open the refrigerant circuit.';
const alarms = {
  E1: `Room-temperature sensor fault. ${restartAdvice}`,
  E2: `Wall controller cannot communicate with the main board. ${restartAdvice}`,
  E3: `Seawater inlet temperature sensor fault. ${restartAdvice}`,
  E4: `Condenser temperature sensor fault. ${restartAdvice}`,
  F2: lowWater, OF: `Panel code F2. ${lowWater}`,
  F3: highPressure, F4: lowPressure,
  E7: 'The app uses E7 for both pressure alarms. Check the wall display for F3 (high pressure) or F4 (low pressure). If it shows F4 or you suspect a leak, stop using the unit and contact qualified service.',
  F5: `Fan motor fault. ${restartAdvice}`, E5: `Panel code F5. Fan motor fault. ${restartAdvice}`,
  F6: `Main board cannot communicate with the inverter. ${restartAdvice}`,
  E6: `Panel code F6. Main board cannot communicate with the inverter. ${restartAdvice}`,
};

let state;
let online = false;
let busy = false;
let showCelsius = false;
let dimTimer;
let tipOwner;
let tipText;
let hold;

const displayedTemperature = (celsius) => showCelsius ? celsius : Math.round(celsius * 9 / 5 + 32);
const unitSymbol = () => showCelsius ? '°C' : '°F';
const formatTemperature = (celsius) => `${displayedTemperature(celsius)} ${unitSymbol()}`;
const stepLabel = () => showCelsius ? '1 °C' : 'about 2 °F (one 1 °C step)';
const readingSource = () => showCelsius
  ? 'The unit reports whole °C readings.'
  : 'The unit reports whole °C readings, converted to the nearest °F.';
const unitAction = () => `Switch to ${showCelsius ? 'Fahrenheit' : 'Celsius'}`;

function showHelp(element, label, detail) {
  tipOwner?.removeAttribute('aria-describedby');
  tipOwner = element;
  tipText = () => `${label}. ${detail()}`;
  element.setAttribute('aria-describedby', 'help');
  positionHelp();
}

function positionHelp() {
  if (!tipOwner) return;
  help.textContent = tipText();
  help.hidden = false;
  const rect = tipOwner.getBoundingClientRect();
  const left = rect.left + (rect.width - help.offsetWidth) / 2;
  const below = rect.bottom + 7;
  help.style.left = `${Math.max(8, Math.min(left, innerWidth - help.offsetWidth - 8))}px`;
  help.style.top = `${below + help.offsetHeight <= innerHeight - 8
    ? below : Math.max(8, rect.top - help.offsetHeight - 7)}px`;
}

function hideHelp(element = tipOwner) {
  if (tipOwner !== element) return;
  tipOwner?.removeAttribute('aria-describedby');
  tipOwner = undefined;
  help.hidden = true;
}

function explain(element, label, detail, onTap = false) {
  if (element.tagName === 'BUTTON') element.setAttribute('aria-label', label);
  const open = () => showHelp(element, label, detail);
  element.addEventListener('pointerenter', open);
  element.addEventListener('pointerleave', () => {
    if (!element.matches(':focus-visible')) hideHelp(element);
  });
  element.addEventListener('focus', open);
  element.addEventListener('blur', () => hideHelp(element));
  if (onTap) element.addEventListener('click', open);
}

addEventListener('resize', positionHelp);
addEventListener('scroll', positionHelp);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    cancelHold();
    hideHelp();
    if (!infoPanel.hidden) {
      setInfoOpen(false);
      infoButton.focus();
    }
  }
});
document.addEventListener('pointerdown', (event) => {
  if (tipOwner && !tipOwner.contains(event.target) && !help.contains(event.target)) hideHelp();
  if (!infoPanel.hidden && !infoPanel.contains(event.target) && !infoButton.contains(event.target)) setInfoOpen(false);
});

const infoButton = byId('info-button');
const infoPanel = byId('info-panel');
function setInfoOpen(open) {
  infoPanel.hidden = !open;
  infoButton.setAttribute('aria-expanded', String(open));
}
infoButton.addEventListener('click', () => setInfoOpen(infoPanel.hidden));

function button(text, className, parent) {
  const element = document.createElement('button');
  element.textContent = text;
  element.type = 'button';
  element.className = className;
  parent.append(element);
  return element;
}

const fans = [
  ['auto', 'AUTO', 'Automatic', 'Varies fan speed according to how far the cabin is from the target temperature.'],
  ['night', '☾', 'Night', 'Keeps the fan at minimum speed. The unit may adjust the target over time.'],
  ['silent', '✣', 'Silent', 'Limits the fan to medium speed.'],
  ['max', '✣✣', 'Maximum', 'Selects the highest fan speed.'],
];
const lamps = [
  ['cooling', '❄', 'Cooling', 'Lights when cooling is selected and the cabin is above the target. This does not confirm compressor operation.'],
  ['heating', '☀', 'Heating', 'Lights when heating is selected and the cabin is below the target. This does not confirm compressor operation.'],
  ['standby', '⏻', 'Standby', 'The unit is in standby when lit. Standby does not disconnect mains power.'],
  ...fans.map(([id, icon, label, detail]) => [id, id === 'auto' ? 'A' : icon, label, detail]),
].map(([id, icon, label, detail]) => {
  const element = button(icon, `indicator ${id}`, byId('lamps'));
  explain(element, `${label} indicator`, () => detail, true);
  return [id, element];
});

function cancelHold(element = hold?.element) {
  if (!hold || hold.element !== element) return;
  clearTimeout(hold.timer);
  hold.element.classList.remove('holding');
  hold = undefined;
}

function makeKey(parent, icon, name, detail, action, value, needsHold = () => false) {
  const element = button(icon, `key ${typeof value === 'string' ? value : ''}`, byId(parent));
  const canUse = () => element.getAttribute('aria-disabled') !== 'true';
  explain(element, name, () => `${detail()}${canUse() ? '' : ' Currently unavailable.'}`);
  const run = () => {
    if (canUse()) void command(action, typeof value === 'function' ? value() : value);
  };
  const start = () => {
    wake();
    if (!canUse() || !needsHold() || hold) return;
    element.classList.add('holding');
    hold = { element, timer: setTimeout(() => { cancelHold(element); run(); }, 2000) };
  };
  // Suppress the click generated after a hold, even if the operation changes state.
  let heldInput = false;
  element.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    heldInput = needsHold();
    if (heldInput) element.setPointerCapture(event.pointerId);
    start();
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
    element.addEventListener(event, () => cancelHold(element));
  }
  element.addEventListener('pointermove', (event) => {
    const rect = element.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right
        || event.clientY < rect.top || event.clientY > rect.bottom) cancelHold(element);
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (event.repeat) return;
    if (needsHold()) start();
    else run();
  });
  element.addEventListener('keyup', (event) => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      cancelHold(element);
    }
  });
  element.addEventListener('click', (event) => {
    if (!heldInput && !needsHold()) run();
    else if (event.detail === 0 && needsHold()) start();
    heldInput = false;
  });
  element.addEventListener('contextmenu', (event) => event.preventDefault());
  return { element, action, value };
}

const keys = [
  makeKey('main-keys', '−', 'Lower target', () => `Lowers the target by ${stepLabel()}, down to ${formatTemperature(16)}.`, 'setpoint', () => state.setpoint - 1),
  makeKey('main-keys', '+', 'Raise target', () => `Raises the target by ${stepLabel()}, up to ${formatTemperature(31)}.`, 'setpoint', () => state.setpoint + 1),
  makeKey('main-keys', '❄/☀', 'Heat / Cool', () => 'Hold for 2 seconds to switch between heating and cooling.', 'mode',
    () => state.mode === 'cooling' ? 'heating' : 'cooling', () => true),
  makeKey('main-keys', '⏻', 'Power / Standby', () => 'Press to start. Hold for 2 seconds to put the unit in standby.', 'power',
    () => !state.power, () => state?.power === true),
  ...fans.map(([id, icon, name, detail]) => makeKey('fan-keys', icon, name, () => `${detail} Hold for 2 seconds.`, 'fan', id, () => true)),
];

function alarmText() {
  return state?.alarms.length ? state.alarms.map((code) =>
    `${code}: ${Object.hasOwn(alarms, code) ? alarms[code] : 'Unrecognized alarm. Check the wall display and report its code to Velair service.'}`
  ).join(' ') : online ? 'No alarm reported by the unit.' : 'Alarm status unavailable.';
}

explain(alarm, 'Alarm', alarmText, true);
explain(cabin, 'Current', () => {
  if (!online || state.room == null) return 'Cabin temperature unavailable.';
  return `Cabin temperature: ${formatTemperature(state.room)}. ${readingSource()}`;
}, true);
explain(target, 'Set', () => {
  if (!online || state.setpoint == null) return 'Set temperature unavailable.';
  return `Set temperature: ${formatTemperature(state.setpoint)}. This is the requested temperature, not the measured cabin temperature.`;
}, true);
explain(unitButton, 'Temperature units', () => `${unitAction()}. Changes the web display only.`);
explain(connection, 'Connection', () => online
  ? state.demo ? 'Simulated unit. No commands reach hardware.' : 'The local Velair module is responding.'
  : 'The panel has not received a current status. Controls are unavailable.');
explain(byId('operating'), 'Operating state', () => 'Reported mode and fan selection, not proof that the compressor is running.');
explain(error, 'Request error', () => error.textContent);

function wake() {
  clearTimeout(dimTimer);
  panel.classList.remove('dim');
  dimTimer = setTimeout(() => {
    panel.classList.add('dim');
    render();
  }, 20000);
}

unitButton.addEventListener('click', () => {
  showCelsius = !showCelsius;
  wake();
  render();
});

function drawTemperature(readout, label, celsius) {
  const output = readout.querySelector('.value');
  const value = celsius == null ? '' : String(displayedTemperature(celsius));
  readout.setAttribute('aria-label', `${label}: ${celsius == null ? 'unavailable' : formatTemperature(celsius)}`);
  if (/^-?\d{1,3}$/.test(value)) {
    const degree = document.createElement('sup');
    degree.textContent = '°';
    output.replaceChildren(value.replace('-', '\u2212'), degree);
  } else {
    output.replaceChildren('--');
  }
}

function detailFields(object, prefix = '') {
  return Object.entries(object).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length
      ? detailFields(value, path) : [[path, value]];
  });
}

function readableValue(value) {
  if (value === null || value === '') return 'Not provided';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map(readableValue).join(', ') || 'None';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function readableDuration(value) {
  let seconds = Number(value);
  if (value == null || value === '' || !Number.isSafeInteger(seconds) || seconds < 0) return readableValue(value);
  const parts = [[86400, 'd'], [3600, 'h'], [60, 'min'], [1, 's']].map(([size, label]) => {
    const amount = Math.floor(seconds / size);
    seconds %= size;
    return amount ? `${amount} ${label}` : '';
  });
  return parts.filter(Boolean).join(' ') || '0 s';
}

let previousDetails;
function renderDetails(current) {
  if (detailsSection.hidden) return;
  const available = !!current?.details;
  detailsTable.hidden = !available;
  byId('details-offline').hidden = available;
  if (!available) return;
  const result = current.details.RESULT;
  const temperature = (value) => value == null ? 'Not available' : formatTemperature(value);
  const binary = (value, off, on) => [0, '0', false].includes(value) ? off
    : [1, '1', true].includes(value) ? on : undefined;
  const known = new Map([
    ['success', ['Device returned a valid response']],
    ['setup.name', ['Unit name']], ['setup.serial', ['Serial number']],
    ['UID', ['Module MAC address']], ['sw.V', ['Wi-Fi firmware version']], ['deviceType', ['Device type code']],
    ['net.ip', ['IP address']], ['net.sub', ['Subnet mask']], ['net.gw', ['Gateway']],
    ['net.dhcp', ['DHCP', binary(current.details.net?.dhcp, 'No', 'Yes')]],
    ['time.d', ['Clock day']], ['time.m', ['Clock month']], ['time.y', ['Clock year']],
    ['time.h', ['Clock hour']], ['time.i', ['Clock minute']],
    ['RESULT.ps', ['Power', current.power ? 'On' : 'Standby']],
    ['RESULT.wm', ['Operating mode', current.mode]],
    ['RESULT.t', ['Current temperature', temperature(current.room)]],
    ['RESULT.sp', ['Set temperature', temperature(current.setpoint)]],
    ['RESULT.fs', ['Fan setting', current.fan === 'max' ? 'Maximum' : current.fan]],
    ['RESULT.nm', ['Night mode', binary(result?.nm, 'Off', 'On')]],
    ['RESULT.cm', ['Scheduling mode (Innova mapping)', binary(result?.cm, 'Off', 'On')]],
    ['RESULT.kl', ['Keypad lock (Innova mapping)', binary(result?.kl, 'Unlocked', 'Locked')]],
    ['RESULT.fr', ['Flap rotation code (Innova mapping)']],
    ['RESULT.heatingDisabled', ['Heating disabled flag', binary(result?.heatingDisabled, 'No', 'Yes')]],
    ['RESULT.coolingDisabled', ['Cooling disabled flag', binary(result?.coolingDisabled, 'No', 'Yes')]],
    ['RESULT.hotelMode', ['Hotel mode flag', binary(result?.hotelMode, 'Off', 'On')]],
    ['RESULT.a', ['Active alarms', current.alarms.join(', ') || 'None']],
    ['RESULT.wifi_signal', ['Wi-Fi signal strength', result?.wifi_signal == null
      ? undefined : `${result.wifi_signal} dBm`]],
    ['RESULT.uptime', ['Module uptime', readableDuration(result?.uptime)]],
  ]);
  const fields = detailFields(current.details).map(([path, raw]) => {
    const [label, value] = known.get(path) ?? ['Undocumented field'];
    const reported = readableValue(raw);
    return [path, label, value ?? reported, value != null && value !== reported ? reported : null];
  });
  const signature = JSON.stringify(fields);
  if (signature === previousDetails) return;
  previousDetails = signature;
  const rows = fields.map(([path, label, value, reported]) => {
    const row = document.createElement('tr');
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = label;
    const key = document.createElement('small');
    key.textContent = path;
    heading.append(key);
    row.append(heading);
    const cell = row.insertCell();
    cell.textContent = value;
    if (reported !== null) {
      const original = document.createElement('small');
      original.textContent = `Reported: ${reported}`;
      cell.append(original);
    }
    return row;
  });
  detailsTable.tBodies[0].replaceChildren(...rows);
}

detailsLink.addEventListener('click', (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  setInfoOpen(false);
  detailsSection.hidden = !detailsSection.hidden;
  detailsLink.setAttribute('aria-expanded', String(!detailsSection.hidden));
  renderDetails(online ? state : undefined);
  if (!detailsSection.hidden) detailsSection.scrollIntoView({ block: 'start' });
});

function render() {
  const current = online ? state : undefined;
  const activeAlarm = current?.alarms[0];
  drawTemperature(cabin, 'Current', current?.room);
  drawTemperature(target, 'Set', current?.setpoint);
  unitButton.textContent = unitSymbol();
  unitButton.setAttribute('aria-label', `${unitSymbol()}: ${unitAction()}`);
  alarm.classList.toggle('active', !!activeAlarm);
  alarm.textContent = activeAlarm ? `⚠ ${activeAlarm}` : '⚠';
  const demand = current?.power && !activeAlarm && current.room !== null && current.setpoint !== null;
  const active = [
    demand && current.mode === 'cooling' && current.room > current.setpoint && 'cooling',
    demand && current.mode === 'heating' && current.room < current.setpoint && 'heating',
    current && !current.power && 'standby',
    current?.power && !activeAlarm && current.fan,
  ];
  for (const [id, element] of lamps) element.classList.toggle('active', active.includes(id));
  for (const { element, action, value } of keys) {
    const blocked = !current || busy || (action === 'power'
      ? !current.power && !!activeAlarm
      : !current.power || !!activeAlarm || (action === 'mode' && current.mode === 'switching')
        || (action === 'setpoint' && (current.setpoint === null || value() < 16 || value() > 31)));
    element.setAttribute('aria-disabled', String(blocked));
    if (action === 'fan') element.setAttribute('aria-pressed', String(current?.power && current.fan === value || false));
  }
  byId('operating').textContent = !current ? 'Status unavailable' : activeAlarm ? `Alarm: ${current.alarms.join(', ')}`
    : current.power ? `${current.mode ?? 'Unknown mode'} · ${current.fan ?? 'unknown'} fan` : 'Standby';
  connection.textContent = busy ? 'Waiting for the panel…' : !current ? 'Offline'
    : current.demo ? 'Demo · no hardware connected' : `Connected · ${current.name ?? 'Unnamed unit'}`;
  renderDetails(current);
  if ((tipOwner === error && error.hidden) || tipOwner?.matches('.indicator:not(.active)')) hideHelp();
  positionHelp();
}

async function api(path, action) {
  const response = await fetch(path, action ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(action),
  } : undefined);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `Panel request failed (HTTP ${response.status}).`);
  return body;
}

function showError(message) {
  error.textContent = message;
  error.hidden = !message;
}

let polling = false;
async function refresh() {
  if (busy || hold || polling) return;
  polling = true;
  try {
    state = await api('/api/status');
    if (!online) showError('');
    online = true;
  } catch (failure) {
    online = false;
    showError(`Status unavailable: ${failure.message}`);
  } finally {
    polling = false;
    render();
  }
}

async function command(action, value) {
  if (busy) return;
  if (polling) {
    showError('Status is updating. Try the key again in a moment.');
    return;
  }
  busy = true;
  showError('');
  wake();
  render();
  try {
    state = await api('/api/action', { action, value });
  } catch (failure) {
    showError(failure.message);
  } finally {
    busy = false;
    await refresh();
  }
}

wake();
render();
void refresh();
setInterval(refresh, 4000);
