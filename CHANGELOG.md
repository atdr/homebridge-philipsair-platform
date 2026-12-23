# Changelog

## [2.4.1](https://github.com/atdr/homebridge-philipsair-platform/compare/v2.4.0...v2.4.1) (2026-12-23)


### Bug Fixes

* **models:** give the AC0650 the controls the device has ([#240](https://github.com/atdr/homebridge-philipsair-platform/issues/240)) ([4bd07dd](https://github.com/atdr/homebridge-philipsair-platform/commit/4bd07dd86841e9a13a8db65d6d13461057cd4a70))

## [2.4.0](https://github.com/atdr/homebridge-philipsair-platform/compare/v2.3.0...v2.4.0) (2026-12-22)


### Features

* **models:** add the temperature sensor on the AC3421, AC3737 and AC4221 ([#237](https://github.com/atdr/homebridge-philipsair-platform/issues/237)) ([760213f](https://github.com/atdr/homebridge-philipsair-platform/commit/760213f00204fe323a8e66b9a84c06ebc2b855cf))


### Bug Fixes

* restore the original author's copyright notice in LICENSE ([#238](https://github.com/atdr/homebridge-philipsair-platform/issues/238)) ([285d75a](https://github.com/atdr/homebridge-philipsair-platform/commit/285d75a220258611bc5776a31a09ba124a988fd1))

## [2.3.0](https://github.com/atdr/homebridge-philipsair-platform/compare/v2.2.0...v2.3.0) (2026-11-29)


### Features

* **config:** add an air quality option and model-aware filter defaults ([#224](https://github.com/atdr/homebridge-philipsair-platform/issues/224)) ([16ac096](https://github.com/atdr/homebridge-philipsair-platform/commit/16ac09631509a177220bfa98b9d53bead9c91192))
* **config:** offer only the device options the model can use ([#218](https://github.com/atdr/homebridge-philipsair-platform/issues/218)) ([24b5d69](https://github.com/atdr/homebridge-philipsair-platform/commit/24b5d698cb29a0dc294312d673b83a454303ebfd))


### Bug Fixes

* **config:** hide the options an AC0850 cannot use ([#223](https://github.com/atdr/homebridge-philipsair-platform/issues/223)) ([9155b05](https://github.com/atdr/homebridge-philipsair-platform/commit/9155b0501953d2921231a2ca7b51347430ddefbd))
* **config:** move the option conditions to the layout, where the UI reads them ([#220](https://github.com/atdr/homebridge-philipsair-platform/issues/220)) ([7fccbcc](https://github.com/atdr/homebridge-philipsair-platform/commit/7fccbcc598e30ee0b9dda8a1b1f1ad35c5560261))
* **handler:** send the empty tank Auto write once, not per reading ([#217](https://github.com/atdr/homebridge-philipsair-platform/issues/217)) ([57ca3dc](https://github.com/atdr/homebridge-philipsair-platform/commit/57ca3dc715e8a1f6f863fe0dab78d4502c520745))

## [2.2.0](https://github.com/atdr/homebridge-philipsair-platform/compare/v2.1.0...v2.2.0) (2026-11-17)


### Features

* **config:** make the filter change threshold configurable ([#197](https://github.com/atdr/homebridge-philipsair-platform/issues/197)) ([44d2511](https://github.com/atdr/homebridge-philipsair-platform/commit/44d2511de9e8dc51dd764cf17c4a631b828174ae))
* **handler:** re-subscribe as soon as a write proves a silent device is back ([#215](https://github.com/atdr/homebridge-philipsair-platform/issues/215)) ([088cd14](https://github.com/atdr/homebridge-philipsair-platform/commit/088cd14ace53a65433dae5e27f2004b6e3480d9b))
* **handler:** show an unreachable device as No Response ([#202](https://github.com/atdr/homebridge-philipsair-platform/issues/202)) ([4f33b89](https://github.com/atdr/homebridge-philipsair-platform/commit/4f33b89a6c4ec608b4da7c155385b691702278aa))
* **handler:** show the device's own model, firmware and serial ([#198](https://github.com/atdr/homebridge-philipsair-platform/issues/198)) ([f1644bf](https://github.com/atdr/homebridge-philipsair-platform/commit/f1644bfd101e4d2f3a8065faef045e88b9711d48))
* **service:** add ConfiguredName so Home app tiles keep their labels ([#204](https://github.com/atdr/homebridge-philipsair-platform/issues/204)) ([35382bd](https://github.com/atdr/homebridge-philipsair-platform/commit/35382bd45e6c1afc90df2d21caaa8bfc205fe766))


### Bug Fixes

* **handler:** keep the device's serial across a restart while it is offline ([#212](https://github.com/atdr/homebridge-philipsair-platform/issues/212)) ([97b3d78](https://github.com/atdr/homebridge-philipsair-platform/commit/97b3d7859d2574215524ddef8f1298f251eee937))
* **service:** link the filter services to the purifier ([#211](https://github.com/atdr/homebridge-philipsair-platform/issues/211)) ([6dbee5f](https://github.com/atdr/homebridge-philipsair-platform/commit/6dbee5fe1f1d22d7a8c918ff6da858edfe852752))
* **service:** look services up by subtype, not display name ([#203](https://github.com/atdr/homebridge-philipsair-platform/issues/203)) ([42bbf0b](https://github.com/atdr/homebridge-philipsair-platform/commit/42bbf0baa2003b007f3e5afb7964851cf86a63b3))
* **setup:** leave out the services a model cannot feed ([#200](https://github.com/atdr/homebridge-philipsair-platform/issues/200)) ([2df77e0](https://github.com/atdr/homebridge-philipsair-platform/commit/2df77e00b9edd5f2d7e101a79251806778b9a2ab))

## [2.1.0](https://github.com/atdr/homebridge-philipsair-platform/compare/v2.0.2...v2.1.0) (2026-11-16)


### Features

* **accessories:** prompt for a filter change at 10% and remove the orphaned wick filter ([#166](https://github.com/atdr/homebridge-philipsair-platform/issues/166)) ([567058c](https://github.com/atdr/homebridge-philipsair-platform/commit/567058cd10ee2ad4e5df7e5c1fa92b2cf31273cd))


### Bug Fixes

* **accessories:** warn when an option cannot work on the model ([#188](https://github.com/atdr/homebridge-philipsair-platform/issues/188)) ([5f6070a](https://github.com/atdr/homebridge-philipsair-platform/commit/5f6070a6c3d4a45dc37e0b55c30cd67901e0d242)), closes [#174](https://github.com/atdr/homebridge-philipsair-platform/issues/174)
* **config:** accept a null port and skip a device sharing a host ([#190](https://github.com/atdr/homebridge-philipsair-platform/issues/190)) ([f45c173](https://github.com/atdr/homebridge-philipsair-platform/commit/f45c17313df352147801ab3dcc42a1a47e5db29e))
* **handler:** debounce fan speed slider writes ([#164](https://github.com/atdr/homebridge-philipsair-platform/issues/164)) ([8ffbfb2](https://github.com/atdr/homebridge-philipsair-platform/commit/8ffbfb20d7b0e702e421a48fae602c0988665502))
* **handler:** report a failed write to HomeKit ([#163](https://github.com/atdr/homebridge-philipsair-platform/issues/163)) ([e03d1d3](https://github.com/atdr/homebridge-philipsair-platform/commit/e03d1d354cdaa06e39c92642411b51bf151efdef))
* **handler:** report the worst air quality band as Poor ([#194](https://github.com/atdr/homebridge-philipsair-platform/issues/194)) ([bf3abbd](https://github.com/atdr/homebridge-philipsair-platform/commit/bf3abbdb2bbaf5d56215f63ba6ec8313bbc67375)), closes [#176](https://github.com/atdr/homebridge-philipsair-platform/issues/176)
* **logger:** keep the device name on extended errors ([#187](https://github.com/atdr/homebridge-philipsair-platform/issues/187)) ([5d74817](https://github.com/atdr/homebridge-philipsair-platform/commit/5d748170eb521b6eb39fe7ed2b3798d727c11118)), closes [#173](https://github.com/atdr/homebridge-philipsair-platform/issues/173)
* **platform:** skip malformed devices entries instead of rejecting ([#189](https://github.com/atdr/homebridge-philipsair-platform/issues/189)) ([34ad2bb](https://github.com/atdr/homebridge-philipsair-platform/commit/34ad2bb812b531517b4661712db189b70b64efba))

## [2.0.2](https://github.com/atdr/homebridge-philipsair-platform/compare/v2.0.1...v2.0.2) (2026-10-24)


### Bug Fixes

* **package:** declare HAP support for the Homebridge plugin checks ([#145](https://github.com/atdr/homebridge-philipsair-platform/issues/145)) ([57d7c40](https://github.com/atdr/homebridge-philipsair-platform/commit/57d7c406e5c89579425f9bfcb045244ead697239))
* **schema:** list required fields on the object, as JSON Schema expects ([#147](https://github.com/atdr/homebridge-philipsair-platform/issues/147)) ([ee90e7d](https://github.com/atdr/homebridge-philipsair-platform/commit/ee90e7d03293292d8fa3a7b89622c4eb1124ee6f))

## [2.0.1](https://github.com/atdr/homebridge-philipsair-platform/compare/v2.0.0...v2.0.1) (2026-10-24)


### Bug Fixes

* **platform:** stay quiet with no active device, and catch launch errors ([#143](https://github.com/atdr/homebridge-philipsair-platform/issues/143)) ([26570cf](https://github.com/atdr/homebridge-philipsair-platform/commit/26570cf8327a004d821dc2db92dc14010ee86d2c))

## [2.0.0](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.5.1...v2.0.0) (2026-10-24)


### ⚠ BREAKING CHANGES

* Node 20 is no longer supported. It reached end of life in April 2026; use Node 22, 24 or 26. 1.x remains installable on Node 20 but receives no further releases.

### Features

* support Node 26 and drop end-of-life Node 20 ([#137](https://github.com/atdr/homebridge-philipsair-platform/issues/137)) ([418f7f0](https://github.com/atdr/homebridge-philipsair-platform/commit/418f7f013aa75b30a58776ef4d076e53ab936116))

## [1.5.1](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.5.0...v1.5.1) (2026-10-24)


### Bug Fixes

* **handler:** send a power write on its own, after the rest of a scene ([#117](https://github.com/atdr/homebridge-philipsair-platform/issues/117)) ([dc13a25](https://github.com/atdr/homebridge-philipsair-platform/commit/dc13a25a3ecccb8a7b06f8e9229818bc7438e228))

## [1.5.0](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.4.1...v1.5.0) (2026-10-22)


### Features

* **models:** add 36 models from ha-philips-airpurifier and Air+ data ([#133](https://github.com/atdr/homebridge-philipsair-platform/issues/133)) ([c225f3b](https://github.com/atdr/homebridge-philipsair-platform/commit/c225f3be7e1d58ed85c40c53c21400cb5bb4af66))
* **models:** detect each device's register dialect ([#132](https://github.com/atdr/homebridge-philipsair-platform/issues/132)) ([ac6db4b](https://github.com/atdr/homebridge-philipsair-platform/commit/ac6db4b02556d5d3740ecc4a08f5c1b0fc587189))

## [1.4.1](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.4.0...v1.4.1) (2026-10-22)


### Bug Fixes

* make AC0850 scenes reliable and show its real fan speed ([#134](https://github.com/atdr/homebridge-philipsair-platform/issues/134)) ([b8e992d](https://github.com/atdr/homebridge-philipsair-platform/commit/b8e992d0c89eab6596d506cb4c8ce37d61ecc4a4))

## [1.4.0](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.3.1...v1.4.0) (2026-10-22)


### Features

* add Auto/Manual support for models without the legacy mode register ([#119](https://github.com/atdr/homebridge-philipsair-platform/issues/119)) ([35940de](https://github.com/atdr/homebridge-philipsair-platform/commit/35940dec73c8e10f6b1e62a50c6a35c612ebeb5d))
* **models:** add AC3829 support and Supported/validated device tiers ([#128](https://github.com/atdr/homebridge-philipsair-platform/issues/128)) ([57cea97](https://github.com/atdr/homebridge-philipsair-platform/commit/57cea97bbb416a1d08a430838344ece8e5ecf84b))


### Bug Fixes

* **deps:** bump js-yaml from 4.3.1 to 4.3.2 ([#109](https://github.com/atdr/homebridge-philipsair-platform/issues/109)) ([6338ec0](https://github.com/atdr/homebridge-philipsair-platform/commit/6338ec053c38811e0d734ed8c1734d1a2c73a307))
* **models:** move Auto to the selector and fix AC1715/AC3036 controls ([#129](https://github.com/atdr/homebridge-philipsair-platform/issues/129)) ([93dbeaf](https://github.com/atdr/homebridge-philipsair-platform/commit/93dbeaf7a85b248ca2f1c1bf50d3c031894d4c4e))
* treat a rotation speed of 0 as power off ([#118](https://github.com/atdr/homebridge-philipsair-platform/issues/118)) ([7a74796](https://github.com/atdr/homebridge-philipsair-platform/commit/7a7479600a6ebd62eef49d277cf2f57419c3be25))

## [1.3.1](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.3.0...v1.3.1) (2026-09-08)


### Bug Fixes

* **service:** set TargetAirPurifierState to AUTO before restricting validValues ([#97](https://github.com/atdr/homebridge-philipsair-platform/issues/97)) ([e684fc0](https://github.com/atdr/homebridge-philipsair-platform/commit/e684fc05eb08d09a351d2b84c01051196c3c86ef))

## [1.3.0](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.2.1...v1.3.0) (2026-09-05)


### Features

* **config:** make the model field impossible to mistake for a label ([#65](https://github.com/atdr/homebridge-philipsair-platform/issues/65)) ([e92cb3b](https://github.com/atdr/homebridge-philipsair-platform/commit/e92cb3b7dc1fd03cb09e2e0b7f00de1e5ccc7832))
* **config:** resolve the model from the label, the field, or the name ([#66](https://github.com/atdr/homebridge-philipsair-platform/issues/66)) ([10ca8c8](https://github.com/atdr/homebridge-philipsair-platform/commit/10ca8c875fa062909b21be3dd6f6ce9b6ebc91c7))
* **config:** split aioairctrl's debug log from the plugin's ([#73](https://github.com/atdr/homebridge-philipsair-platform/issues/73)) ([15326c1](https://github.com/atdr/homebridge-philipsair-platform/commit/15326c12a3af6ed71077a2f9245b39ea662a1461)), closes [#63](https://github.com/atdr/homebridge-philipsair-platform/issues/63)
* **handler:** identify the device from its own status ([#67](https://github.com/atdr/homebridge-philipsair-platform/issues/67)) ([7d3c80c](https://github.com/atdr/homebridge-philipsair-platform/commit/7d3c80c74c6560dd87a68f764dacc28c55c34583))


### Bug Fixes

* **handler:** coalesce writes that arrive together into one command ([#84](https://github.com/atdr/homebridge-philipsair-platform/issues/84)) ([fc4d004](https://github.com/atdr/homebridge-philipsair-platform/commit/fc4d004b80c69c453b2d90fbc01a81dd653125cb))
* **handler:** give a write its own identity so a late abandon can't undo a newer one ([#87](https://github.com/atdr/homebridge-philipsair-platform/issues/87)) ([a609aa7](https://github.com/atdr/homebridge-philipsair-platform/commit/a609aa76dcf4b3b971bfa293808c24f8452219cc))
* **handler:** keep the write cap above HomeKit's write timeout, not below it ([#85](https://github.com/atdr/homebridge-philipsair-platform/issues/85)) ([f65f13b](https://github.com/atdr/homebridge-philipsair-platform/commit/f65f13bc60ce02130cbf2f18d1f7bae41bd96d05))
* **handler:** let a stall count toward the escalation threshold ([#75](https://github.com/atdr/homebridge-philipsair-platform/issues/75)) ([ef4ff00](https://github.com/atdr/homebridge-philipsair-platform/commit/ef4ff0023931fd8fbeca6cc3fa9f8c728a74d4de))
* **handler:** let the refresh cost decide the refresh interval ([#74](https://github.com/atdr/homebridge-philipsair-platform/issues/74)) ([f397da5](https://github.com/atdr/homebridge-philipsair-platform/commit/f397da51068394ab21ba40e6b48cda529384eb94))
* **handler:** verify a wake-up write against the off-state backstop ([#78](https://github.com/atdr/homebridge-philipsair-platform/issues/78)) ([f49bd6a](https://github.com/atdr/homebridge-philipsair-platform/commit/f49bd6a738ad7c3df5ffa57de7a7b47fd3b4544b))

## [1.2.1](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.2.0...v1.2.1) (2026-08-19)


### Continuous Integration

* exempt the generated changelog from markdownlint ([#59](https://github.com/atdr/homebridge-philipsair-platform/issues/59)) ([0313fcc](https://github.com/atdr/homebridge-philipsair-platform/commit/0313fcc6bdf95e4bf32a0644f643eeee82e42852))

## [1.2.0](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.1.0...v1.2.0) (2026-08-19)


### Features

* **config:** add model typeahead with tested device suggestions ([#19](https://github.com/atdr/homebridge-philipsair-platform/issues/19)) ([20daa19](https://github.com/atdr/homebridge-philipsair-platform/commit/20daa19ddc078513d6d19a899dc2b27be9c597b0))
* **config:** explain the aioairctrl prerequisite and fix the config UI ([#57](https://github.com/atdr/homebridge-philipsair-platform/issues/57)) ([cdb828f](https://github.com/atdr/homebridge-philipsair-platform/commit/cdb828ffaea459228f255540ffed578b3d1ee635))
* invoke aioairctrl directly, fix runtime bugs, add tests and CI ([#3](https://github.com/atdr/homebridge-philipsair-platform/issues/3)) ([a9f8715](https://github.com/atdr/homebridge-philipsair-platform/commit/a9f8715ac9bee3c42d5e765eaf502c6b79df7292))
* **startup:** verify the aioairctrl install before setting up devices ([#56](https://github.com/atdr/homebridge-philipsair-platform/issues/56)) ([774f28a](https://github.com/atdr/homebridge-philipsair-platform/commit/774f28a03178fda11a5a7ac07864522d4cca7571))


### Bug Fixes

* **ac0850:** stop exposing controls the model has no register for ([#47](https://github.com/atdr/homebridge-philipsair-platform/issues/47)) ([deb2675](https://github.com/atdr/homebridge-philipsair-platform/commit/deb2675a21cd7d2da0a58b232eb90aa45f5c5e0d))
* **commands:** report a set command the CLI rejected ([#45](https://github.com/atdr/homebridge-philipsair-platform/issues/45)) ([2499b3d](https://github.com/atdr/homebridge-philipsair-platform/commit/2499b3d648bd9671cf286e4265f6f8c26c0ec315)), closes [#42](https://github.com/atdr/homebridge-philipsair-platform/issues/42)
* **commands:** treat an unreported key as no evidence ([#43](https://github.com/atdr/homebridge-philipsair-platform/issues/43)) ([4e8dfb3](https://github.com/atdr/homebridge-philipsair-platform/commit/4e8dfb3b4005e655cfa51d2f9875a625333a704c)), closes [#41](https://github.com/atdr/homebridge-philipsair-platform/issues/41)
* **commands:** verify set commands and retry lost writes ([#40](https://github.com/atdr/homebridge-philipsair-platform/issues/40)) ([6f50bb3](https://github.com/atdr/homebridge-philipsair-platform/commit/6f50bb3c9f6701b017cd261b40ea411180999be2)), closes [#37](https://github.com/atdr/homebridge-philipsair-platform/issues/37)
* **logging:** name a failed stop and rate-limit parse failures ([#54](https://github.com/atdr/homebridge-philipsair-platform/issues/54)) ([67b2f22](https://github.com/atdr/homebridge-philipsair-platform/commit/67b2f22db489ee8b8d5363185b6c7cdfafa4fb13)), closes [#33](https://github.com/atdr/homebridge-philipsair-platform/issues/33)
* **logging:** stop reporting aioairctrl's debug output as an error ([#53](https://github.com/atdr/homebridge-philipsair-platform/issues/53)) ([8bf1d11](https://github.com/atdr/homebridge-philipsair-platform/commit/8bf1d11e35e542a6a97606cf8205044a4ddf2cfb)), closes [#49](https://github.com/atdr/homebridge-philipsair-platform/issues/49)
* **polling:** refresh on a timer and demote the stall timeout ([#44](https://github.com/atdr/homebridge-philipsair-platform/issues/44)) ([046dc11](https://github.com/atdr/homebridge-philipsair-platform/commit/046dc11e1c189a49204a493ebeb1529f1f5ecbdf)), closes [#38](https://github.com/atdr/homebridge-philipsair-platform/issues/38)
* **polling:** stop treating a switched-off device as a fault ([#52](https://github.com/atdr/homebridge-philipsair-platform/issues/52)) ([d8db9a1](https://github.com/atdr/homebridge-philipsair-platform/commit/d8db9a1b51f9219466196f6182af297b9b393031)), closes [#48](https://github.com/atdr/homebridge-philipsair-platform/issues/48)
* **polling:** supervise the observe stream and report silent failures ([#30](https://github.com/atdr/homebridge-philipsair-platform/issues/30)) ([735324b](https://github.com/atdr/homebridge-philipsair-platform/commit/735324b9899fc69f966b25dabc6c8b79877e0416))
* security hardening from project security review ([#5](https://github.com/atdr/homebridge-philipsair-platform/issues/5)) ([9ce2128](https://github.com/atdr/homebridge-philipsair-platform/commit/9ce2128a010b24ae1ab565db237c0bf5f3f81f8b))

## [1.1.0](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.0.2...v1.1.0) (2026-03-08)

### Features

* add support for AC0850

## [1.0.2](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.0.1...v1.0.2) (2021-11-06)

### Bug Fixes

* minor bugfixes

## [1.0.1](https://github.com/atdr/homebridge-philipsair-platform/compare/v1.0.0...v1.0.1) (2021-11-06)

### Bug Fixes

* removed some unnecessary logs

## 1.0.0 (2021-11-06)

### Features

* initial release

---

The v1.0.x releases were published by the upstream [seydx/homebridge-philipsair-platform](https://github.com/seydx/homebridge-philipsair-platform) project, which this plugin is based on. Their commits are tagged in this repository so the compare links above resolve.
