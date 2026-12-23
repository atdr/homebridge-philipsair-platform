'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const modelConfig = require('../src/accessories/accessories.models');

describe('accessories.models', () => {
  it('uses three om speeds and no maps by default', () => {
    const model = modelConfig({ model: 'Air Purifier' });

    assert.deepEqual(
      model.speeds.map((s) => s.om),
      ['1', '2', 't']
    );
    assert.deepEqual(model.keyMaps, {});
    assert.deepEqual(model.valueMaps, {});
    assert.deepEqual(model.extraSetFlags, []);
  });

  it('prepends the sleep speed when configured', () => {
    const model = modelConfig({ sleepSpeed: true });

    assert.deepEqual(
      model.speeds.map((s) => s.om),
      ['s', '1', '2', 't']
    );
  });

  it('uses mode-based speeds for AC3036, with Auto on the selector', () => {
    const model = modelConfig({ model: 'AC3036' });

    assert.deepEqual(model.speeds, [{ mode: 'S' }, { mode: 'M', om: 1 }, { mode: 'M', om: 2 }, { mode: 'T' }]);
    assert.deepEqual(model.modeMaps, { auto: { mode: 'AG' } });
  });

  it('maps keys and power values for AC1715, with Auto on the selector', () => {
    const model = modelConfig({ model: 'AC1715' });

    assert.deepEqual(model.speeds, [
      { mode: 'Sleep' },
      { mode: 'Gentle/Speed 1' },
      { mode: 'Speed 2' },
      { mode: 'Turbo' },
    ]);
    assert.deepEqual(model.modeMaps, { auto: { mode: 'Auto General' } });
    assert.equal(model.keyMaps.pwr, 'D03-02');
    assert.equal(model.valueMaps.pwr.ON, 1);
    assert.equal(model.valueMaps.pwr[0], 'OFF');
  });

  it('uses D-register speeds and the -I set flag for AC0850', () => {
    const model = modelConfig({ model: 'AC0850' });

    assert.deepEqual(model.speeds[1], { D0310A: 2, D0310C: 18 });
    assert.equal(model.keyMaps.pwr, 'D03102');
    assert.deepEqual(model.extraSetFlags, ['-I']);
  });

  it('puts AC0850 Auto on the speed registers', () => {
    assert.deepEqual(modelConfig({ model: 'AC0850' }).modeMaps, { auto: { D0310A: 2, D0310C: 0 } });
  });

  it('maps the AC0850 fan level onto four slider steps, and no other model', () => {
    //D0310D is the fan's actual level (issue #46); levels 2 and 3 only occur in Auto
    const { fanLevel, speeds } = modelConfig({ model: 'AC0850' });
    assert.equal(fanLevel.key, 'D0310D');
    assert.deepEqual(
      fanLevel.steps.map((step) => step.level),
      [1, 2, 3, 18]
    );
    assert.deepEqual(
      fanLevel.steps.map((step) => step.write),
      [speeds[0], 'auto', 'auto', speeds[1]]
    );

    for (const model of ['Air Purifier', 'AC1715', 'AC3036', 'AC3829']) {
      assert.equal(modelConfig({ model }).fanLevel, undefined, model);
    }
  });

  it('gives the default map Auto P, Manual M and the allergen mode A', () => {
    assert.deepEqual(modelConfig({}).modeMaps, { auto: { mode: 'P' }, allergen: { mode: 'A' }, manual: { mode: 'M' } });
  });

  it('makes Auto send A on the default map when the allergic option is on', () => {
    assert.deepEqual(modelConfig({ allergicFunc: true }).autoWrite, { mode: 'A' });
    assert.deepEqual(modelConfig({}).autoWrite, { mode: 'P' });
  });

  it('leaves modeMaps whole under the allergic option, so P still reads as Auto', () => {
    assert.deepEqual(modelConfig({ allergicFunc: true }).modeMaps, modelConfig({}).modeMaps);
  });

  it('ignores the allergic option on a model with no plain allergen mode', () => {
    for (const model of ['AC0850', 'AC1715', 'AC3036']) {
      assert.deepEqual(modelConfig({ model, allergicFunc: true }).modeMaps, modelConfig({ model }).modeMaps, model);
      assert.deepEqual(
        modelConfig({ model, allergicFunc: true }).autoWrite,
        modelConfig({ model }).modeMaps.auto,
        model
      );
      assert.equal(modelConfig.hasAllergenMode(model), false, model);
    }
    assert.equal(modelConfig.hasAllergenMode(undefined), true);
  });

  //one mechanism for every model: Auto is on the selector, never a slider step
  it('gives every mapped model an Auto that is not one of its speeds', () => {
    //the AC0650 has no automatic mode (see its own tests below)
    for (const model of [undefined, ...modelConfig.mappedModels].filter((key) => key !== 'AC0650')) {
      const { speeds, modeMaps } = modelConfig({ model });
      const auto = Object.entries(modeMaps.auto);

      assert.ok(auto.length > 0, `${model} declares no Auto`);
      for (const speed of speeds) {
        assert.ok(
          !auto.every(([key, value]) => String(speed[key]) === String(value)),
          `${model} has Auto as a speed: ${JSON.stringify(speed)}`
        );
      }
    }
  });

  it('uses a sleep position and four manual om speeds for AC3829', () => {
    const model = modelConfig({ model: 'AC3829' });

    assert.deepEqual(model.speeds, [
      { mode: 'S', om: 's' },
      { mode: 'M', om: '1' },
      { mode: 'M', om: '2' },
      { mode: 'M', om: '3' },
      { mode: 'M', om: 't' },
    ]);
    assert.deepEqual(model.keyMaps, {});
    assert.deepEqual(model.valueMaps, {});
  });

  it('ignores sleepSpeed for models with explicit speeds', () => {
    const model = modelConfig({ model: 'AC0850', sleepSpeed: true });
    assert.equal(model.speeds.length, 2);

    //the AC3829 table already has its sleep position, so the option adds none
    assert.equal(modelConfig({ model: 'AC3829', sleepSpeed: true }).speeds.length, 5);
    assert.equal(modelConfig.hasOwnSpeeds('AC3829'), true);
  });

  describe('normaliseModel', () => {
    //the label on the device reads 'AC0850/11', and that is what users type
    it('accepts what is printed on the device, in any case', () => {
      for (const typed of ['AC0850', 'ac0850', ' AC0850 ', 'AC0850/11', 'ac0850/31', 'AC 0850']) {
        assert.equal(modelConfig.normaliseModel(typed), 'AC0850', `did not normalise ${JSON.stringify(typed)}`);
      }
    });

    it('leaves anything that is not a model ID alone', () => {
      assert.equal(modelConfig.normaliseModel('Air Purifier'), 'AIRPURIFIER');
      assert.equal(modelConfig.normaliseModel(undefined), '');
      assert.equal(modelConfig.normaliseModel(null), '');
    });
  });

  describe('resolveModel', () => {
    it('resolves the model field, suffix and all', () => {
      assert.deepEqual(modelConfig.resolveModel({ model: 'ac0850/11', name: 'Bedroom' }), {
        key: 'AC0850',
        source: 'model',
        nameSuggests: undefined,
      });
    });

    //the reported failure: the ID typed into the Home app label, model untouched
    it('recovers a model ID left in the device name', () => {
      assert.deepEqual(modelConfig.resolveModel({ model: 'Air Purifier', name: 'AC0850' }), {
        key: 'AC0850',
        source: 'name',
        nameSuggests: undefined,
      });

      assert.equal(modelConfig.resolveModel({ name: 'AC0850 bedroom' }).key, 'AC0850');
    });

    it('reports a name that disagrees with a configured model rather than acting on it', () => {
      const resolved = modelConfig.resolveModel({ model: 'AC1715', name: 'AC0850 bedroom' });

      assert.equal(resolved.key, 'AC1715');
      assert.equal(resolved.nameSuggests, 'AC0850');
    });

    it('never guesses at a model it does not map', () => {
      assert.equal(modelConfig.resolveModel({ model: 'AC3O36', name: 'Study' }).key, undefined);
      assert.equal(modelConfig.resolveModel({ model: 'AC0820' }).key, undefined);
      assert.equal(modelConfig.resolveModel({ name: 'Purifier 2' }).key, undefined);
      assert.equal(modelConfig.resolveModel({}).key, undefined);
    });

    it('drives the device with the recovered mapping, not the default one', () => {
      assert.equal(modelConfig({ name: 'AC0850' }).keyMaps.pwr, 'D03102');
      assert.equal(modelConfig({ model: 'ac0850/31' }).keyMaps.pwr, 'D03102');
      //a stamped modelKey wins, since setup resolved and reported it already
      assert.equal(modelConfig({ model: 'nonsense', modelKey: 'AC1715' }).keyMaps.pwr, 'D03-02');
    });
  });

  describe('identifyModel', () => {
    //a real AC0850/31 dump, from the register inventory on issue #46
    const ac0850Status = {
      D01102: 5,
      D03102: 0,
      D0310A: 2,
      D0310C: 0,
      D0310D: 0,
      D03120: 1,
      D03221: 11,
      D0312A: 1,
      D0312C: 4,
      D05408: 4800,
      D0540E: 251,
    };

    it('fingerprints a model from the registers it reports', () => {
      assert.deepEqual(modelConfig.identifyModel(ac0850Status), { key: 'AC0850', certainty: 'fingerprint' });
      assert.deepEqual(modelConfig.identifyModel({ 'D03-02': 'ON', 'D03-13': 'Turbo', 'D03-32': 9 }), {
        key: 'AC1715',
        certainty: 'fingerprint',
      });
    });

    //a real AC0850/31, untranslated, captured 2026-08-19 on firmware 0.1.3
    const selfIdentifying = {
      D01102: 5,
      D01S03: 'Bedroom',
      D01S04: 'Pluto',
      D01S05: 'AC0850/31',
      D01S12: '0.1.3',
      WifiVersion: 'AWS_Philips_AIR_Combo@86',
      StatusType: 'status',
      D03102: 1,
      D0310A: 2,
      D0310C: 0,
      D03120: 1,
      D03221: 1,
      D0540E: 224,
      D05408: 4800,
    };

    it('takes a device at its word when it names itself', () => {
      assert.deepEqual(modelConfig.identifyModel(selfIdentifying), { key: 'AC0850', certainty: 'reported' });
      assert.equal(modelConfig.identifyModel({ pwr: '1', om: '2', modelid: 'AC1715/10' }).key, 'AC1715');
      assert.equal(modelConfig.identifyModel({ pwr: '1', om: '2', type: 'AC3829' }).key, 'AC3829');
    });

    //D01S03 and D01S04 are whatever the owner typed into the Philips app, and
    //they sit in the same status as the model. Reading a model out of them
    //would identify a device by the name its owner happened to give it
    it('reads the model only from a field that carries a model', () => {
      assert.equal(modelConfig.identifyModel({ ...selfIdentifying, D01S03: 'AC1715' }).key, 'AC0850');
      assert.equal(modelConfig.identifyModel({ D01S03: 'AC1715', Runtime: 1, rssi: -42 }).key, undefined);
    });

    it('identifies nothing from a status that names no model this plugin maps', () => {
      assert.equal(modelConfig.identifyModel({ pwr: '1', om: '2', type: 'AC0820' }).key, undefined);
      assert.equal(modelConfig.identifyModel({ pwr: '1' }).key, undefined);
      assert.equal(modelConfig.identifyModel({}).key, undefined);
    });

    //the AC0651 shares every register the AC0850 dump above reports, so the
    //two tie on it; the tie goes to the model listed first, the AC0850
    it('keeps an AC0850 dump on the AC0850 now that the AC0651 shares its registers', () => {
      assert.deepEqual(modelConfig.identifyModel(ac0850Status), { key: 'AC0850', certainty: 'fingerprint' });
    });

    //a status built from the registers homebridge-philips-airplus-cloud reads
    //on an AC0651/10 (values illustrative), with the D03102 power register
    //the AC0850 has: the pre-filter pair D0520D/D05207 is what sets it apart
    const ac0651Status = {
      D03102: 1,
      D0310C: 0,
      D0310D: 1,
      D03120: 1,
      D03221: 3,
      D0312C: 4,
      D05408: 4800,
      D0540E: 4100,
      D05207: 720,
      D0520D: 650,
    };

    it('fingerprints an AC0651 by its pre-filter registers, ahead of the AC0850', () => {
      assert.deepEqual(modelConfig.identifyModel(ac0651Status), { key: 'AC0651', certainty: 'fingerprint' });
    });

    it('takes an AC0651 at its word when it names itself', () => {
      assert.deepEqual(modelConfig.identifyModel({ ...selfIdentifying, D01S05: 'AC0651/10' }), {
        key: 'AC0651',
        certainty: 'reported',
      });
    });

    it('knows whether a mapping can read a status at all', () => {
      assert.equal(modelConfig.readsStatus(ac0850Status, {}), false);
      assert.equal(modelConfig.readsStatus(ac0850Status, modelConfig({ model: 'AC0850' }).keyMaps), true);
      assert.equal(modelConfig.readsStatus({ pwr: '1', om: '2' }, {}), true);

      assert.equal(modelConfig.looksLikeRegisters(ac0850Status), true);
      assert.equal(modelConfig.looksLikeRegisters({ 'D03-02': 'ON' }), true);
      assert.equal(modelConfig.looksLikeRegisters({ pwr: '1', om: '2' }), false);
    });
  });
});

