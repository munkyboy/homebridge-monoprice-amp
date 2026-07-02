const http = require('http');
const querystring = require('querystring');

module.exports = (api) => {
  api.registerAccessory('MonopriceAmp', MonopriceAmp);
};

// Documented max value that the amp accepts
const MAX_VOLUME = 38

class MonopriceAmp {
  constructor(log, config, api) {
    this.log = log;
    this.config = config;
    this.api = api;

    this.Service = this.api.hap.Service;
    this.Characteristic = this.api.hap.Characteristic;

    this.name = config.name;

    this.httpAgent = new http.Agent({ keepAlive: true, maxSockets: 8 });

    this.informationService = new this.api.hap.Service.AccessoryInformation()

    this.service = new this.Service.Lightbulb(this.name);

    this.service.getCharacteristic(this.Characteristic.On)
      .onGet(this.handlePowerGet.bind(this))
      .onSet(this.handlePowerSet.bind(this));

    this.service.getCharacteristic(this.Characteristic.Brightness)
      .onGet(this.handleVolumeGet.bind(this))
      .onSet(this.handleVolumeSet.bind(this));
  }

  getServices() {
    return [
      this.informationService,
      this.service,
    ];
  }

  handlePowerGet() {
    return Promise.all(this.config.zones.map((z) => 
      this.request('GET', `/zones/${z.zone}/power`)
    )).then((powers) => {
      let powersAsInt = powers.map((p) => p.trim() == 'true' ? 1 : 0);
      return Math.min(...powersAsInt) == 1;
    })
  }

  handlePowerSet(value) {
    return Promise.all(this.config.zones.map((z) => 
      this.request('PUT', `/zones/${z.zone}/power`, {'power': value})
    )).then(() => undefined)
  }

  handleVolumeGet() {
    return Promise.all(this.config.zones.map((z) =>
      this.request('GET', `/zones/${z.zone}/volume`).then((v) => this.volumeToPercentage(parseInt(v), z.offset || 100))
    )).then((percentages) => {
      return Math.max(...percentages);
    })
  }

  handleVolumeSet(value) {
    return Promise.all(this.config.zones.map((z) =>
      this.request('PUT', `/zones/${z.zone}/volume`, {'volume': this.percentageToVolume(value, z.offset || 100)})
    )).then(() => undefined)
  }

  request(method, path, params) {
    return new Promise((resolve, reject) => {
      let url = new URL(path, this.config.url);
      this.log.debug('Making request to: '+url.href);
      let options = {method: method, agent: this.httpAgent};
      var reqBody;
      if (params) {
        reqBody = querystring.stringify(params);
        options['headers'] = {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(reqBody)
        };
      }
      let req = http.request(url, options, (res) => {
        let respBody = '';
        res.on('data', (chunk) => { respBody += chunk });
        res.on('end', () => {
          if (res.statusCode != 200) {
            this.log.warn(`${url.href} returned response code: ${res.statusCode}`);
            reject(new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE));
          } else {
            this.log.debug('response body: '+respBody);
            resolve(respBody);
          }
        });
      });
      req.on('error', (e) => {
        this.log.warn("request error "+e);
        reject(new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE));
      });
      if (reqBody) {
        req.write(reqBody);
      }
      req.end();
    })
  }

  volumeToPercentage(volume, offset) {
    let maxVolume = MAX_VOLUME * (offset / 100);
    return Math.round(volume / maxVolume * 100);
  }

  percentageToVolume(percent, offset) {
    let maxVolume = MAX_VOLUME * (offset / 100);
    return Math.round(percent / 100 * maxVolume);
  }
}