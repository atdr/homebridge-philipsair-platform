'use strict';

const logger = require('../utils/logger');
const Config = require('./accessories.config');
const { resolveModel, lackedOptions, recordsAbsent, defaultedOptions, onByDefault } = require('./accessories.models');

//what the warning says about an option the capability table says can do
//nothing for the model, in the order the warnings are logged. A model that
//records a sensor as absent has none; otherwise the plugin reads no register
//for it
const DEAD_OPTIONS = {
  sleepSpeed: (model) => `The sleep speed option does nothing for the ${model}, which brings its own speed table.`,
  allergicFunc: (model) => `The allergic mode option does nothing for the ${model}, which has no plain allergen mode.`,
  airQuality: (model) =>
    recordsAbsent(model, 'iaql')
      ? `The air quality option does nothing for the ${model}, which has no air quality sensor.`
      : `The air quality option does nothing for the ${model}, which reports no air quality this plugin can read.`,
  humidifier: (model) =>
    `The humidifier option does nothing for the ${model}, which has no humidifier on/off this plugin can drive.`,
  light: (model) => `The light option does nothing for the ${model}, which has no light this plugin can switch.`,
  temperature: (model) =>
    recordsAbsent(model, 'temp')
      ? `The temperature option does nothing for the ${model}, which has no temperature sensor.`
      : `The temperature option does nothing for the ${model}, which reports no temperature this plugin can read.`,
  humidity: (model) =>
    recordsAbsent(model, 'rh')
      ? `The humidity option does nothing for the ${model}, which has no humidity sensor.`
      : `The humidity option does nothing for the ${model}, which reports no humidity this plugin can read.`,
  preFilter: (model) =>
    `The pre-filter option does nothing for the ${model}, which reports no pre-filter status this plugin can read.`,
  hepaFilter: (model) =>
    `The HEPA filter option does nothing for the ${model}, which reports no HEPA filter status this plugin can read.`,
  carbonFilter: (model) =>
    `The carbon filter option does nothing for the ${model}, which reports no carbon filter status this plugin can read.`,
};

//the HomeKit service an option builds, for the options whose service is left
//out when the model lacks them. The humidifier is left out by the service
//wiring already, and the speed and allergen options build none
const LEFT_OUT = {
  airQuality: 'air quality sensor',
  light: 'light',
  temperature: 'temperature sensor',
  humidity: 'humidity sensor',
  preFilter: 'pre-filter',
  hepaFilter: 'HEPA filter',
  carbonFilter: 'carbon filter',
};

/**
 * Switches off the options the capability table says a model lacks, and says
 * so in the log.
 *
 * The services are built from these flags alone (accessories.service.js),
 * which also takes a cached service off when its flag is off. So switching an
 * option off keeps a service that could only show a constant reading out of
 * HomeKit, and removes one an earlier release built. A sensor, light or filter
 * tile the user asked for is then missing, or disappears from an accessory
 * that had it, and only the log can say why. An unmapped model lacks nothing.
 *
 * It runs wherever a model is settled: in Setup for the configured one, and in
 * the handler for one the device named on an earlier run, which Setup cannot
 * see.
 *
 * @param {Record<string, any>} device the shaped device config, changed in place
 * @param {string | undefined} key the mapped model, or undefined for the default mapping
 */
const leaveOutLacked = (device, key) => {
  const lacks = lackedOptions(key);

  //the options the config left unset follow the model, and are settled again
  //whenever the model is, so the list of them is kept on the device
  if (!device.defaulted) {
    device.defaulted = defaultedOptions.filter((option) => typeof device[option] !== 'boolean');
  }
  for (const option of device.defaulted) {
    device[option] = onByDefault(option, key);
  }

  for (const [option, reason] of Object.entries(DEAD_OPTIONS)) {
    if (device[option] && lacks.includes(option)) {
      const service = LEFT_OUT[option];

      logger.warn(
        service ? `${reason(key)} The plugin leaves the ${service} out of HomeKit.` : reason(key),
        device.name
      );
      device[option] = false;
    }
  }
};

/**
 * Resolves which command set a device runs on, and says so in the log.
 *
 * The model field selects the speed and register maps, so a device quietly
 * running on the default mapping is a device whose controls may do nothing at
 * all. That has to be visible in the log rather than inferred from behaviour,
 * and where the model can be recovered from the device name it is better to
 * drive the device correctly and say why than to be right about the config.
 *
 * @param {{ name: string, model: string, sleepSpeed?: boolean, allergicFunc?: boolean, humidifier?: boolean,
 *   light?: boolean, temperature?: boolean, humidity?: boolean, preFilter?: boolean, hepaFilter?: boolean,
 *   carbonFilter?: boolean }} device
 * @returns {string | undefined} the mapped model, or undefined for the default mapping
 */
