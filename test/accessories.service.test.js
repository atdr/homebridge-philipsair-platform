'use strict';

//Service wiring against real HAP objects, because the claims worth testing here
//are HAP's: which characteristics exist on the AirPurifier service and what
//values they will accept. A stub service would assert nothing about that.

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

// hap-nodejs is available through the homebridge devDependency
const hap = require('@homebridge/hap-nodejs');

const logger = require('../src/utils/logger');
const Accessory = require('../src/accessories/accessories.service');
const Handler = require('../src/accessories/accessories.handler');

const noop = () => {};
logger.configure({ info: noop, warn: noop, error: noop }, {});

const fakeApi = { hap, updatePlatformAccessories: () => {} };

const wire = (config) => {
  //homebridge's PlatformAccessory carries a context; the bare HAP one does not
  const accessory = Object.assign(
    new hap.Accessory('Test Purifier', hap.uuid.generate(`service-test-${config.model || 'default'}`)),
    { context: { config: { host: '192.168.1.142', port: 5683, debug: false, ...config } } }
  );

  const handler = new Handler(fakeApi, accessory);
  //the constructor ends by starting the poll; nothing here needs a child process
  handler.longPoll = noop;

  new Accessory(fakeApi, accessory, handler);

  return accessory.getService(hap.Service.AirPurifier);
};

//same as wire(), but returns the accessory and handler rather than just the
//purifier service, for optional-service tests that need to set handler.obj
//or pre-seed a cached accessory with a specific service before wiring runs
const wireAccessory = (config, key, accessory) => {
  accessory =
    accessory ||
    Object.assign(new hap.Accessory('Test Purifier', hap.uuid.generate(`service-test-${key}`)), {
      context: { config: { host: '192.168.1.142', port: 5683, debug: false, ...config } },
    });

  const handler = new Handler(fakeApi, accessory);
  handler.longPoll = noop;

  new Accessory(fakeApi, accessory, handler);

  return { accessory, handler };
};

