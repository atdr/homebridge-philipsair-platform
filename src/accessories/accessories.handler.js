'use strict';

const { execFile, spawn } = require('child_process');

const logger = require('../utils/logger');
const { hapNumber, airQualityLevel } = require('../utils/utils');
const { DEFAULT_BINARY } = require('../utils/preflight');
const modelConfig = require('./accessories.models');
const { leaveOutLacked } = require('./accessories.setup');
const {
  resolveModel,
  identifyModel,
  readsStatus,
  looksLikeRegisters,
  detectDialect,
  deviceDetails,
  accessoryInformation,
} = modelConfig;

//status lines are small JSON objects; anything beyond this is a misbehaving
//device or CLI streaming data without newlines
const MAX_STDOUT_BUFFER = 1024 * 1024;

//the observe stream is torn down and respawned once the device has been silent
//for this long. this is an *idle* timer, reset by every status line, and it is
//a *fault* detector, not a poll: the refresh below is what keeps an idle device
//fresh, so this only has to be longer than a refresh cycle can legitimately take
const STALL_TIMEOUT = 300 * 1000;

//the same timer while the device reports itself switched off, when silence is
//normal rather than a fault: an AC0850 held on a single uninterrupted
//subscription answered nothing for 25 minutes and then resumed on its own, so
//no constant makes the short timeout right for this case and restarting the
//stream demonstrably does not elicit an answer. This is only a backstop against
//a subscription that died without anyone noticing, which is why it is far
//longer than the measured silence rather than tuned to it
const OFF_STALL_TIMEOUT = 30 * 60 * 1000;

//how long after a reading the plugin asks for another one, by re-subscribing.
//not derived from any device measurement: it is what v1.1.0's fixed 60s process
//lifetime did accidentally, on every model, for years. a device that pushes on
//its own faster than this never triggers it
const REFRESH_INTERVAL = 60 * 1000;

//how long a subscription opened while HomeKit shows No Response is given to be
//answered before an answered write may replace it (issue #214). A device back
//from a power cut answered fresh subscriptions in 17 s and 39 s, and one at
//startup in 38 s, so a younger one may simply not have been answered yet
const RESUBSCRIBE_GRACE = 30 * 1000;

//how fast the estimate of what re-subscribing costs follows the last refresh,
//as the weight given to a new reading. deliberately asymmetric: a refresh that
//cost more than expected is evidence, while one answered cheaply may be luck,
//and #71 established that on this hardware the expensive mistake is being too
//eager. So the estimate rises quickly and falls slowly, settling above the mean
//rather than on it, which errs toward leaving a working stream alone
const REFRESH_COST_RISE = 0.5;
const REFRESH_COST_FALL = 0.125;

//how long a `set` is given before it is killed. aioairctrl opens a session
//before sending its fire-and-forget packet, and that handshake has no timeout
//of its own: against a host that never answers it waits indefinitely, measured
//here as no output and no exit at 180s and again at 900s. Without a cap the
//promise never settles, the onSet never returns, and the Python child is
//stranded for the life of the Homebridge run (issue #77). Generous next to a
//`set` that works, which answers in well under a second even from a purifier
//that had been silent for the best part of an hour
//
//HAP's own write-handler timeout, not something this repo can import
//(hap-nodejs is not a dependency, per the zero-runtime-dependency rule):
//verified against an installed copy as Accessory.TIMEOUT_WARNING (3000) +
//Accessory.TIMEOUT_AFTER_WARNING (6000). Above this, HAP gives up on its own
//and reports "didn't respond at all" regardless of what the setter promise
//does (issue #83)
const HAP_WRITE_HARD_TIMEOUT = 9 * 1000;
//SET_TIMEOUT is deliberately kept ABOVE HAP_WRITE_HARD_TIMEOUT, not below it.
//A cap below HAP's cutoff (tried in #85 at 8s) makes revertOptimisticUpdate
//fire while HomeKit's own write is still open. HomeKit disregards an event on
//the characteristic it is currently writing but accepts events on the others,
//so such a revert lands half applied: Active is dropped, CurrentAirPurifierState
//is taken, and the swallowed setter error then commits Active against it. That
//contradiction is what stranded the tile on "Turning off..." indefinitely
//(issue #86). Sitting above the cutoff means HAP has already timed out and
//rolled Active back on its own, leaving this to repair only
//CurrentAirPurifierState, which HAP never wrote and so cannot roll back.
//Measured on an AC0850: a transitional spinner from HAP's 9s until this fires
//at 12s. The Not Responding badge outlives it and clears on the next read,
//which is correct, since the device really did not answer
const SET_TIMEOUT = HAP_WRITE_HARD_TIMEOUT + 3 * 1000;

//default FilterLifeLevel (percent) at or below which HomeKit is asked for a
//filter change, so the prompt comes before the filter is exhausted (issue
//#161). Overridden per device by filterChangeThreshold (issue #182)
const FILTER_CHANGE_THRESHOLD = 10;

//delay before respawning a stream that ended
const RESTART_DELAY = 5 * 1000;

//longer delay when the binary could not be executed at all, since retrying
//quickly cannot fix a missing or unrunnable command
const SPAWN_ERROR_RESTART_DELAY = 30 * 1000;

//how much of a failing process's stderr is kept so that it can be reported.
//aioairctrl's tracebacks are what tell a user their Python install is broken
const MAX_STDERR_CAPTURE = 4 * 1024;

//Python logging's default record format, 'LEVEL:logger.name:message'. with
//'cliDebug' enabled the plugin passes -D and aioairctrl writes its whole debug
//log to stderr, so the stream carries progress as well as faults: 'syncing' is
//not a diagnosis and must never be reported as one. records at WARNING and
//above are kept, since those are the CLI reporting a problem in its own words,
//and those arrive without -D
const CLI_PROGRESS_LINE = /^(DEBUG|INFO):[^\s:]*:/;

//consecutive polls returning nothing before the plugin escalates from a debug
//line to a warning. a single dropped stream is normal; a run of them is not
const FAILURE_ESCALATION_THRESHOLD = 3;

//how long a write stays pending, over and above two refresh cycles: one for the
//device to answer the write, one for it to answer the resend. a write still
//unconfirmed when this expires is only reported if the device actually answered
//and disagreed; silence means this model answers more slowly than the refresh
//cycle assumes, which is a freshness problem rather than a lost command
const VERIFY_WINDOW_MARGIN = 180 * 1000;

//floor for the same, so switching the refresh off does not switch verification
//off with it
const VERIFY_WINDOW_MIN = 300 * 1000;

//resends of a write the device answered and did not apply, before the user is
//told. one lost packet is unremarkable; two in a row is worth a warning
const MAX_WRITE_RETRIES = 1;

//how long after a command goes out before the device's answers start counting
//as answers to it. A `set` is one unacknowledged packet, and a status push
//already being composed when it lands still carries the old value, so it is
//evidence about neither the write nor the resend. Measured on an AC0850: a
//resend at 02:19:31 was contradicted by a push a second later and confirmed by
//the next one in the same second, which on the last attempt is the difference
//between silence and a warning telling the user to go and check their network
//(issue #77). Small next to every other horizon here, and the device pushes
//every 6 to 40 seconds, so it costs at most one skipped push
const WRITE_SETTLE = 3 * 1000;

//how long a setter waits for a companion write before sending alone. HomeKit
//delivers a scene's characteristics as separate onSet calls, and measurement
//on an AC0850 found them roughly a second apart with #78's queue in force,
//but that gap was the queue waiting for the first process to exit, not late
//delivery: every setter line was timestamped the same second. A purifier that
//received a power-on and a speed write a second apart applied the first and
//silently dropped the second three times in four (issue #82), so this window
//exists to catch them before they are ever split into two commands
const WRITE_COALESCE_WINDOW = 75;

//how long a RotationSpeed write waits for the slider to settle. Dragging the
//slider in the Home app sends the steps it passes through, then the last one,
//and every write makes the purifier beep; on the AC0850 the lowest step is
//Sleep, so a drag from Sleep to the Auto step sent Sleep, then Auto (issue
//#150). A tap cannot be told from the start of a drag, so every speed waits
//this long and only the last value goes out: a tap costs this much latency, a
//drag one command. Only speeds wait, and while one does the coalescing batch
//waits with it, so a scene's power-on still goes out with its speed (#82)
const SPEED_DEBOUNCE_WINDOW = 350;

//how readily a queued write gives way to another write in the same coalescing
//window that sets one of its keys. A write is dropped when one on a lower
//level claims a key it sets; writes on the same level are all kept. see
//queueWrite
const YIELD = Object.freeze({
  //what the user asked for outright: Active, Auto, the child lock
  never: 0,
  //a speed, which an Auto in the same scene overrides, and RotationSpeed 0's
  //implied power-off, which a real power write overrides
  toDirect: 1,
  //Manual's restore of the last speed, which any speed in the same scene replaces
  always: 2,
});

/**
 * A write waiting for the device to confirm it. `since` is the transmission
 * horizon, `recordedAt` the moment the user asked for it: the first decides
 * which statuses count as evidence, the second anchors both deadlines.
 *
 * @typedef {{ expected: unknown, args: string[], attempts: number, since: number,
 *   recordedAt: number, knownOff: boolean, window: number, blindResent: boolean, token: number }} PendingWrite
 */

//the services accessories.service.js hands over, by the field each is kept in
const SERVICE_FIELDS = /** @type {const} */ ([
  'purifierService',
  'airQualityService',
  'preFilterService',
  'carbonFilterService',
  'hepaFilterService',
  'humidifierService',
  'wickFilterService',
  'temperatureService',
  'humidityService',
  'lightService',
]);

/** @typedef {typeof SERVICE_FIELDS[number]} ServiceField */

//the dialect names used in log messages
const DIALECT_NAMES = { dashed: 'dashed', dashless: 'dash-less' };

/** @param {string | undefined} dialect */
const dialectName = (dialect) => (dialect && DIALECT_NAMES[dialect]) || String(dialect);

/**
 * What a status says about the device, as one phrase for the log: model as
 * printed, regional suffix, Wi-Fi firmware and register dialect, whichever it
 * reports. Empty when it reports none of them.
 *
 * @param {{ model?: string, region?: string, wifiVersion?: string }} details
 * @param {string | undefined} dialect
 */
const describeDevice = ({ model, region, wifiVersion }, dialect) =>
  [
    model && `model ${model}`,
    region && `region ${region}`,
    wifiVersion && `Wi-Fi firmware ${wifiVersion}`,
    dialect && `${dialectName(dialect)} registers`,
  ]
    .filter(Boolean)
    .join(', ');

//a `set` cut off because the device never answered its handshake, told apart
//from a command the CLI refused or could not run (issue #214)
class DeviceUnreachableError extends Error {}

class Handler {
  constructor(api, accessory) {
    this.api = api;
    this.accessory = accessory;

    this.shutdown = false;
    this.airControl = null;
    this.processTimeout = null;
    this.restartTimeout = null;
    this.stdoutBuffer = '';
    this.stderrBuffer = '';
    //the tail of the last stderr chunk, which may stop mid-line
    this.stderrPartial = '';
    this.receivedData = false;
    this.stalled = false;
    //whether the stall that ended the stream was the long off-state backstop,
    //which is a teardown the plugin chose rather than a fault to report
    this.stalledWhileOff = false;
    this.spawnFailed = false;
    this.refreshing = false;
    this.pollFailures = 0;
    //which kind of failure ('spawn' | 'stop' | 'exit' | 'stall') has already been
    //warned about, so a retry loop stays quiet without hiding a *different* failure
    /** @type {'spawn' | 'stop' | 'exit' | 'stall' | null} */
    this.loggedFailureKind = null;
    //the same brake for unparseable output, which arrives per line rather than
    //per process and so has its own latch
    this.loggedParseFailure = false;
    //writes waiting for the device to confirm them, keyed by the generic status
    //key each one sets. see recordWrite
    /** @type {Map<string, PendingWrite>} */
    this.pendingWrites = new Map();
    //identifies which recordWrite call a pending entry came from, so
    //markWriteSent/abandonWrite can tell a write apart from a same-command
    //retry that has since overwritten it in pendingWrites (issue #83)
    this.writeSeq = 0;
    this.verifyTimeout = null;
    this.refreshTimeout = null;
    //when the last refresh killed the stream, so the reading that answers the
    //replacement subscription can be priced. null once that price is known
    /** @type {number | null} */
    this.refreshKilledAt = null;
    //when the current observe subscription was opened, so an answered `set`
    //can tell whether it was opened while the device was away (issue #214)
    /** @type {number | null} */
    this.subscribedAt = null;
    //which subscription is current, and the one a `set` last went unanswered on
    this.subscription = 0;
    /** @type {number | null} */
    this.missedOnSubscription = null;
    this.deviceBack = false;
    //writes queued and not yet settled, and sequences of them still under way
    this.writesQueued = 0;
    this.writeSequences = 0;
    //whether a dry spell is under way: set by a reading with the tank empty and
    //cleared only by one reporting water, so the Auto write it triggers goes
    //out once per dry spell (#175)
    this.tankWasEmpty = false;
    //what the refresh has learned re-subscribing to this device costs, in ms.
    //null until a refresh has been priced, when the configured interval stands
    //in: it is what the plugin waits having measured nothing. see adaptRefresh
    /** @type {number | null} */
    this.refreshCost = null;
    //when the stream last produced a line, which outlives the stream that
    //produced it: the stall deadline is measured from a *reading*, and every
    //stall after a teardown is judged on a stream that has answered nothing yet
    /** @type {number | null} */
    this.lastReadingAt = null;
    //when the stall detector last tore the stream down. a stall that has been
    //acted on is spent, so the next deadline runs from here rather than from a
    //reading that may now be hours old. see stallDelay
    /** @type {number | null} */
    this.lastStallAt = null;
    //whether an unapplied write has already been warned about, so an automation
    //that keeps failing reports once rather than on every cycle
    this.loggedWriteFailure = false;
    //whether HomeKit is being told the device cannot be reached. Set when a poll
    //failure escalates and cleared by the next parsed status. see markUnreachable
    this.unreachable = false;
    this.obj = {};

    //the HomeKit services this handler updates, handed over by
    //accessories.service.js. see useServices
    this.purifierService = null;
    this.airQualityService = null;
    this.preFilterService = null;
    this.carbonFilterService = null;
    this.hepaFilterService = null;
    this.humidifierService = null;
    this.wickFilterService = null;
    this.temperatureService = null;
    this.humidityService = null;
    this.lightService = null;

    //instance fields rather than bare constants so tests can shorten the waits
    this.stallTimeout = STALL_TIMEOUT;
    this.offStallTimeout = OFF_STALL_TIMEOUT;
    this.restartDelay = RESTART_DELAY;
    this.spawnErrorRestartDelay = SPAWN_ERROR_RESTART_DELAY;
    this.maxWriteRetries = MAX_WRITE_RETRIES;

    const configuredThreshold = this.accessory.context.config.filterChangeThreshold;
    this.filterChangeThreshold = configuredThreshold === undefined ? FILTER_CHANGE_THRESHOLD : configuredThreshold;

    const configuredInterval = this.accessory.context.config.refreshInterval;
    this.refreshInterval = (configuredInterval === undefined ? REFRESH_INTERVAL / 1000 : configuredInterval) * 1000;

    //a write is answered by the same stream everything else is: one refresh
    //cycle for the device to report it, another for the resend, plus margin
    this.verifyWindow = Math.max(2 * this.refreshInterval + VERIFY_WINDOW_MARGIN, VERIFY_WINDOW_MIN);

    const config = this.accessory.context.config;

    //modelKey is stamped on by accessories.setup.js, which resolves it once and
    //reports what it found; resolving again covers a config built directly
    this.modelKey = config.modelKey || resolveModel(config).key;
    this.mappingChecked = false;

    //a model this device identified itself as on an earlier run, adopted only
    //where nothing in the config names one. It cannot be applied mid-stream:
    //`unsupported` decides which HomeKit services accessories.service.js
    //builds, and that happens once, immediately after this constructor
    if (!this.modelKey && this.accessory.context.detectedModel) {
      this.modelKey = this.accessory.context.detectedModel;
      config.modelKey = this.modelKey;
      //not "no model is configured": this branch is also taken when a model is
      //configured that no mapping covers, and accessories.setup.js has already
      //reported which of the two it was
      logger.info(
        `Using the ${this.modelKey} command set instead of the default, ` +
          "detected from this device's own status on an earlier run.",
        this.accessory.displayName
      );
      //accessories.setup.js gated the options on the model it resolved, which
      //was none, so the model adopted here has to be gated before the services
      //are built from the flags
      leaveOutLacked(config, this.modelKey);
    }

    //the register dialect this device spoke on an earlier run, for a model that
    //ships more than one. Applied here for the same reason a detected model
    //is: the speed steps and `unsupported` shape the services built next. It
    //is not stamped on the config, which stays exactly what the user wrote.
    //It is recorded with the model it was judged against and applied to that
    //model only, after any detected model above has been adopted, so a config
    //or detection naming another model since never inherits it
    const recorded = this.accessory.context.detectedDialect;
    const detectedDialect = recorded && recorded.model === this.modelKey ? recorded.dialect : undefined;
    const {
      speeds,
      keyMaps,
      valueMaps,
      divisors,
      modeMaps,
      alsoAuto,
      fanLevel,
      autoWrite,
      extraSetFlags,
      unsupported,
      dialect,
      dialects,
    } = modelConfig({ ...config, modelKey: this.modelKey, dialect: detectedDialect });
    this.dialect = dialect;
    this.dialects = dialects;

    if (detectedDialect && dialect === detectedDialect && dialects.length && dialect !== modelConfig(config).dialect) {
      logger.info(
        `Using the ${dialectName(dialect)} ${this.modelKey} command set, ` +
          "detected from this device's own status on an earlier run.",
        this.accessory.displayName
      );
    }

    this.speeds = speeds;
    //the slider's steps when the model reports its fan's actual level, see
    //accessories.models.js
    this.fanLevel = fanLevel;
    this.keyMaps = keyMaps;
    this.valueMaps = valueMaps;
    this.divisors = divisors;
    this.modeMaps = modeMaps;
    //automatic states that read as Auto but are never written (see the
    //accessories.models.js header)
    this.alsoAuto = alsoAuto;
    this.autoWrite = autoWrite;
    //index into speeds of the last manual step the device was in or was set
    //to. Auto is not a speed on any model, so the slider reads this step while
    //in Auto (0% would mean off) and Manual restores it. The first step until
    //one is known
    this.lastManualSpeed = 0;
    this.extraSetFlags = extraSetFlags;
    this.unsupported = new Set(unsupported);

    //how long a `set` is given before it is killed. an instance field for the
    //same reason the verification windows are: so a test can shorten it
    this.sendTimeout = SET_TIMEOUT;

    //how long the device is given to process a command before its answers count
    //as answers to it. an instance field for the same reason
    this.writeSettle = WRITE_SETTLE;

    //tail of the queue that keeps `set` commands from overlapping. see sendCMD
    /** @type {Promise<void>} */
    this.writeQueue = Promise.resolve();

    //how long a setter waits for a companion write before sending alone. an
    //instance field for the same reason the other windows are: so a test can
    //shorten it. see queueWrite
    this.writeCoalesceWindow = WRITE_COALESCE_WINDOW;
    //writes waiting for a companion, and the timer that will flush them. see
    //queueWrite
    /** @type {{ cmds: string[], expectations: Record<string, unknown>, extraFlags: string[], yielding: number, onYield?: (winner: number) => void, resolve: (sent: boolean) => void, reject: (err: unknown) => void }[]} */
    this.writeBatch = [];
    this.writeBatchTimeout = null;

    //how long a RotationSpeed write waits for a newer one. an instance field
    //for the same reason: so a test can shorten it. see setPurifierRotationSpeed
    this.speedDebounceWindow = SPEED_DEBOUNCE_WINDOW;
    //the speed waiting out that window, if any: its value, the registers it
    //writes, its timer, and how to send it now
    /** @type {{ value: number, target: Record<string, unknown> | undefined, timer: NodeJS.Timeout, fire: () => void } | null} */
    this.pendingSpeed = null;
    //the registers the last slider write that went out asked for. see
    //speedAlreadyRequested
    /** @type {Record<string, unknown> | undefined} */
    this.lastSpeedTarget = undefined;

    this.binary = this.accessory.context.config.aioairctrlPath || DEFAULT_BINARY;
    this.args = [
      '-H',
      this.accessory.context.config.host,
      '-P',
      String(this.accessory.context.config.port),
      this.accessory.context.config.cliDebug ? '-D' : '',
    ].filter((cmd) => cmd);
  }