//Some models ship two register dialects under one model ID, depending on the
//Wi-Fi firmware: dashed registers ('D03-02') with word values, or dash-less
//ones ('D03102') with numbers. An entry can carry both; the plain fields are
//its default dialect, and a status shows which one a device actually speaks.
describe('register dialects', () => {
  //a real AC0850/31, untranslated, captured 2026-08-19 on firmware 0.1.3
  const dashlessStatus = {
    D01102: 5,
    D01S03: 'Bedroom',
    D01S05: 'AC0850/31',
    D01S12: '0.1.3',
    WifiVersion: 'AWS_Philips_AIR_Combo@86',
    D03102: 1,
    D0310A: 2,
    D0310C: 0,
    D03120: 1,
    D03221: 1,
    D0540E: 224,
    D05408: 4800,
  };

  //the dashed vocabulary ruaan-deysel/ha-philips-airpurifier reads from an
  //AC1715 and from AC0850 units on AWS_Philips_AIR firmware
  const dashedStatus = {
    'D01-05': 'AC0850/11',
    WifiVersion: 'AWS_Philips_AIR@62',
    'D03-02': 'ON',
    'D03-12': 'Sleep',
    'D03-32': 2,
    'D03-33': 4,
    'D05-14': 3100,
    'D05-08': 4800,
  };

  it('tells the dialect apart by the shape of the register keys', () => {
    assert.equal(modelConfig.detectDialect(dashlessStatus), 'dashless');
    assert.equal(modelConfig.detectDialect(dashedStatus), 'dashed');
    assert.equal(modelConfig.detectDialect({ 'D03-02': 'ON', 'D03-12': 'Speed 2', 'D03-33': 3 }), 'dashed');
  });

  it('names no dialect for a legacy status, a mixed one, or none at all', () => {
    assert.equal(modelConfig.detectDialect({ pwr: '1', om: '2', mode: 'M' }), undefined);
    assert.equal(modelConfig.detectDialect({ 'D03-02': 'ON', D03102: 1, pwr: '1' }), undefined);
    assert.equal(modelConfig.detectDialect({}), undefined);
  });

  it('keeps each model on its validated dialect until told otherwise', () => {
    assert.equal(modelConfig({ model: 'AC0850' }).dialect, 'dashless');
    assert.equal(modelConfig({ model: 'AC0850' }).keyMaps.pwr, 'D03102');
    assert.equal(modelConfig({ model: 'AC1715' }).dialect, 'dashed');
    assert.equal(modelConfig({ model: 'AC1715' }).keyMaps.pwr, 'D03-02');
    assert.deepEqual(modelConfig({ model: 'AC0850' }).dialects.sort(), ['dashed', 'dashless']);
  });

  it('falls back to the default for a dialect the model has no variant for', () => {
    assert.deepEqual(modelConfig({ model: 'AC0850', dialect: 'gen9' }), modelConfig({ model: 'AC0850' }));
  });

  it('leaves a plain entry exactly as it was, whatever dialect is asked for', () => {
    for (const model of ['AC3036', 'AC3829', 'Air Purifier']) {
      const plain = modelConfig({ model });

      assert.deepEqual(modelConfig({ model, dialect: 'dashed' }), plain);
      assert.deepEqual(modelConfig({ model, dialect: 'dashless' }), plain);
      assert.equal(plain.dialect, undefined);
      assert.deepEqual(plain.dialects, []);
    }
  });

  it('maps the dashed AC0850 to the words ruaan-deysel names, with Auto on the selector', () => {
    const model = modelConfig({ model: 'AC0850', dialect: 'dashed' });

    assert.equal(model.dialect, 'dashed');
    assert.deepEqual(model.speeds, [{ mode: 'Sleep' }, { mode: 'Turbo' }]);
    assert.deepEqual(model.modeMaps, { auto: { mode: 'Auto General' } });
    assert.deepEqual(model.autoWrite, { mode: 'Auto General' });
    assert.equal(model.keyMaps.pwr, 'D03-02');
    assert.equal(model.keyMaps.mode, 'D03-12');
    assert.equal(model.keyMaps.iaql, 'D03-32');
    assert.equal(model.keyMaps.pm25, 'D03-33');
    assert.equal(model.keyMaps.fltsts1, 'D05-14');
    assert.equal(model.keyMaps.flttotal1, 'D05-08');
    assert.equal(model.valueMaps.pwr.ON, 1);
    assert.equal(model.valueMaps.pwr[1], 'ON');
    assert.deepEqual(model.extraSetFlags, []);
    assert.deepEqual(model.unsupported, ['cl', 'func', 'uil', 'aqil', 'temp', 'rh', 'fltsts0', 'fltsts2']);
  });

  it('maps the dash-less AC1715 to D0310C, with Auto on the selector', () => {
    const model = modelConfig({ model: 'AC1715', dialect: 'dashless' });

    assert.equal(model.dialect, 'dashless');
    assert.deepEqual(model.speeds, [{ D0310C: 17 }, { D0310C: 1 }, { D0310C: 2 }, { D0310C: 18 }]);
    assert.deepEqual(model.modeMaps, { auto: { D0310C: 0 } });
    assert.equal(model.keyMaps.pwr, 'D03102');
    assert.equal(model.keyMaps.iaql, 'D03120');
    assert.equal(model.keyMaps.pm25, 'D03221');
    assert.equal(model.keyMaps.fltsts0, 'D0520D');
    assert.equal(model.keyMaps.flttotal0, 'D05207');
    assert.equal(model.keyMaps.fltsts1, 'D0540E');
    assert.equal(model.keyMaps.flttotal1, 'D05408');
    assert.deepEqual(model.extraSetFlags, ['-I']);
    assert.deepEqual(model.unsupported, ['mode', 'cl']);
  });

  //a variant replaces the plain fields whole, fanLevel included: the dashed
  //AC0850 firmware has no D0310D, so its slider is its own two speeds while
  //the dash-less one keeps the four fan-level steps
  it('gives each variant its own slider, with no fan level it does not declare', () => {
    const dashless = modelConfig({ model: 'AC0850' });
    const dashed = modelConfig({ model: 'AC0850', dialect: 'dashed' });

    assert.equal(dashless.fanLevel?.key, 'D0310D');
    assert.equal(dashless.fanLevel?.steps.length, 4);
    assert.equal(dashed.fanLevel, undefined);
    assert.equal(dashed.speeds.length, 2);
    assert.equal(modelConfig({ model: 'AC1715', dialect: 'dashless' }).fanLevel, undefined);
  });

  //a variant filed under the wrong name would be applied to exactly the
  //devices it cannot read
  it('files every variant under the dialect its registers are written in', () => {
    for (const model of modelConfig.mappedModels) {
      for (const dialect of modelConfig({ model }).dialects) {
        const registers = Object.fromEntries(
          Object.values(modelConfig({ model, dialect }).keyMaps).map((register) => [register, 0])
        );

        assert.equal(modelConfig.detectDialect(registers), dialect, `${model} ${dialect}`);
      }
    }
  });

  //a scaled register is mapped only where a dump shows it, while siblings may
  //well report it too, so it must not tip the fingerprint toward those models
  it('fingerprints a status the same with and without the temperature register', () => {
    for (const extra of [{}, { D03135: 0 }, { D03128: 50 }]) {
      const status = { D03102: 1, D03103: 0, D0520D: 100, D0540E: 100, ...extra };

      assert.deepEqual(modelConfig.identifyModel({ ...status, D03224: 215 }), modelConfig.identifyModel(status));
    }
  });

  it('reads the dashed model field too', () => {
    assert.deepEqual(modelConfig.identifyModel({ 'D01-05': 'AC0850/11', 'D03-02': 'ON' }), {
      key: 'AC0850',
      certainty: 'reported',
    });
  });

  it('reports the model as printed, its regional suffix, and the Wi-Fi firmware', () => {
    assert.deepEqual(modelConfig.deviceDetails(dashlessStatus), {
      model: 'AC0850/31',
      region: '31',
      wifiVersion: 'AWS_Philips_AIR_Combo@86',
      firmware: '0.1.3',
      deviceId: undefined,
    });
    assert.deepEqual(modelConfig.deviceDetails(dashedStatus), {
      model: 'AC0850/11',
      region: '11',
      wifiVersion: 'AWS_Philips_AIR@62',
      firmware: undefined,
      deviceId: undefined,
    });
    assert.deepEqual(modelConfig.deviceDetails({ pwr: '1' }), {
      model: undefined,
      region: undefined,
      wifiVersion: undefined,
      firmware: undefined,
      deviceId: undefined,
    });
  });

  describe('accessoryInformation', () => {
    //obviously fake on purpose: a real device ID never belongs in a fixture
    const DEVICE_ID = '0123456789abcdef0123456789abcdef';

    it('takes the model, the device software version and the device ID from a status', () => {
      assert.deepEqual(modelConfig.accessoryInformation({ ...dashlessStatus, DeviceId: DEVICE_ID }), {
        model: 'AC0850/31',
        firmwareRevision: '0.1.3',
        serialNumber: DEVICE_ID,
      });
    });

    it('does not take the Wi-Fi version, which is not in the x.y.z form HomeKit expects', () => {
      assert.equal(modelConfig.accessoryInformation(dashlessStatus).firmwareRevision, '0.1.3');
      assert.equal(
        modelConfig.accessoryInformation({ WifiVersion: 'AWS_Philips_AIR_Combo@86' }).firmwareRevision,
        undefined
      );
    });

    it('leaves out a field that is missing or malformed instead of failing', () => {
      assert.deepEqual(modelConfig.accessoryInformation({ pwr: '1' }), {});
      assert.deepEqual(modelConfig.accessoryInformation(undefined), {});
      assert.deepEqual(modelConfig.accessoryInformation({ D01S12: '0.1', DeviceId: 'abc', D01S05: '  ' }), {});
      assert.deepEqual(modelConfig.accessoryInformation({ D01S12: 3, DeviceId: 42, D01S05: 7 }), {});
      assert.deepEqual(modelConfig.accessoryInformation({ D01S12: '1.2.3-beta', DeviceId: `${DEVICE_ID}0` }), {});
    });
  });
});

