![homebridge-philipsair-platform: Philips air purifiers in Apple Home](https://raw.githubusercontent.com/atdr/homebridge-philipsair-platform/main/images/banner.png)

# homebridge-philipsair-platform

[![verified-by-homebridge](https://img.shields.io/badge/homebridge-verified-blueviolet?color=%23491F59&style=flat-square&logoColor=%23FFFFFF&logo=homebridge)](https://github.com/homebridge/homebridge/wiki/Verified-Plugins)
[![npm](https://img.shields.io/npm/v/@atdr/homebridge-philipsair-platform.svg?style=flat-square)](https://www.npmjs.com/package/@atdr/homebridge-philipsair-platform)
[![npm@beta](https://img.shields.io/npm/v/@atdr/homebridge-philipsair-platform/beta.svg?style=flat-square&label=npm%40beta)](https://www.npmjs.com/package/@atdr/homebridge-philipsair-platform/v/beta)
[![npm](https://img.shields.io/npm/dt/@atdr/homebridge-philipsair-platform.svg?style=flat-square)](https://www.npmjs.com/package/@atdr/homebridge-philipsair-platform)
[![GitHub last commit](https://img.shields.io/github/last-commit/atdr/homebridge-philipsair-platform.svg?style=flat-square)](https://github.com/atdr/homebridge-philipsair-platform)
[![CI](https://img.shields.io/github/actions/workflow/status/atdr/homebridge-philipsair-platform/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/atdr/homebridge-philipsair-platform/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/codecov/c/github/atdr/homebridge-philipsair-platform?style=flat-square&label=coverage)](https://codecov.io/gh/atdr/homebridge-philipsair-platform)

A [Homebridge](https://homebridge.io) plugin that brings Philips air purifiers
and humidifiers into Apple Home. It talks to the device directly on your own
network, over the encrypted CoAP protocol the purifiers use, with no Philips
account and no cloud service in the path.

In the Home app you get:

- An **air purifier** with power, fan speed, air quality and filter status
- An optional separate **humidifier** accessory
- Optional **temperature** and **humidity** sensors
- The device's own **lights** as lightbulbs

Not every model exposes every control. The AC0850, for example, reports no child
lock register, so that control is not offered in the Home app for that model. On
every model, Auto is on the Home app's auto/manual switch rather than on the fan
speed slider, and as everywhere in the Home app, 0% switches the purifier off.
The slider's steps differ per model:
[Controls by model](https://github.com/atdr/homebridge-philipsair-platform/blob/main/docs/controls.md)
lists them, with the other controls that vary.

## Requirements

- **Homebridge** `^1.8` or `^2.0`
- **Node** `^22.10`, `^24`, or `^26`. Node 26 needs Homebridge 2.3 or later,
  since no 1.x release supports it
- **Python 3.12+** and the [`aioairctrl`](https://pypi.org/project/aioairctrl/)
  CLI, installed for the user that runs Homebridge. Device communication is not
  pure JavaScript: the plugin runs this command to speak the purifiers'
  protocol, and it is not installed automatically.
- A Philips purifier on the same network, at an address that does not change

## Quick start

### 1. Install aioairctrl

```bash
pipx install aioairctrl
sudo -u homebridge aioairctrl --help
```

The second command is the one that matters: the CLI has to run as the account
Homebridge runs as, not just as you. The plugin runs the same check itself at
startup and says what to fix in the log if it cannot run the command.

<details>
<summary>
Other platforms, other install methods, and what to do if it is not on the PATH
</summary>

On macOS, `brew install pipx`. On Windows, install Python from
[python.org](https://www.python.org/downloads/) and then
`py -m pip install --user pipx`. On Debian/Ubuntu,
`sudo apt install python3 pipx` first.

Any install method works (`pip install --user`, a virtualenv,
`sudo python3 -m pip install --break-system-packages aioairctrl`) as long as the
`aioairctrl` command is available to the Homebridge user.

If the executable is not on that user's PATH, which is common with pipx because
it installs to `~/.local/bin`, run `which aioairctrl` and put the full path it
prints into the **aioairctrl Path** option, e.g.
`/home/pi/.local/bin/aioairctrl`.

The latest `aioairctrl` needs Python 3.12 or newer; on older Python versions pip
and pipx fall back to an older release. If startup reports a problem, see
[Cannot run aioairctrl](#cannot-run-aioairctrl).

</details>

### 2. Install the plugin

Search for `philipsair` on the **Plugins** page of the
[Homebridge UI](https://github.com/homebridge/homebridge-config-ui-x), or
install it from the command line:

```bash
sudo npm install -g @atdr/homebridge-philipsair-platform@latest
```

### 3. Give the purifier a fixed address

The plugin reaches your device at the address you configure and never
rediscovers it. If your router hands out addresses by DHCP, that address can
change when the lease renews, and the accessory then stops responding with
nothing in the log to explain why.

Set a **DHCP reservation** for the purifier on your router, sometimes called a
static lease or an address reservation, and use the reserved address in the
config. A hostname such as `purifier.local` works too, on a network that
resolves it reliably.

### 4. Add the device in the Homebridge UI

Open the plugin's settings, add a device, and fill in **Model**, **Name** and
**Host Address**. Everything else has a working default, and the UI explains
each field as you go.

> [!IMPORTANT]
> **Model** and **Name** are not interchangeable. **Model** is the ID printed on
> the device (`AC0850`), and it selects the commands the plugin sends. **Name**
> is only your own label in the Home app (`Bedroom Purifier`). Putting the model
> ID in Name and leaving Model unset is the single most common configuration
> mistake with this plugin, and it leaves you with an accessory whose controls
> do nothing.

<details>
<summary>Finding your model ID</summary>

It is printed on the label on the back or underside of the unit, and shown in
the Philips app. It looks like `AC0850/11`, and you enter only the part before
the slash, `AC0850`. The suffix is a regional variant and is not part of the ID
the plugin matches. Case and stray spaces do not matter.

</details>

<details>
<summary>Checking the device answers before you configure it</summary>

Confirm the purifier talks to this machine at all, using the address from step
3:

```bash
aioairctrl -H 10.0.1.16 -P 5683 status -J
```

Allow up to 90 seconds for a reply. These purifiers serve **one connection at a
time**, so stop Homebridge first if it is already polling this device, and run
the check with the purifier switched **on**. One that is switched off can
legitimately stay silent for half an hour.

The keys it prints are the device's own status registers. The plugin translates
them using the mapping selected by **Model**.

</details>

## Configuration

The Homebridge UI documents every field inline, so this section is a reference
for editing `config.json` by hand.

### Platform options

| Option           | Description                                                                    | Default                |
| ---------------- | ------------------------------------------------------------------------------ | ---------------------- |
| `platform`       | Must always be `PhilipsAirPlatform`. **Required.**                             | none                   |
| `name`           | Name for the log.                                                              | `"PhilipsAirPlatform"` |
| `aioairctrlPath` | Full path to the `aioairctrl` executable, if it is not on the PATH.            | _(PATH lookup)_        |
| `debug`          | Logs every device status and command. Very noisy; switch it off afterwards.    | `false`                |
| `cliDebug`       | Adds aioairctrl's own debug log to the plugin's.[^cli-debug]                   | `false`                |
| `warn`           | Reports problems the plugin recovered from, such as a lost command.            | `true`                 |
| `error`          | Reports the underlying error behind a problem.[^always-reported]               | `true`                 |
| `extendedError`  | Includes the full stack trace with each error. Useful when reporting an issue. | `true`                 |
| `devices`        | Array of the purifiers to expose, one entry each. **Required.**                | none                   |

### Device options

Each entry in the `devices` array is one purifier. Three fields are required:

| Option  | Description                                                                                                                                          |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model` | The model ID printed on the device, without the regional suffix. Selects the command set the plugin sends, so see [Device support](#device-support). |
| `name`  | Your own label for the device in the Home app. Not the model ID.                                                                                     |
| `host`  | IP address or hostname of the device. Give it a fixed address first (Quick start, step 3).                                                           |

<details>
<summary>Optional device options</summary>

The Homebridge UI offers an option only where it can do something for the model
you entered, so the AC0850, for example, shows only `airQuality` and
`hepaFilter` among the optional accessories and extras. An option you already
switched on stays on show, so you can switch it off. A model without a mapping
of its own keeps every option.

| Option                  | Description                                                                                                                                                                            | Default     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `active`                | Set `false` to skip this device without deleting its configuration.                                                                                                                    | `true`      |
| `port`                  | Port of your device.                                                                                                                                                                   | `5683`      |
| `refreshInterval`       | Shortest wait after a reading before asking for another. `0` disables the refresh entirely. See [The state in the Home app is out of date](#the-state-in-the-home-app-is-out-of-date). | `60`        |
| `manufacturer`          | Shown in the Home app. Cosmetic only.                                                                                                                                                  | `"Philips"` |
| `serialNumber`          | Shown in the Home app. Cosmetic only. Left unset, the device's own ID replaces the default once the device reports it.[^accessory-info]                                                | `"000000"`  |
| `sleepSpeed`            | Adds a 'sleep' step below the lowest fan speed.[^sleep-speed]                                                                                                                          | `false`     |
| `allergicFunc`          | Makes Auto in the Home app start the allergen mode instead of the general Auto mode.[^allergic]                                                                                        | `false`     |
| `preFilter`             | Expose pre-filter status to HomeKit.[^model-option][^filter-default]                                                                                                                   | model       |
| `carbonFilter`          | Expose active carbon filter status to HomeKit.[^model-option][^filter-default]                                                                                                         | model       |
| `hepaFilter`            | Expose HEPA/NanoProtect filter status to HomeKit.[^model-option][^filter-default]                                                                                                      | model       |
| `filterChangeThreshold` | Remaining filter life, in percent, at or below which the Home app asks for a filter change. `0` asks only once a filter is used up.                                                    | `10`        |
| `airQuality`            | Show the air quality and PM2.5 reading as a sensor in HomeKit. Set `false` if another sensor already covers the room.[^model-option][^air-default]                                     | model       |
| `humidifier`            | Expose a separate humidifier accessory to HomeKit.                                                                                                                                     | `false`     |
| `light`                 | Expose device lights as lightbulbs to HomeKit.[^model-option]                                                                                                                          | `false`     |
| `temperature`           | Expose device temperature as a temperature sensor to HomeKit.[^model-option]                                                                                                           | `false`     |
| `humidity`              | Expose device humidity as a humidity sensor to HomeKit.[^model-option]                                                                                                                 | `false`     |

</details>

Each service the plugin adds carries its own name, the device `name` for the
purifier and a fixed label for the rest, such as `Air Quality`, `Pre Filter` or
`Light`, so the Home app can label their tiles apart. The plugin sets that name
once. A tile renamed in the Home app keeps its new name across restarts.

For a complete `config.json`, see
[`example-config.json`](https://github.com/atdr/homebridge-philipsair-platform/blob/main/example-config.json)
in the repository.

## Device support

The `model` field selects how the plugin encodes power, mode and fan speed,
because Philips models do not agree on any of the three. It also sets the fan
speed slider's steps and which controls the Home app offers, as
[Controls by model](https://github.com/atdr/homebridge-philipsair-platform/blob/main/docs/controls.md)
lists for each model.

Supported mappings come from people who own the hardware: users and contributors
of the
[original plugin](https://github.com/seydx/homebridge-philipsair-platform), the
Home Assistant integration
[ha-philips-airpurifier](https://github.com/ruaan-deysel/ha-philips-airpurifier)
with corrections from its Homebridge port
[homebridge-philips-airctrl](https://github.com/ruaan-deysel/homebridge-philips-airctrl),
and, for the AC0650, the AC0651 and the dash-less AC1715, the Philips cloud
plugin
[homebridge-philips-airplus](https://github.com/Micheledipaola/homebridge-philips-airplus).
Most have not been tried on hardware by this project.
[THIRD_PARTY_NOTICES.md](https://github.com/atdr/homebridge-philipsair-platform/blob/main/THIRD_PARTY_NOTICES.md)
records what came from where. The model dropdown in the Homebridge UI offers
every Supported model.

A mapping that does not fit shows up as an accessory whose controls do nothing,
and the log tells you: the plugin compares the first status a device sends with
the mapping in force and reports a mismatch (see
[Troubleshooting](#the-device-appears-in-the-home-app-but-none-of-its-controls-work)).

**Report your model** on the
[model support form](https://github.com/atdr/homebridge-philipsair-platform/issues/new?template=model_support.yml),
whether it works (a confirmed Supported model earns the ★), its controls
misbehave, or it is not supported yet. Attach a status dump from the device,
which is what a mapping is derived from, so a report with one can usually be
acted on straight away:

```bash
aioairctrl -H 10.0.1.16 -P 5683 status -J
```

Support falls into four tiers:

| Tier            | Description and models                                                                                                                                                                                                                                                                                                                                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Validated ★** | As Supported, and also confirmed on hardware by this project.<br>**Models:** AC0850 ★                                                                                                                                                                                                                                                                                                        |
| **Supported**   | Dedicated mapping, taken from a source with hardware evidence.<br>**Models:** AC0651, AC0950, AC0951, AC1214, AC1715, AC2210, AC2220, AC2221, AC2729, AC2889, AC2936, AC2939, AC2958, AC2959, AC3033, AC3036, AC3039, AC3055, AC3059, AC3210, AC3220, AC3221, AC3259, AC3420, AC3421, AC3737, AC3829, AC3836, AC3854, AC3858, AC4220, AC4221, AC4236, AC4550, AC4558, AC5659, AC5660, AMF765 |
| **Cloud only**  | Has a mapping, but owners report that it only works through Philips' cloud. If yours refuses the connection, this plugin cannot control it.<br>**Models:** AC0650                                                                                                                                                                                                                            |
| **Other**       | Default mapping. Often fits, never guaranteed.<br>**Models:** Any other model                                                                                                                                                                                                                                                                                                                |

## Troubleshooting

Turn on **Debug Log** in the plugin settings in the Homebridge UI, or set
`debug` to `true` in the platform block of `config.json`, then restart
Homebridge and reproduce the problem. Switch it off again afterwards: it logs
every status and every command, and it is very noisy.

[Symptoms](#symptoms) covers what you see in the Home app.
[Log messages](#log-messages) covers what the plugin writes to the Homebridge
log, one entry per message.

### Symptoms

#### The device appears in the Home app but none of its controls work

<details>
<summary>Almost always the model field. Three things to check.</summary>

The accessory is there, its tiles respond to taps, and the purifier ignores
every one of them.

Philips models encode power, mode and fan speed differently, and the plugin
picks the encoding from `model`. When that field is missing, misspelled, or
holds a display name rather than an ID, the plugin falls back to a default
mapping and sends commands your device has no registers for. Nothing reports an
error: commands go out over an unacknowledged protocol and the device simply
discards the ones it does not understand.

Check all three of these:

1. `model` holds the ID printed on the device, without the regional suffix.
   `AC0850/11` means `AC0850`. It is not a display name such as `Air Purifier`
   or `Bedroom`. Case and stray spaces do not matter, and the suffix is ignored.

2. The model ID is not sitting in `name` instead. `name` is only the label shown
   in the Home app. If the plugin finds a model ID it recognises there while
   `model` names nothing it recognises, it uses it anyway and warns, so the
   device works while the config is still wrong:

   ```text
   AC0850: "AC0850" in the device name looks like a model ID, and no model is configured. Using the AC0850 command set. Move it to the model field to silence this.
   ```

3. The log names the command set every device starts with. This line is the one
   to look for:

   ```text
   Bedroom: Using the AC0850 command set.
   ```

   A device that instead reports `No dedicated mapping for model "..."`, or
   `No model is configured`, is running on the default mapping. That is expected
   for a model in the Other tier, and a bug in your config if your model is
   Supported.

The plugin also checks the config against the device itself. The first status a
device sends is compared with the mapping in force, and one that answers in
registers the mapping cannot read is reported:

```text
Bedroom: This device reports registers this model mapping does not know (D01102, D03102, D0310A, D0310C), and they match the AC0850 mapping. Its controls will not work until the model is set to AC0850 in the plugin config. Until then the AC0850 command set will be used from the next restart.
```

It remembers what it identified, so a device with no usable model configured
picks up the right mapping by itself from the next restart, and says so each
time it starts:

```text
Bedroom: Using the AC0850 command set instead of the default, detected from this device's own status on an earlier run.
```

Expect the Home app to change at the restart that adopts a model. A mapping
knows which controls a model has no register for, so tiles the previous run
offered can disappear. That is the plugin matching what the device can actually
do, not a fault.

That is a fallback, not a fix. Setting `model` correctly is what makes the
plugin get the device right on its first run, including which services it offers
in the Home app.

The same check covers a model that ships in two register dialects (see
[Fan speed and Auto](https://github.com/atdr/homebridge-philipsair-platform/blob/main/docs/controls.md#fan-speed-and-auto)).
A device that answers in the model's other dialect, for instance after a Wi-Fi
firmware update, is reported once, and its controls work from the next restart:

```text
Bedroom: This device reports model AC0850/11, region 11, Wi-Fi firmware AWS_Philips_AIR@62, dashed registers, not the dash-less registers the AC0850 mapping in force uses, so its controls will not work until the next restart. From the next restart the dashed AC0850 command set will be used.
```

When the device names a different model from the one configured, its dialect is
judged against the model it names, and the restart that adopts that model adopts
the matching dialect with it.

If the model is right and the controls still do nothing, set `debug` to true,
copy a logged status line, and open an issue with it.

</details>

#### The state in the Home app is out of date

<details>
<summary>
These purifiers report on their own schedule. The refresh interval is a floor,
not a cadence.
</summary>

These purifiers report spontaneously only while their values are changing, so a
device sitting idle can stay quiet for several minutes at a time. The plugin
therefore asks for a fresh reading `refreshInterval` seconds after the last one,
by re-subscribing, which is what prompts the device to answer.

A purifier that is switched **off** is a case of its own: some models answer
only every few minutes, or not at all for half an hour, and nothing the plugin
does makes them answer sooner. Its reported state stays `off` throughout, and
the plugin stops asking so often rather than restarting and warning in a loop.

The interval is a floor rather than a fixed cadence. Re-subscribing is a trade:
it prompts a reading, and on some devices it costs far more than simply waiting
would have. On a tested AC0850 a subscription left alone was answered every 9
seconds, while a replacement one took 140 seconds at the median, so a fixed 60
second refresh made the Home app **staler**, not fresher. The plugin therefore
times each re-subscription it asks for, and where one costs more than the wait
it replaced it waits longer next time, up to the point where it stops asking
altogether and leaves the device to report on its own. A device that answers a
fresh subscription promptly keeps the interval you configured.

The default of 60 seconds suits every device tested so far; raise it if your
device reports often enough on its own, or set it to `0` to switch the refresh
off entirely and rely on the device alone. Values below 15 seconds are treated
as 15, because a device generally needs longer than that to answer a fresh
subscription.

</details>

### Log messages

#### Cannot run aioairctrl

<details>
<summary>
The startup check failed. The message names one of three causes.
</summary>

At startup, when at least one device is active, the plugin runs
`aioairctrl --help` once to check the CLI works before any device tries to use
it. If that fails it reports the cause, what it ran, and how to fix it, then
carries on loading, so the accessories still appear, but none of them will work
until the install is fixed.

**Not installed, or not on the PATH.** The commonest case. The report includes
the PATH it searched, which is usually the answer: pipx installs to
`~/.local/bin`, and service accounts frequently do not search it. Install the
CLI for the user that runs Homebridge, then confirm it:

```bash
pipx install aioairctrl
sudo -u homebridge aioairctrl --help
```

If the command works for you but not for that user, run `which aioairctrl` and
set the `aioairctrlPath` platform option to the full path it prints.

**Found, but not executable.** The file is where the config says it is, and the
Homebridge user may not run it. This is ownership or permissions, not a missing
install, so reinstalling will not help:

```bash
ls -l /path/from/your/config
chmod +x /path/from/your/config
```

If `aioairctrlPath` points at a directory rather than the executable itself, the
plugin says so explicitly.

**Starts, but its Python environment is broken.** The command exists and dies
immediately; the plugin quotes the CLI's own output.
`ModuleNotFoundError: No module named 'aioairctrl'` means the executable
survived an install its libraries did not, which happens when the CLI and its
dependencies went to different interpreters or users. Reinstall it:

```bash
pipx reinstall aioairctrl
```

Note that `aioairctrl` needs Python 3.12 or newer.

The shell commands above assume a Unix-like host (Linux, macOS, a Raspberry Pi).
On Windows the diagnosis is the same, but run the equivalent checks under the
account Homebridge runs as.

This report is always shown, even with the `error` log option switched off.
Those options control per-device operational logging, not whether the plugin
tells you it cannot work at all.

</details>

#### The polling process exited with code N without returning any status

<details>
<summary>
aioairctrl started and died three times running. Usually a broken Python
environment.
</summary>

`aioairctrl` was found and started, but died three times in a row without
producing anything. The plugin logs the command's own error output on the next
line, minus the progress messages the CLI writes when `cliDebug` is enabled
(those stay in the debug log). A Python traceback such as
`ModuleNotFoundError: No module named 'aioairctrl'` means the executable exists
but the Python environment behind it is incomplete, which happens when the CLI
and its dependencies were installed for a different interpreter or user.
Reinstall it as described under Quick start, then confirm it runs for the
Homebridge user:

```bash
sudo -u homebridge aioairctrl -H <device-ip> -P 5683 status-observe -J
```

From this warning until status arrives again, the Home app shows the accessory
as No Response, as it does for the warning below.

</details>

#### No status received from the device

<details>
<summary>
The device took the subscription and then went quiet. Check the address, the
power, and what else is talking to it.
</summary>

The device accepted the subscription and then sent nothing for three restarts in
a row, counted from the last reading rather than from the current subscription,
so around fifteen minutes of silence. A device that has never answered at all is
reported on the first of them, because that one is usually an address or a power
problem rather than a device having a quiet moment.

This only appears for a purifier that is switched on, or one that has never
answered at all. A purifier that has reported itself switched off is expected to
go quiet, and the plugin waits for it without complaining.

From this warning until the purifier answers again, the Home app shows the
accessory as No Response rather than the last state it reported, the next time
it reads the accessory: when you open the Home app or the accessory, or tap a
control. HomeKit is not told of the change by itself, so a view that is already
open keeps the last state until it reads again, and may need closing and
reopening. A purifier that has reported itself switched off keeps showing as
off. The filter levels keep their last reading.

Check that `host` and `port` are right, that the purifier is powered on and on
the same network, and that nothing else is already talking to it. An address
that used to work and stopped is usually a DHCP lease that renewed onto a
different one: check the purifier's current address on your router and set a
reservation for it. These purifiers serve **one connection at a time**, so a
leftover process (see
[Upgrading from v1.1.0 or earlier](#upgrading-from-v110-or-earlier)) or another
integration polling the same device will starve the plugin. The plugin keeps
retrying and logs `Device is responding again` once status resumes.

</details>

#### The device did not apply a command

<details>
<summary>
The command was sent, resent, and the device still reports the old value.
</summary>

The plugin sent a command, the purifier answered twice, and both answers still
show the old value. Commands are sent over an unacknowledged protocol, so a
command that never arrives, or that arrives while the device's radio is asleep,
produces no error anywhere. The plugin resends it once before reporting this,
and the Home app is corrected from the same status that showed the command had
not taken effect. Commands are sent strictly one at a time, because these
purifiers serve only one connection and two arriving together were measured
losing one of them at a sleeping device.

These devices report on their own schedule rather than answering a command, so a
status that arrives in the first few seconds after one was sent was composed
before the device could act on it and still carries the old value. Such a status
is not counted either way, which is why this message needs the device to keep
reporting the old value rather than merely to report it once.

An occasional message is normal on a busy or distant network. If it happens
every time for one control, the command is probably wrong for your model rather
than lost: set `debug` to true, copy the logged `CMD: aioairctrl ...` line, run
it yourself, and open an issue with what the device reports afterwards.

</details>

#### The device never answered a command sent while it was off

<details>
<summary>
A wake-up command went out and nothing came back at all. Usually a packet lost
in transit.
</summary>

Turning a purifier on normally wakes it, and it answers within seconds even
after a long silence, so a wake-up command that has produced no answer at all
was most likely never received. The plugin cannot tell that apart from an
ordinary quiet spell straight away, though, so it holds such a write open for as
long as it already tolerates silence from an off device, rather than the few
minutes it expects from one that was talking, and sends the command a second
time along the way. If the device does speak at any point and is still off, the
ordinary resend above takes over. This message appears only when nothing at all
has been heard for the whole of that window, and the Home app is put back to the
last state the device actually reported.

The usual cause is a command lost in transit, which is unremarkable once in a
while on a busy or distant network. Repeatedly, and for one device only, points
at signal strength or an address problem, so check where the purifier stands and
what address it currently has. Turning a purifier off almost never produces
this, because a running device answers quickly enough to contradict a lost
command. It is the arrive-home automation that turns one **on** that this exists
for.

</details>

#### aioairctrl got no answer from the device

<details>
<summary>
The command timed out before the device opened a session. It is not reachable.
</summary>

Sending a command is not a single packet: the CLI opens a session with the
device first, and if nothing answers, that wait never ends by itself. The plugin
therefore stops the attempt, reports it, and puts the Home app back to the last
state the device actually reported, rather than leaving a switch showing a
command that went nowhere.

The cap sits a few seconds above HomeKit's own 9 second write timeout on
purpose. HomeKit gives up first, returns the switch to where it was and marks
the accessory as not responding; the plugin's correction follows a few seconds
later and settles the parts HomeKit does not manage itself, so the tile stops
showing a change in progress. The not responding mark stays until the purifier
next answers, which is the honest signal that it did not. Once a command does
get through, for example the power switch tapped again after the purifier is
plugged back in, the plugin asks it for a fresh status straight away rather than
waiting for its next scheduled retry.

This means the device is not reachable, not that the install is broken: a
purifier switched off at the mains or unplugged, one that has moved to another
network, or one whose address has changed. An address that used to work and
stopped is usually a DHCP lease that renewed onto a different one, so check the
purifier's current address on your router and set a reservation for it. If the
address is right and the device is powered, check that nothing else is holding
its single connection, as in the section above. An AC0650 may have no local
connection at all, because owners report that it only works through Philips'
cloud (see [Device support](#device-support)), which a cloud integration such as
[philips-airplus-homeassistant](https://github.com/ShorMeneses/philips-airplus-homeassistant)
for Home Assistant uses.

</details>

#### aioairctrl rejected the command

<details>
<summary>
The CLI refused to send it, so it never reached the device. Please report this
one.
</summary>

The `aioairctrl` CLI refused to send the command, so it never reached the
device. The plugin logs the CLI's own text after this message, and
`Cannot encode value 'X' as int` is the usual one: it means the value is not a
number but the command asked for integer encoding. The plugin no longer builds
such a command itself, so if you see this, the model mapping is sending a word
where your device's register expects a number, so please open an issue with the
logged `CMD:` line.

The Home app is told the change failed, rather than left showing a state the
purifier never took. Any other command that fails is reported to HomeKit the
same way, except the fan speed slider: it has already accepted the new position
by the time its command goes out, so a failed slider command puts the slider
back to the purifier's last reading instead.

</details>

### Reporting a problem

<details>
<summary>What to include so the report can be acted on.</summary>

Open a
[bug report](https://github.com/atdr/homebridge-philipsair-platform/issues/new?template=bug_report.yml).
The form asks for everything below, and a report with all of it can usually be
diagnosed without a round trip:

- Your device's **model ID**, as printed on the device
- The plugin, Homebridge and Node versions
- The log covering the problem, with `debug` switched on
- Your `config.json` platform block, with addresses redacted if you prefer

</details>

## Switching from the original plugin

This plugin replaces
[`homebridge-philipsair-platform`](https://www.npmjs.com/package/homebridge-philipsair-platform),
which has had no release since 2022 and is no longer the Homebridge verified
plugin for these purifiers. Your configuration carries over as it is: the
platform block keeps the same `PhilipsAirPlatform` name and every setting the
original accepted, so there is nothing to rewrite.

1. Uninstall `homebridge-philipsair-platform` and install
   `@atdr/homebridge-philipsair-platform`, from the Plugins tab in the
   Homebridge UI or with npm.
2. Check that the `aioairctrl` command runs for the Homebridge user, as in
   [Install aioairctrl](#1-install-aioairctrl). The original plugin ran its own
   bundled Python script, so an install that worked with it may still be missing
   the command this one needs.
3. Restart Homebridge.

The package name is the plugin's identifier in Homebridge, so switching has the
same one-time effects as
[upgrading from v1.1.0 or earlier](#upgrading-from-v110-or-earlier): your device
may be removed and re-added in HomeKit once, and a polling process left behind
by the original may need killing.

### From `homebridge-philips-air`

The older `homebridge-philips-air` plugin uses `philipsAir` as its platform
identifier. Change the platform identifier to `PhilipsAirPlatform` as part of
the migration:

```diff
- "platform": "philipsAir"
+ "platform": "PhilipsAirPlatform"
```

The device settings use a different schema. When moving a device entry, change
`ip` to `host`, add its model ID (for example, `AC0951`), and rename any options
you use:

| Old setting          | New setting       |
| -------------------- | ----------------- |
| `light_control`      | `light`           |
| `temperature_sensor` | `temperature`     |
| `humidity_sensor`    | `humidity`        |
| `sleep_speed`        | `sleepSpeed`      |
| `allergic_func`      | `allergicFunc`    |
| `polling`            | `refreshInterval` |

`protocol` and `timeout_seconds` are not used by this plugin. Install
[`aioairctrl`](#1-install-aioairctrl) for the Homebridge user before restarting.
The plugins generate different accessory UUIDs (the old plugin uses the device
IP, while this plugin uses the device name), so Apple Home treats the purifier
as a new accessory. After restarting Homebridge, add the purifier to Apple Home
again once, then assign its room and recreate any automations that use it. The
Homebridge bridge itself does not need to be paired again.

## Upgrading from v1.1.0 or earlier

<details>
<summary>
Your accessory may be re-added once, and a leftover polling process may need
killing.
</summary>

Older releases registered accessories under a different internal plugin
identifier, so the first restart after upgrading may remove and re-add your
device in HomeKit once. The accessory keeps its name, but you may need to
reassign its room and any scenes or automations that reference it.

v1.1.0 and earlier also did not stop their polling process on shutdown, so
upgrading can leave one behind. Purifiers serve **one connection at a time**, so
the leftover process competes with the new one and the device looks unresponsive
for as long as it survives. It is reparented to `init` and will not stop on its
own. After upgrading, check for one:

```bash
ps -eo pid,ppid,args | grep '[a]ioairctrl\|[p]yaircontrol'
```

Anything with a parent PID of `1` is a leftover, so `kill` it; rebooting clears
it too. Later releases stop their own process on shutdown, so this is a one-time
step.

</details>

## Contributing

Bug reports, device status dumps for unsupported models, and pull requests are
all welcome. See
[CONTRIBUTING.md](https://github.com/atdr/homebridge-philipsair-platform/blob/main/CONTRIBUTING.md)
for the development setup, the quality gates, and the commit conventions.

## Credits

This plugin stands on other people's work:

- [seydx/homebridge-philipsair-platform](https://github.com/seydx/homebridge-philipsair-platform),
  the project this one is based on.
- [NikDevx/homebridge-philips-air](https://github.com/NikDevx/homebridge-philips-air),
  originally by Sunoo, which seydx's plugin drew heavily on.
- [we5/homebridge-philipsair-platform](https://github.com/we5/homebridge-philipsair-platform/tree/refactor/use-config-mappings),
  for the mappable config parameters.
- [ruaan-deysel/ha-philips-airpurifier](https://github.com/ruaan-deysel/ha-philips-airpurifier),
  the Home Assistant integration most of the Supported model mappings are
  derived from, under the Apache License 2.0 (see
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
- [ruaan-deysel/homebridge-philips-airctrl](https://github.com/ruaan-deysel/homebridge-philips-airctrl),
  for the hardware corrections applied to that data, also under the Apache
  License 2.0.
- [Micheledipaola/homebridge-philips-airplus](https://github.com/Micheledipaola/homebridge-philips-airplus),
  for the AC0650, AC0651 and dash-less AC1715 mappings, under the MIT License
  (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
- [kandelvijaya/homebridge-philipsair-platform](https://github.com/kandelvijaya/homebridge-philipsair-platform),
  for AC1715 speed and power mode fixes.
- [`aioairctrl`](https://github.com/kongo09/aioairctrl), maintained by kongo09
  and written by [betaboon](https://github.com/betaboon/aioairctrl), which does
  all of the talking to the device.

## License

[MIT](https://github.com/atdr/homebridge-philipsair-platform/blob/main/LICENSE).
All product and company names are trademarks™ or registered® trademarks of their
respective holders; use of them does not imply any affiliation with or
endorsement by them.

[^cli-debug]: Only has an effect while `debug` is on, and it is the noisier half
    of the two: on a tested AC0850 the CLI's own records were about
    three quarters of the log. Turn it on when the problem is
    `aioairctrl` itself, such as a Python install that never finishes
    a sync, and leave it off when the problem is a device.

[^always-reported]: Faults that stop the plugin working at all, such as an
    `aioairctrl` it cannot run, are always reported, whatever
    this is set to.

[^accessory-info]: The Home app also shows the device's software version as the
    firmware revision, and its reported model (such as
    `AC0850/31`) when `model` is empty. A `model` or
    `serialNumber` you set is never replaced, except a
    `serialNumber` of `000000`, which older versions of the
    settings panel filled in by themselves. A field the device
    does not report keeps its usual value. The values the device
    reported are kept across restarts, so they still show after
    one while the device is offline.

[^sleep-speed]: Ignored for models that have their own speed mapping. Those use
    the right speeds automatically, and the plugin warns when the
    option cannot do anything.

[^allergic]: Ignored for models with no plain allergen mode, which are those
    whose row in
    [Fan speed and Auto](https://github.com/atdr/homebridge-philipsair-platform/blob/main/docs/controls.md#fan-speed-and-auto)
    does not mention `allergicFunc`, and the plugin warns when the
    option cannot do anything. Manual never starts the allergen mode.

[^model-option]: Some models have no register for this. For those the plugin
    leaves the tile out of HomeKit and says so in the log at
    startup, and an accessory that already has the tile loses it,
    along with any automation or scene that used it.
    [Other controls](https://github.com/atdr/homebridge-philipsair-platform/blob/main/docs/controls.md#other-controls)
    names the models.

[^filter-default]: Left unset, a filter is on where the model's mapping reads
    that filter's life, and off on every other model, including
    one without a mapping. The Home app shows filter life and the
    change prompt inside the purifier tile, not as a tile of its
    own. The Homebridge UI offers each filter as Automatic, On or
    Off: Automatic leaves it unset. Set `true` or `false` to
    choose for yourself; `"auto"` or `null` mean the same as
    unset, and any other value is logged and treated as unset.

[^air-default]: Left unset, the sensor is on unless the model has none, and on a
    model without a mapping. The Homebridge UI offers it as
    Automatic, On or Off: Automatic leaves it unset.
