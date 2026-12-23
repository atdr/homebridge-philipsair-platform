# Controls by model

Each purifier appears in the Home app as an air purifier. Its auto/manual switch
selects Auto, and its fan speed slider sets the manual speed, where 0% switches
the purifier off, as everywhere in the Home app. The child lock is a setting on
the same accessory. The light, the temperature and humidity sensors, the
humidifier and the filter status are separate accessories or services, offered
when their option is on in the [config](../README.md#device-options). The air
quality sensor is on unless you switch it off or the model has none, and a
filter whose life the model's mapping reads is on unless you set it to Off. Each
one is named, `Air Quality`, `Pre Filter`, `Light` and so on, so their tiles can
be told apart, and a name changed in the Home app is kept. Each filter is linked
to the purifier (the wick filter to the humidifier), which is what lets the Home
app show its filter life and ask for a filter change.

How each control maps to the device depends on the model set in the `model`
field (see [Device support](../README.md#device-support)).
[Fan speed and Auto](#fan-speed-and-auto) gives each model's slider steps and
what Auto sends, and [Other controls](#other-controls) the controls that depend
on a model's registers.

Every control shows the purifier's last reported state. Once the plugin warns
that the purifier is not answering (see
[Log messages](../README.md#no-status-received-from-the-device)), the controls
and sensors show No Response instead, until it answers again. The Home app picks
this up the next time it reads the accessory, so a view that is already open may
need reopening before it shows. The filter levels keep their last reading, and a
purifier that has reported itself switched off keeps showing as off, since one
that is off answers only now and then.

## Fan speed and Auto

Auto is on the Home app's auto/manual switch, and on most models the slider has
only the manual speeds, so that a scene saved in Auto cannot replay as 0%, which
means off. While the purifier is in Auto the slider shows the last manual speed,
whatever speed Auto itself has chosen, and switching to Manual goes back to that
speed. Before the first status arrives the switch reads Auto and the slider the
first step.

The slider waits about a third of a second after it stops moving before it sends
anything, and each new position restarts the wait. Dragging it therefore sends
only where it ends up, as one command and one beep, rather than every step it
passes on the way. A position that asks for what the purifier was just sent, or
already confirmed, is not sent again, so holding the slider on one step, or
moving it within a step, does not beep again. A scene that sets the power and
the speed together still sends them together. If the purifier does not take the
command, the slider goes back to where the purifier last reported it, rather
than the Home app showing No Response.

The dash-less AC0850 is the exception: it reports the fan's actual speed, so its
slider shows that speed in every mode, Auto included. Auto runs the fan at one
of four speeds, and the slider has a step for each. 25% and 100% are the manual
speeds, Sleep and Turbo. 50% and 75% are speeds only Auto uses, so setting
either selects Auto. A value between steps goes to the nearest one. Switching to
Manual goes back to Sleep or Turbo, whichever was last.

| Model                                                          | Slider steps                                                                                                                                            | Auto on the switch sends                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| AC0650                                                         | 33% Sleep, 67% Medium, 100% Turbo                                                                                                                       | No Auto                                                 |
| AC0850 (dash-less)                                             | 25% Sleep, 50% and 75% Auto, 100% Turbo                                                                                                                 | `D0310C` 0 ¹                                            |
| AC0850 (dashed)                                                | 50% Sleep, 100% Turbo                                                                                                                                   | `Auto General` ¹                                        |
| AC0651, AC0950, AC0951, AC3420, AC3421                         | 33% Sleep, 67% Medium, 100% Turbo                                                                                                                       | `D0310C` 0                                              |
| AC1214                                                         | 20% Night, 40% Speed 1, 60% Speed 2, 80% Speed 3, 100% Turbo                                                                                            | `P`, or `A` with `allergicFunc`                         |
| AC1715 (dashed)                                                | 25% Sleep, 50% Speed 1, 75% Speed 2, 100% Turbo                                                                                                         | `Auto General` ¹                                        |
| AC1715 (dash-less)                                             | 25% Sleep, 50% Speed 1, 75% Speed 2, 100% Turbo                                                                                                         | `D0310C` 0 ¹                                            |
| AC2210, AC2220, AC2221, AC3210, AC3220, AC3221                 | 14% Sleep, 29% Speed 1, 43% Speed 2, 57% Speed 3, 71% Speed 4, 86% Speed 5, 100% Turbo                                                                  | `D0310C` 0                                              |
| AC2729, AC2889, AC3259, AC3829, AC5659, AC5660                 | 20% Sleep, 40% Speed 1, 60% Speed 2, 80% Speed 3, 100% Turbo                                                                                            | `P`, or `A` with `allergicFunc`                         |
| AC2936, AC2939, AC2958, AC2959                                 | 33% Sleep, 67% Gentle, 100% Turbo                                                                                                                       | `AG`                                                    |
| AC3033, AC3036, AC3039, AC3055, AC3059, AC3854, AC3858, AC4236 | 25% Sleep, 50% Speed 1, 75% Speed 2, 100% Turbo                                                                                                         | `AG`                                                    |
| AC3737                                                         | 25% Sleep, 50% Speed 1, 75% Speed 2, 100% Turbo                                                                                                         | `D0310A` 2 and `D0310C` 0                               |
| AC3836                                                         | 50% Sleep, 100% Turbo                                                                                                                                   | `AG` with `om` 1                                        |
| AC4220, AC4221                                                 | 17% Sleep, 33% Speed 1, 50% Speed 2, 67% Speed 3, 83% Speed 4, 100% Speed 5                                                                             | `D0310C` 0                                              |
| AC4550, AC4558                                                 | 25% Sleep, 50% Speed 1, 75% Speed 2, 100% Turbo                                                                                                         | `AG` with `om` a, or `A` with `om` a and `allergicFunc` |
| AMF765                                                         | 8% Sleep, 17% Speed 1, 25% Speed 2, 33% Speed 3, 42% Speed 4, 50% Speed 5, 58% Speed 6, 67% Speed 7, 75% Speed 8, 83% Speed 9, 92% Speed 10, 100% Turbo | `D0310C` 0                                              |
| Any other model                                                | 33% Speed 1, 67% Speed 2, 100% Turbo. With `sleepSpeed`: 25% Sleep, 50% Speed 1, 75% Speed 2, 100% Turbo                                                | `P`, or `A` with `allergicFunc`                         |

¹ The AC0850 and the AC1715 each ship in two register dialects under the same
model ID, depending on the Wi-Fi firmware. **Dashed** firmware reports registers
like `D03-02` and takes words (`Auto General`, `Sleep`, `Turbo`); **dash-less**
firmware reports registers like `D03102` and takes numbers. The plugin starts
each model on the dialect it was tested in (dash-less for the AC0850, dashed for
the AC1715), reads which one the device actually speaks from its first status,
and switches to the other from the next restart if they differ. The AC1715
slider keeps the same steps in both. The AC0850 does not: only dash-less
firmware reports the fan's actual speed (`D0310D`), so the dashed AC0850 has the
two manual steps alone, and Auto stays on the switch. The dashed AC0850 and
dash-less AC1715 mappings come from other projects' data
(ruaan-deysel/ha-philips-airpurifier and
Micheledipaola/homebridge-philips-airplus) and have not yet been tested with
this plugin.

A purifier put into one of its other automatic presets from its panel or the
Philips app also shows as Auto: pollution and gas on the AC4550 and AC4558, and
bacteria on the AC2889, AC3259, AC5659 and AC5660. The switch never selects
those presets, and Auto still sends what the table says.

Dash-less AC0850 scenes and automations saved on 1.3.1 keep working: its 33%,
67% and 100% land on Sleep, Auto and Turbo. A scene saved on 1.4.0 at 50% now
selects Auto rather than Sleep, so re-save a Sleep scene at 25%.

On a model with no mapping of its own, switching to Manual sends the manual mode
and leaves the speed to the purifier rather than restoring the last one, because
the plugin has no confirmed way to set both at once on hardware it does not
know.

The AC0650 has no automatic mode, so its auto/manual switch stays on Manual.
Before the first status arrives, or while the purifier reports a speed that is
none of the three, its slider reads 0%. Owners report that the AC0650 only works
through Philips' cloud, so this mapping may never reach yours (see
[Device support](../README.md#device-support)).

## Air quality

The air quality level in the Home app follows the index the purifier reports,
from 1 (cleanest) to 12, the same index Philips groups into four bands. HomeKit
has five levels, so the bands keep their edges and only the cleanest reading
counts as Excellent:

| Device index | Home app level |
| ------------ | -------------- |
| 1            | Excellent      |
| 2 to 3       | Good           |
| 4 to 6       | Fair           |
| 7 to 9       | Inferior       |
| 10 to 12     | Poor           |

Up to version 2.0 the index was divided by three, so every reading above 1
showed one level better than this and Poor was never reached. An automation that
triggers on a level fires at a lower index than it did then. The PM2.5 reading
is shown beside the level and is not part of it.

## Other controls

Some controls depend on what a model's registers can do. Where a light, sensor
or filter option can do nothing for a model, the plugin leaves its tile out of
HomeKit and says so in the log at startup. An accessory set up by an earlier
version, with the option on, loses that tile on the first restart, and any
automation or scene that used it loses it too. Those tiles never showed a real
reading. A model this section does not name keeps every light, sensor and filter
tile. The Homebridge UI does not offer these options for the models named here,
unless one is already on.

- **Child lock** is offered on every model except the AC0650, the AC0651, the
  AC0850 and the dash-less AC1715. ha-philips-airpurifier offers no child lock
  on the AC2889, AC3033, AC3036, AC3039, AC3055, AC3059, AC3259, AC3836, AC5659,
  AC5660, and the /50 variants of the AC3854 and AC3858, so there it may do
  nothing.
- On the models that report dash-less registers such as `D03102` (the AC0950,
  AC0951, AC2210, AC2220, AC2221, AC3210, AC3220, AC3221, AC3420, AC3421,
  AC3737, AC4220, AC4221 and AMF765):
  - The **light** is on or off, and any brightness switches it on. On most of
    them it is the lamp (`D03135`), because the display backlight register only
    reports there. The AC0950, AC0951 and AC3737 have no light the plugin can
    switch, so they get no light tile.
  - The **temperature** sensor is offered on the AC3421, AC3737 and AC4221 only.
    These are the models with a status dump showing the temperature register
    (`D03224`, tenths of a degree). The others get no temperature tile until a
    dump from that model shows it.
  - There is no **carbon filter** tile: none of these models has a carbon filter
    register the plugin maps.
  - The **humidifier** option does nothing on the AC3420, AC3421 and AC3737, and
    says so in the log at startup. These models report no humidifier on/off the
    plugin can read or switch, so it offers no humidifier control rather than
    one that cannot work.
- The AC0651 gets no light, temperature, humidity or carbon filter tile: its
  mapping has no register for any of them.
- The AC0650 gets no air quality sensor, light, temperature, humidity or carbon
  filter tile, and the humidifier option does nothing. Philips lists no air
  quality sensor or night light for it, and its mapping has no register for the
  rest. Its two filters show as the pre-filter and the HEPA filter. The air
  quality option is never offered for it, and is ignored if set.
- The AC0850 is a purifier only, with one NanoProtect filter cartridge, in both
  its register dialects. It gets no humidifier, light, temperature, humidity,
  pre-filter or carbon filter tile. Its one filter's life shows as the HEPA
  filter. The dash-less AC0850/31 reports none of the others, and
  ha-philips-airpurifier lists no light or humidifier for either dialect and
  marks the separate pre-filter unavailable. For the dashed firmware, the
  missing temperature and humidity sensors rest on it being the same hardware,
  not on a dashed status dump.