//from Micheledipaola/homebridge-philips-airplus (see THIRD_PARTY_NOTICES.md)
describe('AC0651', () => {
  const config = modelConfig({ model: 'AC0651/10' });

  it('steps Sleep, Medium, Turbo on D0310C, with Auto on the selector', () => {
    assert.deepEqual(config.speeds, [{ D0310C: 17 }, { D0310C: 1 }, { D0310C: 18 }]);
    assert.deepEqual(config.modeMaps, { auto: { D0310C: 0 } });
  });

  it('powers on D03102 and reads both filters, sent with -I', () => {
    assert.deepEqual(config.keyMaps, {
      pwr: 'D03102',
      iaql: 'D03120',
      pm25: 'D03221',
      fltsts0: 'D0520D',
      flttotal0: 'D05207',
      fltsts1: 'D0540E',
      flttotal1: 'D05408',
    });
    assert.deepEqual(config.extraSetFlags, ['-I']);
  });

  it('offers no mode register, child lock, or light', () => {
    assert.deepEqual(config.unsupported, ['mode', 'cl']);
    assert.equal(config.keyMaps.aqil, undefined);
    assert.equal(config.keyMaps.uil, undefined);
  });
});

//The models imported from ruaan-deysel/ha-philips-airpurifier (see
//THIRD_PARTY_NOTICES.md), by wire dialect. Each spot check below pins one
//encoding a family depends on, so a slip in the shared data shows up here
//read over the Philips cloud, never over local CoAP: see the models file
describe('AC0650', () => {
  const config = modelConfig({ model: 'AC0650/10' });
  //an AC0650 as the cloud sources describe it: no allergen index, no PM2.5
  const status = { D03102: 1, D0310C: 1, D0520D: 700, D05207: 720, D0540E: 4700, D05408: 4800 };

  it('steps the slider through Sleep, Medium and Turbo', () => {
    assert.deepEqual(config.speeds, [{ D0310C: 17 }, { D0310C: 1 }, { D0310C: 18 }]);
  });

  it('has no Auto to select or send', () => {
    assert.equal(config.modeMaps, undefined);
    assert.equal(config.autoWrite, undefined);
  });

  it('reads and writes the dash-less power and filter registers, sent with -I', () => {
    assert.deepEqual(config.keyMaps, {
      pwr: 'D03102',
      fltsts0: 'D0520D',
      flttotal0: 'D05207',
      fltsts1: 'D0540E',
      flttotal1: 'D05408',
    });
    assert.deepEqual(config.extraSetFlags, ['-I']);
    assert.deepEqual(config.dialects, []);
  });

  it('records what the device does not have', () => {
    assert.deepEqual(config.unsupported, ['mode', 'cl', 'func', 'uil', 'aqil', 'iaql', 'pm25']);
    for (const key of ['iaql', 'pm25', 'aqil']) {
      assert.equal(modelConfig.recordsAbsent('AC0650', key), true, key);
    }
    assert.equal(modelConfig.hasHumidifier('AC0650'), false);
  });

  it('keeps the air quality sensor off and both filters on when left unset', () => {
    assert.equal(modelConfig.onByDefault('airQuality', 'AC0650'), false);
    assert.equal(modelConfig.onByDefault('preFilter', 'AC0650'), true);
    assert.equal(modelConfig.onByDefault('hepaFilter', 'AC0650'), true);
    assert.equal(modelConfig.onByDefault('carbonFilter', 'AC0650'), false);
  });

  it('takes an AC0650 at its word when it names itself, and can read its status', () => {
    assert.deepEqual(modelConfig.identifyModel({ ...status, D01S05: 'AC0650/10' }), {
      key: 'AC0650',
      certainty: 'reported',
    });
    assert.equal(modelConfig.readsStatus(status, config.keyMaps), true);
  });

  //its registers are a subset of the AC0651's, and a tie goes to the AC0651
  it('leaves an anonymous status of its registers to the AC0651', () => {
    assert.deepEqual(modelConfig.identifyModel(status), { key: 'AC0651', certainty: 'fingerprint' });
  });
});