  /**
   * Why the binary could not be executed, in the user's terms. ENOENT and
   * EACCES arrive through the same code paths but have nothing in common:
   * one means install it, the other means it is already there and the
   * Homebridge user may not run it. Reporting both as "not found" sends half
   * the readers after an install that is working.
   *
   * @param {string} [code] the errno from the failed spawn
   * @returns {Error}
   */
  unrunnableBinaryError(code) {
    if (code === 'EACCES' || code === 'EPERM') {
      return new Error(
        `${this.binary} exists but could not be executed. Check its ownership and permissions ` +
          `('ls -l ${this.binary}'), and that the Homebridge user may run it (see README Troubleshooting).`
      );
    }

    return new Error(
      `${this.binary} not found. Install it with 'pipx install aioairctrl' and make sure the Homebridge user can run it, or set 'aioairctrlPath' in the platform config to its full path (see README).`
    );
  }

  /**
   * A device that did not answer the session handshake a `set` needs, in the
   * user's terms. Named separately from unrunnableBinaryError because the two
   * send readers in opposite directions: one is the install, the other is
   * everything between Homebridge and the purifier.
   *
   * @returns {Error}
   */
  unreachableDeviceError() {
    const { host, port } = this.accessory.context.config;

    return new DeviceUnreachableError(
      `${this.binary} got no answer from ${host}:${port} within ${this.sendTimeout / 1000}s and was stopped. ` +
        `The device may be powered off at the mains, on another network, or at a different address (see README Troubleshooting).`
    );
  }

  /**
   * Runs one `set`. Everything goes through sendCMD rather than here, so that
   * no two of these are ever in flight at once.
   *
   * @param {string[]} args
   * @returns {Promise<void>}
   */
  runCMD(args) {
    //logged as it goes out rather than as it is queued, so the log still says
    //what was on the wire and when
    logger.debug(`CMD: ${this.binary} ${args.join(' ')}`, this.accessory.displayName);

    return new Promise((resolve, reject) => {
      execFile(this.binary, args, { timeout: this.sendTimeout }, (err, stdout, stderr) => {
        if (err) {
          const code = /** @type {NodeJS.ErrnoException} */ (err).code;
          const unrunnable = code === 'ENOENT' || code === 'EACCES' || code === 'EPERM';

          if (unrunnable) {
            return reject(this.unrunnableBinaryError(code));
          }

          //a command killed on the timeout above is a device that cannot be
          //reached, not an install that cannot run. execFile's own message for
          //it names only the command line, which reads like the latter
          if (/** @type {{ killed?: boolean }} */ (err).killed) {
            return reject(this.unreachableDeviceError());
          }

          return reject(err);
        }

        logger.debug(stderr, this.accessory.displayName);

        //a `set` the CLI refuses is not a non-zero exit: aioairctrl prints its
        //complaint on *stdout* ("Cannot encode value 'P' as int"), drops the
        //write and still exits 0. a successful `set` prints nothing at all, so
        //anything here is the command being rejected rather than sent
        const rejection = args.includes('set') ? stdout.toString().trim() : '';

        if (rejection) {
          return reject(new Error(`${this.binary} rejected the command: ${rejection}`));
        }

        resolve();
      });
    });
  }

  /**
   * Sends a command, never at the same time as another one.
   *
   * These purifiers serve **one connection at a time**, and the plugin already
   * holds one for status-observe, so a second `set` running alongside a first
   * is contention rather than throughput. Issue #77 measured it: at a device
   * that had been silent for around 40 minutes, two `set` processes fired in
   * the same second lost the wake-up 3 times in 4, while the same commands sent
   * one after another were answered within a second, twice out of twice. The
   * one concurrent pair that did land went to a device that was already awake.
   *
   * Nothing changes on the wire. The same commands with the same flags are sent
   * in the same order, just spaced, which is why this is safe on models nobody
   * here can test.
   *
   * The cosmetic light writes queue with the rest. One connection at a time is
   * a property of the device, not of how much the write matters, and a
   * brightness drag currently races dozens of processes at it. The cost is that
   * a long drag can hold up a command issued behind it.
   *
   * @param {string[]} args
   * @returns {Promise<void>}
   */
  sendCMD(args) {
    const run = () => {
      //the subscription the send went out on, not the one current when it
      //times out: a stall restart can open a new one meanwhile
      const subscription = this.subscription;

      return this.runCMD(args).then(
        () => this.noteWriteAnswered(),
        (err) => {
          this.noteWriteMissed(err, subscription);
          throw err;
        }
      );
    };
    //`then(run, run)` rather than a chained catch: one command failing must not
    //stop the next from being attempted, and must not leave a rejection sitting
    //unhandled on the tail
    const queued = this.writeQueue.then(run, run);

    this.writeQueue = queued.catch(() => {});

    this.writesQueued += 1;
    this.writeQueue.then(() => {
      this.writesQueued -= 1;
      this.resubscribeIfBack();
    });

    return queued;
  }

  /**
   * Runs a sequence of writes that has to reach the device in order with
   * nothing in between, such as a scene's settings with its power-on last.
   * Each write is queued only once the one before it settles, so the queue
   * itself can be momentarily empty mid-sequence; this marks the whole span,
   * so `resubscribeIfBack` waits for the end of it.
   *
   * @template T
   * @param {() => Promise<T>} send
   * @returns {Promise<T>}
   */
  async inWriteSequence(send) {
    this.writeSequences += 1;

    try {
      return await send();
    } finally {
      this.writeSequences -= 1;
      this.resubscribeIfBack();
    }
  }

  /**
   * Notes a `set` the device did not answer, for `noteWriteAnswered`, against
   * the subscription it was sent on. A send that started on an earlier one and
   * timed out after a stall restart says nothing about the new one.
   *
   * @param {unknown} err
   * @param {number} subscription
   */
  noteWriteMissed(err, subscription) {
    if (err instanceof DeviceUnreachableError) {
      this.missedOnSubscription = subscription;
    }
  }

  /**
   * Notes a `set` the device answered while the stream has produced nothing,
   * when there is reason to think the stream was opened while the device was
   * away (issue #214). Status arrives only on the observe subscription, and one
   * opened against a device that was off at the mains is never answered: it
   * used to sit until the stall timer, up to `STALL_TIMEOUT` later, however
   * long ago a write had proved the device was back.
   *
   * Two signs count: a write on this same subscription that the device did not
   * answer, or HomeKit already showing No Response with a subscription old
   * enough that it should have been answered (`RESUBSCRIBE_GRACE`).
   *
   * Never on a stream that is producing readings: on the AC0850 re-subscribing
   * is the expensive operation, 140 s at the median to answer a replacement
   * subscription against ~9 s on one left alone (#71). Nor on a device known to
   * be off, which answers only now and then and has its own stall regime.
   */
  noteWriteAnswered() {
    if (this.receivedData || this.deviceKnownOff() || this.subscribedAt === null) {
      return;
    }

    const missedHere = this.missedOnSubscription === this.subscription;
    const staleWhileUnreachable = this.unreachable && Date.now() - this.subscribedAt >= RESUBSCRIBE_GRACE;

    if (missedHere || staleWhileUnreachable) {
      this.deviceBack = true;
    }
  }

  /**
   * Replaces the observe subscription once a write has proved the device is
   * back (see `noteWriteAnswered`) and every write has gone out, including the
   * rest of a sequence whose next write is not queued yet (`inWriteSequence`),
   * a batch still waiting out its coalescing window, and a slider value still
   * in its debounce (`pendingSpeed`): a second
   * handshake arriving while the device wakes can knock it over, so the new
   * subscription goes out after the last write rather than alongside it.
   *
   * Not a refresh. `requestRefresh` prices what a replacement subscription
   * costs, and one replacing a stream that could never be answered says
   * nothing about that, so it would teach the refresh to be more eager than
   * this device can afford. It shares the `refreshing` flag only so the
   * teardown is not counted as a poll failure.
   */
  resubscribeIfBack() {
    //not until every write, and every sequence of them, is through: kept until
    //then rather than dropped
    if (!this.deviceBack || this.writesQueued || this.writeSequences || this.writeBatch.length || this.pendingSpeed) {
      return;
    }

    this.deviceBack = false;

    if (this.receivedData || this.shutdown || this.refreshing || this.restartTimeout || !this.airControl) {
      return;
    }

    logger.debug(
      'The device answered a write but not the subscription opened while it was away, re-subscribing',
      this.accessory.displayName
    );
    //a refresh whose replacement this one supersedes is not priced either: its
    //wait now includes the outage
    this.refreshKilledAt = null;
    this.refreshing = true;
    this.airControl.kill();
  }

  /**
   * Whether every `key=value` element could be sent under `-I`. aioairctrl
   * converts 'true'/'false' to booleans before int(), so those survive -I as
   * 1/0; anything else has to look like a whole number. Lifted out of
   * `setArgs` so `queueWrite` can decide, on the exact same rule, whether
   * merging two writes into one command is safe (issue #82) — the check has
   * to run on the real merged group, never on two already-built `args`
   * arrays, or a merge could silently drop `-I` from a write that needed it.
   *
   * @param {string[]} cmds `key=value` elements from handleCommand
   * @returns {boolean}
   */
  intEncodable(cmds) {
    return cmds.every((cmd) => {
      const value = cmd.slice(cmd.indexOf('=') + 1);
      return value === 'true' || value === 'false' || /^\s*[+-]?\d+\s*$/.test(value);
    });
  }

  /**
   * Builds a `set` invocation. `-I` asks aioairctrl to encode every value in
   * the command as an integer, so it is dropped when any value is not one:
   * applying it to `mode=P` makes the CLI reject the whole command, and a model
   * that needs `-I` for its registers (`extraSetFlags`) can still have keys
   * whose values are words.
   *
   * @param {string[]} cmds `key=value` elements from handleCommand
   * @param {string[]} [extraFlags] flags this specific command asks for
   * @returns {string[]}
   */
  setArgs(cmds, extraFlags = []) {
    const flags = [...new Set([...this.extraSetFlags, ...extraFlags])].filter(
      (flag) => flag !== '-I' || this.intEncodable(cmds)
    );

    return [...this.args, 'set', ...flags, ...cmds];
  }

  /**
   * Queues a write for a short window, in case a companion arrives to merge
   * with. HomeKit delivers a scene's characteristics as separate `onSet`
   * calls, and a purifier serving one write at a time can drop the second of
   * two sent close together even once they are serialised (issue #82). Two
   * writes that arrive inside the window are folded into one `set` where
   * that is safe; a lone write still pays the window before it is sent.
   *
   * Takes the raw `cmds`/`extraFlags` a setter would otherwise have passed to
   * `setArgs` directly, not a built `args` array: the merge decision has to
   * run `setArgs`'s own `intEncodable` check on the real merged group, at
   * flush time, so it can never diverge from what `setArgs` would compute.
   *
   * `yielding` (a YIELD level) is how readily a write gives way when another
   * write in the same window sets one of its keys; the lower level wins and
   * the other is dropped at flush time. RotationSpeed 0 means "off" only by
   * implication, so a scene that switches the purifier on is never undone by
   * a 0% it happened to capture. A speed gives way to Auto, which on the
   * AC0850 is the same register (a scene captured in Auto replays as Auto),
   * and Manual's restore of the last speed gives way to any speed sent with
   * it, since that speed is the one the scene means.
   *
   * `onYield`, when given, is told the YIELD level of the write that took a
   * dropped write's place, before the promise settles.
   *
   * While a RotationSpeed write is waiting out its debounce
   * (`setPurifierRotationSpeed`), the window ending does not flush: the batch
   * is held until that speed joins it and is sent with it. Otherwise a scene's
   * power-on would go out at 75ms and its speed at 350ms, split into two
   * commands, which is the very drop this window exists to prevent (#82).
   *
   * @param {string[]} cmds
   * @param {Record<string, unknown>} expectations
   * @param {string[]} [extraFlags]
   * @param {{ yielding?: number, onYield?: (winner: number) => void }} [options]
   * @returns {Promise<boolean>} false when a yielding write was dropped unsent
   */
  queueWrite(cmds, expectations, extraFlags = [], { yielding = YIELD.never, onYield } = {}) {
    return new Promise((resolve, reject) => {
      this.writeBatch.push({ cmds, expectations, extraFlags, yielding, onYield, resolve, reject });

      if (!this.writeBatchTimeout) {
        this.writeBatchTimeout = setTimeout(() => {
          //held: the waiting speed flushes the batch when it joins (releaseWriteBatch)
          if (!this.pendingSpeed) {
            this.flushWriteBatch();
          }
        }, this.writeCoalesceWindow);
      }
    });
  }

