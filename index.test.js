const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const http = require('http');

let MonopriceAmp;
const captureApi = { registerAccessory: (name, cls) => { MonopriceAmp = cls; } };
require('./index.js')(captureApi);

function createCharacteristic() {
  const handlers = {};
  return {
    onGet(fn) { handlers.get = fn; return this; },
    onSet(fn) { handlers.set = fn; return this; },
    handlers,
  };
}

function createMockApi() {
  const onChar = createCharacteristic();
  const brightnessChar = createCharacteristic();
  return {
    hap: {
      Service: {
        AccessoryInformation: class {},
        Lightbulb: class {
          getCharacteristic(c) {
            if (c === 'On') return onChar;
            if (c === 'Brightness') return brightnessChar;
          }
        },
      },
      Characteristic: { On: 'On', Brightness: 'Brightness' },
      HapStatusError: class extends Error {},
      HAPStatus: { SERVICE_COMMUNICATION_FAILURE: -70402 },
    },
    registerAccessory: () => {},
    _chars: { on: onChar, brightness: brightnessChar },
  };
}

function createInstance(config, api) {
  api = api || createMockApi();
  const log = { debug: () => {}, warn: () => {} };
  const fullConfig = { name: 'Test Amp', url: 'http://localhost:8080', ...config };
  return { amp: new MonopriceAmp(log, fullConfig, api), api };
}

describe('MonopriceAmp', () => {
  let server;
  let routes;

  beforeEach(() => {
    routes = {};
  });

  function startServer() {
    return new Promise((resolve) => {
      server = http.createServer((req, res) => {
        const key = `${req.method} ${req.url}`;
        if (routes[key] !== undefined) {
          res.writeHead(200);
          res.end(String(routes[key]));
        } else {
          res.writeHead(404);
          res.end('not found');
        }
      });
      server.listen(0, () => resolve(server.address().port));
    });
  }

  function stopServer() {
    return new Promise((resolve) => {
      if (server) server.close(resolve);
      else resolve();
    });
  }

  describe('volumeToPercentage', () => {
    it('converts volume to percentage with 100% offset', () => {
      const { amp } = createInstance({ zones: [{ zone: 1 }] });
      assert.strictEqual(amp.volumeToPercentage(19, 100), 50);
      assert.strictEqual(amp.volumeToPercentage(38, 100), 100);
      assert.strictEqual(amp.volumeToPercentage(0, 100), 0);
    });

    it('converts volume to percentage with 50% offset', () => {
      const { amp } = createInstance({ zones: [{ zone: 1 }] });
      assert.strictEqual(amp.volumeToPercentage(19, 50), 100);
      assert.strictEqual(amp.volumeToPercentage(10, 50), 53);
      assert.strictEqual(amp.volumeToPercentage(0, 50), 0);
    });
  });

  describe('percentageToVolume', () => {
    it('converts percentage to volume with 100% offset', () => {
      const { amp } = createInstance({ zones: [{ zone: 1 }] });
      assert.strictEqual(amp.percentageToVolume(50, 100), 19);
      assert.strictEqual(amp.percentageToVolume(100, 100), 38);
      assert.strictEqual(amp.percentageToVolume(0, 100), 0);
    });

    it('converts percentage to volume with 50% offset', () => {
      const { amp } = createInstance({ zones: [{ zone: 1 }] });
      assert.strictEqual(amp.percentageToVolume(50, 50), 10);
      assert.strictEqual(amp.percentageToVolume(100, 50), 19);
      assert.strictEqual(amp.percentageToVolume(0, 50), 0);
    });

    it('rounds to nearest integer', () => {
      const { amp } = createInstance({ zones: [{ zone: 1 }] });
      assert.strictEqual(amp.percentageToVolume(33, 100), 13);
      assert.strictEqual(amp.percentageToVolume(66, 100), 25);
    });
  });

  describe('handlePowerGet', () => {
    it('returns true when all zones are powered on', async () => {
      const port = await startServer();
      routes['GET /zones/1/power'] = 'true';
      routes['GET /zones/2/power'] = 'true';
      const { amp, api } = createInstance({ zones: [{ zone: 1 }, { zone: 2 }], url: `http://localhost:${port}` });
      const result = await api._chars.on.handlers.get();
      assert.strictEqual(result, true);
      await stopServer();
    });

    it('returns false when any zone is powered off', async () => {
      const port = await startServer();
      routes['GET /zones/1/power'] = 'true';
      routes['GET /zones/2/power'] = 'false';
      const { amp, api } = createInstance({ zones: [{ zone: 1 }, { zone: 2 }], url: `http://localhost:${port}` });
      const result = await api._chars.on.handlers.get();
      assert.strictEqual(result, false);
      await stopServer();
    });
  });

  describe('handleVolumeGet', () => {
    it('returns max percentage across zones', async () => {
      const port = await startServer();
      routes['GET /zones/1/volume'] = '19';
      routes['GET /zones/2/volume'] = '5';
      const { amp, api } = createInstance({ zones: [{ zone: 1 }, { zone: 2 }], url: `http://localhost:${port}` });
      const result = await api._chars.brightness.handlers.get();
      assert.strictEqual(result, 50);
      await stopServer();
    });

    it('applies per-zone offset', async () => {
      const port = await startServer();
      routes['GET /zones/1/volume'] = '19';
      const { amp, api } = createInstance({ zones: [{ zone: 1, offset: 50 }], url: `http://localhost:${port}` });
      const result = await api._chars.brightness.handlers.get();
      assert.strictEqual(result, 100);
      await stopServer();
    });
  });

  describe('handleVolumeSet', () => {
    it('sets volume for all zones', async () => {
      const port = await startServer();
      let receivedBody = '';
      server.removeAllListeners('request');
      server.on('request', (req, res) => {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
          receivedBody = body;
          res.writeHead(200);
          res.end('ok');
        });
      });
      const { amp, api } = createInstance({ zones: [{ zone: 1 }], url: `http://localhost:${port}` });
      await api._chars.brightness.handlers.set(50);
      assert.strictEqual(receivedBody, 'volume=19');
      await stopServer();
    });

    it('applies offset when setting volume', async () => {
      const port = await startServer();
      let receivedBody = '';
      server.removeAllListeners('request');
      server.on('request', (req, res) => {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
          receivedBody = body;
          res.writeHead(200);
          res.end('ok');
        });
      });
      const { amp, api } = createInstance({ zones: [{ zone: 1, offset: 50 }], url: `http://localhost:${port}` });
      await api._chars.brightness.handlers.set(100);
      assert.strictEqual(receivedBody, 'volume=19');
      await stopServer();
    });
  });
});

