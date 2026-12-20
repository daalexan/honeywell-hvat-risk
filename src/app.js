/**
 * Honeywell HTRAM-V1-W BLE Monitor & Controller (Android Capacitor + Web Bluetooth)
 */

'use strict';

import { Capacitor } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';

// ============================================================================
// BLE Protocol Configuration
// ============================================================================
const BLE_CONFIG = {
  DEVICE_NAME_PREFIX: 'HTRAM',
  SERVICE_UUID: 'fc247940-6e08-11e4-80fc-0002a5d5c51b',
  WRITE_CHAR_UUID: '3d115840-6e0b-11e4-b24f-0002a5d5c51b',
  NOTIFY_CHAR_UUID: 'f833d6c0-6e0b-11e4-9136-0002a5d5c51b',

  POLL_INTERVAL_MS: 5000,
  HANDSHAKE_DELAY_MS: 1000,

  PACKET_HEADER: [0x7b, 0x41, 0x00],
  PACKET_FOOTER: 0x7d,

  COMMANDS: {
    HANDSHAKE: {
      cmdId: [0x74, 0x58],
      body: [0x01, 0x01, 0x00],
    },
    REALTIME_POLL: {
      cmdId: [0x40, 0x44],
      body: [0x02, 0x00],
    },
    BUZZER_GET: {
      cmdId: [0x26, 0x23],
      body: [0x01, 0x00],
    },
    BUZZER_OFF: {
      cmdId: [0x26, 0x43],
      body: [0x01, 0x00, 0x00, 0x00],
    },
    BUZZER_ON: {
      cmdId: [0x26, 0x43],
      body: [0x01, 0x00, 0x00, 0x01],
    },
    DEVICE_SN_GET: {
      cmdId: [0x20, 0x20],
      body: [0x03],
    },
    DEVICE_FW_GET: {
      cmdId: [0x20, 0x23],
      body: [0x01],
    },
    ALERT_THRESHOLDS_GET: {
      cmdId: [0x40, 0x43],
      body: [0x04, 0x00, 0x60, 0x06],
    },
    ALERT_THRESHOLDS_SET: {
      cmdId: [0x42, 0x43],
      bodyPrefix: [0x04, 0x00, 0x40, 0x06],
    },
    SCREEN_OFF_SET: {
      cmdId: [0x42, 0x43],
      bodyPrefix: [0x04, 0x00, 0x20, 0x00],
    },
    SYNC_TIME: {
      cmdId: [0x22, 0x42],
    },
  },
};

// ============================================================================
// CRC16 (Polynomial 0x8005, Initial 0x0000, Table-based, Big-Endian)
// ============================================================================
const CRC16_TABLE = (() => {
  const table = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x8005) & 0xffff : (crc << 1) & 0xffff;
    }
    table[i] = crc;
  }
  return table;
})();

function computeCrc16(bytes) {
  let crc = 0x0000;
  for (let i = 0; i < bytes.length; i++) {
    const idx = ((crc >> 8) ^ bytes[i]) & 0xff;
    crc = ((crc << 8) ^ CRC16_TABLE[idx]) & 0xffff;
  }
  return crc;
}