describe('imported models', () => {
  const imported = {
    legacy: [
      'AC1214',
      'AC2729',
      'AC2889',
      'AC2936',
      'AC2939',
      'AC2958',
      'AC2959',
      'AC3033',
      'AC3039',
      'AC3055',
      'AC3059',
      'AC3259',
      'AC3836',
      'AC3854',
      'AC3858',
      'AC4236',
      'AC4550',
      'AC4558',
      'AC5659',
      'AC5660',
    ],
    dashless: [
      'AC0950',
      'AC0951',
      'AC2210',
      'AC2220',
      'AC2221',
      'AC3210',
      'AC3220',
      'AC3221',
      'AC3420',
      'AC3421',
      'AC3737',
      'AC4220',
      'AC4221',
      'AMF765',
    ],
  };

  it('maps every imported model', () => {
    for (const model of Object.values(imported).flat()) {
      assert.ok(modelConfig.mappedModels.includes(model), `${model} has no mapping`);
    }
  });

  it('leaves out the devices that are not purifiers', () => {
    for (const model of ['AMF870', 'CX3120', 'CX3550', 'CX5120', 'CX7550', 'HU1509', 'HU1510', 'HU4209', 'HU5710']) {
      assert.equal(modelConfig.mappedModels.includes(model), false, model);
    }
  });

  it('keeps the legacy models on the generic keys', () => {
    for (const model of imported.legacy) {
      const config = modelConfig({ model });

      assert.deepEqual(config.keyMaps, {}, model);
      assert.deepEqual(config.extraSetFlags, [], model);
    }
  });

  it('puts every dash-less model on its registers, sent with -I', () => {
    for (const model of imported.dashless) {
      const config = modelConfig({ model });

      assert.equal(config.keyMaps.pwr, 'D03102', model);
      assert.equal(config.keyMaps.cl, 'D03103', model);
      assert.deepEqual(config.extraSetFlags, ['-I'], model);
      assert.deepEqual(config.modeMaps.auto, model === 'AC3737' ? { D0310A: 2, D0310C: 0 } : { D0310C: 0 }, model);
    }
  });

  it('sends the dash-less child lock as 1/0 and reads it back as a boolean', () => {
    const { valueMaps } = modelConfig({ model: 'AC2221' });

    assert.equal(valueMaps.cl.true, 1);
    assert.equal(valueMaps.cl.false, 0);
    assert.equal(valueMaps.cl[1], true);
    assert.equal(valueMaps.cl[0], false);
  });

  it('maps no humidifier on the dash-less humidifiers, which have no on/off register', () => {
    for (const model of ['AC3420', 'AC3421', 'AC3737']) {
      const config = modelConfig({ model });

      assert.equal(config.keyMaps.rhset, undefined, model);
      assert.ok(config.unsupported.includes('func'), model);
      assert.equal(modelConfig.hasHumidifier(model), false, model);
    }
    for (const model of ['AC3829', undefined]) {
      assert.equal(modelConfig.hasHumidifier(model), true, String(model));
    }
  });

  //the AC0850 is a purifier only: neither dialect has a humidifier, which
  //ruaan-deysel's gen2 and gen3 AC0850 entries agree with (no humidifiers)
  it('offers no humidifier on the AC0850, in either dialect', () => {
    assert.equal(modelConfig.hasHumidifier('AC0850'), false);
    for (const dialect of ['dashless', 'dashed']) {
      assert.ok(modelConfig({ model: 'AC0850', dialect }).unsupported.includes('func'), dialect);
    }
  });

  //homebridge-philips-airctrl, on an AC4220/12: D0310C 5 is already Turbo
  it('stops the AC4220 ladder at speed 5, after Sleep', () => {
    assert.deepEqual(
      modelConfig({ model: 'AC4220' }).speeds.map((speed) => speed.D0310C),
      [17, 1, 2, 3, 4, 5]
    );
    assert.deepEqual(
      modelConfig({ model: 'AC3210' }).speeds.map((speed) => speed.D0310C),
      [17, 1, 2, 3, 4, 5, 18]
    );
  });

  it('writes the AC3737 speeds as register pairs', () => {
    assert.deepEqual(modelConfig({ model: 'AC3737' }).speeds, [
      { D0310A: 2, D0310C: 17 },
      { D0310A: 2, D0310C: 1 },
      { D0310A: 2, D0310C: 2 },
      { D0310A: 3, D0310C: 18 },
    ]);
  });

  it('reads the AC4558 automatic modes from mode and om together', () => {
    const config = modelConfig({ model: 'AC4558' });

    assert.deepEqual(config.modeMaps, { auto: { mode: 'AG', om: 'a' }, allergen: { mode: 'A', om: 'a' } });
    assert.deepEqual(config.speeds, [{ om: 's' }, { om: '1' }, { om: '2' }, { om: 't' }]);
  });

  it('gives the plain allergen mode to the models that have one', () => {
    for (const model of ['AC1214', 'AC2729', 'AC2889', 'AC3259', 'AC4550', 'AC4558', 'AC5659', 'AC5660']) {
      assert.equal(modelConfig.hasAllergenMode(model), true, model);
    }
    for (const model of ['AC2936', 'AC3033', 'AC3854', 'AC4236', 'AC0650', 'AC0950', 'AC4220', 'AMF765']) {
      assert.equal(modelConfig.hasAllergenMode(model), false, model);
    }
  });

  it('collapses the regional variants of the AC385x to one mapping', () => {
    for (const typed of ['AC3854/50', 'AC3854/51', 'AC3858/83']) {
      assert.equal(modelConfig.resolveModel({ model: typed }).key, typed.slice(0, 6));
    }
  });
});