describe('accessories.service', () => {
  it('exposes the lock and both purifier modes on a model that has them', () => {
    const purifier = wire({});

    assert.ok(purifier.testCharacteristic(hap.Characteristic.LockPhysicalControls));
    assert.deepEqual(purifier.getCharacteristic(hap.Characteristic.TargetAirPurifierState).props.validValues, [
      hap.Characteristic.TargetAirPurifierState.MANUAL,
      hap.Characteristic.TargetAirPurifierState.AUTO,
    ]);
  });

  it('offers auto/manual but no lock on the AC0850, whose mode lives in its speed register', () => {
    const purifier = wire({ model: 'AC0850' });

    assert.ok(
      !purifier.testCharacteristic(hap.Characteristic.LockPhysicalControls),
      'a child lock was exposed for a model that has no child lock register'
    );
    assert.deepEqual(purifier.getCharacteristic(hap.Characteristic.TargetAirPurifierState).props.validValues, [
      hap.Characteristic.TargetAirPurifierState.MANUAL,
      hap.Characteristic.TargetAirPurifierState.AUTO,
    ]);
  });

  //the AC0650 has no automatic mode
  it('pins the auto/manual switch to MANUAL on a model with no Auto', () => {
    const purifier = wire({ model: 'AC0650' });

    assert.deepEqual(
      purifier.getCharacteristic(hap.Characteristic.TargetAirPurifierState).props.validValues,
      [hap.Characteristic.TargetAirPurifierState.MANUAL],
      'the auto/manual switch was left switchable on a model with no mode'
    );
    assert.equal(
      purifier.getCharacteristic(hap.Characteristic.TargetAirPurifierState).value,
      hap.Characteristic.TargetAirPurifierState.MANUAL,
      'the characteristic was left holding a value outside its own validValues'
    );
  });

  it('takes the tiles the AC0650 does not have off a cached accessory, keeping the purifier', () => {
    const accessory = Object.assign(new hap.Accessory('Cached AC0650', hap.uuid.generate('service-test-ac0650')), {
      context: { config: { host: '192.168.1.142', port: 5683, model: 'AC0650', airQuality: false } },
    });

    const purifier = accessory.addService(hap.Service.AirPurifier, 'Cached AC0650', 'purifier');
    purifier.addCharacteristic(hap.Characteristic.LockPhysicalControls);
    purifier
      .getCharacteristic(hap.Characteristic.TargetAirPurifierState)
      .updateValue(hap.Characteristic.TargetAirPurifierState.AUTO);
    accessory.addService(hap.Service.AirQualitySensor, 'Air Quality', 'Air Quality');
    accessory.addService(hap.Service.Lightbulb, 'Light', 'Light');

    wireAccessory(undefined, 'ac0650', accessory);

    assert.equal(accessory.getService(hap.Service.AirPurifier), purifier);
    assert.equal(accessory.getService(hap.Service.AirQualitySensor), undefined);
    assert.equal(accessory.getService(hap.Service.Lightbulb), undefined);
    assert.equal(purifier.testCharacteristic(hap.Characteristic.LockPhysicalControls), false);
    assert.equal(
      purifier.getCharacteristic(hap.Characteristic.TargetAirPurifierState).value,
      hap.Characteristic.TargetAirPurifierState.MANUAL
    );
  });

  it('unpins the auto/manual switch on a cached AC0850 paired before it had one', () => {
    const accessory = Object.assign(new hap.Accessory('Cached AC0850', hap.uuid.generate('service-test-pinned')), {
      context: { config: { host: '192.168.1.142', port: 5683, model: 'AC0850' } },
    });

    //props are part of what Homebridge caches, so the old AUTO-only pin survives a restart
    const purifier = accessory.addService(hap.Service.AirPurifier, 'Cached AC0850', 'purifier');
    purifier
      .getCharacteristic(hap.Characteristic.TargetAirPurifierState)
      .setProps({ validValues: [hap.Characteristic.TargetAirPurifierState.AUTO] });

    const handler = new Handler(fakeApi, accessory);
    handler.longPoll = noop;
    new Accessory(fakeApi, accessory, handler);

    assert.deepEqual(purifier.getCharacteristic(hap.Characteristic.TargetAirPurifierState).props.validValues, [
      hap.Characteristic.TargetAirPurifierState.MANUAL,
      hap.Characteristic.TargetAirPurifierState.AUTO,
    ]);
  });

  it('takes the lock back off a cached accessory that still has one', () => {
    const accessory = Object.assign(new hap.Accessory('Cached Purifier', hap.uuid.generate('service-test-cached')), {
      context: { config: { host: '192.168.1.142', port: 5683, model: 'AC0850' } },
    });

    //as an accessory paired before the model was known to lack the register
    const purifier = accessory.addService(hap.Service.AirPurifier, 'Cached Purifier', 'purifier');
    purifier.addCharacteristic(hap.Characteristic.LockPhysicalControls);

    const handler = new Handler(fakeApi, accessory);
    handler.longPoll = noop;
    new Accessory(fakeApi, accessory, handler);

    assert.ok(!purifier.testCharacteristic(hap.Characteristic.LockPhysicalControls));
  });
});

//issue #178: an unreachable device reads as No Response, through HAP's own read
//path, rather than as its last reading however old that is
describe('accessories.service while the device is unreachable', () => {
  const { SERVICE_COMMUNICATION_FAILURE } = hap.HAPStatus;
  const everything = { temperature: true, humidity: true, light: true, preFilter: true };

  const escalate = (handler) => {
    handler.stalled = true;
    handler.reportPollFailure(null);
  };

  it('answers every read handler with a communication failure', async () => {
    const { accessory, handler } = wireAccessory(everything, 'unreachable-reads');
    handler.obj = { pwr: '1', om: '2', mode: 'P', cl: false, temp: 21, rh: 40, aqil: 50 };

    const readable = accessory.services
      .flatMap((service) => service.characteristics)
      .filter((characteristic) => characteristic.getHandler);
    assert.ok(readable.length >= 8, `only ${readable.length} characteristics have read handlers`);

    for (const characteristic of readable) {
      await characteristic.handleGetRequest();
    }

    handler.obj = {};
    escalate(handler);

    for (const characteristic of readable) {
      await assert.rejects(
        characteristic.handleGetRequest(),
        (status) => status === SERVICE_COMMUNICATION_FAILURE,
        `${characteristic.displayName} still answered from the last reading`
      );
    }
  });

  it('fails a read with no handler of its own until the device answers again', async () => {
    const { accessory, handler } = wireAccessory(everything, 'unreachable-pushed');
    const airQuality = accessory
      .getService(hap.Service.AirQualitySensor)
      .getCharacteristic(hap.Characteristic.AirQuality);

    escalate(handler);

    await assert.rejects(airQuality.handleGetRequest(), (status) => status === SERVICE_COMMUNICATION_FAILURE);

    await handler.processUpdate(JSON.stringify({ pwr: '1', om: '2', mode: 'P', cl: false, iaql: 1 }));

    assert.equal(await airQuality.handleGetRequest(), hap.Characteristic.AirQuality.EXCELLENT);
    assert.equal(
      await accessory
        .getService(hap.Service.AirPurifier)
        .getCharacteristic(hap.Characteristic.Active)
        .handleGetRequest(),
      1
    );
  });
});