const announceModel = (device) => {
  const { key, source, nameSuggests } = resolveModel(device);

  if (source === 'name') {
    logger.warn(
      `"${key}" in the device name looks like a model ID, and no model is configured. ` +
        `Using the ${key} command set. Move it to the model field to silence this.`,
      device.name
    );
  } else if (nameSuggests) {
    logger.warn(
      `The device name mentions ${nameSuggests}, but the model is set to ${key}. ` + `Using the ${key} command set.`,
      device.name
    );
  }

  leaveOutLacked(device, key);

  if (key) {
    logger.info(`Using the ${key} command set.`, device.name);
  } else if (device.model === Config.DEFAULT_MODEL) {
    //`model` is never empty by the time it gets here: Config substitutes a
    //placeholder for HomeKit to display. Quoting that back at a user who left
    //the field alone reads as though they had typed it, in exactly the case
    //this message exists to help with
    logger.info(
      'No model is configured, using the default command set. ' +
        'If the controls do not work, set the model to the ID printed on your device.',
      device.name
    );
  } else {
    logger.info(
      `No dedicated mapping for model "${device.model}", using the default command set. ` +
        'If the controls do not work, set the model to the ID printed on your device.',
      device.name
    );
  }

  return key;
};

//what a devices entry that is not a device actually is, in words a user can
//match against their config.json
const describeEntry = (entry) => {
  if (entry === null) {
    return 'null';
  }

  if (entry === undefined) {
    return 'empty';
  }

  if (Array.isArray(entry)) {
    return 'a list';
  }

  return typeof entry === 'object' ? 'a single object' : `a ${typeof entry}`;
};

//not async on purpose. didFinishLaunching does not await this, so a throw from
//an async function would escape its try/catch as an unhandled rejection
const Setup = (deviceMap, devices, generateUUID) => {
  if (!Array.isArray(devices)) {
    logger.warn(
      `The devices setting should be a list of devices, but it is ${describeEntry(devices)}. ` +
        'No devices will be set up.'
    );
    return;
  }

  //which device already holds each host and port. these purifiers serve one
  //connection at a time, so a second accessory on the same device would fight
  //the first for it and leave both stalling. hostnames are case insensitive
  const hosts = new Map();
  const hostKey = (device) => `${device.host.toLowerCase()}:${device.port}`;

  for (const device of deviceMap.values()) {
    hosts.set(hostKey(device), device.name);
  }

  for (const [index, deviceConfig] of devices.entries()) {
    if (typeof deviceConfig !== 'object' || deviceConfig === null || Array.isArray(deviceConfig)) {
      logger.warn(
        `Entry ${index + 1} in devices is not a device (it is ${describeEntry(deviceConfig)}). ` +
          'This entry will be skipped.'
      );
      continue;
    }

    let error = false;
    const device = Config(deviceConfig);

    if (!device.active) {
      //an accessory that disappeared from HomeKit because this got unticked
      //otherwise leaves no trace at all in the log
      logger.info('Not active in the config, so it will not be exposed to HomeKit.', device.name);
      error = true;
    } else if (!device.name) {
      logger.warn('One of the devices has no name configured. This device will be skipped.');
      error = true;
    } else if (typeof device.name !== 'string') {
      //the accessory's identity is derived from the name, which only takes
      //text. a name written without quotes would throw there, and one throw
      //ends the setup of every device listed after it
      logger.warn(
        `The name of entry ${index + 1} in devices is not text (it is ${describeEntry(device.name)}). ` +
          'Put the name in quotes. This device will be skipped.'
      );
      error = true;
    } else if (!device.host) {
      if (deviceConfig.host) {
        logger.warn('The configured ip/host for this device is invalid. This device will be skipped.', device.name);
      } else {
        logger.warn('There is no ip/host configured for this device. This device will be skipped.', device.name);
      }
      error = true;
    }

    if (!error) {
      const uuid = generateUUID(device.name);

      if (deviceMap.has(uuid)) {
        logger.warn('Multiple devices are configured with this name. Duplicate devices will be skipped.', device.name);
      } else if (hosts.has(hostKey(device))) {
        logger.warn(
          `This device has the same ip/host and port (${device.host}:${device.port}) as ` +
            `"${hosts.get(hostKey(device))}". The device accepts one connection at a time, ` +
            'so this device will be skipped.',
          device.name
        );
      } else {
        logger.info('Initializing device...', device.name);
        device.modelKey = announceModel(device);

        deviceMap.set(uuid, device);
        hosts.set(hostKey(device), device.name);
      }
    }
  }
};

Setup.leaveOutLacked = leaveOutLacked;

module.exports = Setup;