//a dash-less device reports only dash-less registers, and handleResponse only
//turns a register into a generic key through keyMaps, so a generic key that
//every one of a model's dash-less mappings leaves out can never be read
describe('keys a model can never report', () => {
  const sensorKeys = ['aqil', 'temp', 'rh', 'fltsts0', 'fltsts1', 'fltsts2'];

  it('names the key each sensor, light and filter option reads', () => {
    assert.deepEqual(modelConfig.optionKeys, {
      airQuality: 'iaql',
      light: 'aqil',
      temperature: 'temp',
      humidity: 'rh',
      preFilter: 'fltsts0',
      hepaFilter: 'fltsts1',
      carbonFilter: 'fltsts2',
    });
  });

  //D03224 is mapped model by model, only where a status dump shows it
  it('never reads a temperature or a carbon filter on a dash-less model no dump shows it for', () => {
    for (const model of ['AC0651', 'AC0950', 'AC2210', 'AC3220', 'AC3420', 'AC4220', 'AMF765']) {
      assert.equal(modelConfig.neverReports(model, 'temp'), true, model);
      assert.equal(modelConfig.neverReports(model, 'fltsts2'), true, model);
      assert.equal(modelConfig.neverReports(model, 'fltsts1'), false, model);
    }
  });

  it('reads the temperature in tenths on the three models a dump shows D03224 for', () => {
    for (const model of ['AC3421', 'AC3737', 'AC4221']) {
      const config = modelConfig({ model });

      assert.equal(config.keyMaps.temp, 'D03224', model);
      assert.deepEqual(config.divisors, { temp: 10 }, model);
      assert.equal(modelConfig.neverReports(model, 'temp'), false, model);
      assert.ok(!modelConfig.lackedOptions(model).includes('temperature'), model);
    }
  });

  it('maps and scales no temperature on any other model', () => {
    for (const model of [undefined, ...modelConfig.mappedModels]) {
      if (['AC3421', 'AC3737', 'AC4221'].includes(model)) {
        continue;
      }
      for (const dialect of [undefined, ...modelConfig({ model }).dialects]) {
        const config = modelConfig({ model, dialect });

        assert.equal(config.keyMaps.temp, undefined, `${model} ${dialect}`);
        assert.deepEqual(config.divisors, {}, `${model} ${dialect}`);
      }
    }
  });

  it('never reads a light on the dash-less models that map none', () => {
    for (const model of ['AC0651', 'AC0950', 'AC0951', 'AC3737']) {
      assert.equal(modelConfig.neverReports(model, 'aqil'), true, model);
    }
    for (const model of ['AC2210', 'AC3221', 'AC4220', 'AMF765']) {
      assert.equal(modelConfig.neverReports(model, 'aqil'), false, model);
    }
  });

  it('reads the dash-less humidity and pre-filter where the shared registers carry them', () => {
    assert.equal(modelConfig.neverReports('AC0950', 'rh'), false);
    assert.equal(modelConfig.neverReports('AC0950', 'fltsts0'), false);
    assert.equal(modelConfig.neverReports('AC0651', 'rh'), true);
    assert.equal(modelConfig.neverReports('AC0651', 'fltsts0'), false);
  });

  //A key every mapping lists as unsupported is one the model has no register
  //for, whatever its dialect. The AC0850 records its light, temperature,
  //humidity and the two filters its NanoProtect cartridge folds into one
  it("never reads a key every one of the model's mappings lists as unsupported", () => {
    for (const key of ['aqil', 'temp', 'rh', 'fltsts0', 'fltsts2']) {
      assert.equal(modelConfig.neverReports('AC0850', key), true, key);
      for (const dialect of ['dashless', 'dashed']) {
        assert.ok(modelConfig({ model: 'AC0850', dialect }).unsupported.includes(key), `${dialect} ${key}`);
      }
    }
    assert.equal(modelConfig.neverReports('AC0850', 'fltsts1'), false);
  });

  //the AC1715's dashed dialect records nothing as unsupported, so nothing
  //proves what it leaves unmapped is absent
  it('claims nothing for a model with a dialect that is not dash-less', () => {
    for (const key of sensorKeys) {
      assert.equal(modelConfig.neverReports('AC1715', key), false, key);
    }
  });

  it('claims nothing for the legacy models or the default mapping', () => {
    for (const model of ['AC3829', 'AC3036', 'AC2729', 'AC4558', undefined, 'AC0820']) {
      for (const key of sensorKeys) {
        assert.equal(modelConfig.neverReports(model, key), false, `${model} ${key}`);
      }
    }
  });
});