  /**
   * Flushes the batch now, for a debounced speed that has just joined it. Its
   * own window is not waited out again: the debounce already gave every
   * companion write longer than that to arrive.
   */
  releaseWriteBatch() {
    clearTimeout(this.writeBatchTimeout);
    this.writeBatchTimeout = null;

    if (this.writeBatch.length) {
      this.flushWriteBatch();
    }
  }

  /**
   * Sends everything `queueWrite` collected since the last flush, merged into
   * one command where every value in the merged group is integer-encodable,
   * and as separate commands otherwise. A power write is the exception: it
   * always goes alone, after the rest (see below). Never merges by "arrived together"
   * alone: `setHumidifierTargetState`'s `func` (a word) and `rhset` (needs
   * `-I`) would have `-I` silently stripped from the merged command if they
   * were ever coalesced this way, which is why the check runs on `mergedCmds`
   * itself rather than reusing each write's own precomputed flags.
   *
   * Merged expectations are combined last-key-wins. The setters overlap on
   * purpose in three places: a yielding `pwr` from RotationSpeed 0 beside a
   * real `pwr` from Active; a speed beside the purifier mode where the
   * model's speeds carry the mode register (D0310A+D0310C on the AC0850,
   * 'mode' on the AC3036); and Manual's restored speed beside a speed. Each is
   * resolved before merging by the writes' `yielding` levels (see queueWrite),
   * so the merged command never carries a register twice. Two writes on the
   * same level that share a key are not resolved: the setters do not produce
   * that today except a setter racing itself, and the merged command would
   * carry the register twice with one expectation silently dropped. The one
   * exception is an identical write, which is sent once: Auto on the switch
   * and a fan-level Auto step on the slider (`fanLevel`) in the same scene.
   */
  flushWriteBatch() {
    return this.inWriteSequence(() => this.sendWriteBatch());
  }

  /**
   * The body of `flushWriteBatch`, run as one write sequence.
   */
  async sendWriteBatch() {
    const levels = [...new Set(this.writeBatch.map((entry) => entry.yielding))].sort((a, b) => a - b);
    //each claimed key, and the level of the write that claimed it
    /** @type {Map<string, number>} */
    const claimed = new Map();
    const dropped = new Set();

    //lowest level first, and a level's keys are claimed only once the whole
    //level is through, so writes on one level never drop each other
    for (const level of levels) {
      const kept = [];

      for (const entry of this.writeBatch.filter((candidate) => candidate.yielding === level)) {
        const winners = Object.keys(entry.expectations)
          .filter((key) => claimed.has(key))
          .map((key) => /** @type {number} */ (claimed.get(key)));

        if (winners.length) {
          dropped.add(entry);
          entry.onYield?.(Math.min(...winners));
        } else {
          kept.push(entry);
        }
      }

      kept.forEach((entry) => Object.keys(entry.expectations).forEach((key) => claimed.set(key, level)));
    }

    //after the yielding pass, so a 0% still gives way to the power-on it came
    //with even when that power-on is then left out as redundant
    /** @type {Map<string, { resolve: (sent: boolean) => void, reject: (err: unknown) => void }>} */
    const seen = new Map();
    const batch = this.writeBatch
      .filter((entry) => !dropped.has(entry))
      .filter((entry) => this.dropRedundantPowerOn(entry))
      .filter((entry) => {
        //the same write twice is sent once, and both setters get its outcome:
        //Auto on the switch beside a fan-level Auto step on the slider
        //(fanLevel) is one scene asking for Auto in two ways, so if that one
        //send fails, both asked for it (issue #86)
        const command = [...entry.extraFlags, ...entry.cmds].join(' ');
        const first = seen.get(command);

        if (!first) {
          seen.set(command, entry);
          return true;
        }

        const { resolve, reject } = first;
        first.resolve = (sent) => {
          resolve(sent);
          entry.resolve(sent);
        };
        first.reject = (err) => {
          reject(err);
          entry.reject(err);
        };
        return false;
      });
    dropped.forEach((entry) => entry.resolve(false));

    this.writeBatch = [];
    this.writeBatchTimeout = null;

    //a power write is never merged, and goes after the rest. An AC0850 ignores
    //every register merged with a power-on, whether it was off or already on,
    //and comes on in its old mode; sent apart, it applied them in either order.
    //Last is the order orderPowerLast gives a resend, so the two agree (#117)
    const power = batch.filter((entry) => 'pwr' in entry.expectations);
    const rest = batch.filter((entry) => !power.includes(entry));

    await this.sendBatch(rest);
    await this.sendBatch(power);
  }

  /**
   * Sends `flushWriteBatch`'s writes, as one command where they can merge.
   *
   * @param {{ cmds: string[], expectations: Record<string, unknown>, extraFlags: string[], resolve: (sent: boolean) => void, reject: (err: unknown) => void }[]} batch
   */
  async sendBatch(batch) {
    const mergedCmds = batch.flatMap((entry) => entry.cmds);
    const canMerge = batch.length > 1 && this.intEncodable(mergedCmds);

    if (canMerge) {
      const extraFlags = [...new Set(batch.flatMap((entry) => entry.extraFlags))];
      const expectations = Object.assign({}, ...batch.map((entry) => entry.expectations));
      const args = this.setArgs(mergedCmds, extraFlags);

      try {
        await this.sendTracked(args, expectations);
        batch.forEach((entry) => entry.resolve(true));
      } catch (err) {
        batch.forEach((entry) => entry.reject(err));
      }
      return;
    }

    for (const entry of batch) {
      const args = this.setArgs(entry.cmds, entry.extraFlags);

      try {
        await this.sendTracked(args, entry.expectations);
        entry.resolve(true);
      } catch (err) {
        entry.reject(err);
      }
    }
  }

  /**
   * The `key=value` element a power-on is written as, in this model's own
   * register and value: what `handleCommand('pwr', 1)` returns, without its log line.
   */
  powerOnCommand() {
    const value = this.valueMaps.pwr ? this.valueMaps.pwr[1] : 1;

    return `${this.keyMaps.pwr || 'pwr'}=${value}`;
  }

  /**
   * Leaves a power-on out of a queued write when the device already reports
   * itself on. A Home app scene almost always carries Active=1, so the power-on
   * is merged into the same `set` as the scene's speed or mode, and an AC0850
   * that is already on ignores every register merged with it: a scene asking
   * for Sleep left it in Auto, and the resend repeated the same command. The
   * rest of the write goes out alone, as a plain slider change does.
   *
   * Only a power-on, and only to a device whose last status says it is on. A
   * power-off is never redundant in this sense, and a device that is off or has
   * not reported yet still gets the power-on, sent on its own after the rest
   * (see flushWriteBatch). The expectation goes too, so verification neither
   * waits for `pwr` nor resends it.
   *
   * Not while a power write is pending either (`powerWritePending`). After a
   * power-off the device still reports on until its notification arrives, and
   * leaving out a power-on queued in that gap would let the off notification
   * confirm the older request: the purifier would stay off against the latest
   * one. Sent, the power-on replaces the off's expectation in `sendTracked`.
   *
   * @param {{ cmds: string[], expectations: Record<string, unknown>, resolve: (sent: boolean) => void }} entry
   * @returns {boolean} false when nothing is left to send; the entry is then resolved as sent
   */
  dropRedundantPowerOn(entry) {
    if (
      !this.deviceKnownOn() ||
      this.powerWritePending() ||
      !('pwr' in entry.expectations) ||
      Number(entry.expectations.pwr) !== 1
    ) {
      return true;
    }

    const command = this.powerOnCommand();
    logger.debug(`The device already reports it is on, leaving ${command} out`, this.accessory.displayName);

    entry.cmds = entry.cmds.filter((cmd) => cmd !== command);
    entry.expectations = Object.fromEntries(Object.entries(entry.expectations).filter(([key]) => key !== 'pwr'));

    if (!entry.cmds.length) {
      //what was asked for is already true, so the setter succeeded
      entry.resolve(true);
      return false;
    }

    return true;
  }

  /**
   * Whether a power write is still waiting for the device to confirm it,
   * including one whose command has not finished sending: `recordWrite` records
   * it before the send. Until it is resolved, the device reporting on says
   * nothing about where a newer power-on leaves it.
   */
  powerWritePending() {
    return this.pendingWrites.has('pwr');
  }

  /**
   * `powerWritePending`, but not counting the power-on carried by `args`
   * itself, which is the very write a resend of it is checking.
   *
   * @param {string[]} args
   */
  powerWritePendingOtherThan(args) {
    const pending = this.pendingWrites.get('pwr');

    return !!pending && pending.args.join(' ') !== args.join(' ');
  }

  /**
   * The resend-side counterpart of `dropRedundantPowerOn`. Once the device
   * reports on, a power-on still pending is not resent: the reading of on is
   * what it was waiting for. A command that carries other registers beside it
   * (flushWriteBatch no longer merges them in, but a write may be queued that
   * way) has the power-on taken out, and the
   * writes it carries are re-pointed at the command that actually goes out,
   * which is what `writesFor` matches on.
   *
   * @param {string[]} args
   * @returns {string[] | null} the command to resend, or null when nothing but the power-on was in it
   */
  withoutRedundantPowerOn(args) {
    const command = this.powerOnCommand();

    if (!this.deviceKnownOn() || this.powerWritePendingOtherThan(args) || !args.includes(command)) {
      return args;
    }

    const stripped = args.filter((arg) => arg !== command);
    const carried = this.writesFor(args);
    const remaining = stripped.slice(stripped.indexOf('set') + 1).some((arg) => !arg.startsWith('-'));

    logger.debug(`The device already reports it is on, resending without ${command}`, this.accessory.displayName);

    for (const [key, pending] of carried) {
      if (key === 'pwr' || !remaining) {
        //the device reporting on is the very reading the power-on was waiting for
        this.pendingWrites.delete(key);
      } else {
        pending.args = stripped;
      }
    }

    return remaining ? stripped : null;
  }

  /**
   * Checks the mapping in force against what the device actually reports, once
   * per start, on the first status substantial enough to judge.
   *
   * A wrong model is invisible from the plugin's side: the commands are
   * transmitted, the device discards the ones it has no register for, and
   * nothing errors. The device's own status is the one piece of evidence that
   * settles it, and it arrives on the stream anyway. A separate probe is not an
   * option, since these purifiers serve one connection at a time.
   *
   * What is found is recorded on the accessory context rather than acted on
   * here, and picked up by the constructor on the next start. See there for why.
   *
   * @param {Record<string, unknown>} status
   */
  checkModelMapping(status) {
    if (this.mappingChecked) {
      return;
    }

    //devices report only what they have, so a short push is not evidence
    if (Object.keys(status).length < 3) {
      return;
    }

    this.mappingChecked = true;

    const { key, certainty } = identifyModel(status);
    const readable = readsStatus(status, this.keyMaps);
    const spoken = detectDialect(status);
    const details = deviceDetails(status);
    const reported = describeDevice(details, spoken);

    if (reported) {
      logger.debug(`This device reports ${reported}.`, this.accessory.displayName);
    }

    //a device naming another model settles that first. Short of that, a
    //status in this model's other dialect is not a wrong model, though it
    //fingerprints as one: the dialects share registers across models
    if (!(key && key !== this.modelKey && certainty === 'reported') && this.checkDialect(spoken, reported)) {
      return;
    }

    if (key && key !== this.modelKey) {
      //a partial register overlap is not evidence against a mapping that is
      //demonstrably reading this device; a device naming itself is
      if (certainty === 'fingerprint' && readable) {
        return;
      }

      this.accessory.context.detectedModel = key;
      //judged against the model the device reports, not the configured one,
      //and recorded before the flush below so one restart adopts both
      const variant = this.recordDialectFor(key, spoken);
      //accessory.context is otherwise only written out when Homebridge shuts
      //down cleanly, so a power cut or an OOM kill between here and then loses
      //the finding and the next start repeats this run rather than adopting it
      this.api.updatePlatformAccessories([this.accessory]);

      logger.warn(
        (certainty === 'reported'
          ? `This device reports itself as ${key}, which is not the model configured for it. `
          : `This device reports registers this model mapping does not know (${Object.keys(status)
              .slice(0, 4)
              .join(', ')}), and they match the ${key} mapping. `) +
          `Its controls will not work until the model is set to ${key} in the plugin config. ` +
          (variant
            ? `Until then the ${dialectName(variant)} ${key} command set, matching the ${dialectName(variant)} ` +
              'registers it reports, will be used from the next restart.'
            : `Until then the ${key} command set will be used from the next restart.`),
        this.accessory.displayName
      );

      return;
    }

    if (!readable && looksLikeRegisters(status)) {
      logger.warn(
        `This device reports registers no model mapping in this plugin knows (${Object.keys(status)
          .slice(0, 4)
          .join(', ')}), so its controls will not work. ` +
          'Please open an issue with a debug log so the model can be added.',
        this.accessory.displayName
      );
    }
  }

  /**
   * Records a register dialect the configured model has another mapping for,
   * for the constructor to apply on the next start. Part of checkModelMapping,
   * and as quiet as it: a device already speaking the dialect in force, or a
   * model that ships only one, says nothing.
   *
   * @param {'dashed' | 'dashless' | undefined} spoken
   * @param {string} reported what the device says about itself, for the log
   * @returns {boolean} whether the status was in another dialect
   */
  checkDialect(spoken, reported) {
    if (!spoken || spoken === this.dialect || !this.dialects.includes(spoken)) {
      return false;
    }

    this.accessory.context.detectedDialect = { model: this.modelKey, dialect: spoken };
    //flushed now for the reason checkModelMapping gives
    this.api.updatePlatformAccessories([this.accessory]);

    logger.warn(
      `This device reports ${reported}, not the ${dialectName(this.dialect)} registers ` +
        `the ${this.modelKey} mapping in force uses, so its controls will not work until the next restart. ` +
        `From the next restart the ${dialectName(spoken)} ${this.modelKey} command set will be used.`,
      this.accessory.displayName
    );

    return true;
  }

  /**
   * Records the dialect a status is in for a model the device was just found to
   * be, when that model has a mapping for it, so the constructor applies it
   * together with the model on the next start. The caller flushes the context.
   *
   * @param {string} key the model the device was found to be
   * @param {'dashed' | 'dashless' | undefined} spoken
   * @returns {'dashed' | 'dashless' | undefined} the dialect recorded: one
   *   that model has a variant for, not the one it uses by default
   */
  recordDialectFor(key, spoken) {
    const { dialect, dialects } = modelConfig({ ...this.accessory.context.config, modelKey: key });
    const context = this.accessory.context;

    if (!spoken || !dialects.includes(spoken)) {
      return undefined;
    }

    if (spoken === dialect) {
      //the model's default needs no record, but replaces any variant an
      //earlier run left for the same model
      if (context.detectedDialect && context.detectedDialect.model === key) {
        delete context.detectedDialect;
      }

      return undefined;
    }

    context.detectedDialect = { model: key, dialect: spoken };

    return spoken;
  }