//every optional service on
const allOptions = {
  preFilter: true,
  carbonFilter: true,
  hepaFilter: true,
  humidifier: true,
  temperature: true,
  humidity: true,
  light: true,
};

//every service the plugin creates: the handler field it is handed to, its
//type, its subtype, and the option that adds it
const SERVICES = [
  ['purifierService', 'AirPurifier', 'purifier', null],
  ['airQualityService', 'AirQualitySensor', 'Air Quality', null],
  ['preFilterService', 'FilterMaintenance', 'Pre Filter', 'preFilter'],
  ['carbonFilterService', 'FilterMaintenance', 'Active carbon filter', 'carbonFilter'],
  ['hepaFilterService', 'FilterMaintenance', 'HEPA filter', 'hepaFilter'],
  ['humidifierService', 'HumidifierDehumidifier', 'Humidifier', 'humidifier'],
  ['wickFilterService', 'FilterMaintenance', 'Wick filter', 'humidifier'],
  ['temperatureService', 'TemperatureSensor', 'Temperature Sensor', 'temperature'],
  ['humidityService', 'HumiditySensor', 'Humidity Sensor', 'humidity'],
  ['lightService', 'Lightbulb', 'Light', 'light'],
];

//a model with a humidifier on/off register, so the humidifier option applies
const MODEL = 'AC3829';

const newAccessory = (name, key, config) =>
  Object.assign(new hap.Accessory(name, hap.uuid.generate(`service-test-${key}`)), {
    context: { config: { host: '192.168.1.142', port: 5683, model: MODEL, ...config } },
  });

//the shape every release so far has cached: each service added with its
//display name and a subtype equal to the literal, the purifier under its own
//subtype and named after the accessory
const oldShape = (accessory, rename = (name) => name) => {
  for (const [, type, subtype] of SERVICES) {
    const name = subtype === 'purifier' ? accessory.displayName : subtype;
    accessory.addService(hap.Service[type], rename(name), subtype);
  }
  return accessory;
};

//what Homebridge does across a restart: the accessory is written to its
//cache and read back as new objects
const restore = (accessory) => {
  const restored = hap.Accessory.deserialize(JSON.parse(JSON.stringify(hap.Accessory.serialize(accessory))));
  return Object.assign(restored, { context: accessory.context });
};

const identities = (accessory) => accessory.services.map((service) => `${service.UUID}/${service.subtype}`).sort();