//The capability table records, for every mapped model, the device options that
//can do nothing for it. It is written out by hand so the config UI can be driven
//from it later (issue #69), and checked here against what the model maps prove
describe('capability table', () => {
  const {
    deviceOptions,
    lackedOptions,
    mappedModels,
    hasOwnSpeeds,
    hasAllergenMode,
    hasHumidifier,
    optionKeys,
    neverReports,
  } = modelConfig;

  it('names every device option that only some models can use', () => {
    assert.deepEqual(deviceOptions, [
      'sleepSpeed',
      'allergicFunc',
      'airQuality',
      'humidifier',
      'light',
      'temperature',
      'humidity',
      'preFilter',
      'hepaFilter',
      'carbonFilter',
    ]);
  });

  it('has an entry for every mapped model and for nothing else', () => {
    assert.deepEqual(Object.keys(modelConfig.capabilities).sort(), [...mappedModels].sort());
  });

  it('lists only known options, each once, in the order the options are listed', () => {
    for (const model of mappedModels) {
      const lacks = lackedOptions(model);

      assert.deepEqual(
        lacks,
        deviceOptions.filter((option) => lacks.includes(option)),
        model
      );
    }
  });

  //the rules the warnings used before the table existed. A mapping change that
  //moves one of them has to move the table with it
  it('agrees with what the model maps prove about each model', () => {
    for (const model of mappedModels) {
      const proven = [
        hasOwnSpeeds(model) && 'sleepSpeed',
        !hasAllergenMode(model) && 'allergicFunc',
        !hasHumidifier(model) && 'humidifier',
        ...Object.entries(optionKeys).map(([option, key]) => neverReports(model, key) && option),
      ].filter(Boolean);
      //in the order the options are listed, which the test above holds the table to
      const derived = deviceOptions.filter((option) => proven.includes(option));

      assert.deepEqual(lackedOptions(model), derived, model);
    }
  });

  it('offers the AC0850 only its one filter among the device options', () => {
    assert.deepEqual(lackedOptions('AC0850'), [
      'sleepSpeed',
      'allergicFunc',
      'humidifier',
      'light',
      'temperature',
      'humidity',
      'preFilter',
      'carbonFilter',
    ]);
  });

  it('claims nothing about an unmapped model or the default mapping', () => {
    for (const model of [undefined, 'AC0820', '']) {
      assert.deepEqual(lackedOptions(model), [], String(model));
    }
  });

  //issue #69: which options apply to the selected model
  it('answers which options apply to a model', () => {
    const applies = (model) => deviceOptions.filter((option) => !lackedOptions(model).includes(option));

    assert.deepEqual(applies('AC0950'), ['airQuality', 'humidifier', 'humidity', 'preFilter', 'hepaFilter']);
    assert.deepEqual(applies('AC3829'), deviceOptions.slice(1));
    assert.deepEqual(applies(undefined), deviceOptions);
  });

  it('cannot be changed at runtime', () => {
    assert.ok(Object.isFrozen(modelConfig.capabilities));
    assert.ok(Object.isFrozen(modelConfig.capabilities.AC0950));
    assert.ok(Object.isFrozen(modelConfig.capabilities.AC0950.lacks));
  });
});