function buildPacket(cmdIdBytes, bodyBytes) {
  const length = 2 + bodyBytes.length + 3;
  const payloadWithoutCrc = [
    ...BLE_CONFIG.PACKET_HEADER,
    length,
    ...cmdIdBytes,
    ...bodyBytes,
  ];
  const crc = computeCrc16(payloadWithoutCrc);
  return new Uint8Array([
    ...payloadWithoutCrc,
    (crc >> 8) & 0xff,
    crc & 0xff,
    BLE_CONFIG.PACKET_FOOTER,
  ]);
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const isNativeAndroid = Capacitor.isNativePlatform();

// ============================================================================
// Application State & DOM References
// ============================================================================
const state = {
  device: null,
  deviceId: null, // Used by Capacitor BleClient
  server: null,
  writeChar: null,
  notifyChar: null,
  pollTimer: null,
  writeQueue: Promise.resolve(),
  tempUnit: 'C',
  lastTempC: null,
  isConnected: false,
  deviceSn: '',
  deviceFw: '',
  screenDelaySeconds: 0,
  history: [],
};

const dom = {
  browserWarning: document.getElementById('browser-warning'),
  connectionPill: document.getElementById('connection-pill'),
  connectionStatusText: document.getElementById('connection-status-text'),
  deviceNameLabel: document.getElementById('device-name-label'),
  deviceNameValue: document.getElementById('device-name-value'),
  deviceInfoMeta: document.getElementById('device-info-meta'),

  btnConnect: document.getElementById('btn-connect'),
  btnSyncTime: document.getElementById('btn-sync-time'),
  btnDisconnect: document.getElementById('btn-disconnect'),

  co2Card: document.getElementById('co2-card'),
  co2Value: document.getElementById('co2-value'),
  co2Badge: document.getElementById('co2-badge'),
  lastUpdated: document.getElementById('last-updated'),

  tempValue: document.getElementById('temp-value'),
  tempUnit: document.getElementById('temp-unit'),
  btnTempUnit: document.getElementById('btn-temp-unit'),

  humidityValue: document.getElementById('humidity-value'),
  humidityBadge: document.getElementById('humidity-badge'),

  batteryBars: document.getElementById('battery-bars'),
  batteryValue: document.getElementById('battery-value'),
  batteryFootnote: document.getElementById('battery-footnote'),
  chargingBadge: document.getElementById('charging-badge'),

  screenOffBadge: document.getElementById('screen-off-badge'),
  btnScreenRefresh: document.getElementById('btn-screen-refresh'),
  btnScreenOn: document.getElementById('btn-screen-on'),
  btnScreenOff: document.getElementById('btn-screen-off'),

  buzzerBadge: document.getElementById('buzzer-badge'),
  btnBuzzerOn: document.getElementById('btn-buzzer-on'),
  btnBuzzerOff: document.getElementById('btn-buzzer-off'),
  btnBuzzerRefresh: document.getElementById('btn-buzzer-refresh'),

  inputAlertLow: document.getElementById('input-alert-low'),
  inputAlertHigh: document.getElementById('input-alert-high'),
  btnSaveThresholds: document.getElementById('btn-save-thresholds'),
  btnResetThresholds: document.getElementById('btn-reset-thresholds'),
  btnThresholdsRefresh: document.getElementById('btn-thresholds-refresh'),

  co2Chart: document.getElementById('co2-chart'),
  chartStats: document.getElementById('chart-stats'),
  btnExportCsv: document.getElementById('btn-export-csv'),

  btnPollNow: document.getElementById('btn-poll-now'),
  btnClearLog: document.getElementById('btn-clear-log'),
  logOutput: document.getElementById('log-output'),
};

// ============================================================================
// Logging & UI Helpers
// ============================================================================
function appendLog(message, type = 'info') {
  const time = new Date().toLocaleTimeString([], { hour12: false });
  const entry = document.createElement('div');
  entry.className = `log-entry ${type}`;
  entry.textContent = `[${time}] ${message}`;
  dom.logOutput.appendChild(entry);

  while (dom.logOutput.children.length > 150) {
    dom.logOutput.removeChild(dom.logOutput.firstChild);
  }
  dom.logOutput.scrollTop = dom.logOutput.scrollHeight;
}

function setConnectionState(status, deviceName = '') {
  dom.connectionPill.dataset.state = status;

  if (status === 'connected') {
    state.isConnected = true;
    dom.connectionStatusText.textContent = 'Підключено';
    dom.deviceNameValue.textContent = deviceName || 'Honeywell HTRAM';
    dom.deviceNameLabel.classList.remove('hidden');
  } else if (status === 'connecting') {
    state.isConnected = false;
    dom.connectionStatusText.textContent = 'Підключення…';
  } else {
    state.isConnected = false;
    dom.connectionStatusText.textContent = 'Відключено';
    dom.deviceNameLabel.classList.add('hidden');
    dom.deviceNameValue.textContent = '—';
  }

  const controlsEnabled = status === 'connected';
  dom.btnConnect.disabled = status === 'connected' || status === 'connecting';
  dom.btnSyncTime.disabled = !controlsEnabled;
  dom.btnDisconnect.disabled = !controlsEnabled;
  dom.btnBuzzerOn.disabled = !controlsEnabled;
  dom.btnBuzzerOff.disabled = !controlsEnabled;
  dom.btnBuzzerRefresh.disabled = !controlsEnabled;
  dom.inputAlertLow.disabled = !controlsEnabled;
  dom.inputAlertHigh.disabled = !controlsEnabled;
  dom.btnSaveThresholds.disabled = !controlsEnabled;
  dom.btnResetThresholds.disabled = !controlsEnabled;
  dom.btnThresholdsRefresh.disabled = !controlsEnabled;
  dom.btnScreenOn.disabled = !controlsEnabled;
  dom.btnScreenOff.disabled = !controlsEnabled;
  dom.btnScreenRefresh.disabled = !controlsEnabled;
  dom.btnPollNow.disabled = !controlsEnabled;
}

function resetDashboardValues() {
  dom.co2Card.dataset.level = 'idle';
  dom.co2Value.textContent = '—';
  dom.co2Badge.textContent = 'Очікування';
  dom.co2Badge.className = 'status-badge badge-neutral';
  dom.lastUpdated.textContent = 'Останнє оновлення: —';

  state.lastTempC = null;
  dom.tempValue.textContent = '—';
  dom.humidityValue.textContent = '—';
  dom.humidityBadge.textContent = '—';
  dom.humidityBadge.className = 'status-badge badge-neutral';

  dom.batteryValue.textContent = '— / 4';
  dom.batteryFootnote.textContent = 'Підключіть пристрій для зчитування';
  dom.chargingBadge.classList.add('hidden');
  dom.batteryBars.classList.remove('low');
  Array.from(dom.batteryBars.children).forEach((bar) => bar.classList.remove('filled'));

  dom.buzzerBadge.textContent = 'Невідомо';
  dom.buzzerBadge.className = 'status-badge badge-neutral';

  state.deviceSn = '';
  state.deviceFw = '';
  dom.deviceInfoMeta.textContent = '';

  dom.screenOffBadge.textContent = 'Невідомо';
  dom.screenOffBadge.className = 'status-badge badge-neutral';
}

function renderTemperature() {
  if (state.lastTempC === null) {
    dom.tempValue.textContent = '—';
    return;
  }
  if (state.tempUnit === 'F') {
    const tempF = Math.round((state.lastTempC * 9) / 5 + 32);
    dom.tempValue.textContent = String(tempF);
    dom.tempUnit.textContent = '°F';
    dom.btnTempUnit.textContent = '°F';
  } else {
    dom.tempValue.textContent = String(state.lastTempC);
    dom.tempUnit.textContent = '°C';
    dom.btnTempUnit.textContent = '°C';
  }
}

function updateCo2Ui(co2) {
  dom.co2Value.textContent = String(co2);
  if (co2 < 800) {
    dom.co2Card.dataset.level = 'good';
    dom.co2Badge.textContent = 'Добре';
    dom.co2Badge.className = 'status-badge badge-good';
  } else if (co2 <= 1200) {
    dom.co2Card.dataset.level = 'moderate';
    dom.co2Badge.textContent = 'Помірно';
    dom.co2Badge.className = 'status-badge badge-moderate';
  } else {
    dom.co2Card.dataset.level = 'high';
    dom.co2Badge.textContent = 'Високий';
    dom.co2Badge.className = 'status-badge badge-high';
  }
  dom.lastUpdated.textContent = `Останнє оновлення: ${new Date().toLocaleTimeString()}`;
}

function updateHumidityUi(humidity) {
  dom.humidityValue.textContent = String(humidity);
  if (humidity >= 30 && humidity <= 60) {
    dom.humidityBadge.textContent = 'Оптимально';
    dom.humidityBadge.className = 'status-badge badge-good';
  } else {
    dom.humidityBadge.textContent = humidity < 30 ? 'Сухо' : 'Волого';
    dom.humidityBadge.className = 'status-badge badge-moderate';
  }
}

function updateBatteryUi(level, charging) {
  const clamped = Math.max(0, Math.min(4, level));
  dom.batteryValue.textContent = `${clamped} / 4`;
  dom.batteryBars.classList.toggle('low', clamped <= 1 && !charging);

  Array.from(dom.batteryBars.children).forEach((bar, idx) => {
    bar.classList.toggle('filled', idx < clamped);
  });

  if (charging) {
    dom.chargingBadge.classList.remove('hidden');
    dom.batteryFootnote.textContent = 'Підключено зовнішнє живлення';
  } else {
    dom.chargingBadge.classList.add('hidden');
    dom.batteryFootnote.textContent = clamped <= 1 ? 'Низький заряд — зарядіть прилад' : 'Живлення від батареї';
  }
}

function updateBuzzerUi(isMuted) {
  if (isMuted) {
    dom.buzzerBadge.textContent = 'Вимкнено (Тиша)';
    dom.buzzerBadge.className = 'status-badge badge-high';
  } else {
    dom.buzzerBadge.textContent = 'Увімкнено (Активний)';
    dom.buzzerBadge.className = 'status-badge badge-good';
  }
}

function updateDeviceMetaUi() {
  const parts = [];
  if (state.deviceSn) parts.push(`SN: ${state.deviceSn}`);
  if (state.deviceFw) parts.push(`FW: ${state.deviceFw}`);
  dom.deviceInfoMeta.textContent = parts.length ? `· ${parts.join(' · ')}` : '';
}

function updateScreenOffUi(delaySeconds) {
  if (delaySeconds > 0) {
    dom.screenOffBadge.textContent = 'Вимкнено (OFF)';
    dom.screenOffBadge.className = 'status-badge badge-high';
  } else {
    dom.screenOffBadge.textContent = 'Увімкнено (ON)';
    dom.screenOffBadge.className = 'status-badge badge-good';
  }
}

function parseAsciiSlice(data, start, len) {
  if (data.length < start + len) return '';
  return Array.from(data.slice(start, start + len))
    .filter((b) => b >= 0x20 && b <= 0x7e)
    .map((b) => String.fromCharCode(b))
    .join('')
    .trim();
}

function renderCo2Chart() {
  const canvas = dom.co2Chart;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const pts = state.history;
  if (pts.length === 0) {
    dom.chartStats.textContent = 'Очікування даних…';
    return;
  }

  const values = pts.map((p) => p.co2);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const avgVal = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  dom.chartStats.textContent = `${pts.length} вимір. · Мін ${minVal} · Серед. ${avgVal} · Макс ${maxVal} ppm`;
  dom.btnExportCsv.disabled = false;

  const pad = { top: 14, right: 16, bottom: 20, left: 46 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const yMin = Math.max(300, Math.floor((Math.min(minVal, 400) - 50) / 100) * 100);
  const yMax = Math.max(1300, Math.ceil((maxVal + 100) / 100) * 100);
  const yFor = (v) => pad.top + plotH - ((v - yMin) / (yMax - yMin || 1)) * plotH;

  [
    { val: 800, color: 'rgba(234, 179, 8, 0.35)' },
    { val: 1200, color: 'rgba(239, 68, 68, 0.35)' },
  ].forEach(({ val, color }) => {
    if (val >= yMin && val <= yMax) {
      const y = yFor(val);
      ctx.strokeStyle = color;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  });

  ctx.fillStyle = '#64748b';
  ctx.font = '11px ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(String(yMax), pad.left - 6, pad.top + 8);
  ctx.fillText(String(yMin), pad.left - 6, h - pad.bottom);

  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = pts.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (pts.length - 1)) * plotW;
    const y = yFor(p.co2);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  const last = pts[pts.length - 1];
  const lx = pts.length === 1 ? pad.left + plotW / 2 : pad.left + plotW;
  const ly = yFor(last.co2);
  ctx.fillStyle = last.co2 < 800 ? '#22c55e' : last.co2 <= 1200 ? '#eab308' : '#ef4444';
  ctx.beginPath();
  ctx.arc(lx, ly, 4, 0, Math.PI * 2);
  ctx.fill();
}

function exportCsv() {
  if (state.history.length === 0) return;
  const header = 'timestamp,co2_ppm,temp_c,humidity_pct,battery_level,charging\n';
  const rows = state.history
    .map((r) => `${r.ts},${r.co2},${r.temp},${r.humidity},${r.battery},${r.charging}`)
    .join('\n');
  const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `htram-co2-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// BLE Communication (Capacitor Native BLE + Web Bluetooth Fallback)
// ============================================================================
function sendCommand(label, cmd) {
  const packet = buildPacket(cmd.cmdId, cmd.body);

  state.writeQueue = state.writeQueue
    .then(async () => {
      if (!state.isConnected && dom.connectionPill.dataset.state !== 'connecting') {
        return;
      }
      appendLog(`TX (${label}): ${toHex(packet)}`, 'tx');

      if (isNativeAndroid) {
        if (!state.deviceId) return;
        const dv = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
        await BleClient.writeWithoutResponse(
          state.deviceId,
          BLE_CONFIG.SERVICE_UUID,
          BLE_CONFIG.WRITE_CHAR_UUID,
          dv
        );
      } else {
        if (!state.writeChar || !state.device?.gatt?.connected) return;
        if (typeof state.writeChar.writeValueWithoutResponse === 'function') {
          await state.writeChar.writeValueWithoutResponse(packet);
        } else {
          await state.writeChar.writeValue(packet);
        }
      }
    })
    .catch((err) => {
      appendLog(`Write failed (${label}): ${err.message}`, 'err');
    });

  return state.writeQueue;
}

function handleNotificationDataView(value) {
  if (!value) return;
  const data = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  appendLog(`RX: ${toHex(data)}`, 'rx');

  if (data.length >= 13 && data[4] === 0x41 && data[5] === 0x44) {
    const co2 = (data[7] << 8) | data[8];
    const temp = data[9] <= 128 ? data[9] : data[9] - 256;
    const humidity = data[10];
    const battery = data[11];
    const charging = data[12] === 1;

    updateCo2Ui(co2);
    state.lastTempC = temp;
    renderTemperature();
    updateHumidityUi(humidity);
    updateBatteryUi(battery, charging);

    state.history.push({
      ts: new Date().toISOString(),
      co2,
      temp,
      humidity,
      battery,
      charging,
    });
    if (state.history.length > 360) state.history.shift();
    renderCo2Chart();
    return;
  }

  if (data.length >= 10 && data[4] === 0x27 && data[5] === 0x23) {
    const isMuted = data[9] === 0x00;
    updateBuzzerUi(isMuted);
    appendLog(`Buzzer state reported: ${isMuted ? 'Muted (OFF)' : 'Active (ON)'}`, 'info');
    return;
  }

  if (data.length >= 13 && data[4] === 0x41 && data[5] === 0x43) {
    const low = (data[7] << 8) | data[8];
    const high = (data[9] << 8) | data[10];
    const delay = (data[11] << 8) | data[12];
    dom.inputAlertLow.value = String(low);
    dom.inputAlertHigh.value = String(high);
    state.screenDelaySeconds = delay;
    updateScreenOffUi(delay);
    appendLog(`Alert thresholds reported: Medium=${low} ppm, High=${high} ppm (delay=${delay}s)`, 'info');
    return;
  }

  if (data.length >= 19 && data[4] === 0x21 && data[5] === 0x20) {
    state.deviceSn = parseAsciiSlice(data, 7, 12);
    updateDeviceMetaUi();
    appendLog(`Device SN: ${state.deviceSn}`, 'info');
    return;
  }

  if (data.length >= 13 && data[4] === 0x21 && data[5] === 0x23) {
    state.deviceFw = parseAsciiSlice(data, 7, 6);
    updateDeviceMetaUi();
    appendLog(`Firmware: ${state.deviceFw}`, 'info');
    return;
  }

  if (data.length >= 7 && ((data[4] === 0x27 && data[5] === 0x43) || (data[4] === 0x43 && data[5] === 0x43))) {
    appendLog('Setting command acknowledged by device.', 'info');
  }
}

function handleWebNotification(event) {
  handleNotificationDataView(event.target.value);
}

function stopPolling() {
  if (state.pollTimer !== null) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function onDisconnected() {
  stopPolling();
  if (state.notifyChar) {
    state.notifyChar.removeEventListener('characteristicvaluechanged', handleWebNotification);
  }
  state.deviceId = null;
  state.server = null;
  state.writeChar = null;
  state.notifyChar = null;

  setConnectionState('disconnected');
  resetDashboardValues();
  appendLog('Пристрій відключено.', 'warn');
}

async function connectDevice() {
  if (!isNativeAndroid && !navigator.bluetooth) {
    appendLog('Web Bluetooth API недоступний у цьому браузері.', 'err');
    return;
  }

  try {
    setConnectionState('connecting');
    appendLog(`Пошук пристроїв "${BLE_CONFIG.DEVICE_NAME_PREFIX}"…`);

    let deviceName = 'Honeywell HTRAM';

    if (isNativeAndroid) {
      await BleClient.initialize({ androidNeverForLocation: true });
      const device = await BleClient.requestDevice({
        namePrefix: BLE_CONFIG.DEVICE_NAME_PREFIX,
        optionalServices: [BLE_CONFIG.SERVICE_UUID],
      });
      state.deviceId = device.deviceId;
      deviceName = device.name || deviceName;

      appendLog(`Підключення до ${deviceName}…`);
      await BleClient.connect(device.deviceId, () => onDisconnected());

      await BleClient.startNotifications(
        device.deviceId,
        BLE_CONFIG.SERVICE_UUID,
        BLE_CONFIG.NOTIFY_CHAR_UUID,
        (value) => handleNotificationDataView(value)
      );
      appendLog('Підписка на BLE-сповіщення активна.');
    } else {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: BLE_CONFIG.DEVICE_NAME_PREFIX }],
        optionalServices: [BLE_CONFIG.SERVICE_UUID],
      });
      state.device = device;
      deviceName = device.name || deviceName;
      device.addEventListener('gattserverdisconnected', onDisconnected);

      appendLog(`Підключення до ${deviceName}…`);
      state.server = await device.gatt.connect();

      const service = await state.server.getPrimaryService(BLE_CONFIG.SERVICE_UUID);
      state.writeChar = await service.getCharacteristic(BLE_CONFIG.WRITE_CHAR_UUID);
      state.notifyChar = await service.getCharacteristic(BLE_CONFIG.NOTIFY_CHAR_UUID);

      state.notifyChar.addEventListener('characteristicvaluechanged', handleWebNotification);
      await state.notifyChar.startNotifications();
      appendLog('Підписка на BLE-сповіщення активна.');
    }

    await sendCommand('Handshake', BLE_CONFIG.COMMANDS.HANDSHAKE);
    await sleep(BLE_CONFIG.HANDSHAKE_DELAY_MS);

    if (!isNativeAndroid && !state.device?.gatt?.connected) {
      return;
    }

    setConnectionState('connected', deviceName);
    appendLog('З’єднання встановлено. Запуск опитування кожні 5 с.');

    await sendCommand('Buzzer Status', BLE_CONFIG.COMMANDS.BUZZER_GET);
    await sendCommand('Alert Thresholds', BLE_CONFIG.COMMANDS.ALERT_THRESHOLDS_GET);
    await sendCommand('Device SN', BLE_CONFIG.COMMANDS.DEVICE_SN_GET);
    await sendCommand('Firmware Version', BLE_CONFIG.COMMANDS.DEVICE_FW_GET);
    await sendCommand('Realtime Poll', BLE_CONFIG.COMMANDS.REALTIME_POLL);

    stopPolling();
    state.pollTimer = setInterval(() => {
      sendCommand('Realtime Poll', BLE_CONFIG.COMMANDS.REALTIME_POLL);
    }, BLE_CONFIG.POLL_INTERVAL_MS);
  } catch (err) {
    if (err.name === 'NotFoundError' || String(err.message).includes('cancelled')) {
      appendLog('Вибір пристрою скасовано.', 'warn');
    } else {
      appendLog(`Помилка підключення: ${err.message || err}`, 'err');
    }
    if (isNativeAndroid && state.deviceId) {
      try {
        await BleClient.disconnect(state.deviceId);
      } catch (_) {}
      onDisconnected();
    } else if (!isNativeAndroid && state.device?.gatt?.connected) {
      state.device.gatt.disconnect();
    } else {
      setConnectionState('disconnected');
    }
  }
}

async function disconnectDevice() {
  stopPolling();
  if (isNativeAndroid && state.deviceId) {
    appendLog('Відключення…');
    try {
      await BleClient.disconnect(state.deviceId);
    } catch (_) {}
    onDisconnected();
  } else if (state.device?.gatt?.connected) {
    appendLog('Відключення…');
    state.device.gatt.disconnect();
  } else {
    onDisconnected();
  }
}

async function syncDeviceTime() {
  const now = new Date();
  const cmd = {
    cmdId: BLE_CONFIG.COMMANDS.SYNC_TIME.cmdId,
    body: [
      0x01,
      now.getUTCFullYear() % 100,
      now.getUTCMonth() + 1,
      now.getUTCDate(),
      now.getUTCHours(),
      now.getUTCMinutes(),
      now.getUTCSeconds(),
    ],
  };
  const utcStr = now.toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
  await sendCommand(`Sync Time (${utcStr})`, cmd);
}

async function setBuzzer(turnOn) {
  const cmd = turnOn ? BLE_CONFIG.COMMANDS.BUZZER_ON : BLE_CONFIG.COMMANDS.BUZZER_OFF;
  await sendCommand(turnOn ? 'Buzzer ON' : 'Buzzer OFF', cmd);
  updateBuzzerUi(!turnOn);
  await sleep(250);
  await sendCommand('Buzzer Status', BLE_CONFIG.COMMANDS.BUZZER_GET);
}

async function saveAlertThresholds() {
  const low = Math.max(400, Math.min(5000, parseInt(dom.inputAlertLow.value, 10) || 800));
  const high = Math.max(low + 50, Math.min(5000, parseInt(dom.inputAlertHigh.value, 10) || 1200));
  const delay = state.screenDelaySeconds || 0;

  dom.inputAlertLow.value = String(low);
  dom.inputAlertHigh.value = String(high);

  const cmd = {
    cmdId: BLE_CONFIG.COMMANDS.ALERT_THRESHOLDS_SET.cmdId,
    body: [
      ...BLE_CONFIG.COMMANDS.ALERT_THRESHOLDS_SET.bodyPrefix,
      (low >> 8) & 0xff,
      low & 0xff,
      (high >> 8) & 0xff,
      high & 0xff,
      (delay >> 8) & 0xff,
      delay & 0xff,
    ],
  };

  await sendCommand(`Save Thresholds (${low}/${high} ppm)`, cmd);
  await sleep(250);
  await sendCommand('Alert Thresholds', BLE_CONFIG.COMMANDS.ALERT_THRESHOLDS_GET);
}

async function resetAlertThresholds() {
  dom.inputAlertLow.value = '800';
  dom.inputAlertHigh.value = '1200';
  appendLog('Скидання порогів CO₂ до заводських (800 / 1200 ppm)…', 'info');
  await saveAlertThresholds();
}

async function setScreenPower(turnOn) {
  const seconds = turnOn ? 0 : 1;
  const cmd = {
    cmdId: BLE_CONFIG.COMMANDS.SCREEN_OFF_SET.cmdId,
    body: [...BLE_CONFIG.COMMANDS.SCREEN_OFF_SET.bodyPrefix, 0x00, seconds],
  };
  await sendCommand(turnOn ? 'Screen ON' : 'Screen OFF', cmd);
  state.screenDelaySeconds = seconds;
  updateScreenOffUi(seconds);
  await sleep(250);
  await sendCommand('Alert Thresholds', BLE_CONFIG.COMMANDS.ALERT_THRESHOLDS_GET);
}

// ============================================================================
// Initialization & Event Listeners
// ============================================================================
function init() {
  if (!isNativeAndroid && !navigator.bluetooth) {
    dom.browserWarning.classList.remove('hidden');
    dom.btnConnect.disabled = true;
    appendLog('Web Bluetooth не підтримується в цьому браузері.', 'warn');
  } else {
    appendLog(
      isNativeAndroid
        ? 'Android BLE готовий. Натисніть «Підключити пристрій».'
        : 'Web Bluetooth готовий. Натисніть «Підключити пристрій», щоб почати.'
    );
  }

  dom.btnConnect.addEventListener('click', connectDevice);
  dom.btnSyncTime.addEventListener('click', syncDeviceTime);
  dom.btnDisconnect.addEventListener('click', disconnectDevice);

  dom.btnBuzzerOn.addEventListener('click', () => setBuzzer(true));
  dom.btnBuzzerOff.addEventListener('click', () => setBuzzer(false));
  dom.btnBuzzerRefresh.addEventListener('click', () =>
    sendCommand('Buzzer Status', BLE_CONFIG.COMMANDS.BUZZER_GET)
  );

  dom.btnSaveThresholds.addEventListener('click', saveAlertThresholds);
  dom.btnResetThresholds.addEventListener('click', resetAlertThresholds);
  dom.btnThresholdsRefresh.addEventListener('click', () =>
    sendCommand('Alert Thresholds', BLE_CONFIG.COMMANDS.ALERT_THRESHOLDS_GET)
  );

  dom.btnScreenOn.addEventListener('click', () => setScreenPower(true));
  dom.btnScreenOff.addEventListener('click', () => setScreenPower(false));
  dom.btnScreenRefresh.addEventListener('click', () =>
    sendCommand('Alert Thresholds', BLE_CONFIG.COMMANDS.ALERT_THRESHOLDS_GET)
  );

  dom.btnExportCsv.addEventListener('click', exportCsv);

  dom.btnPollNow.addEventListener('click', () =>
    sendCommand('Realtime Poll', BLE_CONFIG.COMMANDS.REALTIME_POLL)
  );

  dom.btnTempUnit.addEventListener('click', () => {
    state.tempUnit = state.tempUnit === 'C' ? 'F' : 'C';
    renderTemperature();
  });

  dom.btnClearLog.addEventListener('click', () => {
    dom.logOutput.innerHTML = '';
  });
}

document.addEventListener('DOMContentLoaded', init);