//issue #183: services are found by type and subtype, the identifier they were
//created with, never by display name, and handed to the handler once
describe('accessories.service lookup by subtype', () => {
  it('checks the setup this suite relies on', () => {
    assert.ok(new Handler(fakeApi, newAccessory('Probe', 'probe', {})).supports('func'), `${MODEL} has no func`);
  });

  it('hands the handler every service it wired, and null for each one switched off', () => {
    const { accessory, handler } = wireAccessory({ ...allOptions, model: MODEL }, 'handed');

    for (const [field, type, subtype] of SERVICES) {
      const service = accessory.getServiceById(hap.Service[type], subtype);
      assert.ok(service, `${subtype} was not added`);
      assert.equal(handler[field], service, `${field} is not the ${subtype} service`);
    }

    const { handler: bare } = wireAccessory({ model: MODEL }, 'handed-bare');

    for (const [field, , subtype, option] of SERVICES) {
      if (option) {
        assert.equal(bare[field], null, `${field} was handed over with ${option} off (${subtype})`);
      }
    }
  });

  it('does not look the services up again when the polling process restarts', async () => {
    const { accessory, handler } = wireAccessory({ ...allOptions, model: MODEL }, 'no-relookup');
    const handed = SERVICES.map(([field]) => handler[field]);

    accessory.getService = () => assert.fail('a service was looked up by name');
    accessory.getServiceById = () => assert.fail('a service was looked up again');
    //a command that cannot be started, so nothing is left running. kill() waits
    //for the spawn to fail: before then the child's handle has no pid, and
    //killing it would signal this whole process group
    handler.binary = '/nonexistent/aioairctrl';
    Handler.prototype.longPoll.call(handler);
    await new Promise((resolve) => handler.airControl.once('error', resolve));
    handler.kill(true);

    assert.deepEqual(
      SERVICES.map(([field]) => handler[field]),
      handed
    );
  });

  it('keeps every service of an accessory restored from cache, with nothing added or lost', () => {
    const cached = restore(oldShape(newAccessory('Cached Purifier', 'restored', allOptions)));
    const before = identities(cached);
    const instances = [...cached.services];

    const { handler } = wireAccessory({}, 'restored', cached);

    assert.deepEqual(identities(cached), before, 'a cached service was added, removed or replaced');
    for (const [field, , subtype] of SERVICES) {
      assert.ok(instances.includes(handler[field]), `${field} is not the restored ${subtype} service`);
    }
  });

  //a rename of a literal in a later release, or a name the user gives a tile,
  //changes the display name; the subtype is what stays
  it('finds cached services whose display names no longer match', () => {
    const cached = restore(
      oldShape(newAccessory('Cached Purifier', 'renamed', allOptions), (name) => `Renamed ${name}`)
    );
    const before = identities(cached);

    const { handler } = wireAccessory({}, 'renamed', cached);

    assert.deepEqual(identities(cached), before, 'a renamed service was duplicated or lost');
    for (const [field, type, subtype] of SERVICES) {
      assert.equal(handler[field], cached.getServiceById(hap.Service[type], subtype), `${field} was not found`);
    }
  });

  it('removes cached services whose display names no longer match when their option is off', () => {
    const cached = restore(oldShape(newAccessory('Cached Purifier', 'renamed-off', {}), (name) => `Renamed ${name}`));

    wireAccessory({}, 'renamed-off', cached);

    assert.deepEqual(
      cached.services.map((service) => service.subtype).filter(Boolean),
      ['purifier', 'Air Quality'],
      'a switched off service was left behind'
    );
  });

  //an accessory named like one of its services used to be mistaken for it: the
  //lookup by name found the purifier, named after the accessory, first
  for (const name of ['Humidifier', 'Light', 'HEPA filter', 'Air Quality']) {
    it(`never mistakes the purifier of an accessory named '${name}' for another service`, () => {
      const accessory = newAccessory(name, `named-${name}`, { ...allOptions, hepaFilter: name !== 'HEPA filter' });
      const { handler } = wireAccessory({}, `named-${name}`, accessory);

      assert.equal(accessory.services.filter((service) => service.UUID === hap.Service.AirPurifier.UUID).length, 1);
      for (const [field, type, subtype, option] of SERVICES) {
        if (handler[field]) {
          assert.equal(handler[field].UUID, hap.Service[type].UUID, `${field} is the wrong service`);
          assert.equal(handler[field].subtype, subtype);
        } else {
          assert.equal(option, 'hepaFilter', `${field} is missing`);
        }
      }
    });
  }

  //a service of a kind the accessory has only one of, cached under a subtype
  //other than today's, is adopted rather than duplicated
  it('adopts a cached single service whose subtype differs', () => {
    const cached = newAccessory('Cached Purifier', 'other-subtype', { light: true });
    cached.addService(hap.Service.AirPurifier, 'Cached Purifier');
    cached.addService(hap.Service.Lightbulb, 'Light', 'Lamp');

    const { handler } = wireAccessory({}, 'other-subtype', cached);

    assert.equal(cached.services.filter((service) => service.UUID === hap.Service.AirPurifier.UUID).length, 1);
    assert.equal(cached.services.filter((service) => service.UUID === hap.Service.Lightbulb.UUID).length, 1);
    assert.equal(handler.lightService.subtype, 'Lamp');
  });
});

