# Belt Drive Integration & `SphereTube_treadmill_stop` Review Notes

Date: 2026-12-05 – 2026-12-06  
Branch: `belt-drive` (`znamlab/vis-stim-depth`)

---

## 1. Teensy Belt Driver Hardware & Firmware (`mousevr`)

- **Board:** Teensy 4.1 (`teensy:avr:teensy41`, USB `VID_16C0&PID_0483`, serial `19665160`, `COM3`, `115200` baud, `DtrEnable=true`).
- **Firmware version reporting:** `mousevr/arduino/motor-control/arduino/MotorControl/` (`version.h` + `MotorControl.ino`) implements the `FIRMWARE_VERSION.md` protocol: replying `FW motor-control 1.0.0` when sent `V` in `state=PSL`.
  - Flashed `1.0.0` to replace the earlier `FW motor-control 1.0.0 d27bffe` build.
- **Temporary uncommitted debug edits currently in `mousevr/.../MotorControl.ino`:**
  1. Non-blocking serial `'G'` trigger in `PRIMED_TO_RUN` (replaces the blocking 1 s `Serial.findUntil("X", "\n")` while keeping `'X'` reset and hardware pin 41 trigger).
  2. `stepper.setMinPulseWidth(20)` in `setup()` (widening `STEP` pulse width from `AccelStepper`'s 1 µs default for the `HR4988SQ` driver at 600 MHz).
- **Breadboard & trigger findings:**
  - `GO_PIN` (pin 41) is configured as floating `INPUT` with a `CHANGE` interrupt (`go()`). Without a pull-down resistor, pin 41 floated and immediately self-triggered + aborted (`PTR -> RMR -> PSL` in < 1 ms). Adding a `2 kΩ` pull-down to `GND` held `state=PTR` solidly.
  - Because `go()` uses `CHANGE`, pin 41 must remain cleanly HIGH for the entire waveform; hand-touching a lead causes contact bounce and immediately aborts to `PSL`.
  - Core Teensy ↔ `HR4988SQ` (A4988) wiring verified: `STEP` = pin 36, `DIR` = pin 37, `VDD` = `3V`, `GND` = `GND`, `RST`–`SLP` bridged, `EN` left open (pulled LOW internally), `MS2` tied to `VDD` (1/4 microstepping — note `MotorControl.ino` assumes 1/16 microstepping in `MAX_SPEED`).
  - No physical motor motion during bench test because the wrong barrel plug gave `0.001 V` across the `VMOT` (`brown`/`green`) wires despite `11.5 V` at the plug. Serial output was used as ground truth for Bonsai verification.

---

## 2. New Bonsai Workflow: `BeltDrive.bonsai` (`8887686`)

> **Moved:** `BeltDrive.bonsai` and its two operators now live in the `PltnMotorControl` Bonsai package (`bonsai/PltnMotorControl` in [pltn-motor-control](https://github.com/znamlab/pltn-motor-control)). Install the package in the Bonsai environment and include `PltnMotorControl:BeltDrive.bonsai`; the local copies below were removed from this repository.

Files originally added under `Spheres/Bonsai/SphereStimuli/`:
- `BeltDrive.bonsai`
- `Extensions/GenerateLinearMotorWaveform.cs`
- `Extensions/ParseFirmwareVersion.cs`

### Behavior
- Opens `CreateSerialPort` (`Name="BeltDrive"`, `PortName="COM3"`, `115200` baud, `DtrEnable=true`, `WriteBufferSize=32768`).
- Trims incoming serial lines (`it.Trim()`, stripping `\r` from Arduino `Serial.println`'s `\r\n`) and broadcasts them on `MotorSerialRx`.
- Logs timestamped serial lines to `SerialLogFileName` (`MotorSerialLog.csv`).
- Tracks controller state (`PSL` / `RWF` / `PTR` / `RMR`) in `BehaviorSubject` `MotorState`.
- On the first `state=PSL`, sends `V`, parses `FW <name> <version>`, saves `VersionFileName` (`MotorFirmwareVersion.csv`), and signals `AsyncSubject` `MotorFirmwareVersion`.
- Accepts an observable of maximum speeds in **firmware steps/s** (`double`, `float`, or `int`) on `WorkflowInput` (`Source1`), builds a linear-ramp waveform message (`S <v0> ... E`, normalised `0–255` of `MotorMaxSpeedStepsPerSecond`, matching `mousevr`'s `generate_waveform_linear.m` + `normalise_waveform.m`), waits for `MotorFirmwareVersion` + `MotorState == "PSL"`, and uploads it. `WorkflowOutput` emits every trimmed line from the Teensy; filter it for `state=PTR` to know a waveform is armed.
- Works only in firmware steps: exposes `AccelerationStepsPerSec2` (default `60`), `DecelerationStepsPerSec2` (default `180`), `TotalDurationSeconds` (default `10`; the plateau shrinks as the ramps get longer), and `MotorMaxSpeedStepsPerSecond` (`800`, the speed sent as `255`).
- **A firmware step is not 1/200 of a wheel revolution.** Its belt distance depends on the driver microstepping and the drive mechanics, so it must be measured: `BeltDrive_calibration.bonsai` gave `1.1922` cm/s per step/s (firmware 1.0.0, MS2 wired for 1/4 microstepping), about 3.6× the `0.33` cm/s that 200 steps per 21 cm wheel revolution would predict. The calling workflow converts belt speed with this calibration (`MotorCmPerSecPerStep` in `SphereTubeBeltDrive.bonsai`). With it, the default ramps are about `72`/`215` cm/s²; they were chosen as the earlier `20`/`60` cm/s² converted with the nominal 200 steps/rev, which is wrong. The `CmToSteps` group in `BeltDrive_test.bonsai` still uses the 200 steps/rev formula.
- Verified live against the Teensy on `COM3` via `Bonsai.exe --no-editor --start` (both `MotorFirmwareVersion.csv` and `MotorSerialLog.csv` confirmed, exact 2.33 s run for `20` cm/s at `20`/`60` cm/s² + `1` s steady).

### Notes for embedding in `SphereTube_treadmill*.bonsai`
1. Instantiate `BeltDrive.bonsai` **once at the top level** of the session (not inside a per-trial `CreateObservable`), feeding per-trial speeds via a `PublishSubject`.
2. Feed **firmware steps/s**, converted upstream from `ExpectedRS` (cm/s) with the measured calibration (`ExpectedRS / MotorCmPerSecPerStep`). Do **not** feed the CSV's `sps` / `StepPerSec` column directly: `speeds.py` computes it from an assumed geometry (quarter-steps, 800 per revolution), not from the measured calibration.
3. `PropertyMapping`-wire `VersionFileName` and `SerialLogFileName` to the session data directory.
4. Every loaded waveform must be hardware-triggered on pin 41 before the next trial loads (otherwise the Teensy remains in `PTR` and `UploadWhenIdle` waits for `PSL`).

---

## 3. `SphereTube_treadmill_stop.bonsai` (& `SphereTube.bonsai`) Review

### Fixed on `belt-drive`
1. **Workflow archiving (`79a2a90`):** `SphereTubeCopy` previously copied `SphereTube.bonsai` to `SphereTube_simplified_more_depths.bonsai`; now archives `SphereTube_treadmill_stop.bonsai`.
2. **Sphere `Zo` phase randomization (`d9b33f2`):**
   - Previously, `CreateContinuousUniform(0, 1) * ZoSpacing` was added **only** to `RangeMin` of `ZoRange` #1 (compressing inter-sphere spacing and tapering phase shift to 0 at `RangeMax`) and omitted entirely from `ZoRange` #2 (leaving spawned spheres at phase 0).
   - Now a shared per-trial `ZoPhaseOffset` group inside `Theta & Zo Range` publishes `BehaviorSubject` `ZoOffset = u * ZoSpacing` once per trial, and adds it to both `RangeMin` and `RangeMax` of `ZoRange` #1 as well as `NewlyGeneratedSpheres ZoMin` and `Same Physical Tube Length` in `ZoRange` #2 (applied to both `SphereTube_treadmill_stop.bonsai` and `SphereTube.bonsai`).

### Open issues & next steps
1. **`TubeMapping_NewZ.cs` clamping interacts with `ZoOffset` (High — fix next):**
   - `Extensions/TubeMapping_NewZ.cs` has had `if (Z0 > VisibleLength) Z0 = VisibleLength;` (with `VisibleLength = ZoSpacing * (SphereNumPerMoment - 1)`) since its initial commit (`31df478`, tightened in `6688b62`), followed by `Z = Z0 + EyeZ`.
   - This is **not** redundant with `CreateFadingInOut.cs` (which fades sphere contrast by viewing angle `0.36–0.45 rad` / `20.6°–25.8°`). Rather, it is a coordinate hack to prevent newly spawned spheres from double-counting `EyeZ` — and as a side effect it:
     - clamps the farthest initial sphere ($k = N - 1$) back to `VisibleLength` when `+ZoOffset > 0`,
     - discards `ZoRange` #2's `Z0` (resetting newly spawned spheres to phase 0 relative to `NewSphereTrigger`), and
     - adds frame-to-frame overshoot drift from `EyeZ` at trigger time.
   - **Recommended fix:** Switch `SphereTube_treadmill_stop.bonsai` (and `SphereTube.bonsai`) to `Extensions/TubeMapping_NewZ_corrected.cs` (already used in `SphereTube_demo.bonsai`, `SphereTube_fixed_spc.bonsai`, and `SphereTube_multi_depth.bonsai`), wiring `SubscribeSubject(TrialInitialMouseZ)` as its 5th input (`Z = Z0 + TrialInitialMouseZ`, no clamping, exact lattice positions) and updating `TubeMappingCopy` to archive `TubeMapping_NewZ_corrected.cs`.
2. **Embed `BeltDrive.bonsai` into `SphereTube_treadmill_stop.bonsai`:**
   - Replaces the old `COM7` / `StopMotor` `"0"` timer, which currently also has:
     - `MotorDuration` (`10 s`) hidden inside `SpheresClose` rather than exposed alongside `TrialDuration` (`15 s`) in `BasicSettings` (so setting `TrialDuration <= 10 s` prevents `StopMotor` from ever firing),
     - `StopMotor` multicasting `0` to `ThisMotor` at `t = 10 s`, causing `Total SphereNum PerTube` (lacking `Take(1)`) to zero `TubeLength` and `ZoMax` for the last 5 s of every trial, and
     - duplicate `IsTrialOver` / `EndTrigger` group names inside `EndTrialCondition`.
3. **Hardcoded CSV paths:** Replace `D:\code\vis-stim-depth\Arduino\steppersec_depth_combinations.csv` in `MotorSequenceCopy` and `CsvReader` with a relative path (`..\..\..\Arduino\steppersec_depth_combinations.csv`) or externalized property.
4. **Clean up `mousevr` firmware & retest motor power:**
   - Revert temporary `'G'` serial trigger in `mousevr/.../MotorControl.ino` (decide whether to keep `setMinPulseWidth(20)`, `INPUT_PULLDOWN` on `GO_PIN`, and non-blocking `PRIMED_TO_RUN` check) and reflash Teensy.
   - Retest physical belt motion once the correct 12 V barrel plug is connected (and reconcile `MS2` 1/4 microstepping vs firmware 1/16 `MAX_SPEED`).