//Left unset, the air quality sensor and the filters follow the model: the air
//quality sensor is on unless the model lacks it, as it always was, and a
//filter is on only where every mapping the model has maps its status. A filter
//service that never gets a reading would show no life left and ask for a
//replacement, so nothing short of a mapped status turns one on
describe('options that follow the model when left unset', () => {
  const { defaultedOptions, onByDefault } = modelConfig;

  it('names the options that follow the model', () => {
    assert.deepEqual(defaultedOptions, ['airQuality', 'preFilter', 'hepaFilter', 'carbonFilter']);
  });

  it('turns on only the AC0850 filter its mappings read, and the air quality sensor', () => {
    assert.equal(onByDefault('airQuality', 'AC0850'), true);
    assert.equal(onByDefault('hepaFilter', 'AC0850'), true);
    assert.equal(onByDefault('preFilter', 'AC0850'), false);
    assert.equal(onByDefault('carbonFilter', 'AC0850'), false);
  });

  it('turns on both filters on a model that maps both', () => {
    assert.equal(onByDefault('preFilter', 'AC0651'), true);
    assert.equal(onByDefault('hepaFilter', 'AC0651'), true);
    assert.equal(onByDefault('carbonFilter', 'AC0651'), false);
  });

  it('turns on no filter where nothing maps its status, and keeps the air quality sensor', () => {
    for (const model of [undefined, 'AC0820', 'AC3829']) {
      assert.equal(onByDefault('airQuality', model), true, String(model));
      for (const option of ['preFilter', 'hepaFilter', 'carbonFilter']) {
        assert.equal(onByDefault(option, model), false, `${option} on ${model}`);
      }
    }
  });

  it('never turns on an option that does not follow the model', () => {
    for (const option of ['light', 'temperature', 'humidity', 'humidifier', 'sleepSpeed', 'allergicFunc']) {
      assert.equal(onByDefault(option, 'AC0850'), false, option);
    }
  });

  it('never turns on an option the capability table says the model lacks', () => {
    for (const model of modelConfig.mappedModels) {
      for (const option of defaultedOptions) {
        if (modelConfig.lackedOptions(model).includes(option)) {
          assert.equal(onByDefault(option, model), false, `${option} on ${model}`);
        }
      }
    }
  });
});