  /**
   * Shows the device's own model, software version and ID in the Home app.
   *
   * A model or serial number the user typed is never replaced, only the
   * defaults (see `modelSet` and `serialNumberSet` in the config). Each value is
   * written when it is new, so a status that lacks a field changes nothing and
   * a later one that carries it is still picked up. A failure here must not
   * cost the user the status itself.
   *
   * @param {Record<string, unknown>} status
   */
  fillAccessoryInformation(status) {
    try {
      const service = this.accessory.getService(this.api.hap.Service.AccessoryInformation);

      if (!service) {
        return;
      }

      const config = this.accessory.context.config;
      const { Characteristic } = this.api.hap;
      const info = accessoryInformation(status);
      this.shownInformation = this.shownInformation || {};

      const show = (field, characteristic, value) => {
        if (value && this.shownInformation[field] !== value) {
          this.shownInformation[field] = value;
          service.updateCharacteristic(characteristic, value);
        }
      };

      show('model', Characteristic.Model, config.modelSet ? undefined : info.model);
      show('firmwareRevision', Characteristic.FirmwareRevision, info.firmwareRevision);
      show('serialNumber', Characteristic.SerialNumber, config.serialNumberSet ? undefined : info.serialNumber);

      this.rememberInformation(info);
    } catch (err) {
      logger.debug(err, this.accessory.displayName);
    }
  }

  /**
   * Keeps what the device reported in the cached accessory, for
   * `setupAccessory` to serve on the next start (issue #209). The Home app
   * reads model, firmware and serial number only when it loads the accessory
   * list, which after a restart is usually before the device has answered, so
   * without this a restart while the device is offline shows the defaults
   * until the one after it. The cache is written only when a value is new.
   *
   * @param {{ model?: string, firmwareRevision?: string, serialNumber?: string }} info
   */
  rememberInformation(info) {
    const context = this.accessory.context;
    const remembered = { ...context.deviceInformation };
    let changed = false;

    for (const [field, value] of Object.entries(info)) {
      if (value && remembered[field] !== value) {
        remembered[field] = value;
        changed = true;
      }
    }

    if (changed) {
      context.deviceInformation = remembered;
      //accessory.context is otherwise only written out when Homebridge shuts
      //down cleanly
      this.api.updatePlatformAccessories([this.accessory]);
    }
  }

  handleResponse(json) {
    this.checkModelMapping(json);
    this.fillAccessoryInformation(json);

    this.obj = json;

    Object.entries(this.keyMaps).forEach(([key, mappedKey]) => {
      this.obj[key] = this.valueMaps[key] ? this.valueMaps[key][this.obj[mappedKey]] : this.obj[mappedKey];
      delete this.obj[mappedKey];
    });

    Object.entries(this.divisors).forEach(([key, divisor]) => {
      const reading = this.obj[key];
      //no reading stays absent: null or '' would divide into a false 0
      this.obj[key] = typeof reading === 'number' ? reading / divisor : undefined;
    });

    logger.debug(this.obj, this.accessory.displayName);
  }

  /**
   * Whether this model has a register for a generic key at all. A key it does
   * not have cannot be written (the command is transmitted and ignored, or
   * refused outright) and never appears in a status, so a HomeKit control bound
   * to it would report a state the device never has. See accessories.models.js.
   *
   * @param {string} key
   */
  supports(key) {
    return !this.unsupported.has(key);
  }

  /**
   * Whether the model has an auto/manual concept HomeKit's
   * TargetAirPurifierState can drive: `modeMaps` naming the registers that
   * mean Auto, whether or not they include a 'mode' register (the AC0850 has
   * none). Kept apart from `supports('mode')`, which means the register itself.
   */
  supportsMode() {
    return !!this.modeMaps;
  }

  handleCommand(key, value) {
    value = this.valueMaps[key] ? this.valueMaps[key][value] : value;
    key = this.keyMaps[key] || key;
    logger.debug(`${key}=${value}`, this.accessory.displayName);

    return `${key}=${value}`;
  }

  /**
   * The HomeKit threshold for the humidity target the device reports. The
   * conditions guarding it differ between the status push and the setters, but
   * this ladder is identical everywhere it is used, so it lives in one place.
   */
  humidityThreshold() {
    return { 40: 25, 50: 50, 60: 75, 70: 100 }[this.obj.rhset] || 0;
  }

  /** The slider's step: one per fan level step where the model has them, else one per speed. */
  speedsMinStep() {
    return 100 / (this.fanLevel ? this.fanLevel.steps : this.speeds).length;
  }

  /**
   * The index into `speeds` a slider value above 0% selects: the nearest step,
   * and never below the first. HAP hands `onSet` the client's value without
   * snapping it to `minStep`, so a scene's 67% on three steps, or the float32
   * form of an exact step (83.33333587646484 on six), sits a hair above the
   * step it means; rounding up there selected the next speed (#170).
   *
   * @param {number} value
   */
  speedIndex(value) {
    return Math.min(this.speeds.length, Math.max(1, Math.round(value / this.speedsMinStep()))) - 1;
  }

  /**
   * Where one of the `speeds` sits on the slider. Without a fan level that is
   * its own position; with one, the position of the fan level step that
   * writes it (Sleep 25%, Turbo 100% on the AC0850).
   *
   * @param {number} index into `speeds`
   */
  speedPercent(index) {
    if (this.fanLevel) {
      const step = this.fanLevel.steps.findIndex(({ write }) => this.sameRegisters(write, this.speeds[index]));

      if (step >= 0) {
        return (step + 1) * this.speedsMinStep();
      }
    }

    return (index + 1) * this.speedsMinStep();
  }