//issue #179: each service carries a ConfiguredName, which the Home app labels
//its tile with, set once and then left to the user
describe('accessories.service ConfiguredName', () => {
  const { ConfiguredName } = hap.Characteristic;

  const configuredNames = (accessory) =>
    Object.fromEntries(
      SERVICES.map(([, type, subtype]) => {
        const service = accessory.getServiceById(hap.Service[type], subtype);
        return [
          subtype,
          service.testCharacteristic(ConfiguredName) ? service.getCharacteristic(ConfiguredName).value : null,
        ];
      })
    );

  const expectedNames = (accessory) =>
    Object.fromEntries(
      SERVICES.map(([, , subtype]) => [subtype, subtype === 'purifier' ? accessory.displayName : subtype])
    );

  it('names every service it creates after the name it is created with', () => {
    const { accessory } = wireAccessory({ ...allOptions, model: MODEL }, 'configured-new');

    assert.deepEqual(configuredNames(accessory), expectedNames(accessory));
  });

  it('names the services of an accessory restored from cache without one, adding or losing nothing', () => {
    const cached = restore(oldShape(newAccessory('Cached Purifier', 'configured-cached', allOptions)));
    const before = identities(cached);

    wireAccessory({}, 'configured-cached', cached);

    assert.deepEqual(identities(cached), before);
    assert.deepEqual(configuredNames(cached), expectedNames(cached));
  });

  it('keeps a name given in the Home app across a restart', async () => {
    const saved = [];
    const api = { ...fakeApi, updatePlatformAccessories: (accessories) => saved.push(...accessories) };
    const accessory = newAccessory('Bedroom Purifier', 'configured-renamed', allOptions);
    let handler = new Handler(api, accessory);
    handler.longPoll = noop;
    new Accessory(api, accessory, handler);

    //what HAP does with a write from the Home app
    await accessory
      .getServiceById(hap.Service.FilterMaintenance, 'Pre Filter')
      .getCharacteristic(ConfiguredName)
      .handleSetRequest('Bedroom pre filter', undefined);

    assert.deepEqual(saved, [accessory], 'the rename was not saved to the accessory cache');

    const restored = restore(accessory);
    handler = new Handler(api, restored);
    handler.longPoll = noop;
    new Accessory(api, restored, handler);

    assert.equal(configuredNames(restored)['Pre Filter'], 'Bedroom pre filter');
    assert.equal(configuredNames(restored)['HEPA filter'], 'HEPA filter');
  });

  it('saves nothing for a name it sets itself', () => {
    const saved = [];
    const api = { ...fakeApi, updatePlatformAccessories: (accessories) => saved.push(...accessories) };
    const accessory = newAccessory('Quiet Purifier', 'configured-quiet', allOptions);
    const handler = new Handler(api, accessory);
    handler.longPoll = noop;
    new Accessory(api, accessory, handler);

    assert.deepEqual(saved, []);
  });

  it('never overwrites a name that is already there, even one that looks stale', () => {
    const cached = oldShape(newAccessory('Cached Purifier', 'configured-kept', allOptions));
    for (const service of cached.services) {
      if (service.subtype) {
        service.addCharacteristic(ConfiguredName).updateValue(`Mine ${service.subtype}`);
      }
    }

    wireAccessory({}, 'configured-kept', restore(cached));
    const rewired = restore(cached);
    wireAccessory({}, 'configured-kept', rewired);

    assert.deepEqual(
      configuredNames(rewired),
      Object.fromEntries(SERVICES.map(([, , subtype]) => [subtype, `Mine ${subtype}`]))
    );
  });
});

