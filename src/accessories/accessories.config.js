'use strict';

const logger = require('../utils/logger');
const { validHost, validPort, validRefreshInterval, validFilterChangeThreshold } = require('../utils/utils');

//what HomeKit shows as the model when the field is empty. It is a placeholder,
//not a model ID, so anything that reads `model` to decide something has to be
//able to tell it apart from a value the user actually typed
const DEFAULT_MODEL = 'Air Purifier';

//an option that follows the model unless the config chooses: true or false
//when it says so, undefined otherwise, for accessories.setup.js to settle.
//Unset is what the Automatic choice saves; "auto" and null mean the same when
//written by hand. Anything else warns and follows the model too
const chosen = (option, value) => {
  if (typeof value === 'boolean') {
    return value;
  }
  if (value !== undefined && value !== null && value !== 'auto') {
    logger.warn(`Invalid ${option} ${shown(value)} configured, following the model instead.`);
  }
  return undefined;
};

//a hand-written value as text for a warning. Template coercion throws on some
//shapes, such as { "toString": null }, and Config runs for every device with no
//catch around it, so one bad value would stop the rest being set up. The value
//comes from config.json, and JSON.stringify cannot throw on anything parsed
//from JSON
const shown = (value) => JSON.stringify(value);

const Config = (deviceConfig) => {
  return {
    //enabled unless it says otherwise, the same idiom the platform log flags
    //use. The config UI writes this key on every device it saves, so the only
    //config that reaches here without one was written by hand, where a device
    //someone listed and never activated is far more likely an oversight than an
    //intent
    active: deviceConfig.active !== false,
    name: deviceConfig.name,
    manufacturer: deviceConfig.manufacturer || 'Philips',
    model: deviceConfig.model || DEFAULT_MODEL,
    serialNumber: deviceConfig.serialNumber || '000000',
    //whether the user typed the two values above or the defaults were applied.
    //The device's own model and serial number fill in only the defaults, and the
    //shaped values alone cannot say which they are: typing the placeholder text
    //is still choosing it. 000000 is the exception, because the settings panel
    //used to write it into every device it saved, so nobody chose it
    modelSet: Boolean(deviceConfig.model),
    serialNumberSet: Boolean(deviceConfig.serialNumber) && deviceConfig.serialNumber !== '000000',
    host: validHost(deviceConfig.host),
    port: validPort(deviceConfig.port),
    refreshInterval: validRefreshInterval(deviceConfig.refreshInterval),
    filterChangeThreshold: validFilterChangeThreshold(deviceConfig.filterChangeThreshold),
    light: deviceConfig.light || false,
    temperature: deviceConfig.temperature || false,
    humidity: deviceConfig.humidity || false,
    humidifier: deviceConfig.humidifier || false,
    allergicFunc: deviceConfig.allergicFunc || false,
    sleepSpeed: deviceConfig.sleepSpeed || false,
    airQuality: chosen('airQuality', deviceConfig.airQuality),
    preFilter: chosen('preFilter', deviceConfig.preFilter),
    carbonFilter: chosen('carbonFilter', deviceConfig.carbonFilter),
    hepaFilter: chosen('hepaFilter', deviceConfig.hepaFilter),
  };
};

Config.DEFAULT_MODEL = DEFAULT_MODEL;

module.exports = Config;