  /**
   * @param {Record<string, unknown> | string} a
   * @param {Record<string, unknown> | string} b
   */
  sameRegisters(a, b) {
    if (typeof a !== 'object' || typeof b !== 'object') {
      return a === b;
    }

    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => String(a[key]) === String(b[key]));
  }

  /**
   * The slider position of the fan's actual level, on a model that reports
   * one (`fanLevel`): 0 when the device is off or the fan stopped, else the
   * step that level belongs to. Undefined when the level is not reported or
   * is not one of the steps, so the caller falls back to the speeds.
   *
   * @returns {number | undefined}
   */
  fanLevelPercent() {
    if (!this.fanLevel || this.obj[this.fanLevel.key] === undefined) {
      return undefined;
    }

    const level = Number(this.obj[this.fanLevel.key]);

    if (this.deviceKnownOff() || level === 0) {
      return 0;
    }

    const step = this.fanLevel.steps.findIndex((candidate) => candidate.level === level);
    return step >= 0 ? (step + 1) * this.speedsMinStep() : undefined;
  }

  rotationSpeed() {
    //a speed still waiting out its debounce is what the slider shows: a read,
    //a status or a revert in that window would otherwise put the old speed
    //back before the new one has even been sent (issue #150)
    if (this.pendingSpeed) {
      return this.pendingSpeed.value;
    }

    //in a confirmed Auto the slider shows the last manual step, whatever the
    //device chose for itself: a speed it reports there (the default map's
    //'om') is Auto's choice, not the user's, so it neither shows nor becomes
    //the manual step. A status that omits the mode confirms nothing, so the
    //speed it reports still counts; with no speed either (before the first
    //status, say), the slider keeps the last manual step
    let speedConfigIndex = this.lastManualSpeed;

    if (!this.confirmedAuto()) {
      const matched = this.speeds.findIndex((speedConfig) => {
        return Object.entries(speedConfig).every(([cmd, value]) => {
          return (this.obj[cmd] ?? '').toString() == value.toString();
        });
      });

      if (matched >= 0) {
        this.lastManualSpeed = matched;
        speedConfigIndex = matched;
      } else if (!this.modeMaps || this.modeReported()) {
        speedConfigIndex = -1;
      }
    }

    //the fan's actual level wins in every mode where the model reports it;
    //the matching above still runs, to keep the last manual step current
    const percent = this.fanLevelPercent() ?? (speedConfigIndex < 0 ? 0 : this.speedPercent(speedConfigIndex));
    logger.debug(`#rotationSpeed: ${percent}`, this.accessory.displayName);
    return percent;
  }

  /**
   * Ends a setter whose write failed: logs it in the setter's own words, then
   * tells HomeKit. Swallowing the error made HAP commit the write as a success,
   * so a send that failed inside HAP's own write window (a refused `set`, an
   * unrunnable binary) left the tile showing a state the device never took
   * (issue #86). HAP ignores a rejection that arrives after it has already
   * timed out the write, so a send that only failed at SET_TIMEOUT behaves as
   * before.
   *
   * Called from a setter's catch, so anything the failed write reverted
   * (`sendTracked` -> `abandonWrite`) has already been published. A write that
   * gave way to another in the same scene is not a failure and never gets
   * here: `queueWrite` resolves it with false rather than rejecting.
   *
   * An error that is already a HapStatusError came from a setter this one
   * called (the slider's Auto step goes through `setPurifierTargetState`),
   * which has logged it, so it passes through unlogged.
   *
   * @param {unknown} err
   * @param {string} message
   * @returns {never}
   */
  writeFailed(err, message) {
    const { HapStatusError, HAPStatus } = this.api.hap;

    if (err instanceof HapStatusError) {
      throw err;
    }

    logger.warn(message, this.accessory.displayName);
    logger.error(err, this.accessory.displayName);

    throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  //Air Purifier
  async setPurifierActive(state) {
    try {
      const stateNumber = state ? 1 : 0;

      this.purifierService.updateCharacteristic(this.api.hap.Characteristic.CurrentAirPurifierState, stateNumber * 2);

      logger.info(`Purifier Active: ${state}`, this.accessory.displayName);
      await this.queueWrite([this.handleCommand('pwr', stateNumber)], { pwr: stateNumber });
    } catch (err) {
      this.writeFailed(err, 'An error occured during changing purifier state!');
    }
  }

  /**
   * The automatic modes a status can be in: Auto, the allergen mode where the
   * model has one, and any read-only `alsoAuto` states (a pollution or gas
   * preset, say). All read as Auto whichever one the allergic option makes the
   * selector send, since the panel or the Philips app can start any of them.
   *
   * @returns {Record<string, unknown>[]}
   */
  autoStates() {
    return this.modeMaps ? [this.modeMaps.auto, this.modeMaps.allergen, ...this.alsoAuto].filter(Boolean) : [];
  }

  /** @returns {string[]} the registers that tell Auto from Manual */
  modeKeys() {
    return [...new Set(this.autoStates().flatMap((state) => Object.keys(state)))];
  }

  /** Whether the last status reported any of the registers that tell Auto from Manual. */
  modeReported() {
    return this.modeKeys().some((key) => this.obj[key] !== undefined);
  }

  /** Whether the last status confirms one of the automatic modes. */
  confirmedAuto() {
    return (
      this.modeReported() &&
      this.autoStates().some((state) =>
        Object.entries(state).every(([cmd, value]) => String(this.obj[cmd]) === String(value))
      )
    );
  }

  /**
   * Whether the device is in Auto, as TargetAirPurifierState reports it. A
   * device that has not reported its mode yet reads as AUTO, and a model with
   * no modeMaps, whose selector is pinned to AUTO, always does.
   */
  inAutoMode() {
    return !this.modeMaps || !this.modeReported() || this.confirmedAuto();
  }

  async setPurifierTargetState(state) {
    if (!this.modeMaps) {
      logger.debug(`This model has no auto/manual mode, ignoring purifier mode ${state}`, this.accessory.displayName);
      return;
    }

    try {
      //Auto has its own registers. Manual goes back to the last manual step,
      //unless the model names registers of its own for it (the default map's
      //mode=M), in which case the device picks the speed and reports it
      const restoring = !this.modeMaps.manual;
      const registers = state ? this.autoWrite : this.modeMaps.manual || this.speeds[this.lastManualSpeed];
      const cmds = Object.entries(registers).map(([cmd, value]) => this.handleCommand(cmd, value));
      const manualStep = this.speedPercent(this.lastManualSpeed);

      if (state != 0) {
        this.purifierService
          .updateCharacteristic(this.api.hap.Characteristic.RotationSpeed, manualStep)
          .updateCharacteristic(this.api.hap.Characteristic.TargetAirPurifierState, state);
      }

      logger.info(`Purifier Mode: ${state ? 'auto' : 'manual'}`, this.accessory.displayName);

      //Manual gives way to a speed sent with it, and a speed to Auto (see queueWrite)
      let yieldedToAuto = false;
      const sent = await this.queueWrite(cmds, registers, [], {
        yielding: state ? YIELD.never : YIELD.always,
        onYield: (winner) => (yieldedToAuto = winner === YIELD.never),
      });

      //Manual gave way to Auto from the slider (a fan level Auto step). HAP
      //stores MANUAL itself once this onSet returns, so AUTO is put back after
      if (!sent && yieldedToAuto) {
        logger.debug('Purifier Mode: manual dropped, an Auto in the same scene wins', this.accessory.displayName);
        setImmediate(() =>
          this.purifierService.updateCharacteristic(this.api.hap.Characteristic.TargetAirPurifierState, 1)
        );
      }

      //only once it is known to be going out: a speed that replaced it sets the slider
      if (sent && state == 0 && restoring) {
        this.purifierService.updateCharacteristic(this.api.hap.Characteristic.RotationSpeed, manualStep);
      }
    } catch (err) {
      this.writeFailed(err, 'An error occured during changing target purifier state!');
    }
  }

  async setPurifierLockPhysicalControls(state) {
    if (!this.supports('cl')) {
      logger.debug(`This model has no child lock register, ignoring lock ${state}`, this.accessory.displayName);
      return;
    }

    try {
      const values = {
        cl: state == 1,
      };

      logger.info(`Lock: ${state}`, this.accessory.displayName);

      await this.queueWrite([this.handleCommand('cl', values.cl)], { cl: values.cl });
    } catch (err) {
      this.writeFailed(err, 'An error occured during changing lock state!');
    }
  }

  /**
   * What a RotationSpeed above 0% writes on a model whose slider follows the
   * fan level: the nearest step, rather than the next one up, so 1.3.1's
   * 33/67/100% scenes land on Sleep, Auto and Turbo. Never off: only 0% is.
   *
   * @param {number} value
   * @returns {{ registers: Record<string, unknown>, index: number } | 'auto'}
   */
  fanLevelWrite(value) {
    const steps = /** @type {NonNullable<typeof this.fanLevel>} */ (this.fanLevel).steps;
    const step = Math.min(steps.length, Math.max(1, Math.round(value / this.speedsMinStep())));
    const { write } = steps[step - 1];

    if (write === 'auto') {
      return 'auto';
    }

    return { registers: write, index: this.speeds.findIndex((speed) => this.sameRegisters(speed, write)) };
  }

  /**
   * RotationSpeed's onSet. A drag on the slider arrives as the steps it passes
   * through and then the last one, so each value waits `speedDebounceWindow`
   * and a newer value replaces it (issue #150). Only the last is written.
   *
   * It resolves at once rather than with its write. HomeKit sends the next
   * value of a drag only once the previous onSet has resolved (seen on an
   * AC0850: every value of a drag became its own `set`, about a second apart),
   * so a setter that waited for its write could never be replaced. The value
   * is shown on the slider straight away, and HAP stores each one in order.
   *
   * With no onSet left to reject, a write that fails is logged as before and
   * the slider goes back to the device's last reading (`abandonWrite`, and
   * `restoreSpeedAfterFailedOff` for 0%), rather than HomeKit showing No Response
   * as it does for the other controls (#86).
   *
   * The wait is for the slider alone. Every other write stays on the
   * coalescing window, and a batch that window would flush is held until the
   * waiting speed joins it (see queueWrite), so a scene still goes out
   * together and the yielding rules see all of it.
   *
   * @returns {Promise<void>}
   */
  async setPurifierRotationSpeed(value) {
    this.purifierService.updateCharacteristic(this.api.hap.Characteristic.RotationSpeed, value);

    const target = this.speedTarget(value);

    //HomeKit resends the slider's position about four times a second while a
    //finger is on it, held still or not (2.1.0-beta.2: 50 sent 21 times in five
    //seconds). Restarting the wait on those repeats meant a held step was
    //never sent until release, so a value on the step already waiting keeps
    //its timer and only replaces the value shown
    if (
      this.pendingSpeed &&
      target &&
      this.pendingSpeed.target &&
      this.sameRegisters(this.pendingSpeed.target, target)
    ) {
      this.pendingSpeed.value = value;
      return;
    }

    if (this.pendingSpeed) {
      clearTimeout(this.pendingSpeed.timer);
      logger.debug(
        `Purifier Rotation Speed: ${this.pendingSpeed.value} replaced by a newer value`,
        this.accessory.displayName
      );
      this.pendingSpeed = null;
    }

    if (target && this.speedAlreadyRequested(target)) {
      logger.debug(
        `Purifier Rotation Speed: ${value} asks for what was already sent, not sending it again`,
        this.accessory.displayName
      );
      //a value this replaced may have been all a re-subscription waited for
      this.resubscribeIfBack();
      return;
    }

    const fire = () => {
      clearTimeout(pending.timer);
      this.pendingSpeed = null;
      this.lastSpeedTarget = target;
      const { value } = pending;

      //queues its write synchronously, so it is in the batch before the release.
      //writeRotationSpeed has logged a failure, and a failed speed above 0% has
      //had its registers put back (abandonWrite); a 0% needs the slider too
      this.writeRotationSpeed(value).catch(() => {
        if (value == 0) {
          this.restoreSpeedAfterFailedOff();
        }
      });
      this.releaseWriteBatch();
      //for a value that queued nothing, which leaves no write to settle and
      //recheck it (see resubscribeIfBack)
      this.resubscribeIfBack();
    };
    const pending = { value, target, fire, timer: setTimeout(fire, this.speedDebounceWindow) };

    this.pendingSpeed = pending;
  }

  /**
   * The registers a slider value writes, in generic key space, as
   * `writeRotationSpeed` resolves it: a speed step, Auto for a fan level Auto
   * step, or the power-off for 0%. Undefined where it writes nothing.
   *
   * @returns {Record<string, unknown> | undefined}
   */
  speedTarget(value) {
    if (!(value > 0)) {
      return { pwr: 0 };
    }

    if (this.fanLevel) {
      const write = this.fanLevelWrite(value);
      return write === 'auto' ? this.autoWrite : write.registers;
    }

    return this.speeds[this.speedIndex(value)];
  }

  /**
   * Whether a slider value's registers are already asked for, so sending them
   * again would only make the purifier beep: a slow drag repeats one value, and
   * on the AC0850 50% and 75% are one Auto step (seen on 2.1.0-beta.1, 50 five
   * times in three seconds, each an identical `set`).
   *
   * Either every register is pending with that value and it is still too early
   * for the device to have answered (not yet sent, or inside `writeSettle` of
   * the send), or the last slider write asked for exactly these and the
   * device's last reading agrees. A reading that differs, a write that failed
   * (its pending entries are gone), or one the device has had time to confirm
   * and has not, lets the value through, so a genuinely needed write is never
   * held back. The last case was seen on 2.1.0-beta.2: a Turbo write the
   * AC0850 never applied or answered, and the user's second ask for 100%
   * dropped as a repeat, leaving the slider on Turbo over Sleep.
   *
   * @param {Record<string, unknown>} target
   */
  speedAlreadyRequested(target) {
    const entries = Object.entries(target);
    const now = Date.now();
    const pending = entries.every(([key, value]) => {
      const write = this.pendingWrites.get(key);
      return !!write && String(write.expected) === String(value) && now < write.since;
    });
    const confirmed =
      !!this.lastSpeedTarget &&
      this.sameRegisters(this.lastSpeedTarget, target) &&
      entries.every(([key, value]) => key in this.obj && String(this.obj[key]) === String(value));

    return pending || confirmed;
  }

  /**
   * Puts the slider back to the last reading after a failed 0%. That write is
   * a power-off, so giving it up reverts Active but not the 0% this setter
   * showed; a failed speed above 0% is reverted with its own registers. Left
   * alone when the device has never answered (no reading to go back to) or a
   * newer speed write is pending, since the slider is that one's now. A newer
   * speed still waiting needs no guard: `rotationSpeed()` shows it.
   */
  restoreSpeedAfterFailedOff() {
    const newerSpeed = this.speeds.some((speed) => Object.keys(speed).some((key) => this.pendingWrites.has(key)));

    if (!this.everAnswered() || newerSpeed) {
      return;
    }

    this.purifierService.updateCharacteristic(this.api.hap.Characteristic.RotationSpeed, this.rotationSpeed());
  }

  /**
   * Writes a RotationSpeed once `setPurifierRotationSpeed` has let it through.
   */
  async writeRotationSpeed(value) {
    try {
      let index = this.speedIndex(value);
      let registers = this.speeds[index];

      if (this.fanLevel && value > 0) {
        const write = this.fanLevelWrite(value);

        if (write === 'auto') {
          //the same path as Auto on the switch, so it never yields either
          logger.info(`Purifier Rotation Speed: ${value} is an Auto step, selecting Auto`, this.accessory.displayName);
          await this.setPurifierTargetState(1);
          return;
        }

        index = write.index;
        registers = write.registers;
      }

      if (value > 0) {
        //MANUAL is not a value this characteristic accepts on a model with no
        //mode: accessories.service.js constrains it to AUTO there
        if (this.supportsMode()) {
          this.purifierService.updateCharacteristic(this.api.hap.Characteristic.TargetAirPurifierState, 0);
        }

        logger.info(`Purifier Rotation Speed: value: ${value}`, this.accessory.displayName);

        let cmds = [];
        Object.entries(registers).forEach(([cmd, value]) => {
          cmds.push(`${this.handleCommand(cmd, value)}`);
        });

        logger.info(`Purifier Rotation Speed: cmds: ${cmds.join(' ')}`, this.accessory.displayName);

        //an Auto in the same scene wins where the speed shares its registers
        //(see queueWrite). The slider itself is put right by the next status:
        //HAP stores the value this onSet was given once it returns
        const sent = await this.queueWrite(cmds, registers, [], { yielding: YIELD.toDirect });

        if (sent) {
          this.lastManualSpeed = index >= 0 ? index : this.lastManualSpeed;
        } else {
          logger.debug('Purifier Rotation Speed: dropped, an Auto in the same scene wins', this.accessory.displayName);
          this.purifierService.updateCharacteristic(this.api.hap.Characteristic.TargetAirPurifierState, 1);
        }
      } else {
        //0% means off in HomeKit. Yielding, so a power-on in the same scene
        //wins (see queueWrite), and the tile is updated only once the write
        //is known to be going out: HAP sets Active itself only when the
        //write arrives through Active's own onSet
        logger.debug('Purifier Rotation Speed: 0%, switching off', this.accessory.displayName);

        const sent = await this.queueWrite([this.handleCommand('pwr', 0)], { pwr: 0 }, [], {
          yielding: YIELD.toDirect,
        });

        if (sent) {
          this.purifierService
            .updateCharacteristic(this.api.hap.Characteristic.Active, 0)
            .updateCharacteristic(this.api.hap.Characteristic.CurrentAirPurifierState, 0);
        } else {
          logger.debug(
            'Purifier Rotation Speed: 0% dropped, a power write in the same scene wins',
            this.accessory.displayName
          );
        }
      }
    } catch (err) {
      this.writeFailed(err, 'An error occured during changing purifier rotation speed!');
    }
  }

  //Humidifier
  async setHumidifierActive(state) {
    if (!this.supports('func')) {
      logger.debug(`This model has no humidifier on/off, ignoring ${state}`, this.accessory.displayName);
      return;
    }

    try {
      const values = {
        func: state ? 'PH' : 'P',
      };

      let water_level = 100;

      if (this.obj.func == 'PH' && this.obj.wl == 0) {
        water_level = 0;
      }

      let speed_humidity = 0;
      let state_ph = 0;

      if (this.obj.func == 'PH' && water_level == 100) {
        state_ph = 1;

        speed_humidity = this.humidityThreshold();
      }

      this.humidifierService.updateCharacteristic(this.api.hap.Characteristic.TargetHumidifierDehumidifierState, 1);

      if (state) {
        this.humidifierService
          .updateCharacteristic(this.api.hap.Characteristic.Active, 1)
          .updateCharacteristic(this.api.hap.Characteristic.CurrentHumidifierDehumidifierState, state_ph * 2)
          .updateCharacteristic(this.api.hap.Characteristic.RelativeHumidityHumidifierThreshold, speed_humidity);
      } else {
        this.humidifierService
          .updateCharacteristic(this.api.hap.Characteristic.Active, 0)
          .updateCharacteristic(this.api.hap.Characteristic.CurrentHumidifierDehumidifierState, 0)
          .updateCharacteristic(this.api.hap.Characteristic.RelativeHumidityHumidifierThreshold, 0);
      }

      logger.info(`Humidifier Active: ${state}`, this.accessory.displayName);

      await this.queueWrite([this.handleCommand('func', values.func)], { func: values.func });
    } catch (err) {
      this.writeFailed(err, 'An error occured during changing humidifier state!');
    }
  }

  /*setHumidifierCurrentState(state) {
    return new Promise((resolve, reject) => {});
  }*/

  async setHumidifierTargetState(state) {
    if (!this.supports('func')) {
      logger.debug(`This model has no humidifier on/off, ignoring ${state}`, this.accessory.displayName);
      return;
    }

    try {
      const speed = state;

      const values = {
        func: state ? 'PH' : 'P',
        rhset: 40,
      };

      let speed_humidity = 0;

      if (speed > 0 && speed <= 25) {
        values.rhset = 40;
        speed_humidity = 25;
      } else if (speed > 25 && speed <= 50) {
        values.rhset = 50;
        speed_humidity = 50;
      } else if (speed > 50 && speed <= 75) {
        values.rhset = 60;
        speed_humidity = 75;
      } else if (speed > 75 && speed <= 100) {
        values.rhset = 70;
        speed_humidity = 100;
      }

      let water_level = 100;

      if (this.obj.func == 'PH' && this.obj.wl == 0) {
        water_level = 0;
      }

      this.humidifierService.updateCharacteristic(this.api.hap.Characteristic.TargetHumidifierDehumidifierState, 1);

      if (speed_humidity > 0) {
        this.humidifierService
          .updateCharacteristic(this.api.hap.Characteristic.Active, 1)
          .updateCharacteristic(this.api.hap.Characteristic.CurrentHumidifierDehumidifierState, 2)
          .updateCharacteristic(this.api.hap.Characteristic.WaterLevel, water_level)
          .updateCharacteristic(this.api.hap.Characteristic.RelativeHumidityHumidifierThreshold, speed_humidity);
      } else {
        this.humidifierService.updateCharacteristic(this.api.hap.Characteristic.Active, 0);
      }

      logger.info(`Humidifier State: ${state}`, this.accessory.displayName);

      await this.queueWrite([this.handleCommand('func', values.func)], { func: values.func });
      await this.queueWrite([this.handleCommand('rhset', values.rhset)], { rhset: values.rhset }, ['-I']);
    } catch (err) {
      this.writeFailed(err, 'An error occured during changing target humidifer state!');
    }
  }

  /*setHumidifierThreshold(value) {
    return new Promise((resolve, reject) => {});
  }*/

  //Light

  /**
   * Set flags for the `uil` write. The legacy key takes the strings '1'/'0'; a
   * model that maps it does so onto a numeric register (the AC1715's D03-05
   * takes 100/0), which has to be sent as an integer like `aqil`.
   */
  uilFlags() {
    return this.valueMaps.uil ? ['-I'] : [];
  }

  async setLightOn(state) {
    if (this.settingBrightness) {
      return;
    }

    this.settingLightState = true;

    try {
      const values = {
        aqil: state ? 100 : 0,
        uil: state ? '1' : '0',
      };

      //Light
      const args1 = this.setArgs([this.handleCommand('aqil', values.aqil)], ['-I']);
      const args2 = this.setArgs([this.handleCommand('uil', values.uil)], this.uilFlags());

      logger.info(`Light state: ${state}`, this.accessory.displayName);

      //the light writes are deliberately not verified: they are cosmetic, and a
      //slider dragged across its range would otherwise elicit a re-subscribe per
      //step. see recordWrite
      await this.sendCMD(args1);
      await this.sendCMD(args2);
    } catch (err) {
      this.writeFailed(err, 'An error occured during changing light state!');
    } finally {
      this.settingLightState = false;
    }
  }

  async setLightBrightness(value) {
    if (this.settingLightState) {
      return;
    }

    this.settingBrightness = true;

    try {
      const values = {
        aqil: value,
        uil: value ? '1' : '0',
      };

      //Light
      const args1 = this.setArgs([this.handleCommand('aqil', values.aqil)], ['-I']);
      const args2 = this.setArgs([this.handleCommand('uil', values.uil)], this.uilFlags());

      logger.info(`Brightness: ${value}`, this.accessory.displayName);

      await this.sendCMD(args1);
      await this.sendCMD(args2);
    } catch (err) {
      this.writeFailed(err, 'An error occured during changing light brightness!');
    } finally {
      this.settingBrightness = false;
    }
  }

  /**
   * Registers a write for confirmation. `aioairctrl set` sends an
   * unacknowledged (NON) CoAP packet and exits, so a resolved `sendCMD` proves
   * the command was *transmitted*, not that it was applied: a packet lost in
   * transit, or arriving while the device dozes, disappears with no error while
   * HomeKit keeps showing the value it was optimistically given.
   *
   * Expectations are recorded in generic key space, the space `handleResponse`
   * maps device registers back into, so this needs no per-model code.
   *
   * @param {string[]} args the exact command to resend if it did not take
   * @param {Record<string, unknown>} expectations generic key -> expected value
   * @returns {number} a token identifying this call's entries, for `sendTracked`
   *   to hand back to `markWriteSent`/`abandonWrite` (see there for why)
   */
  recordWrite(args, expectations) {
    const recordedAt = Date.now();
    const token = ++this.writeSeq;

    //kill() flushes a write still waiting out its coalescing window, and that
    //lands here after kill() has cleared pendingWrites and every timer. there
    //is no stream left to verify it against, so it is sent and not tracked,
    //the same as a write already in flight: tracking it armed a verification
    //timer that outlived shutdown by the whole window, and could resend
    if (this.shutdown) {
      return token;
    }

    //how long silence proves nothing depends on which regime the device is in,
    //and the plugin already models both: verifyWindow is derived from how fast a
    //*responsive* device answers, while a device reporting itself off may say
    //nothing for offStallTimeout without anything being wrong. Judging a write
    //to a sleeping device by the responsive window discarded it long before the
    //evidence arrived (issue #77). The regime is read once, here: a device that
    //wakes up is resolved by reconcilePendingWrites on the status that proves
    //it, so nothing needs to reconsider this later.
    //
    //max() rather than offStallTimeout alone, so a long configured
    //refreshInterval cannot make the off-state window the *shorter* of the two
    const knownOff = this.deviceKnownOff();
    const window = knownOff ? Math.max(this.offStallTimeout, this.verifyWindow) : this.verifyWindow;

    for (const [key, expected] of Object.entries(expectations)) {
      //a key the device has never mentioned can never confirm anything, so an
      //expectation on it would only buy a resend and a report of a failure that
      //may not have happened. the model may simply have no register for it
      if (this.receivedData && !(key in this.obj)) {
        logger.debug(
          `The device does not report ${key}, so ${key}=${expected} cannot be confirmed`,
          this.accessory.displayName
        );
        continue;
      }

      this.pendingWrites.set(key, {
        expected,
        args,
        //closed until the command has actually been transmitted: it is recorded
        //before the send, and a serialised send may wait its turn first
        since: Infinity,
        attempts: 0,
        recordedAt,
        knownOff,
        window,
        blindResent: false,
        token,
      });
    }

    this.armVerifyTimeout();

    return token;
  }

  /**
   * Records a write and then sends it, in that order.
   *
   * The order is the point. `aioairctrl set` needs a session handshake before
   * its fire-and-forget packet, and that handshake has no timeout of its own,
   * so against a purifier that is unplugged or off the network the send does
   * not resolve for a long time and may not resolve at all. Recording after it
   * meant no pending write existed in exactly the case the verification
   * machinery was built for: HomeKit kept the value it had been given
   * optimistically, and nothing was ever going to correct it (issue #77).
   *
   * A pending write for a command that never left the host is the right state,
   * not a wrong one. The give-up path is what should handle it, and putting
   * HomeKit back is its job.
   *
   * Recording first also makes insertion order follow setter order rather than
   * child-process exit order, which is what any rule about the order commands
   * are resent in needs in order to mean anything.
   *
   * `recordWrite`'s token is carried through to `markWriteSent`/`abandonWrite`
   * rather than let them find their target by re-matching `args` themselves:
   * `pendingWrites` is keyed by generic key, so a same-command retry recorded
   * while this send is still in flight overwrites this call's own entries. A
   * command-string match would then act on that retry's entries once this
   * send finally settles, not on the write that actually finished -- reverting
   * HomeKit to a stale attempt against the user's newer intent (issue #83).
   *
   * @param {string[]} args
   * @param {Record<string, unknown>} expectations generic key -> expected value
   * @returns {Promise<void>}
   */
  async sendTracked(args, expectations) {
    const token = this.recordWrite(args, expectations);

    try {
      await this.sendCMD(args);
      this.markWriteSent(args, token);
    } catch (err) {
      //rethrown so each setter still reports the failure in its own words
      this.abandonWrite(args, token);
      throw err;
    }
  }

  /**
   * Closes the window on writes the device never spoke to. Verification rides
   * the refresh the stream is doing anyway: killing the subscription on a
   * write's own schedule threw away the notification it was waiting for, and
   * then paid a fresh subscription's latency to ask for it again.
   */
  armVerifyTimeout() {
    if (this.verifyTimeout || !this.pendingWrites.size) {
      return;
    }

    //the earliest deadline still outstanding, so a sweep triggered by an
    //unrelated status does not push an older write's expiry out by a window.
    //each write carries its own window, so this cannot be one shared deadline
    const due = Math.min(...[...this.pendingWrites.values()].map((pending) => this.nextVerifyDeadline(pending)));

    this.verifyTimeout = setTimeout(
      () => {
        this.verifyTimeout = null;
        this.expirePendingWrites();
        this.armVerifyTimeout();
      },
      Math.max(due - Date.now(), 0)
    );
  }

  /**
   * Whether a write is still owed its one unprompted resend.
   *
   * Deliberately *not* charged to `attempts`. That budget belongs to the resend
   * the device's own answer asks for, and with one retry to spend, charging a
   * blind resend to it would leave `reconcilePendingWrites` with nothing left
   * at the one moment the device had proved it was listening: a correct warning
   * and no second attempt, which is worse than not resending blind at all.
   *
   * Only for a write to a device already known to be off, where silence is
   * worth acting on. Measurement on an AC0850 settled what that silence means:
   * a wake-up that lands is answered fast, once in a single second by a device
   * that had said nothing for 53 minutes, because turning a purifier on wakes
   * it and it starts talking. So a wake-up still unanswered a window later was
   * very likely never received, which is the case a resend can actually fix.
   *
   * A responsive device that has gone quiet is a different problem: it has
   * already been answering, so silence there is freshness rather than a lost
   * command, and doubling every write on every unmeasured model would not fix
   * it.
   *
   * The window comparison is what keeps the two deadlines distinct: a
   * refreshInterval long enough to push verifyWindow past offStallTimeout
   * leaves no room before the give-up, so there is no unprompted resend to make.
   *
   * @param {PendingWrite} pending
   */
  blindEligible(pending) {
    return pending.knownOff && !pending.blindResent && pending.window > this.verifyWindow;
  }

  /**
   * When the sweep next has something to do about a write. Kept next to
   * armVerifyTimeout so the timer and expirePendingWrites cannot disagree about
   * when a write is due.
   *
   * @param {PendingWrite} pending
   */
  nextVerifyDeadline(pending) {
    return pending.recordedAt + (this.blindEligible(pending) ? this.verifyWindow : pending.window);
  }

  /**
   * Reconciles pending writes against a status the device has just sent.
   *
   * Three rules, all model-independent unlike the timings: only a status that
   * arrived *after* the write says anything about it, only a status that
   * mentions the key says anything about that key, and only a disagreement
   * proves the write was lost. A window passing in silence proves nothing.
   *
   * @param {number} receivedAt
   */
  reconcilePendingWrites(receivedAt) {
    if (!this.pendingWrites.size) {
      return;
    }

    //commands to resend once the pass is over, deduplicated: one can answer
    //several keys. Collected rather than sent from inside the loop, because a
    //status that contradicts two different commands would otherwise fire both
    //at once, which is the race the recovery path exists to undo
    /** @type {string[][]} */
    const resend = [];
    const queued = new Set();

    for (const [key, pending] of [...this.pendingWrites]) {
      //a status already in flight when the write was sent cannot have observed
      //it, and `since` carries a settling allowance so that one composed just as
      //the packet landed is discounted too. Erring this way costs at most a
      //skipped push; erring the other way reported a write the device applied
      if (receivedAt < pending.since) {
        continue;
      }

      //silence about a key is not disagreement with it: a status that never
      //mentions the key says exactly as much about the write as one sent before
      //it did. treating absent as unequal reported writes that were never lost
      if (!(key in this.obj)) {
        continue;
      }

      //the loose comparison rotationSpeed uses: device values arrive as strings
      //where the model maps hold numbers
      if ((this.obj[key] ?? '').toString() === (pending.expected ?? '').toString()) {
        this.pendingWrites.delete(key);
        this.loggedWriteFailure = false;
        continue;
      }

      if (pending.attempts < this.maxWriteRetries) {
        pending.attempts += 1;

        logger.debug(
          `Device reports ${key}=${this.obj[key]}, resending ${key}=${pending.expected}`,
          this.accessory.displayName
        );

        if (!queued.has(pending.args.join(' '))) {
          queued.add(pending.args.join(' '));
          resend.push(pending.args);
        }
        continue;
      }

      this.pendingWrites.delete(key);
      this.reportWriteFailure(key, pending);
    }

    if (resend.length) {
      this.resendInTurn(resend);
    }

    clearTimeout(this.verifyTimeout);
    this.verifyTimeout = null;
    this.armVerifyTimeout();
  }

  /**
   * Every pending write a command carries.
   *
   * The command rather than the key is what all of this acts on, because one
   * `set` can carry several: an AC0850 speed is `D0310A` and `D0310C` together,
   * recorded as two pending writes sharing one argv. Working per key would fire
   * that one command once per key, and #77 saw a scene write lost under exactly
   * that shape, two `set` processes racing at a device that serves one
   * connection.
   *
   * @param {string[]} args
   * @returns {[string, PendingWrite][]}
   */
  writesFor(args) {
    const command = args.join(' ');

    return [...this.pendingWrites].filter(([, pending]) => pending.args.join(' ') === command);
  }

  /**
   * Holds a command's writes open until it has actually been transmitted.
   * Nothing the device sent before then is evidence about it, and `since` is
   * what reconcilePendingWrites measures an incoming status against.
   *
   * @param {string[]} args
   */
  holdWrites(args) {
    this.writesFor(args).forEach(([, pending]) => {
      pending.since = Infinity;
    });
  }

  /**
   * Opens that horizon again, a settling allowance after the command went on
   * the wire rather than the instant it did. The device does not answer a
   * fire-and-forget packet, it just keeps pushing status, and a push already on
   * its way when the packet lands still carries the old value. See WRITE_SETTLE
   * for what treating that as a contradiction cost on hardware.
   *
   * `token`, when given, restricts this to the entries `recordWrite` handed it
   * out for: a same-command retry recorded later (`pendingWrites` is keyed by
   * generic key, so it overwrites this call's own entries) must not have its
   * still-unsent write's horizon opened early by this one settling (issue
   * #83). Left out by `resendWrite`, which always means whatever is currently
   * pending for the command, a sweep rather than one call's own writes.
   *
   * @param {string[]} args
   * @param {number} [token]
   */
  markWriteSent(args, token) {
    const sentAt = Date.now() + this.writeSettle;

    this.writesFor(args).forEach(([, pending]) => {
      if (token !== undefined && pending.token !== token) {
        return;
      }
      pending.since = sentAt;
    });
  }

  /**
   * Gives up on every write a command carries, and puts HomeKit back to what
   * the device last reported. The setters update characteristics before the
   * command is on the wire, so a command that never left the host would
   * otherwise leave the Home app showing a state the device never reached.
   *
   * `token`, when given, restricts this to the entries `recordWrite` handed it
   * out for. Without it, a same-command retry recorded while this send was
   * still in flight -- overwriting this call's own entries in `pendingWrites`,
   * which is keyed by generic key -- would be the thing abandoned and reverted
   * once this send finally fails, undoing the user's newer intent rather than
   * the stale attempt that actually failed (issue #83). Left out by
   * `resendWrite`, which always means whatever is currently pending for the
   * command.
   *
   * @param {string[]} args
   * @param {number} [token]
   */
  abandonWrite(args, token) {
    this.writesFor(args).forEach(([key, pending]) => {
      if (token !== undefined && pending.token !== token) {
        return;
      }
      this.pendingWrites.delete(key);
      this.revertOptimisticUpdate(key);
    });
  }

  /**
   * Puts a command back on the wire, leaving the writes it carries pending.
   *
   * Callers do not await the send itself: the answer arrives as another status
   * line, not as an exit code.
   *
   * @param {string[]} args the command to resend
   * @returns {Promise<void>} settles when the command has been sent
   */
  resendWrite(args) {
    this.holdWrites(args);

    return this.sendCMD(args)
      .then(() => this.markWriteSent(args))
      .catch((err) => {
        this.abandonWrite(args);
        logger.error(err, this.accessory.displayName);
      });
  }

  /**
   * Puts the wake-up at the end of a batch.
   *
   * Two mechanisms could explain what issue #77 measured, and the evidence
   * cannot separate them. Under *contention*, two overlapping handshakes at a
   * one-connection device, order does not matter. Under *wake disturbance*, the
   * command that wakes the device has to be the last thing it hears, and a
   * second handshake arriving while it wakes knocks it over. So ordering the
   * wake-up last is a no-op if the first is true and load-bearing if the second
   * is, which makes it adoptable without knowing which.
   *
   * The rescue that was observed working sent speed first and power last, but
   * only by chance: insertion order used to be decided by which child process
   * exited first. Deterministic order also means a failure can be reproduced.
   *
   * Read off the pending write rather than by naming registers, so this needs
   * no per-model code, and only for a power-*on*: switching a device off cannot
   * wake it, so nothing about that write wants to go last.
   *
   * @param {string[][]} commands
   * @returns {string[][]}
   */
  orderPowerLast(commands) {
    const wake = this.pendingWrites.get('pwr');

    if (!wake || Number(wake.expected) !== 1) {
      return commands;
    }

    const command = wake.args.join(' ');
    const rest = commands.filter((args) => args.join(' ') !== command);

    return rest.length === commands.length ? commands : [...rest, wake.args];
  }

  /**
   * Sends a sweep's worth of resends one at a time, wake-up last. Firing them
   * together would be the very race that recovery is here to undo.
   *
   * @param {string[][]} commands
   */
  resendInTurn(commands) {
    return this.inWriteSequence(() => this.resendEachInTurn(commands));
  }

  /**
   * The body of `resendInTurn`, run as one write sequence.
   *
   * @param {string[][]} commands
   */
  async resendEachInTurn(commands) {
    const resendable = commands.map((args) => this.withoutRedundantPowerOn(args)).filter((args) => args !== null);
    const batch = this.orderPowerLast(resendable);

    //the whole batch's horizon closes up front rather than as each command is
    //reached: a status arriving while a later one waits its turn predates that
    //command going back on the wire, so it is not evidence about it
    batch.forEach((args) => this.holdWrites(args));

    for (const args of batch) {
      await this.resendWrite(args);
    }
  }

  /**
   * Drops writes the device never spoke to, and resends a wake-up once on the
   * way. What silence means depends on which device it came from, so see
   * reportWriteExpiry for which of these is worth telling the user about.
   */
  expirePendingWrites() {
    const now = Date.now();
    /** @type {string[][]} */
    const resend = [];
    const queued = new Set();

    //one unprompted resend on the way, at the window a responsive device would
    //have answered by. A `set` is a single unacknowledged packet, and resending
    //one costs a beep the device makes anyway; a wake-up command that was simply
    //dropped has nothing else that will ever notice.
    //
    //Once any of them is due they all go, so that a scene is one ordered batch
    //rather than a sweep per key. Each write's deadline is its own recordedAt
    //plus the window, and the setters record milliseconds apart, so judging them
    //separately split a power and a speed across two sweeps ordered by whichever
    //was recorded first: exactly the ordering resendInTurn exists to decide. The
    //cost is that a write recorded shortly before the sweep is resent a little
    //early, which is one more idempotent packet to a device already known to be
    //off, and blindResent still caps it at one per write
    const blindDue = [...this.pendingWrites.values()].some(
      (pending) => this.blindEligible(pending) && now - pending.recordedAt >= this.verifyWindow
    );

    for (const [key, pending] of [...this.pendingWrites]) {
      if (blindDue && this.blindEligible(pending)) {
        //flagged before the send, so nothing re-entrant can fire it twice
        pending.blindResent = true;

        logger.debug(
          `Nothing has answered ${key}=${pending.expected} while the device is off, resending it`,
          this.accessory.displayName
        );

        if (!queued.has(pending.args.join(' '))) {
          queued.add(pending.args.join(' '));
          resend.push(pending.args);
        }
        continue;
      }

      //each write owns its deadline: the timer is re-armed by every status, and
      //a device that keeps talking about other keys would otherwise hold a
      //pending write open indefinitely. the resend above does not move it, so
      //the give-up stays anchored to the original command
      if (now - pending.recordedAt < pending.window) {
        continue;
      }

      this.pendingWrites.delete(key);
      this.reportWriteExpiry(key, pending);
      this.revertOptimisticUpdate(key);
    }

    if (resend.length) {
      this.resendInTurn(resend);
    }
  }

  /**
   * Puts HomeKit back to what the plugin believes, for a write that has been
   * given up on.
   *
   * The setters update characteristics before the command is even on the wire,
   * because HomeKit expects an answer promptly and the device cannot give one.
   * That is fine while the write is still live, and wrong once it is not: the
   * Home app was left reporting PURIFYING_AIR for a purifier the plugin knew
   * was off, and stayed wrong until a real status happened to arrive, which for
   * an off device can be the better part of an hour (issue #77).
   *
   * `this.obj` is only ever assigned from a device status, so this publishes a
   * reading rather than a guess, and a device that has never answered has no
   * reading to publish. Every value here is the same expression processUpdate
   * pushes, so a reverted characteristic and a status-driven one agree.
   *
   * Only reached from expirePendingWrites. The other way a write is given up,
   * retries exhausted in reconcilePendingWrites, needs nothing: it runs from
   * processUpdate, and the status push immediately after it corrects HomeKit
   * from the very status that proved the write lost.
   *
   * Both exits say so, because neither is visible anywhere else. The revert
   * publishes the last reading, and a HomeKit that has abandoned the write has
   * already fallen back to that same value, so the tile looks identical whether
   * this ran or not. Measured on hardware over 11h35m without once being able
   * to tell which had happened.
   *
   * @param {string} key the generic key whose write was abandoned
   */
  revertOptimisticUpdate(key) {
    if (!this.everAnswered()) {
      logger.debug(
        `Leaving HomeKit's ${key} as it is, the device has never reported a reading to go back to`,
        this.accessory.displayName
      );
      return;
    }

    //the key is generic key space, which on some models is a register the
    //device need not have reported, so the reading is a suffix rather than an
    //`undefined` in the middle of the line
    const reading = key in this.obj ? ` (${this.obj[key]})` : '';

    logger.debug(
      `Putting HomeKit's ${key} back to the last reading the device gave${reading}`,
      this.accessory.displayName
    );

    const Characteristic = this.api.hap.Characteristic;
    const on = !!parseInt(this.obj.pwr);

    if (this.purifierService) {
      if (key === 'pwr') {
        this.purifierService
          .updateCharacteristic(Characteristic.Active, on ? 1 : 0)
          .updateCharacteristic(Characteristic.CurrentAirPurifierState, on ? 2 : 0);
        //a 0% from the slider gives way to the power-off beside it, so when
        //that is the write that failed the slider has nothing else to put it
        //back (seen on 2.1.0-beta.3: the tile back on, the slider left at 0%).
        //Still on means the write given up was an off
        if (on) {
          this.restoreSpeedAfterFailedOff();
        }
      }

      if (this.modeKeys().includes(key)) {
        this.purifierService.updateCharacteristic(Characteristic.TargetAirPurifierState, this.inAutoMode() ? 1 : 0);
      }

      //the speed is spread across whichever keys the model maps it to, so ask
      //the model rather than naming them here
      if (this.speeds.some((speedConfig) => key in speedConfig)) {
        this.purifierService.updateCharacteristic(Characteristic.RotationSpeed, this.rotationSpeed());
      }
    }

    if (this.humidifierService && (key === 'func' || key === 'rhset')) {
      const watered = !(this.obj.func == 'PH' && this.obj.wl == 0);
      const humidifying = on && this.obj.func === 'PH';

      this.humidifierService
        .updateCharacteristic(Characteristic.Active, humidifying ? 1 : 0)
        .updateCharacteristic(Characteristic.CurrentHumidifierDehumidifierState, humidifying ? 2 : 0)
        .updateCharacteristic(
          Characteristic.RelativeHumidityHumidifierThreshold,
          humidifying && watered ? this.humidityThreshold() : 0
        );
    }
  }

  /**
   * Reports a write that ran out of window without the device ever speaking to
   * it. The two silences this can be are not the same thing.
   *
   * From a device that was answering, silence past the window means this model
   * answers more slowly than the one the delays were chosen against. That is a
   * freshness problem rather than a lost command, and reporting it would turn
   * every unmeasured model into a warning loop, so it stays at debug.
   *
   * From a device the plugin knew was off, it is the opposite. A wake-up that
   * lands is answered quickly, even by a device that had been quiet for the
   * best part of an hour, so silence here is not the device being slow. The
   * plugin has asked twice across the whole backstop the stall detector allows
   * and heard nothing back at all, which on the evidence means the command
   * never arrived. A silent drop there is how an arrive-home automation fails
   * with nothing in the log (issue #77).
   *
   * Latched on the same flag as reportWriteFailure, since an automation that
   * keeps failing should report once rather than on every cycle.
   *
   * @param {string} key
   * @param {PendingWrite} pending
   */
  reportWriteExpiry(key, pending) {
    const waited = Math.round(pending.window / 1000);

    if (!pending.knownOff) {
      logger.debug(
        `No status covering ${key}=${pending.expected} arrived within ${waited}s`,
        this.accessory.displayName
      );
      return;
    }

    const sends = 1 + pending.attempts + (pending.blindResent ? 1 : 0);
    const summary =
      `The device never answered ${key}=${pending.expected} in ${waited}s while switched off, ` +
      `after ${sends} attempts. The command was most likely lost; see README Troubleshooting.`;

    if (this.loggedWriteFailure) {
      logger.debug(summary, this.accessory.displayName);
      return;
    }

    this.loggedWriteFailure = true;
    logger.warn(summary, this.accessory.displayName);
  }

  /**
   * Reports a write the device demonstrably did not apply: it answered, and its
   * answer disagrees. Latched like reportPollFailure, since the HomeKit
   * automation that produced it will keep producing it.
   *
   * The message says what was observed and no more. It used to name a lost
   * packet as the likely cause, which the plugin cannot see and which was wrong
   * in the one case anybody has watched from both ends: the device beeped for
   * every command it was sent (issue #77). Where a status has come back and
   * disagrees, the device is the place to look, not the network.
   *
   * @param {string} key
   * @param {{ expected: unknown, attempts: number }} pending
   */
  reportWriteFailure(key, pending) {
    const summary =
      `The device did not apply ${key}=${pending.expected} after ${pending.attempts + 1} attempts ` +
      `(it reports ${this.obj[key]}). It answered each time, so the command reached it and was ` +
      'not acted on; see README Troubleshooting.';

    if (this.loggedWriteFailure) {
      logger.debug(summary, this.accessory.displayName);
      return;
    }

    this.loggedWriteFailure = true;
    logger.warn(summary, this.accessory.displayName);
  }

  /**
   * Elicits a reading by re-subscribing. A second `aioairctrl` process cannot
   * be used to read back: the device serves one connection at a time and
   * answers a competing client with nothing. A *fresh* subscription is
   * answered, which is the only prompt read-back available.
   */
  requestRefresh() {
    if (this.shutdown || this.refreshing || this.restartTimeout || !this.airControl) {
      return;
    }

    logger.debug('Requesting a fresh reading from the device', this.accessory.displayName);
    this.refreshing = true;
    this.refreshKilledAt = Date.now();
    this.airControl.kill();
  }

  /**
   * Takes the services `accessories.service.js` wired, once, before the first
   * poll. They used to be looked up by display name at the top of every
   * `longPoll`, which a renamed service, or an accessory named like one of its
   * own services, could send to the wrong one (issue #183). Null for a service
   * whose option is off.
   *
   * @param {Partial<Record<ServiceField, any>>} services
   */
  useServices(services) {
    for (const field of SERVICE_FIELDS) {
      this[field] = services[field] || null;
    }
  }

  //Longpoll Process
  longPoll() {
    clearTimeout(this.processTimeout);
    clearTimeout(this.refreshTimeout);
    this.refreshTimeout = null;
    this.stdoutBuffer = '';
    this.stderrBuffer = '';
    this.stderrPartial = '';
    this.receivedData = false;
    this.stalled = false;
    this.stalledWhileOff = false;
    this.spawnFailed = false;
    this.refreshing = false;
    this.subscribedAt = Date.now();
    this.subscription += 1;
    //a write that proved the device back was judged against the subscription
    //this one replaces
    this.deviceBack = false;

    const child = spawn(this.binary, [...this.args, 'status-observe', '-J']);
    this.airControl = child;

    child.stdout.on('data', (data) => this.handleStdoutChunk(data));

    child.stderr.on('data', (data) => {
      const text = data.toString();

      this.captureStderr(text);
      logger.debug(text, this.accessory.displayName);
    });

    child.on('error', (/** @type {NodeJS.ErrnoException} */ err) => {
      const unrunnable = err.code === 'ENOENT' || err.code === 'EACCES' || err.code === 'EPERM';
      const error = unrunnable ? this.unrunnableBinaryError(err.code) : err;

      //'error' also fires on an already-running child, e.g. a kill that failed.
      //only a child that never started is a spawn failure; anything else must
      //still count toward the escalation threshold in 'close'
      const spawnFailure = child.pid === undefined;
      this.spawnFailed = spawnFailure;

      //a command that could not be started and one that would not stop are
      //different faults with the same event. calling the second one a failure
      //to run sends the reader after an aioairctrl install that is working
      const kind = spawnFailure ? 'spawn' : 'stop';

      //the summary has to stand on its own: 'error' carries the remedy, and a
      //user who set error:false to quieten a chatty device would otherwise be
      //left with a line that names neither the command nor what to do about it
      const summary = spawnFailure
        ? `Failed to run '${this.binary}' — see the startup log for how to fix the install`
        : 'Failed to stop the polling process';

      //only log the first failure of its kind in a retry loop to avoid spamming
      if (this.loggedFailureKind === kind) {
        logger.debug(error, this.accessory.displayName);
      } else {
        this.loggedFailureKind = kind;
        logger.warn(summary, this.accessory.displayName);
        logger.error(error, this.accessory.displayName);
      }

      this.scheduleRestart(spawnFailure ? this.spawnErrorRestartDelay : this.restartDelay);
    });

    child.on('close', (code) => {
      clearTimeout(this.processTimeout);
      this.processTimeout = null;

      logger.debug(
        `airControl process exited with code ${code} (${this.shutdown ? 'expected' : 'not expected'})`,
        this.accessory.displayName
      );

      if (this.shutdown) {
        return;
      }

      //a stream torn down on purpose has not failed, even if it produced
      //nothing before it was killed: the refresh elicits a reading, and the
      //off-state backstop only guards against a subscription that died unseen
      if (!this.receivedData && !this.spawnFailed && !this.refreshing && !this.stalledWhileOff) {
        this.pollFailures += 1;
        this.reportPollFailure(code);
      }

      logger.debug('Restarting polling process', this.accessory.displayName);
      this.scheduleRestart(this.restartDelay);
    });

    this.armStallTimeout();
  }

  /**
   * Keeps a bounded copy of what a failing process wrote to stderr, so that it
   * can explain itself when it dies without producing status. A Python
   * traceback is the whole diagnosis and it arrives last, so this keeps the
   * tail.
   *
   * The CLI's own progress records are dropped here rather than at report time,
   * so that with `debug` enabled its continuous chatter cannot push a real
   * diagnostic out of the budget. Only whole lines are judged: a Python crash
   * writes its traceback to stderr raw, after whatever the logger last wrote,
   * and swallowing that because the line above it was a `DEBUG:` record would
   * be far worse than keeping a stray continuation line.
   *
   * @param {string} text
   */
  captureStderr(text) {
    const lines = (this.stderrPartial + text).split('\n');

    //a CLI writing without newlines would otherwise grow this without bound
    this.stderrPartial = lines.pop().slice(-MAX_STDERR_CAPTURE);

    const kept = lines.filter((line) => !CLI_PROGRESS_LINE.test(line));

    if (kept.length) {
      this.stderrBuffer = (this.stderrBuffer + kept.join('\n') + '\n').slice(-MAX_STDERR_CAPTURE);
    }
  }

  /**
   * What of the captured stderr is worth showing a user. The trailing partial
   * line is included: a traceback's last line can arrive without a newline
   * before the process exits, and it is the line that names the exception.
   */
  reportableStderr() {
    const partial = CLI_PROGRESS_LINE.test(this.stderrPartial) ? '' : this.stderrPartial;

    return (this.stderrBuffer + partial).slice(-MAX_STDERR_CAPTURE).trim();
  }

  /**
   * Reports a poll that returned no status at all. Without this the plugin
   * respawns forever in silence: a broken `aioairctrl` install exits non-zero
   * on every attempt, and at debug level that looks identical to a device that
   * simply has nothing new to say.
   *
   * @param {number | null} code
   */
  reportPollFailure(code) {
    //a stall on a device that has never answered is already conclusive: the
    //subscription was accepted and nothing ever arrived, so it may be unplugged,
    //renumbered or on another network, and the first stall is the whole
    //diagnosis (#48). A device that *has* answered and then went quiet is a
    //different claim, and one that recovers on its own: 21 of them in a night on
    //an AC0850, every one self-recovered, all reported with the same "check that
    //the purifier is powered on" alarm as an unplugged one (#62). That waits for
    //the threshold like any other no-data close.
    const escalate = (this.stalled && !this.everAnswered()) || this.pollFailures >= FAILURE_ESCALATION_THRESHOLD;
    const kind = this.stalled ? 'stall' : 'exit';

    //HomeKit is told on every escalated failure, not only the first one logged,
    //so a characteristic a setter has since written to is marked again
    if (escalate) {
      this.markUnreachable();
    }

    const summary = this.stalled
      ? `No status received from the device within ${Math.round(this.stallTimeout / 1000)}s. Check that the purifier is powered on and that 'host' and 'port' are correct.`
      : `The polling process exited with code ${code} without returning any status (attempt ${this.pollFailures}). Check that '${this.binary}' runs as the Homebridge user (see README Troubleshooting).`;

    //a failure of a kind already warned about is repetition; a new kind means
    //the fault has changed and the user has not been told about this one
    if (!escalate || this.loggedFailureKind === kind) {
      logger.debug(summary, this.accessory.displayName);
      return;
    }

    this.loggedFailureKind = kind;
    logger.warn(summary, this.accessory.displayName);

    const stderr = this.reportableStderr();

    if (stderr) {
      logger.error(new Error(`${this.binary} wrote: ${stderr}`), this.accessory.displayName);
    }
  }

  /**
   * The error HomeKit shows as No Response.
   *
   * @returns {Error}
   */
  communicationFailure() {
    const { HapStatusError, HAPStatus } = this.api.hap;

    return new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  /**
   * Shows the accessory as No Response once a poll failure has escalated
   * (issue #178). Without this every read answered from the last reading,
   * however old, and a device that never answered read as one switched off.
   *
   * The read handlers throw (see `read`), and the error is also pushed onto the
   * characteristics that have no read handler of their own, which HAP otherwise
   * answers from their cached value. HAP does not notify on a pushed error, so
   * it is what the next read sees rather than an event.
   *
   * Only characteristics that `processUpdate` writes back on every status get
   * the error: a pushed value is what clears it, and the filter levels are only
   * pushed when the device reports that filter, so an error there could outlast
   * the outage. Those still read as their last value.
   *
   * A device that has reported itself switched off is exempt. These purifiers
   * answer only now and then while off, which is why the off state has its own
   * stall timeout and no failure report, and No Response would flap every
   * night. A device that has never answered is not known to be off, which is
   * exactly the case this exists for.
   */
  markUnreachable() {
    if (this.deviceKnownOff()) {
      return;
    }

    this.unreachable = true;

    const { Characteristic } = this.api.hap;
    const error = this.communicationFailure();
    /** @type {[any, string[]][]} */
    const pushed = [
      [this.purifierService, ['Active', 'CurrentAirPurifierState', 'RotationSpeed']],
      [this.airQualityService, ['AirQuality', 'PM2_5Density']],
      [this.temperatureService, ['CurrentTemperature']],
      [this.humidityService, ['CurrentRelativeHumidity']],
      [this.lightService, ['On']],
      [this.humidifierService, ['Active']],
    ];

    for (const [service, names] of pushed) {
      for (const name of service ? names : []) {
        service.updateCharacteristic(Characteristic[name], error);
      }
    }
  }

  /**
   * Answers a HomeKit read: from the last reading, or with No Response while
   * the device cannot be reached (see `markUnreachable`).
   *
   * @template T
   * @param {() => T} get
   * @returns {T}
   */
  read(get) {
    if (this.unreachable) {
      throw this.communicationFailure();
    }

    return get();
  }

  /**
   * Asks the device for a fresh reading once its own reporting goes quiet.
   *
   * Armed only from `processUpdate`, never from `longPoll`, and that is the
   * whole safety argument: the interval measures the time since a *reading*, so
   * a subscription that has not been answered yet is never killed, and an
   * interval shorter than a slow model's response latency degrades into wasted
   * waiting rather than into starvation. A device that pushes on its own faster
   * than the interval re-arms this before it ever fires.
   */
  armRefreshTimeout() {
    clearTimeout(this.refreshTimeout);
    this.refreshTimeout = null;

    if (!this.refreshInterval) {
      return;
    }

    this.refreshTimeout = setTimeout(() => {
      this.refreshTimeout = null;
      this.requestRefresh();
    }, this.refreshDelay());
  }

  /**
   * How long the plugin currently waits after a reading before re-subscribing:
   * what a refresh is measured to cost on this device, held between the
   * configured interval as a floor and the stall timeout as a ceiling. Past the
   * ceiling the fault detector tears the stream down anyway, so a refresh that
   * waited longer could never fire.
   */
  refreshDelay() {
    if (!this.refreshInterval) {
      return 0;
    }

    const cost = this.refreshCost === null ? this.refreshInterval : this.refreshCost;

    return Math.min(Math.max(cost, this.refreshInterval), this.stallTimeout);
  }

  /**
   * Prices the last refresh and adjusts how eager the next one is.
   *
   * Re-subscribing is a trade: it elicits a reading, and on some models it costs
   * far more than waiting for the device to push one. An AC0850 answers an
   * untouched stream every ~9 s but takes 140 s at the median to answer a
   * replacement subscription, so a refresh sized below its quiet period made
   * HomeKit *staler* (issue #71). Rather than replace one constant read off one
   * purifier with another, the interval follows what re-subscribing actually
   * costs here:
   *
   * The estimate is a smoothed average of what refreshes have actually cost,
   * and the wait is set to it directly. An earlier rule doubled and halved a
   * multiplier instead, comparing each cost against the current wait: back off
   * above it, come down at or below half of it. That cannot settle. A fixed
   * point needs the cost distribution to fall inside a deadband one octave wide,
   * and this hardware's is bimodal, so the multiplier flipped indefinitely -- 88
   * changes over 4.5 days on a live AC0850, a median of 19 minutes apart, 43 of
   * them the same 60s/120s pair. Half of that oscillation sat at the configured
   * floor, which is the eagerness #71 exists to avoid.
   *
   * Averaging the cost removes the deadband, so a bimodal signal produces one
   * wait between its modes rather than a flip across them. It settles into a
   * band rather than onto a point, since the input keeps moving, but the band is
   * a fraction of the octave the multiplier swung through.
   *
   * @param {number} receivedAt
   */
  adaptRefresh(receivedAt) {
    const killedAt = this.refreshKilledAt;

    this.refreshKilledAt = null;

    if (!killedAt || !this.refreshInterval) {
      return;
    }

    //a refresh that outran the fault detector says the same thing as one that
    //merely reached it, and clamping keeps a single outlier -- 1725s was
    //measured -- from sitting in the average for a dozen refreshes afterwards
    const cost = Math.min(receivedAt - killedAt, this.stallTimeout);
    const before = this.refreshDelay();
    const estimate = this.refreshCost === null ? this.refreshInterval : this.refreshCost;
    const weight = cost > estimate ? REFRESH_COST_RISE : REFRESH_COST_FALL;

    this.refreshCost = estimate + weight * (cost - estimate);

    const delay = this.refreshDelay();

    //every refresh moves the estimate, so logging each one would be noisier than
    //the rule it replaced. only a wait that moved enough to change behaviour is
    //worth a line
    if (Math.abs(delay - before) >= before / 5) {
      logger.debug(
        `Re-subscribing took ${Math.round(cost / 1000)}s against a ${Math.round(before / 1000)}s wait, ` +
          `asking for a fresh reading after ${Math.round(delay / 1000)}s from now on`,
        this.accessory.displayName
      );
    }
  }

  /**
   * Whether the device has ever answered. `this.obj` is assigned only from a
   * device status in `handleResponse`, never optimistically from a write, so an
   * empty one says the plugin has never heard from this device at all. It is
   * deliberately not `receivedData`, which is reset on every restart: what was
   * once known outlives the stream that reported it.
   */
  everAnswered() {
    return Object.keys(this.obj).length > 0;
  }

  /**
   * Whether the device has told us it is switched off. Model-independent:
   * `handleResponse` maps every dialect's registers back into generic key
   * space, so `pwr` is the generic key on all of them, the same basis
   * `processUpdate` uses to drive the Active characteristic.
   *
   * A device that has never answered is deliberately *not* known to be off: it
   * may be unplugged, misconfigured or on another network, which is exactly
   * what the stall warning exists to report. `this.obj` is empty until the
   * first status arrives, which says that on its own. It is deliberately not
   * `receivedData`, which is reset on every restart: the last known power
   * outlives the stream that reported it, and has to, since every off-state
   * stall is judged on a stream that has itself answered nothing yet.
   */
  deviceKnownOff() {
    return this.obj.pwr !== undefined && !parseInt(this.obj.pwr);
  }

  /**
   * Whether the device has told us it is switched on, on the same basis as
   * `deviceKnownOff`. Not simply its negation: a device that has never
   * answered is known to be neither.
   */
  deviceKnownOn() {
    return this.obj.pwr !== undefined && !!parseInt(this.obj.pwr);
  }

  /**
   * How long the stall detector waits, measured from the last *reading* rather
   * than from the process now running.
   *
   * Armed at spawn it measured "this subscription has not been answered yet",
   * which with a refresh cutting in at 60 s made every stall fire at 365 s
   * rather than the 300 s the constant claims (issue #71). A device that has
   * never answered has no reading to measure from, and that is precisely the
   * case the warning exists for (#48), so it still gets the full timeout.
   *
   * The floor is what stops a deadline that is already past from killing every
   * replacement subscription before it can answer: a fresh stream gets at least
   * as long as the refresh is currently willing to wait for a reading. That is
   * for a deadline overrun by something *other* than a stall, such as a refresh
   * whose replacement was slow to be answered.
   *
   * A stall that has already been acted on is spent, so the clock runs from the
   * teardown as much as from the last reading. Measured from the reading alone
   * the deadline stays permanently past on a device that is not answering, so
   * every later arm falls through to the floor: that is how the 30 min
   * off-state backstop degraded into a teardown every 5 min, six times the rate
   * the constant claims, for as long as the purifier stayed switched off.
   */
  stallDelay() {
    const timeout = this.deviceKnownOff() ? this.offStallTimeout : this.stallTimeout;
    const since = Math.max(this.lastReadingAt || 0, this.lastStallAt || 0);
    const elapsed = since ? Date.now() - since : 0;
    const grace = this.refreshInterval ? Math.min(this.refreshDelay(), timeout) : timeout;

    return Math.max(timeout - elapsed, grace);
  }

  /**
   * Restarts the observe stream when the device goes quiet for far longer than
   * a refresh cycle can account for. Re-armed by every status line, so this is
   * a fault detector rather than a poll: the refresh above is what keeps an
   * idle device fresh.
   *
   * A device that reports itself switched off gets a much longer timeout and no
   * failure report, because silence from one is not a fault: these purifiers
   * answer only intermittently while off, and tearing the subscription down
   * does not make them answer sooner. The regime is chosen at arm time, so it
   * follows the device within one status of it being switched on or off.
   */
  armStallTimeout() {
    clearTimeout(this.processTimeout);

    const off = this.deviceKnownOff();
    const delay = this.stallDelay();

    this.processTimeout = setTimeout(() => {
      if (this.airControl) {
        const silence = this.lastReadingAt ? Date.now() - this.lastReadingAt : delay;

        logger.debug(
          `No status received for ${Math.round(silence / 1000)}s${off ? ' while the device is off' : ''}, restarting the polling process`,
          this.accessory.displayName
        );
        this.stalled = true;
        this.stalledWhileOff = off;
        this.lastStallAt = Date.now();
        //a refresh whose replacement subscription was never answered cost more
        //than any wait would have, which is the strongest evidence there is
        //that this device is not worth re-subscribing to so eagerly
        this.adaptRefresh(Date.now());
        this.airControl.kill();
      }
    }, delay);
  }

  handleStdoutChunk(data) {
    this.stdoutBuffer += data.toString();

    if (this.stdoutBuffer.length > MAX_STDOUT_BUFFER) {
      logger.warn('Device response exceeded buffer limit, discarding buffered data', this.accessory.displayName);
      this.stdoutBuffer = '';
      return;
    }

    const lines = this.stdoutBuffer.split('\n');
    this.stdoutBuffer = lines.pop();

    for (const line of lines) {
      if (line.trim()) {
        this.processUpdate(line);
      }
    }
  }

  scheduleRestart(delay) {
    if (this.shutdown || this.restartTimeout) {
      return;
    }

    this.restartTimeout = setTimeout(() => {
      this.restartTimeout = null;
      this.longPoll();
    }, delay);
  }

  async processUpdate(line) {
    const receivedAt = Date.now();

    //a line arriving proves the stream is alive, whether or not it parses, so
    //both the stall deadline and the price of the last refresh date from here
    this.lastReadingAt = receivedAt;
    this.adaptRefresh(receivedAt);

    if (this.airControl && !this.shutdown) {
      this.armStallTimeout();
      this.armRefreshTimeout();
    }

    try {
      const response = JSON.parse(line);

      //only a parseable status proves the device is healthy. a CLI that writes
      //a traceback to stdout instead of stderr would otherwise clear the
      //failure counters on every retry and never escalate
      this.receivedData = true;
      this.pollFailures = 0;
      this.loggedParseFailure = false;
      //the characteristics marked unreachable are cleared by the values pushed
      //below, and the read handlers by this
      this.unreachable = false;

      if (this.loggedFailureKind) {
        this.loggedFailureKind = null;
        logger.info('Device is responding again', this.accessory.displayName);
      }

      this.handleResponse(response);
    } catch (err) {
      //the brake the poll path already has, for the same reason. this normally
      //never fires, since the CLI writes only status JSON to stdout, but if it
      //ever began writing something else continuously that would be two log
      //entries per line for as long as it lasted, filling a disk and burying
      //everything else. the first one is the one worth seeing
      if (this.loggedParseFailure) {
        logger.debug('Failed to parse device response', this.accessory.displayName);
        logger.debug(err, this.accessory.displayName);
        return;
      }

      this.loggedParseFailure = true;
      logger.warn('Failed to parse device response', this.accessory.displayName);
      logger.error(err, this.accessory.displayName);
      return;
    }

    //outside the parse guard above: a failure in here is not a parse failure,
    //and must not be reported as one
    this.reconcilePendingWrites(receivedAt);

    try {
      //Air Purifier
      this.purifierService
        .updateCharacteristic(this.api.hap.Characteristic.Active, parseInt(this.obj.pwr) ? 1 : 0)
        .updateCharacteristic(this.api.hap.Characteristic.CurrentAirPurifierState, parseInt(this.obj.pwr) ? 2 : 0)
        .updateCharacteristic(this.api.hap.Characteristic.RotationSpeed, this.rotationSpeed());

      //pushing these from a key the model never reports would push a default,
      //not a reading: 'mode' absent reads as AUTO and 'cl' absent as unlocked
      if (this.supportsMode()) {
        this.purifierService.updateCharacteristic(
          this.api.hap.Characteristic.TargetAirPurifierState,
          this.inAutoMode() ? 1 : 0
        );
      }

      if (this.supports('cl')) {
        this.purifierService.updateCharacteristic(
          this.api.hap.Characteristic.LockPhysicalControls,
          this.obj.cl ? 1 : 0
        );
      }

      if (this.airQualityService) {
        this.airQualityService
          .updateCharacteristic(this.api.hap.Characteristic.AirQuality, airQualityLevel(this.obj.iaql))
          .updateCharacteristic(this.api.hap.Characteristic.PM2_5Density, hapNumber(this.obj.pm25, 0, 1000));
      }

      if (this.temperatureService) {
        this.temperatureService.updateCharacteristic(
          this.api.hap.Characteristic.CurrentTemperature,
          hapNumber(this.obj.temp, -270, 100)
        );
      }

      if (this.humidityService) {
        this.humidityService.updateCharacteristic(
          this.api.hap.Characteristic.CurrentRelativeHumidity,
          hapNumber(this.obj.rh, 0, 100)
        );
      }

      if (this.lightService) {
        if (this.obj.pwr == '1') {
          this.lightService
            .updateCharacteristic(this.api.hap.Characteristic.On, this.obj.aqil > 0)
            .updateCharacteristic(this.api.hap.Characteristic.Brightness, hapNumber(this.obj.aqil, 0, 100));
        } else {
          this.lightService.updateCharacteristic(this.api.hap.Characteristic.On, false);
        }
      }

      if (this.humidifierService) {
        let water_level = 100;
        let speed_humidity = 0;

        if (this.obj.func == 'PH' && this.obj.wl == 0) {
          water_level = 0;
        }

        if (this.obj.pwr == '1') {
          if (this.obj.func == 'PH' && water_level == 100) {
            speed_humidity = this.humidityThreshold();
          }
        }

        this.humidifierService
          .updateCharacteristic(
            this.api.hap.Characteristic.Active,
            parseInt(this.obj.pwr) ? (this.obj.func === 'PH' ? 1 : 0) : 0
          )
          .updateCharacteristic(this.api.hap.Characteristic.CurrentRelativeHumidity, hapNumber(this.obj.rh, 0, 100))
          .updateCharacteristic(this.api.hap.Characteristic.WaterLevel, water_level)
          .updateCharacteristic(this.api.hap.Characteristic.TargetHumidifierDehumidifierState, 1)
          .updateCharacteristic(this.api.hap.Characteristic.RelativeHumidityHumidifierThreshold, speed_humidity);

        //the tank running dry puts the purifier in Auto. Only on the reading
        //that first shows it empty, and only out of manual: the write leaves
        //func at PH, so the tank still reads empty afterwards, and repeating it
        //sent a `set` per reading and undid any manual mode picked meanwhile.
        //Only a reported water level ends the dry spell: a reading without
        //one, or with the humidifier off, says nothing about the tank
        const tankRanDry = water_level == 0 && !this.tankWasEmpty;
        if (water_level == 0) {
          this.tankWasEmpty = true;
        } else if (this.obj.wl !== undefined && this.obj.wl != 0) {
          this.tankWasEmpty = false;
        }

        if (water_level == 0) {
          if (tankRanDry && !this.inAutoMode()) {
            //no HomeKit write to report a failure to here, and the setter has
            //already logged it, so it must not cut this update short
            await this.setPurifierTargetState(true).catch(() => {});
          }

          this.humidifierService
            .updateCharacteristic(this.api.hap.Characteristic.Active, 0)
            .updateCharacteristic(this.api.hap.Characteristic.CurrentHumidifierDehumidifierState, 0)
            .updateCharacteristic(this.api.hap.Characteristic.RelativeHumidityHumidifierThreshold, 0);
        }

        if (this.wickFilterService && this.obj.wicksts !== undefined) {
          const fltwicklife = hapNumber(Math.round((this.obj.wicksts / 4800) * 100), 0, 100);
          const fltwickchange = fltwicklife <= this.filterChangeThreshold;

          this.wickFilterService
            .updateCharacteristic(this.api.hap.Characteristic.FilterChangeIndication, fltwickchange)
            .updateCharacteristic(this.api.hap.Characteristic.FilterLifeLevel, fltwicklife);
        }
      }

      if (this.preFilterService && this.obj.fltsts0 !== undefined) {
        const fltsts0maxlife = this.obj.flttotal0 ? this.obj.flttotal0 : 360;
        const fltsts0life = hapNumber((this.obj.fltsts0 / fltsts0maxlife) * 100, 0, 100);
        const fltsts0change = fltsts0life <= this.filterChangeThreshold;

        this.preFilterService
          .updateCharacteristic(this.api.hap.Characteristic.FilterChangeIndication, fltsts0change)
          .updateCharacteristic(this.api.hap.Characteristic.FilterLifeLevel, fltsts0life);
      }

      if (this.carbonFilterService && this.obj.fltsts2 !== undefined) {
        const fltsts2maxlife = this.obj.flttotal2 ? this.obj.flttotal2 : 4800;
        const fltsts2life = hapNumber((this.obj.fltsts2 / fltsts2maxlife) * 100, 0, 100);
        const fltsts2change = fltsts2life <= this.filterChangeThreshold;

        this.carbonFilterService
          .updateCharacteristic(this.api.hap.Characteristic.FilterChangeIndication, fltsts2change)
          .updateCharacteristic(this.api.hap.Characteristic.FilterLifeLevel, fltsts2life);
      }

      if (this.hepaFilterService && this.obj.fltsts1 !== undefined) {
        const fltsts1maxlife = this.obj.flttotal1 ? this.obj.flttotal1 : 4800;
        const fltsts1life = hapNumber((this.obj.fltsts1 / fltsts1maxlife) * 100, 0, 100);
        const fltsts1change = fltsts1life <= this.filterChangeThreshold;

        this.hepaFilterService
          .updateCharacteristic(this.api.hap.Characteristic.FilterChangeIndication, fltsts1change)
          .updateCharacteristic(this.api.hap.Characteristic.FilterLifeLevel, fltsts1life);
      }
    } catch (err) {
      logger.warn('Error updating characteristics from device response', this.accessory.displayName);
      logger.error(err, this.accessory.displayName);
    }
  }

  kill(shutdown) {
    this.shutdown = shutdown || false;

    clearTimeout(this.processTimeout);
    clearTimeout(this.restartTimeout);
    clearTimeout(this.verifyTimeout);
    clearTimeout(this.refreshTimeout);
    clearTimeout(this.writeBatchTimeout);
    this.processTimeout = null;
    this.restartTimeout = null;
    this.verifyTimeout = null;
    this.refreshTimeout = null;
    this.writeBatchTimeout = null;
    this.pendingWrites.clear();

    //a write still waiting out its coalescing window has already applied its
    //optimistic HomeKit update but has no pendingWrites entry yet to revert;
    //flushing now rather than leaving the cleared timer above to strand it
    //sends it on its way, the same fate an already-in-flight write has today.
    //a speed still waiting out its debounce goes the same way, with the batch
    this.pendingSpeed?.fire();

    if (this.writeBatch.length) {
      this.flushWriteBatch();
    }

    if (this.airControl) {
      logger.debug('Killing airControl process', this.accessory.displayName);
      this.airControl.kill();
    }
  }
}

module.exports = Handler;