describe('accessories.service optional services', () => {
  describe('filter maintenance services', () => {
    for (const [flag, serviceName] of [
      ['preFilter', 'Pre Filter'],
      ['carbonFilter', 'Active carbon filter'],
      ['hepaFilter', 'HEPA filter'],
    ]) {
      it(`adds the ${serviceName} service and its FilterLifeLevel when ${flag} is on`, () => {
        const { accessory } = wireAccessory({ [flag]: true }, `${flag}-on`);

        const service = accessory.getService(serviceName);
        assert.ok(service, `${serviceName} service was not added`);
        assert.ok(service.testCharacteristic(hap.Characteristic.FilterLifeLevel));
      });

      it(`removes a cached ${serviceName} service when ${flag} is off`, () => {
        const accessory = Object.assign(new hap.Accessory('Cached', hap.uuid.generate(`service-test-${flag}-off`)), {
          context: { config: { host: '192.168.1.142', port: 5683 } },
        });
        accessory.addService(hap.Service.FilterMaintenance, serviceName, serviceName);

        wireAccessory({}, `${flag}-off`, accessory);

        assert.ok(!accessory.getService(serviceName));
      });

      //issue #210: the Home app shows a purifier's filter life and replace
      //prompt only for a filter service linked to the purifier
      it(`links the ${serviceName} service to the purifier`, () => {
        const { accessory } = wireAccessory({ [flag]: true }, `${flag}-linked`);

        const purifier = accessory.getService(hap.Service.AirPurifier);
        assert.ok(
          purifier.linkedServices.includes(accessory.getService(serviceName)),
          `${serviceName} is not linked to the purifier, so the Home app never shows it`
        );
      });

      //links are cached with the accessory, and hap-nodejs announces a
      //configuration change on every addLinkedService call, even for a link it
      //already has, so a restart must leave the restored link alone
      it(`keeps the restored ${serviceName} link without linking it again`, () => {
        const { accessory } = wireAccessory({ [flag]: true }, `${flag}-relinked`);
        const cached = restore(accessory);

        const calls = [];
        for (const service of cached.services) {
          const link = service.addLinkedService.bind(service);
          service.addLinkedService = (linked) => {
            calls.push(linked.subtype);
            return link(linked);
          };
        }

        wireAccessory({}, `${flag}-relinked`, cached);

        const purifier = cached.getService(hap.Service.AirPurifier);
        assert.ok(purifier.linkedServices.includes(cached.getService(serviceName)), 'the restored link was lost');
        assert.deepEqual(calls, [], 'a restored link was linked again, announcing a needless configuration change');
      });

      it(`unlinks the ${serviceName} service when ${flag} is turned off`, () => {
        const { accessory } = wireAccessory({ [flag]: true }, `${flag}-unlinked`);

        accessory.context.config = { ...accessory.context.config, [flag]: false };
        wireAccessory({}, `${flag}-unlinked`, accessory);

        const purifier = accessory.getService(hap.Service.AirPurifier);
        assert.deepEqual(purifier.linkedServices, [], 'the purifier still links a filter it no longer has');
      });
    }
  });

  describe('humidifier service', () => {
    it('adds the humidifier and its wick filter, pinning the mode and threshold props', () => {
      const { accessory } = wireAccessory({ humidifier: true }, 'humidifier-on');

      const humidifier = accessory.getService(hap.Service.HumidifierDehumidifier);
      assert.ok(humidifier, 'HumidifierDehumidifier service was not added');
      assert.ok(accessory.getService('Wick filter'), 'Wick filter service was not added');

      assert.deepEqual(
        humidifier.getCharacteristic(hap.Characteristic.CurrentHumidifierDehumidifierState).props.validValues,
        [
          hap.Characteristic.CurrentHumidifierDehumidifierState.INACTIVE,
          hap.Characteristic.CurrentHumidifierDehumidifierState.HUMIDIFYING,
        ]
      );

      const targetState = humidifier.getCharacteristic(hap.Characteristic.TargetHumidifierDehumidifierState);
      assert.deepEqual(targetState.props.validValues, [
        hap.Characteristic.TargetHumidifierDehumidifierState.HUMIDIFIER,
      ]);
      assert.equal(targetState.value, hap.Characteristic.TargetHumidifierDehumidifierState.HUMIDIFIER);

      const threshold = humidifier.getCharacteristic(hap.Characteristic.RelativeHumidityHumidifierThreshold);
      assert.equal(threshold.props.minValue, 0);
      assert.equal(threshold.props.maxValue, 100);
      assert.equal(threshold.props.minStep, 25);
    });

    //issue #210: the wick filter belongs to the humidifier, as the others
    //belong to the purifier
    it('links the wick filter to the humidifier', () => {
      const { accessory } = wireAccessory({ humidifier: true }, 'humidifier-linked');

      const humidifier = accessory.getService(hap.Service.HumidifierDehumidifier);
      assert.ok(humidifier.linkedServices.includes(accessory.getService('Wick filter')));
    });

    //issue #115: the 'Wick filter' is added alongside the humidifier, so it
    //has to go with it, or it is left as a tile that never updates again
    it('removes a cached humidifier service and its wick filter when humidifier is off', () => {
      const accessory = Object.assign(new hap.Accessory('Cached', hap.uuid.generate('service-test-humidifier-off')), {
        context: { config: { host: '192.168.1.142', port: 5683 } },
      });
      accessory.addService(hap.Service.HumidifierDehumidifier, 'Humidifier', 'Humidifier');
      accessory.addService(hap.Service.FilterMaintenance, 'Wick filter', 'Wick filter');

      wireAccessory({}, 'humidifier-off', accessory);

      assert.ok(!accessory.getService(hap.Service.HumidifierDehumidifier));
      assert.ok(!accessory.getService('Wick filter'), 'Wick filter service was left behind');
    });

    //the reproduction from issue #115: the same accessory wired with the
    //option on, then again with it off, as after unticking it and restarting
    it('takes the wick filter away when the humidifier option is turned off', () => {
      const { accessory } = wireAccessory({ humidifier: true }, 'humidifier-toggle');
      assert.ok(accessory.getService('Wick filter'), 'Wick filter service was not added');

      accessory.context.config = { ...accessory.context.config, humidifier: false };
      wireAccessory({}, 'humidifier-toggle', accessory);

      assert.ok(!accessory.getService(hap.Service.HumidifierDehumidifier));
      assert.ok(!accessory.getService('Wick filter'), 'Wick filter service was left behind');
    });
  });

  //Copilot on PR #133: with the option on, a status like {D03102: 1, D03128:
  //60} published a threshold of 0 and Active 0, because the humidifier reads
  //func === 'PH', which these models never report, and its setters wrote the
  //legacy func=PH they have no register for
  describe('humidifier option on a model with no humidifier on/off', () => {
    for (const model of ['AC3420', 'AC3421', 'AC3737']) {
      it(`offers no humidifier on the ${model}, and publishes and writes nothing for one`, async () => {
        const accessory = Object.assign(new hap.Accessory('Cached', hap.uuid.generate(`service-test-hum-${model}`)), {
          context: { config: { host: '192.168.1.142', port: 5683, model, humidifier: true } },
        });
        //as paired before the option stopped applying to this model
        const cached = accessory.addService(hap.Service.HumidifierDehumidifier, 'Humidifier', 'Humidifier');
        const published = [];
        cached.on('characteristic-change', ({ characteristic, newValue }) =>
          published.push(`${characteristic.displayName}=${newValue}`)
        );

        const { handler } = wireAccessory({}, `hum-${model}`, accessory);
        const writes = [];
        handler.queueWrite = async (cmds) => {
          writes.push(...cmds);
          return true;
        };

        assert.ok(!accessory.getService(hap.Service.HumidifierDehumidifier), 'a humidifier was offered');

        handler.handleResponse({ D03102: 1, D03128: 60, D0310C: 0 });
        await handler.setHumidifierActive(1);
        await handler.setHumidifierTargetState(60);

        assert.deepEqual(published, []);
        assert.deepEqual(
          writes.filter((cmd) => /^(func|D03128)=/.test(cmd)),
          [],
          'a humidifier write was sent'
        );
      });
    }
  });

  describe('air quality sensor', () => {
    //on unless the option says otherwise, as it always was
    it('adds the air quality sensor when the option is left unset', () => {
      const { accessory } = wireAccessory({}, 'air-quality-unset');

      const service = accessory.getService(hap.Service.AirQualitySensor);
      assert.ok(service, 'AirQualitySensor service was not added');
      assert.ok(service.testCharacteristic(hap.Characteristic.PM2_5Density));
    });

    it('leaves the air quality sensor out, and removes a cached one, when airQuality is off', () => {
      const accessory = Object.assign(new hap.Accessory('Cached', hap.uuid.generate('service-test-air-quality-off')), {
        context: { config: { host: '192.168.1.142', port: 5683, airQuality: false } },
      });
      accessory.addService(hap.Service.AirQualitySensor, 'Air Quality', 'Air Quality');

      wireAccessory({}, 'air-quality-off', accessory);

      assert.ok(!accessory.getService(hap.Service.AirQualitySensor));
    });

    //every reading carries iaql and pm25, so the handler must cope with no
    //service to push them to, and so must the unreachable path
    it('takes readings and a lost device in its stride with the sensor off', async () => {
      const { accessory, handler } = wireAccessory({ airQuality: false }, 'air-quality-off-readings');

      await handler.processUpdate(JSON.stringify({ pwr: '1', om: '2', mode: 'P', cl: false, iaql: 3, pm25: 12 }));
      handler.stalled = true;
      handler.reportPollFailure(null);

      assert.equal(handler.airQualityService, null);
      assert.ok(!accessory.getService(hap.Service.AirQualitySensor));
    });
  });

  describe('temperature sensor', () => {
    it('adds the temperature sensor and reports the polled reading', async () => {
      const { accessory, handler } = wireAccessory({ temperature: true }, 'temperature-on');
      handler.obj = { temp: 21.5 };

      const service = accessory.getService(hap.Service.TemperatureSensor);
      assert.ok(service, 'TemperatureSensor service was not added');
      assert.equal(await service.getCharacteristic(hap.Characteristic.CurrentTemperature).handleGetRequest(), 21.5);
    });

    it('falls back to 0 when no reading has been polled yet', async () => {
      const { accessory, handler } = wireAccessory({ temperature: true }, 'temperature-default');
      handler.obj = {};

      const service = accessory.getService(hap.Service.TemperatureSensor);
      assert.equal(await service.getCharacteristic(hap.Characteristic.CurrentTemperature).handleGetRequest(), 0);
    });

    it('removes a cached temperature sensor when temperature is off', () => {
      const accessory = Object.assign(new hap.Accessory('Cached', hap.uuid.generate('service-test-temperature-off')), {
        context: { config: { host: '192.168.1.142', port: 5683 } },
      });
      accessory.addService(hap.Service.TemperatureSensor, 'Temperature Sensor', 'Temperature Sensor');

      wireAccessory({}, 'temperature-off', accessory);

      assert.ok(!accessory.getService(hap.Service.TemperatureSensor));
    });
  });

  describe('humidity sensor', () => {
    it('adds the humidity sensor and reports the polled reading', async () => {
      const { accessory, handler } = wireAccessory({ humidity: true }, 'humidity-on');
      handler.obj = { rh: 45 };

      const service = accessory.getService(hap.Service.HumiditySensor);
      assert.ok(service, 'HumiditySensor service was not added');
      assert.equal(await service.getCharacteristic(hap.Characteristic.CurrentRelativeHumidity).handleGetRequest(), 45);
    });

    it('removes a cached humidity sensor when humidity is off', () => {
      const accessory = Object.assign(new hap.Accessory('Cached', hap.uuid.generate('service-test-humidity-off')), {
        context: { config: { host: '192.168.1.142', port: 5683 } },
      });
      accessory.addService(hap.Service.HumiditySensor, 'Humidity Sensor', 'Humidity Sensor');

      wireAccessory({}, 'humidity-off', accessory);

      assert.ok(!accessory.getService(hap.Service.HumiditySensor));
    });
  });

  describe('light service', () => {
    it('adds the light and brightness, on only while powered on with the ring lit', async () => {
      const { accessory, handler } = wireAccessory({ light: true }, 'light-on');

      const service = accessory.getService(hap.Service.Lightbulb);
      assert.ok(service, 'Lightbulb service was not added');
      assert.ok(service.testCharacteristic(hap.Characteristic.Brightness));

      const brightness = service.getCharacteristic(hap.Characteristic.Brightness);
      assert.equal(brightness.props.minValue, 0);
      assert.equal(brightness.props.maxValue, 100);
      assert.equal(brightness.props.minStep, 25);

      const on = service.getCharacteristic(hap.Characteristic.On);

      handler.obj = { pwr: '1', aqil: 50 };
      assert.equal(await on.handleGetRequest(), true);

      handler.obj = { pwr: '0', aqil: 50 };
      assert.equal(await on.handleGetRequest(), false);

      handler.obj = { pwr: '1', aqil: 0 };
      assert.equal(await on.handleGetRequest(), false);
    });

    it('reports brightness from the polled ring level, defaulting to 0', async () => {
      const { accessory, handler } = wireAccessory({ light: true }, 'light-brightness');
      const brightness = accessory.getService(hap.Service.Lightbulb).getCharacteristic(hap.Characteristic.Brightness);

      handler.obj = { aqil: 75 };
      assert.equal(await brightness.handleGetRequest(), 75);

      handler.obj = {};
      assert.equal(await brightness.handleGetRequest(), 0);
    });

    it('removes a cached light service when light is off', () => {
      const accessory = Object.assign(new hap.Accessory('Cached', hap.uuid.generate('service-test-light-off')), {
        context: { config: { host: '192.168.1.142', port: 5683 } },
      });
      accessory.addService(hap.Service.Lightbulb, 'Light', 'Light');

      wireAccessory({}, 'light-off', accessory);

      assert.ok(!accessory.getService(hap.Service.Lightbulb));
    });
  });
});
