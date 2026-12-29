# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Historical note:

- This changelog was reconstructed from git history on 2026-04-19.
- `0.1.0`, `0.1.1`, and `0.1.2` were inferred from version-bump commits.
- `0.1.3` is the first tagged release (`v0.1.3`).

## [Unreleased]

### Fixed

- A rollback shows what was restored, where the replaced project and
  `runtime.yaml` went, and each warning, on Home and in `anolis-provision
  rollback` (#1071). Home said that the previous install was back, also when only
  its binaries were, and the command showed the last six lines, which are the
  health checks.

## [0.35.0] - 2026-12-28

0.35.0 is a minor release because some projects and packages that 0.34.0
accepted are now refused: those with a user name or password in the InfluxDB
URL, and on save those with an unusable InfluxDB URL or, without authentication,
an `http.bind` that only looks like a loopback address.

If you ever put a password in that URL, change it. `anolis-validate` finds the
exported `.anpkg` files that hold it. It does not read offline bundles: one made
from such a project holds the password in `config/runtime.yaml` and under
`projects/`.

### Security

- A user name or password in the InfluxDB URL is refused on save, export, deploy
  and bundle, and an import warns of it (#1068). It was written into the exported
  `.anpkg` and the bundle, which are meant to be passed on. If you ever put one
  there, treat it as known to whoever has the package. InfluxDB takes a token.
  `anolis-validate` refuses a package that holds one, so it finds those already
  exported.

### Fixed

- Compose refuses to save two settings that anolis-runtime 0.20.0 does not start
  on (#1068). One is an InfluxDB URL that is empty, or has no host, an unusable
  port or a scheme other than `http` and `https`, while telemetry is on. The
  other is an `http.bind`, without authentication, that starts with `127.` but is
  not a loopback address, such as `127.0.0.1:8080`.
- A deploy to this machine installs a project's files readable by all, as an
  offline bundle does since anolis 0.19.0. Those the workbench had written, such
  as `machine-profile.yaml`, were readable by the `anolis` user only. A runtime
  config that holds `http.auth_token` keeps the mode it has.
- The rollback dialog, `anolis-provision rollback` help and the commissioning
  runbook say what a rollback restores since anolis 0.19.0 (#1067): the
  installed project and `runtime.yaml` as well as the binaries. They named the
  binaries only, and the runbook said that configs stay as they are.

## [0.34.0] - 2026-12-28

0.34.0 is a minor release because some projects and packages that 0.33.4
accepted are now refused. Read these notes and the **Breaking** entries before
upgrading:

- Deploy refuses a machine profile whose `components.runtime.version` is not
  a release number `X.Y.Z`, before it downloads anything. A pin such as
  `latest` or `0.16.0-rc.1` used to be accepted here and failed later.
- Deploy refuses an anolis release whose `SHA256SUMS` does not list
  `install.sh`, or that has no `SHA256SUMS`. It used to warn and run the
  unverified script. v0.1.50 is the first release that lists it, so the
  oldest runtime the workbench deploys is now v0.1.50 (#533).
- `anolis-provision ... --system <dir>` without `--project` names the
  project after the system directory. It used the template name,
  `sim-quickstart` by default, so an imported bioreactor installed as
  `sim-quickstart`. `--project` still wins (#565).
- `anolis-validate` refuses a package whose provider `command` is not a
  deploy token, and export refuses a project whose declared behaviour file
  is missing. Both used to pass and fail later on the target (#666, #675).
- One target with a bad `port` or host refuses the whole `fleet.yaml`, before
  any target is provisioned.
- Rollback runs the installed runtime's release of `install.sh`. It uses the
  latest release's only when the installed version cannot be read, and then
  refuses a latest tag that is not `X.Y.Z`.
- A Ctrl-C in the terminal running `anolis-workbench` no longer stops a
  machine the workbench launched. Quitting the desktop app now stops its
  server, and still leaves the machine running. Stop the machine from
  Commission, or from the next workbench start.
- Saving a project checks a simulator provider's config against
  anolis-provider-sim 0.5.0, which refuses a device type or key it does not
  know and a key of another device type. The schema 0.33.4 used accepted all
  three.
  Compose cannot remove an unknown key: delete it in the provider's config
  file.
- Projects are checked against anolis 0.20.0, which no longer accepts names
  that older releases still took: `automation.behavior_tree_path` (use
  `automation.behavior_tree`), flat telemetry keys such as
  `telemetry.influx_url` (use `telemetry.influxdb.*`), and
  `operator.experiment` in a machine profile (use `operator.run`). A project
  with one of them cannot be saved, launched or restarted here, also when it
  pins an older runtime, and one with `operator.experiment` cannot be imported,
  deployed or copied for editing. Neither can be exported, and
  `anolis-validate` refuses a package that holds one. The message names the new
  key: rename it in the project's files. The project of the installed machine
  is still shown when it uses `operator.experiment`. Read the anolis 0.19.0
  and 0.20.0 upgrade notes before deploying either version to a machine.
- A project whose runtime config sets only one of `http.tls_cert_path` and
  `http.tls_key_path` cannot be saved, and `anolis-validate` refuses its
  package. The runtime needs both.

### Added

- Compose offers the simulator's device settings (`initial_temp`,
  `temp_range`, `max_speed`) and fault injection, from the
  anolis-provider-sim 0.5.0 schema.
- **Projects can be renamed, copied and deleted from Home (#579).** "Edit a copy"
  turns an imported project into one the workbench can edit, under its own machine
  ID. Every setting is kept, but comments in the config files are not: the import
  keeps them. Deleting a project made in the workbench asks for its name. The
  project installed on this machine can be copied, not renamed or deleted, because
  the workbench imports it again at every start. An import that fell behind its
  source can now be deleted and imported again (#558).
- **A Help link in the top bar** opens the workbench documentation in the
  browser (#577).

### Changed

- The contracts and schemas are those of anolis 0.20.0, and the
  sim-quickstart template pins it. The packaged provider schemas are those of
  anolis-provider-bread 0.17.0, anolis-provider-ezo 0.7.0 and
  anolis-provider-sim 0.5.0.
- **Breaking:** an exported package's `runtime/anolis-runtime.yaml` names
  its behaviour tree as `behaviors/<file>.xml`, relative to itself, as the
  runtime resolves a relative tree path. It used to write
  `runtime/behaviors/<file>.xml`, relative to the package root, which the
  runtime found only by its second lookup, from its start directory.
  `anolis-validate` reads both forms, so packages already exported still
  validate (anolishq/.github#205).
  A package exported by this version whose runtime config names a tree fails
  `anolis-validate` from workbench 0.33.4 and earlier (`referenced file not
  found: behaviors/<file>.xml`), so validate it with this version or later.
- **Breaking:** the workbench no longer converts a `system.json` project
  to the canonical project directory, and no longer migrates a v1
  `system.json` document (anolishq/.github#205). Both conversions first
  shipped in v0.14.0. A project directory still holding a `system.json`,
  with or without a `machine-profile.yaml` beside it, is listed but
  refused: it opens read-only with one warning, and saving, copying,
  export, deploy, preflight and launch refuse it with the same advice.
  Opening it or a refused action changes nothing in it; it can still be
  renamed or deleted. `anolis-provision --system` and import, by path or
  folder upload, refuse a `system.json` project as a source, with or without a profile beside it,
  rather than reporting a missing template. To keep such a project, put it
  in the projects directory of an anolis-workbench 0.33.x workspace, open it
  there once, which converts it in place, then use it with this version.
- **Breaking:** export refuses a runtime variant whose `automation` block
  names its tree with `behavior_tree_path`, and `anolis-validate` refuses a
  package that does. The anolis runtime refuses it too
  (anolishq/anolis#1102). Every earlier export that named a tree wrote it
  as `behavior_tree`; only an empty or blank `behavior_tree_path` could be
  carried into a package, which now fails validation. Rename the key to
  `automation.behavior_tree` in the project's runtime config, then export
  again.

### Fixed

- When the project of the installed machine is refused at startup, the log says
  why.
- An optional section of a provider's config, such as the simulator's fault
  injection, has a Remove button in Compose. Clearing its last field removes it
  too, and its fields are marked required only once it is in use. A new provider
  gets such a section only when the section's defaults are enough to save it.
- The project selector's text can be read in the Linux desktop app (#961). It
  was near-white on a light box.
- Compose stores the entries of a number list as numbers. It stored text, which
  the save refused.
- Renaming a provider in Compose also moves the settings that name it in a
  `provider/device` handle: safe-state and mode-transition calls, the stop
  chain, signals left out of device health, minimum polling rates and the
  operator panel (#1059). They kept the old ID, which left calls and readings
  pointing at nothing, and the runtime can refuse to start on one: anolis
  0.19.0 does for a minimum polling rate. Removing a provider from
  Compose's provider list now lists the settings that still name it and asks
  first, and leaves them in the project. So does removing the automation
  variant when a provider only it runs goes with it (#1061). Compose also says
  that it does not change behaviour tree files.
- A runtime the workbench did not start is named after a project only when
  something ties it to one: the project the install prefix's manifest names,
  or the one project that claims the port that answered (#559). It was named
  after the first project, by name, whose port answered, so with several
  projects on port 8080 the header named the wrong one and Compose offered to
  save into it as the running project. A runtime on a shared port now reads
  "A runtime is running"; Operate says why it cannot operate it, and its
  software stop still reaches it.
- A runtime on the install prefix's port is not named after an earlier
  install of that prefix when the manifest names another project, one that
  failed to import (#1044). It reads "A runtime is running".
- Rollback runs with no network (#669). It runs the installed runtime's
  release of install.sh, read from the runtime's `--version` or else
  `manifest.json`, not always the latest release's, and says which. Every
  install.sh that passes its release check is kept under `install-sh/` in
  the data directory, and a rollback uses that copy offline when it is
  this user's alone. `anolis-provision
  rollback --install-sh <path>` runs a given copy, such as an offline
  bundle's. It used to need GitHub for both the release lookup and the
  download, even with `ANOLIS_WB_RELEASE_PINS` set.
- Over SSH, `anolis-provision remote`, fleet runs, `rollback --target` and
  the workbench's remote deploy run sudo as `sudo -n` in the C locale, so a
  target whose sudo asks for a password fails at once with "sudo asks for a
  password", naming passwordless sudo as the requirement (#653). The prompt
  went into the captured output, and the run waited unseen until its timeout:
  1800 s for an install.
- Operate keeps the software stop's not-covered chip under `hooks`,
  `setpoints` and `zero` when the runtime's version cannot be read, such as
  `dev` or a four-part version (#831). The chip disappeared, as if from a
  runtime older than 0.1.45. Only a version that parses and is older now
  takes the older meaning.
- A trip-recovery step that leaves out a required bool argument is refused with
  `Missing required argument`, and one that leaves out an optional bool sends
  none, so the provider's default applies (#937). Both were sent as `false`.
  The interactive form's checkbox still sends `false` when unticked.
- Operate's event-stream proxy ends the stream quietly when the runtime stops
  mid-stream (#959). The runtime's chunked response then has no final chunk,
  or its connection is reset, and the proxy logged an unhandled traceback.
- **A new project is named after its machine.** A project created from a
  template sets `runtime.name` to its `machine_id` in every runtime variant.
  It used to keep the template's `anolis-main`, so every project made from
  `sim-quickstart` wrote telemetry and started run ids under the same name
  (anolishq/anolis#509). Existing projects keep their name, and a copy still
  keeps its source's.
- **A launch refused for a missing executable says which field to set.**
  The message for a provider, or for the runtime, now names the field as
  Compose labels it ("Executable path", "Runtime executable path"), the
  project document key it is stored under, and an example of a valid path,
  instead of "set it in the project's paths". Preflight does not yet say that
  a hardware project cannot dev-launch on a host without its bus (#573).
- **A provider form's "+ Add" buttons are told apart, and its address box says
  what it takes.** Each list's button is named for its list ("Add to Manual
  addresses", "Add to devices") instead of every one reading "+ Add" to a screen
  reader, and an empty address box suggests `0x0A` or a decimal such as `10`
  (#600).
- **The topbar runtime indicator no longer colours normal states.** Running
  was green and Stopped was red, which disagreed with the grey OK badges. Both
  are now neutral. A fault is not coloured here yet, because the topbar's
  status carries no fault state (#570).
- **An install made while the workbench runs reaches Operate.** The
  workbench imported the project install.sh put under `/opt/anolis` only when
  it started, so after an upgrade Operate kept the old panel, its fields read
  "not reported by the runtime", until the workbench was restarted. It now
  re-syncs the installed project when a projects request finds the installed
  files changed since the last sync, so reloading Operate shows the new
  install; an Operate page left open keeps the project it loaded until it is
  reloaded (anolishq/anolis#962).
- **A reused pid is no longer taken for a runtime the workbench launched.**
  `running.json` named the runtime by its pid alone, so once that pid was
  reused, the workbench showed the project running, followed a dead run's
  log as live, and Stop could end an unrelated process. It now records when
  the runtime started and checks it. A `running.json` from an older
  workbench, which has no start time, is still shown, but Stop refuses to
  signal a process it cannot confirm and says how to stop it (#938).

- **A Ctrl-C in the workbench's terminal no longer reaches its runtime.**
  A runtime the workbench launched shared the server's process group, so
  stopping a workbench started from a terminal stopped the runtime too. It
  now runs in its own session; Stop still ends it. On Windows it gets its
  own process group, which keeps out a Ctrl-C but not a Ctrl-Break or a
  closed console (#953).

- **A project name with a trailing newline is refused.** The name check let
  `$` match before a final newline, so `rig` followed by a newline passed and
  reached the paths and commands built from the name.

- **An ssh target with a control character is refused.** The user or host
  check refused whitespace, `@` and a leading `-`, but let through a terminal
  escape sequence, and a NUL stopped the command with an unhandled error.

- **Export rewrites every `--config` in a provider's args, in either form.**
  Only the first two-token `--config <path>` was rewritten, so a
  `--config=<path>`, or a second `--config`, kept a host path in the package.
  The packaged args now hold one `--config` pair, where the first one stood.

- **A runtime the workbench launched keeps its providers after the server
  stops.** The runtime's output was a pipe the server read. Once the server
  exited, as it now does when the desktop app quits, nothing read it, and a
  provider sharing the runtime's stderr died on its next log line. The
  runtime now writes `logs/latest.log` itself and the server follows the
  file. Each launch moves the last run's log to `logs/previous.log` and
  starts `latest.log` afresh, which `tail -F` follows. A runtime that fails
  to start leaves the last run's log as `latest.log`; one that starts and
  then fails leaves its own output there and the last run's in
  `previous.log`. If the old log cannot be moved, it is emptied rather than
  the launch stopped.

- **A function's call result stays with that function across a restart.**
  Operate keyed the result beside each form by device and function id only,
  so when a rebuilt provider gave an id to a different function, the new one
  showed the old one's `Accepted at` or error. Results now use the same
  device, id and name key as the form values (#839).

- **Setting the dev-launch variant no longer leaves a false unsaved mark.**
  Commission saves the variant to disk, but the shell still compared the
  draft with the project as it was before. Undoing a Compose edit afterwards
  kept the unsaved mark and its prompts.

- **Fleet provisioning honours a target's SSH port.** `fleet.yaml` takes
  `port` on a target or under `defaults`. It used to drop the key without a
  warning and connect on 22, overriding `~/.ssh/config`. A port outside
  1-65535 is refused (#654).

- **Export keeps every behaviour the machine profile declares.** It kept
  only the manual variant's tree and dropped the rest from
  `runtime/behaviors/` and the packaged profile. Two declared trees with the
  same file name are refused, since one would overwrite the other (#675).

- **A long-running server no longer keeps every bundle export.** A failed
  export removes its staging directory, the latest two bundles are kept and
  older ones removed, and at most 100 finished jobs are kept (#674).

- **Deploy checks a project's path tokens only against install.sh 0.10.2
  and earlier.** From anolis 0.11.0 install.sh rewrites every project path
  to the directory it installs, so the check refused projects that install
  correctly (#821).

- **The release workflow accepts only an `X.Y.Z` version.** A suffixed
  version could never match `version-locations.txt`, so it failed later in
  the lockstep check. Mark a prerelease with the prerelease input (#675).

- **Export refuses a provider command that is not a deploy token**, as
  `anolis-validate` now does (#666). A project whose provider `command` was
  edited to a host path exported a package that failed later on the target.

- **An export or validation that cannot read its input says so.** A
  behavior file the exporter cannot read is an export error naming the
  file, and a package with an encrypted entry or an unsupported compression
  method fails validation as unreadable. Both used to end in a traceback
  from the CLI.

- **Downloading a bundle that newer exports removed says so.** Only the
  latest two exported bundles are now kept. The download of an older one
  answers 410, naming the file and saying to export it again, also when the
  bundle is removed as its download starts. A bundle is kept until its own job
  has said it is ready.

- **Operate keeps a mode you set over an older poll's reply.** With the
  event stream down, a status poll that left before you set the mode could
  write the old mode back when it settled.

- **`anolis-provision ... --system <dir>` refuses a directory name the
  workspace can't use** as a project name, such as one holding a space or a
  dot, or `/`. It used to create a project the workbench then rejected.
  Pass `--project <name>` to name it.

- **A trip-recovery step sends the bool the machine profile gives**. The
  machine-profile schema lets a bool argument be `true`, `"true"` or `1`,
  and `false`, `"false"` or `0`. Any other value is refused, with the step left
  to fix, and nothing is sent.
  Operate's text and choice fields also show a value kept from an argument's
  old type as empty, as the call treats it.

- **An ssh target can't set an ssh option.** `anolis-provision remote`,
  `rollback` and fleet runs passed `user@host` to ssh with no end-of-options
  marker, and a host or user beginning with `-` was read as an option. The
  destination now follows `--`, and a host or user that is empty, begins
  with `-`, or holds whitespace or a second `@` is refused before ssh runs.

- **Quitting the desktop app stops its server and leaves your runtime
  running** (#667). The app killed only the sidecar's bootloader, so the
  server kept running and held port 3010. The server now stops itself once
  the app or the app's bootloader is gone, so also after an app crash or a
  startup the app gave up on. A runtime the workbench launched keeps running
  and is not signalled; it writes its own log, so its providers keep running
  too. The next workbench start finds it and shows its log from the last
  64 KiB on. While a deploy or a bundle export runs, closing the window or
  quitting from the app asks first: quitting anyway ends the job, and a
  deploy stops partway on its target; on macOS the app menu's Quit and
  Cmd-Q ask too. Dock > Quit, logging out, shutting down and signals still
  end it without asking (#952). Only the server this launch started is
  asked, so another workbench's job never holds the quit.

- **The desktop app's startup errors stay up and say what failed.** The
  dialog named port 3010 whatever failed, and the app exited before it
  could be read. It now names the step (the sidecar lock, finding the
  bundled server, starting it, its readiness) and stays until dismissed.

- **The desktop app opens only on the server it started.** Any workbench
  answering on port 3010 passed the readiness check, so with another one
  already running the window opened on that. A sidecar that exits at once
  is now noticed then, not when the 20 s wait ends, and the wait no longer
  blocks the app's event loop.

- **An unexpected server error answers JSON 500.** A route that raised
  before answering closed the connection with no response.

- **Commission says at Launch, Deploy and Restart when Compose has unsaved
  edits**, which those actions leave out, with a button back to Compose.

- **Plain words for raw facts:** a variant that does not boot inert, the
  runtime's uptime (`1 h 2 min`, not `3725s`), and similar labels.

- **The stop card says FAULT hooks still run under a `none` software
  stop.** On a machine with automation the stop enters FAULT, and matching
  `-> FAULT` hooks drive their outputs.

- **A startup safe state that failed on the config points at the config.**
  The note offered a restart, which fails the same way until
  `safety.safe_state` is fixed.

- **Preflight shows a config the runtime refused.** The runtime's
  unknown-key warning read as "this binary has no `--check-config`", so the
  refusal showed as "Not yet available".

- **The composer-control and runtime OpenAPI files declare the 403 and 409
  the handlers send**, and the contract check compares status codes with
  the server.

## [0.33.4] - 2026-11-13

### Fixed

- **Operate no longer reads an old watchdog reading as current** (#809). A
  provider may report the watchdog keys from a cached reading, with its age in
  `watchdog_status_age_ms`, and keep its last good reading after later reads
  fail. "No trip reported now" on the startup warning now needs every refused
  device's reading to say untripped and be at most 30 s old, the same bound
  anolishq/anolis#803 gives the runtime's startup check. A reading with no age
  is a live read and counts as current. A trip from an older reading still
  refuses Start and stays under Watchdog trips and on the device list, each
  labelled with how long ago the last good read was, or that its age is
  unreadable.

## [0.33.3] - 2026-11-08

### Fixed

- **Operate lists a function's arguments in the order the provider declared
  them** (#807). They were sorted by name, so `set_pid_x10` showed
  `kd1, kd2, ki1, …` instead of `kp1, ki1, kd1, …` and gains typed in the
  declared order landed in the wrong boxes. Arguments now follow the runtime's
  `position`, from anolis 0.11.0. A runtime that sends no `position` still
  gets the name order. A call's arguments are still sent by name. Values
  typed into a form now stay with their argument when the runtime returns
  with its arguments reordered, added or removed, and a value for an argument
  that no longer exists is not sent.
- **Enabling a provider's restart policy no longer writes `timeout_ms: 30000`**
  (#824). That value is below the `hello_timeout_ms + ready_timeout_ms` the
  runtime now derives (anolis 0.11.0) whenever those timeouts add up to more
  than 30000, so the runtime warned about a number nobody chose. Compose leaves
  the field unset and shows it empty with a note on what empty means; clearing
  it unsets it rather than writing `0`. A provider Compose creates has
  hello 3000 + ready 10000, so on anolis 0.11.0 and later its restart budget
  is 13000 ms rather than 30000. An authored value is kept. A value
  below the sum of the two timeouts now shows the runtime's warning in Compose
  when both are set. Migrating a legacy project no longer fails when its
  enabled restart policy has no `timeout_ms`.

## [0.33.2] - 2026-11-08

### Changed

- **The packaged ezo config schema is anolis-provider-ezo 0.6.0's**, so a
  project pinning ezo 0.6.0 does not show the schema-version note in Compose.
  The schema itself changes only its `provider_version`.

### Fixed

- **Operate no longer calls a working software stop "latch only" when it
  does not know its kind** (#816). The `mixed` safe state (anolis#640), where
  some outputs get their setpoint and others their zero, read as `none`, so
  the card said the stop drives nothing and hid the uncovered-functions chip.
  `mixed` is now shown as its own kind. A value this version does not
  recognise is shown as a declared safe state it cannot describe, named as
  the runtime sent it; only a literal `none` reads as latch only. A safe-state
  action nothing was sent for (`cause: "config"`) is reported as not driven,
  with the reason, rather than as a call that failed. The `setpoints` note now
  says the stop tries to drive them, since a refused setpoint is not sent.
- **A release no longer ships without its SBOMs** (#673). The release
  workflow's SBOM job could fail without failing the run, and every later
  step accepted an empty match, so PyPI, the tag and the GitHub Release
  could go out with no `sbom-*.cdx.json` assets. A failed SBOM job now stops
  the run, the SBOM artifact is downloaded by name, and the attest job
  refuses to go on unless all three SBOMs are present, CycloneDX, and list
  at least one component, before anything is published. The release step also fails on any `files:` line
  that matches nothing.
- **A remote provision over SSH no longer hangs on a stuck or chatty
  `install.sh`** (#656). The workbench server's SSH executor waited for the
  command's exit status before it read any output and without a time limit,
  so output past the SSH channel window (about 2 MiB) deadlocked it and a
  command that never exited blocked it for good; the job never ended. It now
  reads stdout and stderr as they arrive, interleaved or not, and once the
  command has started, the timeout it is given bounds its run (30 minutes
  for `install.sh`): on expiry it closes the channel and the job ends
  `failed` with "timed out after N seconds". The timeouts the server's other
  SSH steps already pass now take effect too (2 minutes for a `systemctl`
  action, 30 seconds for the probes). A timeout does not stop the command on
  the target, which may be left part-installed or still running.
- **Operate's "Latch cleared" note follows the latch and the mode** (#725).
  It was written once, from the mode at the moment of the clear, and stayed
  until the next stop or clear made from the page: beside a latch a stop
  from the API, another tab or the hardware had engaged since, and still
  saying FAULT after the mode had changed to MANUAL. It now follows the mode
  the runtime is in: it says actuation is re-enabled in MANUAL or AUTO, and
  only "Latch cleared." in IDLE, which blocks control calls, or while the
  mode cannot be read. In FAULT it no longer says that every device call is
  refused, which the runtime does not do: it says manual calls are accepted,
  the automation stays stopped, and AUTO is reachable only through MANUAL.
  It goes for good when a stop is pressed or a latch engages again, or the
  runtime restarts.

## [0.33.1] - 2026-11-02

### Changed

- **The packaged ezo config schema is anolis-provider-ezo 0.5.0's**, so a
  project pinning ezo 0.5.0 no longer shows the schema-version note in
  Compose. The schema changes only the `hardware.timeout_ms` description.

### Fixed

- **A function argument's hint in Operate names its unit**, as the provider
  declares it: `reference_ph [0 to 14 pH]` on an EZO pH probe's `calibrate`,
  or the unit alone (`[°C]`) when the argument has no range. The unit was
  dropped when the capabilities were read.

## [0.33.0] - 2026-11-01

Upgrade notes:

- **The workbench no longer upgrades itself.** The Home view and
  `anolis-provision check-update` show the command that upgrades this
  install; run it, then restart the workbench. `anolis-provision update`
  does the same as `check-update`, and its `--install-prefix` and
  `--dry-run` flags are gone. `POST /api/update` answers 410.

### Fixed

- **Self-update says how to upgrade instead of failing** (#535). It
  downloaded an `install.sh` that no workbench release publishes and ran it
  under `sudo`, so the Home view's "Update to vX" and
  `anolis-provision update` failed every time. The update check now names the
  command that upgrades the install it runs from: `pipx upgrade
  anolis-workbench`, `uv tool upgrade anolis-workbench`, the venv's own
  `pip install --upgrade anolis-workbench==X` (`uv pip install` for a venv
  without pip), or, for the desktop app, the release to download,
  plus `sudo systemctl restart anolis-workbench` when the workbench runs as
  that service. Nothing is downloaded or run. `POST /api/update` answers 410
  with that command, and `anolis-provision update` prints it, as
  `check-update` does.

## [0.32.0] - 2026-11-01

### Added

- **`anolis-workbench provider import` and `provider list`** (#783, part of
  #286): import a provider's `--config-schema` envelope from a file, offline,
  for a provider kind or version the workbench doesn't package. A project
  that pins that kind at that version is validated against the import; a
  project pinning the packaged version keeps the packaged schema, and a kind
  only imports know falls back to its highest imported version with the
  usual skew warning. An import is refused unless it is a valid JSON Schema
  without `$ref` or non-finite numbers, names its kind as
  `anolis-provider-<kind>` (lowercase letters, digits, hyphens, at most 64)
  and a semver `provider_version` (at most 128), and stays under 256 KiB and
  32 levels deep; it can't replace a packaged envelope, and replacing an
  earlier import needs `--replace`. A later workbench that packages an
  imported version supersedes the import. A running workbench sees an import
  without a restart, and skips (and `provider list` names) an import that
  fails to load instead of failing.
- **Compose's provider forms follow the pinned version** (#784, part of
  #286). Compose asks the new `POST /api/provider-schemas/resolve` for the
  envelope each pin resolves to whenever a pin changes, so forms and their
  checks match what a save validates against, imports included, without a
  save in between. An imported envelope is labelled "imported, unverified"
  with its sha256, and the skew note is the server's verdict rather than a
  comparison in the browser.
- **`anolis-workbench provider remove <kind>@<version>`** (#786, part of
  #286): remove an imported schema. It refuses while a project pins that
  kind at that version and uses it, or can't be read to tell, naming the
  projects, unless `--force`. A packaged version, or one never imported, is
  refused with the reason. A running workbench sees the removal without a
  restart. Saving a project whose pinned kind has no schema now names the
  missing `<kind>@<version>` and says to import it with
  `anolis-workbench provider import`.
- **Import a provider schema from Compose** (#787, part of #286), for the
  desktop app, which has no CLI on PATH. `POST /api/provider-schemas/import`
  takes the envelope file's bytes, with `replace`, `repo` and `filename` in
  the query, runs the CLI's checks behind the request-origin gate, and
  answers a refusal with the CLI's reason. Compose's "Provider schemas"
  section uploads a file to it and then offers the kind without a restart.
  An import whose version differs from an existing one's only in case is
  now refused, since macOS and Windows would store the two as one file.
- **An imported kind deploys from its own repository** (#785, part of
  #286). `provider import --repo <owner>/<name>` records the repository a
  deploy fetches that provider's release from, defaulting to
  `anolishq/anolis-provider-<kind>`; `provider list` shows it, and
  re-importing the same file with another `--repo` updates only the repo.
  `POST /api/provider-schemas/resolve` returns it as `resolution.<kind>.repo`
  (null for a packaged envelope), and Compose seeds a new pin's repo from it.
  The README says what such a release must publish.

## [0.31.0] - 2026-11-01

Upgrade notes:

- **After a watchdog-trip clear, Operate offers only the steps the machine
  profile declares.** The brake-release step that appeared for any device
  with a two-bool `set_brake` is gone; a profile declares it under
  `operator.trip_recovery` (anolis 0.10.1). Without an entry, brakes a trip
  engaged stay engaged until released from the device's functions.
- **An Operate page asks for a reload after the workbench restarts or is
  upgraded under it**, and refuses Start run and action presses until
  reloaded. Stopping still works.

### Changed

- **What follows a watchdog-trip clear comes from the machine profile**
  (#750). Operate's guided clear still offers the provider SDK's reserved
  `clear_watchdog_trip` on any tripped device. The steps after it are the
  profile's `operator.trip_recovery` entry for that device, in order: each
  can be skipped, and a `confirm` step takes a second click. Arguments are
  typed from the function's spec, and one the function doesn't take is
  refused. **Upgrade note:** the brake-release step was hard-coded for any
  device with a two-bool `set_brake`. Without a profile entry it is gone:
  brakes a trip engaged stay engaged until released from the device's
  functions. Needs anolis 0.10.1, whose profile schema knows
  `operator.trip_recovery` (anolishq/anolis#719).
- **The sim-quickstart template and the anolis contract locks pin anolis
  0.10.1.**

### Fixed

- **Operate notices the workbench was upgraded or restarted under an open
  page** (#777). `/api/status` now names the package version and an instance
  fixed for the life of the server process. A page compares the first it saw
  with each later one; when they differ it asks for a reload, and refuses
  Start run and action presses until then, because it may be running older
  code or an older project. Stop run, mode changes and the software stop
  still work.

## [0.30.0] - 2026-11-01

Upgrade notes:

- **Deploy, bundle and save refuse a flat `telemetry.influx_token`**, as
  they already refused `telemetry.influxdb.token`. From anolis 0.10.0 the
  runtime uses the flat key, so a token there would shadow the target's
  `INFLUXDB_TOKEN`. Opening an authored project removes it.
- **Start run sends a `tag_scope`** naming every provider the runtime
  reports. A run's telemetry export now also contains the signals that did
  not change during the run, each seeded with its value at the start; none
  are dropped. On the reference rig a 51 s stirring run exported 24 series;
  without the scope, the same run exported 4.
- Needs anolis 0.10.0 for `operator.actions[].require`: earlier releases'
  machine-profile schema doesn't know it.

### Added

- **Conditions checked before an action press** (anolishq/anolis#707). An
  `operator.actions` entry's `require` list, with the same entries as
  `run.start.require`, is checked at each press after a fresh read of the
  parameters its `when`s name. The press is refused, increasing nothing,
  with each unmet message. Needs anolis 0.10.0, whose profile schema knows
  `actions[].require`.

### Changed

- **Start run scopes the run to every provider the runtime reports**
  (#771), with no device or signal narrower. telemetry-export seeds a run's
  flat signals with their value at its start only when the run has a
  `tag_scope`, and the scope also filters the export, so a run started from
  Operate now exports seeded, and no series is left out.
- **The sim-quickstart template and the anolis contract locks pin anolis
  0.10.0** (from 0.9.0, by way of 0.9.2).

### Fixed

- **Operate's startup safe-state warning says it is about the start**
  (#769). It read "Startup safe state not achieved" until the runtime
  restarted, even after the trips that caused it were cleared. It now reads
  "At startup, safe state not achieved", adds "no trip reported now" once
  every device whose call failed reports `watchdog_tripped` false, and its
  detail says a restart re-applies the safe state.
- **Deploy, bundle and save refuse a flat `telemetry.influx_token` as they
  refuse `telemetry.influxdb.token`**. From anolis#677 the runtime uses the
  deprecated flat key, so a token there shadows the target's `INFLUXDB_TOKEN`
  the same way. The error names the key that is set, and opening an authored
  project removes either.

## [0.29.0] - 2026-10-31

Upgrade notes:

- **Start run no longer switches groups on.** It runs the groups an
  operator ticked On, and refuses while none is (anolishq/anolis#701). A
  profile that relied on Start to switch everything on needs the groups
  ticked first. Stop run still switches them off.
- **"Experiment" is now "Run"** in the operator panel (anolishq/anolis#696):
  the section, Start run and Stop run, and each run is opened and closed in
  the runtime's run journal. A profile's `operator.experiment` is still read.
- Needs anolis 0.9.0 or later for `operator.run`, `require.when` and
  `operator.actions`; older runtimes show the panel without them.

### Added

- **Action buttons in the Run section** (anolishq/anolis#697), from the
  profile's `operator.actions`, such as "Sample now". A press reads the
  button's int64 counter parameter from the runtime and writes it plus one;
  a tree turns each increase into one run, for example with
  `RequestedPulseWindow`. A press refuses, sending nothing, outside AUTO
  (the tree counts presses only while it runs), or when the runtime does not
  report the parameter or it is not int64. Needs anolis 0.9.0, whose profile
  schema knows `operator.actions`.
- **The not-covered chip names the functions** (anolishq/anolis#698), with
  anolis 0.9.0: its ⓘ lists each function the software stop won't drive, as
  provider/device/function. A second chip, "⚠ N not covered by FAULT", shows
  whenever a fault in AUTO leaves functions undriven, whatever the stop
  covers, and its ⓘ names them. An older runtime sends no names: the stop's
  ⓘ shows the count alone, as before, and the fault chip doesn't show.
- **A sparkline beside each operator reading** (#747): the reading's last ten
  minutes, kept in the browser from the state updates and polls Operate
  already gets, drawn as plain SVG. It starts empty when the page loads (no
  backfill; long history stays in Grafana), adds a point only when the
  reading's own timestamp moves, and leaves a gap where the reading was
  stale, faulted or unavailable. The line spans at least ten steps of the
  reading's declared decimals (0.1 without them), so a reading moving by its
  last digit draws near flat, and the window's high and low are labelled
  beside it.
- **Import a project folder from the browser's computer** (#749). Home's
  Import Machine Profile has **Choose folder…**: the browser uploads the
  folder (`POST /api/projects/import-upload`), and the server writes it to a
  private staging directory under the data dir, validates and imports it as a
  path import does, and removes the staging directory. A path that is not a
  plain relative path, more than 200 files or more than 2 MiB is refused
  before anything is written. The path field stays for a directory on the
  workbench's machine.

### Changed

- **The operator panel's Start and Stop open and close a run** (anolishq/anolis#696).
  Settings and Start/Stop are one section, headed by the profile's
  `operator.run.label` ("Run" by default), with a line saying the settings
  apply while the automation runs (AUTO). Start run opens a run in the
  runtime's journal (`POST /v0/runs`) with the settings' current values
  before it sets anything, so the run records them and every change after;
  Stop run closes the open run (`operator_stop`) after it sets the mode.
  Start refuses, naming the run, while one is already open. Without a run
  journal (no `runtime.data_dir`) both still run and say the run is not
  recorded. The profile's `operator.run` is read, and the deprecated
  `operator.experiment` when `run` is absent. Needs anolis 0.9.0, whose
  profile schema knows `operator.run`. The machine line reads "Running." in
  AUTO, where it read "Experiment running.".
- **Start respects the On switches** (anolishq/anolis#701). Start run no
  longer sets the profile's `start.enable` parameters true: it runs with the
  groups the operator ticked On, and refuses ("Refused: nothing is switched
  on. Tick On for at least one group.") when every one is off. Stop run still
  switches its `stop.disable` parameters off. A `require` entry with `when`
  applies only while that parameter is on, so a group left off is not held
  to its conditions.
- **A setting an operator changed reads "changed"** (#232), where it read
  "set"; one at the project's value still reads "default".
- **Plain wording in the UI** (#746). The UI's text has no em dashes: each
  is a colon, a full stop or a comma now. The machine line and the trip
  clear say "device", not "board" ("Device tripped: clear the trip on …").
  Home's import box suggests `/path/to/projects/my-machine`. A schema
  select's empty option reads "Select…" or "Default: <title>". Empty cells
  read "none" (Fleet's template) or "not set" (an imported profile's
  identity), and Commission's version table leaves a missing version blank
  beside its note. Text only.
- **Operate's Runtime Status and Event Stream are one Connection section**
  (#748). A grid of facts under the health badge: Runtime, Devices, Poll, Up
  for (a duration, "14 h 55 min", not seconds) and Event stream (Connected,
  Reconnecting, Quiet or Disconnected). The mode is no longer repeated there.
  The machine line's "See Runtime Status" link is now "See Connection".
- **Each thing is said once** (#748). Mode no longer carries its own FAULT
  note: the machine line says what to do. The software-stop row's chip says
  "Stop ready", about the stop only, where it said "Ready", or "Not ready"
  while a device was tripped; the machine line says whether the machine is
  ready, and why not. In FAULT it says MANUAL once: "In FAULT: set MANUAL to
  recover (AUTO isn't available from FAULT)." Now says what is happening:
  each settings group with an enable on or off, and its main value while on
  ("Stirring: on, Speed 110 / 255"). The rest of the schedule stays in
  Settings, and a group with no enable is no longer listed in Now.

### Fixed

- **A saved setting no longer flickers back for one poll** (#767). A poll
  that read the parameters before a Save and landed after it showed the old
  value until the next poll, 5 s later: a ticked On box unticked, then ticked
  again. Each parameters read is numbered when it starts, and a reply older
  than the one shown is dropped.
- **Operate says it is connecting until the first status arrives** (#754).
  The machine line said "The runtime is not answering." while the first
  runtime status was still on its way; it now says "Connecting to the
  runtime…", and keeps "not answering" for a status request that failed.
  Until then Readings say "loading", Now says "Loading…", Settings say
  "loading…", and Start refuses with "still connecting". A reload of a page
  keeps its query string, which the first navigation used to drop.
- **Operate's requests through the workbench are faster** (#754). Each
  proxied request resolved the runtime's address afresh: the launcher's
  status (every project, and a probe of the installed runtime), the running
  project, the installed config and the token file. On the rig that was
  about 0.2 s a request, and Operate's parallel polls queued behind each
  other. The address and token are now kept until a file they were read from
  changes, the workbench's own runtime process changes, or the address
  refuses a request.
- **The header's status poll is cheaper** (#754). `/api/status` looked for
  a runtime the workbench did not start by loading each project and the
  installed config to learn its port, on every 2 s poll: 0.1 to 0.3 s on the
  rig. The ports are now kept until a file they were read from changes; the
  probe of each still runs on every poll, so a runtime that stops or starts
  shows at once.
- **Operate's settings** (#745). A box ticked and saved no longer flickers
  back to its old value while the values refresh. Save now says "Applied"
  while the runtime is in AUTO, where the automation uses the values at once,
  and "Saved" otherwise, with a tooltip that settings take effect when the
  automation runs.
- **"Go to Mode" and the other machine-line links** (#745) land the section
  below the sticky software-stop row instead of under it.
- **The "not covered" chip's explanation** (#745) now says what it means: a
  software stop leaves those outputs as they were.

## [0.28.0] - 2026-10-30

Upgrade notes:

- **Operate opens on an operator panel** (#731, #732). A line on what the
  machine is doing and what to do next comes first, under the software-stop
  row, which is unchanged. Mode, Runtime Status, Event Stream and Provider
  Health follow, always shown. Devices, Parameters, Automation and Event
  Trace are now each collapsed by default: open one to see it. Nothing was
  removed.
- **Opening the workbench goes to the installed machine's Operate** (#733).
  With an installed project, the first load of `/` redirects to
  `/projects/<installed>/operate`. The Home button still shows the project
  list, a direct link to another page stays where it is, and onboarding still
  comes first. On Home, the installed project is listed first as "this
  machine"; Create, Import, Check for Updates, Rollback and the Fleet
  Dashboard move under "Setup", closed when a project is installed. Open on
  an imported project goes to Operate, not Compose.
- **Home's heading** (#734) is the installed machine's display name, with "Go
  to Operate". With no installed project it is "Projects", where it was
  "Commissioning Workbench".
- **The operator panel reads the profile's `operator` block** (#736, #737,
  #738). With the block, Operate shows Readings and Now (a line per settings
  group), Settings, whose Save writes the group's automation parameters to
  the runtime, and Start/Stop experiment, which set the declared enable
  parameters and mode. Start refuses, sending nothing, while the runtime is
  not answering, the emergency stop is in force, the software stop is
  latched, the runtime is in FAULT, a board is tripped, a device is lost, or
  one of the profile's `start.require` conditions does not hold. Without the
  block, Operate shows none of these.
- **Now names automation calls that keep failing** (#740), with anolis 0.8.0:
  each call, its failures in a row and its last error. An older runtime sends
  no `call_failures`, and Now lists none.
- **The Event Trace shows every event** (#741). Two events the runtime
  stamped in the same millisecond broke the trace's rows; both now show.
- **The pins:** the sim quickstart template pins runtime 0.8.0, and the
  contract locks move to anolis 0.7.0 (#735), then 0.8.0 (#739). The vendored
  machine-profile schema accepts the `operator` block and
  `operator.experiment.start.require`, the runtime-config schema accepts
  `automation.max_consecutive_call_failures`, and the runtime-http contract
  describes the `automation_call_failed` event and `call_failures` in
  `GET /v0/automation/status`.

### Added

- **Operate opens on an operator panel** (#727, part of #232). Its first
  line says what the machine is doing and what to do next: Ready, Experiment
  running, stopped by the software stop, in FAULT (set MANUAL, and why AUTO is
  not offered), a board tripped or a device lost (each named), a latched
  device that is back and waits for MANUAL → AUTO, the emergency stop in
  force, or the runtime not answering. A device is called lost only while
  provider health says it is unreachable. A line about something below it
  has a button that scrolls to that section. Below the line, watchdog trips,
  Mode, Runtime Status, Event Stream and Provider Health are always shown;
  Devices, Parameters, Automation and Event Trace each collapse on their own,
  closed by default; Telemetry comes last. Nothing was removed. The
  software-stop row stays above the panel, never collapsed.

- **The operator panel shows the machine's readings** (#728, part of #232).
  With an `operator` block in the profile (anolis 0.7.0), Readings shows each
  declared signal large, with its label, unit and declared decimals, and says
  when it is stale, faulted, unavailable or not reported. Now has a line per
  settings group with its values; a group holding one of the experiment's
  enable parameters reads on or off, where on means scheduled, not that its
  actuator is moving. Both sit above Mode, always shown. Without the block,
  the panel shows neither.

- **Settings and Start/Stop experiment in the operator panel** (#729, part of
  #232). Settings shows the profile's declared groups with labels, units and
  current values, each marked default or set, and saves a group with one
  Save; a value out of range is refused, naming the limit, and nothing in the
  group is saved. After a runtime restart, it says once that the settings
  are back at their defaults. Start experiment sets the declared enable
  parameters, then the declared mode, by way of MANUAL where the runtime
  does not allow the move directly; Stop experiment clears them, then sets
  its mode. Start refuses, with the reason and the fix, while the runtime is
  not answering, the emergency stop is in force, the software stop is
  latched, the runtime is in FAULT, a board is tripped or a device is lost.
  From FAULT it sends nothing: recovering is MANUAL under Mode, once the
  cause is fixed. The software stop stays the emergency control.

- **Start checks the profile's own conditions** (#729,
  anolishq/anolis#686). With `operator.experiment.start.require` in the
  profile, Start reads each named signal when clicked and, after the generic
  refusals, refuses with the declared message of every condition that does
  not hold, such as "Release dose pump 1's brake". A reading that is stale,
  faulted or missing does not count as holding, and the message says so.
  Profiles carry the list once the workbench vendors the machine-profile
  schema from the anolis release that adds it.

- **Now names failing automation calls** (#728, anolishq/anolis#678). With
  anolis 0.8.0, Now lists each device call automation keeps failing, such as
  "bread0/dcmt1 pulse_motor: failed 2 times in a row; last error: motor1
  brake engaged", from `call_failures` in the automation status and from each
  `automation_call_failed` event between polls. A call that has succeeded
  since is not listed. Now shows with a failing call even when the profile
  declares no settings. The event trace describes the event.

- **The workbench opens on the machine** (#730, part of #232). With an
  installed project (#724), opening the workbench goes straight to its
  Operate; the Home button still shows the project list. Home lists the
  installed project first as "this machine", and puts Create, Import, updates,
  rollback and the Fleet Dashboard under "Setup", collapsed when a project is
  installed. Open on an imported project goes to Operate, not Compose. Home's
  heading is the installed machine, by its display name, with "Go to
  Operate"; with no installed project it is "Projects", where it was
  "Commissioning Workbench".

### Fixed

- **Compose's running-runtime advisory** no longer tells an imported project
  to save edits it cannot make, and for the installed project says the
  runtime runs the installed copy instead of "running from this project"
  (#730).
- **The Event Trace keeps events stamped in the same millisecond** (#741).
  Its rows were keyed by the event's `timestamp_ms`, which the runtime sets,
  so two events from one poll collided: Svelte threw `each_key_duplicate` and
  the trace dropped the second. Rows are now keyed by arrival.

## [0.27.0] - 2026-10-30

Upgrade notes:

- **On a machine with an install, the workbench now imports the installed
  project at startup** (#724, part of #722). When `/opt/anolis/manifest.json`
  exists, a read-only project for `/opt/anolis/projects/<profile>/` appears in
  the workspace, and is replaced from `/opt/anolis` on every start. Operate
  reaches the installed runtime through it on the port
  `/opt/anolis/config/runtime.yaml` sets. A project of your own with that name
  is kept, and the installed one is imported as `<profile>-installed` beside
  it. `ANOLIS_WORKBENCH_RUNTIME_URL` still overrides the target when set.
- **Launch and restart answer an executable that isn't configured with 422,
  not 409** (#721, Fixes #672). The body carries `code`
  `runtime_executable_missing` or `provider_executable_missing`. A client that
  read any 409 from these routes as "a runtime is already running" now gets
  409 only for a real conflict.
- **A stop request stops only the named project's runtime** (#716, Fixes
  #670). `POST /api/projects/<name>/stop` returns 409 naming the running
  project, and leaves it running, when that runtime belongs to another
  project. It stopped whichever runtime was running.
- **The pins:** the sim quickstart template pins runtime 0.6.0, and the
  contract locks move to anolis 0.6.0 (#714, #715). The vendored runtime-config
  schema accepts `automation.on_terminal`, and the runtime-http contract
  describes the function policy's `allowed_modes`, `min_interval_ms` and
  `requires_lease`, and the tree's terminal states.

### Added

- **The workbench imports the project install.sh put on this machine at
  startup** (#722). When `/opt/anolis/manifest.json` exists, it imports
  `/opt/anolis/projects/<profile>/` as a read-only project marked as the
  installed one, and re-imports it on every start. Operate then reaches the
  installed runtime on loopback at the port `/opt/anolis/config/runtime.yaml`
  sets, with no import by hand and no `ANOLIS_WORKBENCH_RUNTIME_URL`, and the
  import never goes stale after an upgrade (#558). A project of the user's own
  with that name is kept, and the installed one is imported as
  `<profile>-installed`. Nothing is imported when the manifest, the runtime
  config or the project cannot be read.

### Fixed

- **A runtime that refuses the workbench says what to run** (#722). The
  operate proxy answers the runtime's 401 with a message naming
  `anolis-provision workbench-service`: to install the token copy when the
  workbench sent none, or to refresh it when the runtime refused the one it
  sent. Operate's Runtime Status shows it, and so does "Failed to set mode",
  where both said only "unauthorized" or "Runtime status unavailable".
- **`POST /api/projects/<name>/stop` stops only `<name>`'s runtime**
  (Fixes #670). When another project's runtime is running, it returns 409
  naming that project and leaves it running, as restart already did. It
  stopped whichever runtime was running and answered `{"ok": true}`, so a
  stale Commission page or a second tab could end another project's run.
  A stop with nothing running is still a no-op.
- **Commission's Stop shows a refused stop** (Fixes #670) as "Not stopped:
  <the reason>", and keeps watching the runtime that is still running. It
  swallowed every error, so a refused stop, for another project's runtime or
  for the installed service, showed nothing.
- **A launch or restart that fails to start the runtime keeps the previous
  run's `latest.log`** (#672). The log was emptied before the runtime was
  started, so the log of the run before was lost.
- **A restart whose runtime executable is not set, does not exist or is not
  executable is refused with the runtime still running** (#672). The path was
  checked only after the running runtime had been stopped, and only for being
  set, so the refusal, or the failed start that followed, left nothing
  running.
- **Launch and restart answer an executable that isn't configured with 422**
  (Fixes #672), with `code` `runtime_executable_missing` (the runtime path is
  not set, does not exist or is not executable) or
  `provider_executable_missing`. They answered 409, the status "a runtime is
  already running" uses, so a client could not tell a project to fix from a
  runtime to stop. 409 stays for those conflicts. Both OpenAPI contracts now
  list the 422 for launch and restart, which they did not for the validation
  failure that already returned it.
  Commission shows such a refusal as "Launch failed: <the route's message>"
  and reads a launch error as busy only when it is that 409.

## [0.26.0] - 2026-10-29

Upgrade notes:

- **`anolis-provision workbench-service --uninstall` removes the workbench
  service** and its copy of the runtime token (#705, Fixes #699), without a
  deploy or a workspace change. From anolis 0.4.0 the runtime's
  `install.sh --uninstall` keeps `anolis-workbench.service`, so this is the
  command that removes it. The README's appliance-mode section says so.
- **Commission's Deploy to device can replace the runtime config already on
  the device** (#706, Fixes #581). A checkbox, "Replace the runtime config
  already on the device", passes install.sh `--replace-config`, which moves the
  old `runtime.yaml` to `runtime.yaml.replaced-<UTC time>` and installs the
  variant. Deploy then asks for a confirm that names the device, and the result
  says where the old file went. It needs a project pinning anolis 0.1.56 or
  later, and an inert variant; anything else is refused before anything runs on
  the target, and the checkbox is disabled, with the reason, for a variant
  that isn't inert.
- **Operate's Telemetry section is a link to Grafana, not an embedded frame**
  (#711, Fixes anolishq/anolis#646). install.sh's Grafana refuses framing, so
  the frame was always blank on an installed host.
- **The mode selector offers only the modes the runtime will accept from the
  current one** (#708). From FAULT that is MANUAL only, and a note says FAULT
  refuses every device call until MANUAL.
- **sim-quickstart declares a safe state** (#709, Fixes #693): its manual
  variant names every sim output under `safety.safe_state.hooks`, so a new
  project made from it no longer warns that it has none. Projects already made
  from the template keep their own config.
- **The pins:** the sim quickstart template pins runtime 0.4.0, and the
  contract locks move to anolis 0.4.0 (#704). Only the locks' release hashes
  change.

### Added

- **`anolis-provision workbench-service --uninstall`** (#705), as the upgrade
  notes describe.
- **Replace the runtime config from Commission** (#706), as the upgrade notes
  describe.

### Changed

- **Operate's software-stop status** (#708, #710, part of #692):
  - Clearing the latch in FAULT says the runtime is still in FAULT and refuses
    device calls until MANUAL, not "Actuation re-enabled".
  - A call the latch refuses says to clear it with Clear latch, in place of the
    runtime's `POST /v0/estop/clear` hint.
  - The chip reads "Not ready" while a board's watchdog is tripped.
  - A failed startup safe state is a one-line summary under Runtime Status,
    with the calls listed one failure reason per line.
  - For an imported project, or a runtime installed as a service, the
    software-stop popover names only `/opt/anolis/config/runtime.yaml` on the
    installed target.
- **Commission for an imported project** (#709, Fixes #693) has a subtitle that
  says what it offers there. For a runtime installed as a service it opens no
  log stream and says the log is in the journal, `journalctl -u anolis-runtime`.
- **Operate's readouts** (#712, part of #692): a device's signals are sorted by
  id, numbers in order; an event-trace `state_update` shows the value; an
  argument range reads `[-3276.8 to 3276.7]`.

### Fixed

- **Operate's layout** (#707, Fixes #691): the trip list's "Clear trip…"
  buttons are styled as buttons, a disabled secondary button looks disabled,
  the sticky software-stop bar meets the topbar, and a boolean argument's
  checkbox sits beside its label.

## [0.25.0] - 2026-10-29

Upgrade notes:

- **The token-rotation command is now `anolis-provision workbench-service`**
  (#700, Fixes #668). It installs or refreshes the workbench service and its
  copy of the runtime token, and touches neither the runtime install nor the
  workspace. `install --workbench-service`, the command earlier releases
  documented for this, still installs the service, but it runs a full deploy
  first. Run it only to install.
- **`install`, `remote` and `bundle` no longer seed a project you didn't ask
  for** (#700).
  - A `--project` that isn't in the workspace exits 1, naming the workspace's
    projects, where it used to be seeded from `sim-quickstart` and deployed. To
    create one from a template, add `--template sim-quickstart`.
  - With no `--project`, they use `sim-quickstart` only when the workspace
    holds no other project. Otherwise they exit 1 and say to pass `--project`,
    or `--template sim-quickstart`.
  - `--system` imports a project as before.
- **Remote deploy and rollback stage in a fresh private directory per run**
  (#701, Fixes #652 and #655). They used a fixed `/tmp/anolis-deploy`, taken
  as found. Each run now makes `/tmp/anolis-deploy.XXXXXXXXXX` with `mktemp -d`
  (mode 0700, owned by the SSH user) and removes it afterwards, whether the run
  succeeds or fails. When it can't be made, nothing runs under sudo. A file
  removed from a project is no longer installed from a previous deploy's copy.
  The target needs `mktemp`, which coreutils provides.
- **Contracts pin anolis 0.3.0** (#697), and the sim quickstart template pins
  runtime 0.3.0. Only the locks' release hashes change; the vendored schemas are
  the same as 0.2.0's.

### Added

- **`anolis-provision workbench-service`** (#700), as the upgrade notes
  describe.

### Fixed

- **A mistyped `--project` is refused instead of deployed as a simulator
  project** (#700, Fixes #668).
- **Deploy and rollback can't be redirected through a planted staging
  directory, and don't install files removed from the project** (#701, Fixes
  #652 and #655).
- **A package export that fails leaves no `.anpkg.tmp` behind** (#702, part of
  #675). The archive is written to a unique temp file beside the output, which
  replaces the output only once the archive is closed, and is removed on any
  failure. An existing `.anpkg` is left as it was, and the archive keeps the
  mode exports have always had.

### Changed

- Dependency updates: tauri 2.8.4 (#683) and `@types/node` 26 (#684).

## [0.24.1] - 2026-10-28

### Fixed

- **A launch keeps a variant's relative `runtime.data_dir` where an install
  does** (#695, part of anolishq/anolis#643). A launch resolves it as if
  `~/.anolis` were the install prefix, against `~/.anolis/config`, so a
  variant naming `../anolis-data`, as bioreactor-v1's will, launches with
  `~/.anolis/anolis-data`, where launches have always kept the e-stop latch
  and the run journal. It used to map a relative value to `~/.anolis/<it>`,
  which gave `~/anolis-data`. A value whose latch file or run journal is only
  at `~/.anolis/<it>` stays there. An absent key is still
  `~/.anolis/anolis-data`, and an absolute one is kept.

### Changed

- CI: a failing docs check blocks the merge (#685), and the shared workflows'
  digest moves (#694).

## [0.24.0] - 2026-10-27

Upgrade notes:

- **Contracts pin anolis 0.2.0 and anolis-provider-bread 0.10.0** (#679,
  #686, #687). The sim quickstart template pins runtime 0.2.0. Unlike the
  last pins, these change schemas the workbench vendors:
  - the runtime config's `http.cors_allowed_origins` drops `minItems`,
    since `[]` now means no browser origin (anolishq/anolis#627), and a
    default or relative `runtime.data_dir` now resolves against the config
    file (anolishq/anolis#631);
  - the runtime HTTP contract adds the 403 and 415 refusals
    (anolishq/anolis#627) and the optional `cause` on an e-stop
    (anolishq/anolis#633);
  - bread's config gains `provider.outputs_on_startup`
    (anolishq/anolis-provider-bread#195).

  Operate reaches the runtime through the workbench's proxy, which sends no
  `Origin` header, and every POST with a body it sends is
  `application/json`, so neither refusal applies to it.
- **A workbench launch names the runtime's data directory** (#681). The
  launch config sets `runtime.data_dir` to `~/.anolis/anolis-data` when the
  variant sets none, and resolves a relative one against `~/.anolis`, the
  directory a launch has always used. The e-stop latch and run journal stay
  where they were with anolis 0.2.0, which would otherwise keep them in the
  project, where a re-provision deletes them. The canonical variant, which
  is what deploys, is unchanged.

### Changed

- **A dropdown whose key is absent names the schema's default** (#688):
  "— default: Drive outputs safe —" for bread's `outputs_on_startup`, where
  it read "— select —". It is display only: nothing is written until a
  value is chosen.
- **The docs site has an index page**, and working documents stay off it
  (#680).

### Fixed

- **Overlapping launches, restarts and stops no longer start a second
  runtime** (#671, #682). Two at once, from a double-submit, two tabs or
  two clients, could each start a runtime. The workbench tracked only the
  second, and Stop could not reach the first. A second overlapping launch
  now gets 409, "A system is already running.". A launch that fails after
  its runtime started stops that runtime.
- **A restart renders the launch config again** (#681), as a launch does,
  instead of reusing the last one. A project that can't render leaves the
  running runtime running.

## [0.23.0] - 2026-10-27

Upgrade notes:

- **Contracts pin anolis 0.1.56 and anolis-provider-bread 0.9.3** (#635,
  #636). The sim quickstart template pins runtime 0.1.56. Neither release
  changed a schema the workbench vendors: bread's config schema differs
  from 0.9.2's only in its `provider_version`.
- **Re-provisioning a project from `--system` no longer needs `--force`
  when the workspace copy holds no edits of the operator's** (#650, #660).
  Every provisioning now writes a `.provisioned.json` record into the
  workspace project, a sha256 per file. A project provisioned by an
  earlier workbench has no record, so its local edits can't be told apart
  from changes in `--system`. If its files match `--system`, re-running
  `install --system` writes the record. If any differ, it refuses once:

  ```text
  Project '<name>' at <dir> has no record of what was last provisioned into
  it (an earlier workbench provisioned it) … These files differ from it:
  <files>. Check them, then re-provision once with --force; later
  re-provisions update it without --force.
  ```

- **`POST /api/projects/<name>/stop` returns 409 for the installed runtime
  service** (#661), which it answered `{"ok": true}` for without stopping
  it. Commission's Stop and Restart reach that service through the new
  `POST /api/provision/service`.

### Added

- **`anolis-provision install --variant KEY`**, and on `remote` (#647,
  #648), a key of the project's `runtime_profiles`. An unknown key fails
  before `install.sh` is fetched. Without it, `install.sh` installs its
  default, `manual`, as before. A staged bundle carries every variant, so
  `bundle` doesn't take it.
- **A guided clear for watchdog-tripped boards in Operate** (#572, #658).
  After downtime longer than bread's command watchdog, every board comes up
  `WATCHDOG_TRIP` and refuses every command. Operate lists the boards whose
  health reports `watchdog_tripped`, and walks each through its clear in
  order, one confirmed step at a time: release the software stop, MANUAL,
  `clear_watchdog_trip`, then, on a DCMT, release its brakes, which can be
  left on.
  A refused step shows the runtime's error and can be retried.
- **Stop and Restart for the installed runtime service** (#581, #661).
  Commission offers them for the `anolis-runtime` systemd service that
  `install.sh` installs, locally with the sudo password or on a remote host
  over SSH. `/api/status` reports such a runtime as `external`. Replacing
  its config from the workbench waits for a workbench release that uses
  anolis 0.1.56's `install.sh --replace-config`.

### Fixed

- **The x86_64 macOS desktop bundle carries an x86_64 sidecar** (#677). Its
  sidecar was frozen on `macos-14`, an arm64 runner, with that runner's
  Python, so the bundle labelled x86_64 shipped an arm64 sidecar, which an
  Intel Mac cannot run. That is verified for 0.22.0 (`EXE target arch:
  arm64` in its release log). It is likely for every release since v0.11.2,
  when the release workflow moved that build from `macos-13` to `macos-14`,
  but those were not checked one by one. Both x86_64 macOS jobs now run on
  `macos-15-intel`, and the release checks each macOS sidecar's architecture
  before packaging it. 0.23.0 is the first release built this way.
- **`install --system` updates a provisioned project without `--force`**
  (#650, #660): an unchanged copy is up to date, and a pin bump updates it
  and names `machine-profile.yaml`. A local edit still refuses, names the
  edited file, and points to `--force`.
- **The install summary shows `install.sh`'s whole refusal, its checksum
  result and its log** (#649, #651). The summary that
  `anolis-provision install` and `remote` and Commission's Deploy show cut
  off anolis 0.1.55's recovery instructions for a host whose InfluxDB
  credentials are gone after the first line. It now keeps the whole block,
  adds `install.sh`'s checksum result, and names a log of its full output;
  a failed install's error names that log.
- **"Reaching Grafana" says the admin password is unknown after a failed
  reset** (#659), as anolis 0.1.56's `install.sh` summary does, instead of
  pointing to `GRAFANA_ADMIN_PASSWORD` in `observability.env`, which may not
  log in then.

### Changed

- Docs: statements the source contradicted are corrected (#662).
- CI: the Frontend job runs in Playwright's image, and the Desktop job
  caches its Tauri `.deb`s (#544, #646); routine dependency maintenance.

## [0.22.0] - 2026-10-26

Upgrade notes:

- **Contracts pin anolis 0.1.55 and anolis-provider-bread 0.9.2** (#642,
  #643). The sim quickstart template pins runtime 0.1.55.
- **`encoders` is removed from bread RLHT rows on load and on save.**
  bread 0.9.2's schema forbids it on an RLHT, and 0.20.x wrote
  `encoders: true` on every new bread device row. Loading such a project
  adds a note: "Removed encoders from RLHT device(s) rlht0 of provider
  'bread0'; it applies to DCMT only, and bread ignores it on an RLHT. Save
  to apply." A DCMT's value is kept.
- **Operate shows "⚠ Stop not reaching *device*"** when anolis 0.1.55
  reports that a stop-chain device's declared expectation is contradicted
  while the stop is in force. A runtime before 0.1.55 never reports one,
  and nothing new is shown.

### Added

- Operate shows the emergency stop the runtime observes through
  `safety.stop_chain`, in the software stop's row (#631, #641): in force,
  status unknown, released (clear the latch to reset), or clear. While it
  is in force, devices in its scope show STOPPED rather than a fault, and
  Runtime Status names a device the stop removed as stopped, not lost. The
  reset is the existing clear, which the runtime refuses, with its reason,
  until it reads the stop released. A `stop_chain_change` event re-reads
  the status. A project without a stop chain shows nothing new.
- "⚠ Stop not reaching *device*" in that row for each mismatch anolis
  0.1.55 reports (#631, #644), with the expected behaviour, the runtime's
  reason and what to check behind its ⓘ. In the device list, such a device
  shows STOP NOT REACHING instead of STOPPED, and each device with a
  declared expectation shows it ("expects power loss" or "expects estop
  report"). Runtime Status lists it, and a `stop_chain_mismatch` event
  re-reads the status.

### Changed

- Contracts synced to anolis 0.1.55 (#642): the runtime status's
  `stop_chain` gains `expectations` and `mismatches`, `/v0/events`
  documents `stop_chain_mismatch`, and the runtime config accepts
  `safety.stop_chain.devices` entries with an `expect`.
- The bread config schema synced to 0.9.2 (#640, #643). A new RLHT row has
  no `encoders` and no "Encoders fitted" box; a DCMT row still offers it.

### Fixed

- Fleet updates a host's row on every deploy to it (#621, #638). It showed
  the first project ever deployed there, and `sim-quickstart` as the
  template of projects that were never made from one. A row now takes the
  project's own template, or shows "—" when it has none.
- "Unsaved changes" shows only while the draft differs from the project
  as last loaded or saved (#622, #639). Undoing an edit by hand left the
  mark, and leaving the page raised the browser's "Leave site?" dialog.
- Saving a project with `encoders` on a bread RLHT row no longer fails
  validation against bread 0.9.2's schema (#640, #643).

## [0.21.0] - 2026-10-26

### Added

- Operate offers a string argument's `allowed_values` as a select (#576,
  #625). anolis 0.1.53 publishes them, and anolis-provider-bread 0.9.1
  declares `set_mode`'s modes. A required argument left on "Choose…"
  sends nothing, and a value outside the set is refused before the call
  is sent, so a form value the restarted runtime no longer offers isn't
  sent.
- Check target lists a project's optional components, such as
  `telemetry_export` (#620, #630), each beside the version the target's
  `manifest.json` records.

### Changed

- The software stop card is one row at button height (#613, #627). The
  readiness, coverage and startup safe state notes moved behind ⓘ
  toggles, and the "Not an emergency stop" disclaimer is a panel
  anchored to the right.
- Contracts synced to anolis 0.1.53 and anolis-provider-bread 0.9.1
  (#634). The sim quickstart template pins runtime 0.1.53. When a stop
  chain refuses a clear, Operate shows the runtime's reason: "Failed to
  clear latch: the emergency stop is in force (…); release it first".

### Fixed

- The Mode card shows the mode when the runtime has no automation layer
  (#582, #624). It said UNKNOWN beside a Runtime Status of MANUAL, and
  offered four modes that each failed with 503. It now shows the status's
  mode, and says "Mode can't be set: Automation layer not enabled".
- Operate handles `device_removed` and no longer subscribes to
  `provider_health_change`, which the runtime never sent (#516, #628,
  #632). A removed device leaves the device list at once, and when it
  returns it fetches its own capabilities again; a reply already in
  flight when it left is dropped.
- Runtime Status and a selected device's signals show "Loading…" until
  their first reply (#623, #629). Before, they showed UNAVAILABLE and
  "No signals available." as fact.

## [0.20.1] - 2026-10-25

### Fixed

- A software stop no longer waits on project discovery (#612, #615).
  Every proxied Operate request re-parsed the running project's YAML,
  and, with a runtime the workbench didn't launch, every project's; on
  a Pi the launcher's status lookup alone took 0.29 s per request, and a
  stop waited behind Operate's polls for about 70 s. A project's parse is now reused while
  its files are unchanged, YAML goes through libyaml where PyYAML has
  it, and `POST /v0/estop` goes to the runtime the proxy last resolved
  without reading a project.
- A status reply sent before a software stop or clear no longer
  overwrites the latch that the stop or clear reply reported (#614,
  #617). The card went back to SOFTWARE STOP while the runtime was
  latched when a slow poll landed after the stop.
- The `/v0/events` proxy forwards each event as it arrives, and closes
  the runtime's stream once the tab has gone (#616, #618). It held
  events until 4 KB had built up and kept the upstream open after the
  tab closed.

## [0.20.0] - 2026-10-25

### Added

- Commission's deploy card has **Check target** (#567, #607). It lists
  each of the project's pins beside the version installed on the target,
  here or over SSH, and gives the runtime verdict a deploy would act on.
  It installs nothing and needs no sudo. The runtime's version is
  measured from its binary; the providers' come from the target's
  `manifest.json`, and the card says when that file is missing,
  unreadable or was written for another runtime version.

### Fixed

- A deploy no longer downgrades a target's runtime unasked (#567, #606).
  Before fetching install.sh, it runs the target's
  `<prefix>/bin/anolis-runtime --version`. A pin older than the
  installed runtime and older than 0.1.45, whose install.sh has no
  downgrade guard, is refused with nothing fetched or pushed. An older
  pin from 0.1.45 on is warned about, and install.sh refuses it itself.
  A runtime that is installed but reports no version is refused too.
  Offline bundles are not checked: they have no target to ask.
- Launching or restarting a project that fails validation is refused,
  and nothing is started or stopped (#414, #604). Restart validates
  before it stops the running runtime. The commission routes answer 422
  with the validation errors.
- Operate shows each function call's result beside its form, "Accepted
  at <time>" or the runtime's error message, and a software stop clears
  the forms of every function except those marked not actuating (#580,
  #603).
- An absent boolean in a provider form shows its schema default (#609).
  A DCMT row from an existing config showed bread 0.9.0's "Encoders
  fitted" unchecked, though bread reads a missing key as true.

### Changed

- The vendored bread config schema is 0.9.0's, which adds
  `devices[].encoders` (anolishq/anolis-provider-bread#179, #609).
- The vendored anolis contract locks are 0.1.52's, and the
  sim-quickstart template pins runtime 0.1.52 (#610). The runtime
  config, machine-profile and HTTP schemas are unchanged from 0.1.51.
- The deploy result's startup safe-state line follows install.sh's
  format from anolis 0.1.52 on: the achieved line names the rung, as in
  `(hooks)`, and a run that did not happen is a `→` skip line
  (anolishq/anolis#473, #605).
- Dependencies: CI's setup-uv action 10.3.2 (#608).

## [0.19.2] - 2026-10-25

### Fixed

- Compose remounts when the project changes, so a failed save's errors no
  longer stay on screen under another project (#561, #592).
- "Continue and discard unsaved changes?" appears only when the edits would
  be lost: on a project switch or leaving the project, not on a tab switch,
  which keeps the draft (#562, #593). "Stay Here" leaves the project
  selector on the project still open.
- A provider's manual address list keeps what was entered (#563, #594).
  "Import from devices" merges instead of replacing the list, switching
  discovery to scan and back restores the list, and duplicate messages
  name the value as entered ("0x13"), not in decimal.
- Operate's software stop panel names the runtime config file the
  project's own `runtime_profiles` maps the variant to, so an imported
  project's file is right (#564, #595).
- With no project open, the workspace tabs look disabled and say a
  project is needed (#569, #596).
- Compose form details (#578, #597). An empty required field shows its
  "Required" line only once it is left empty or a save fails; until then
  its `*` and `aria-required` mark it. A generated device id follows a
  type change, and a typed one is kept. The empty address placeholder
  reads "e.g. 0x0A".
- The header, Home and Operate say they are loading until their first
  replies arrive, instead of showing "Stopped", "No projects yet", "No
  devices found" or "No callable functions declared" (#568, #598).

### Changed

- Dependencies: CI's setup-python action digest 6d4fd22 (#602).

## [0.19.1] - 2026-10-24

### Fixed

- Operate no longer leaves `/v0/events` streams open (#551, #583). A status
  poll that was still in flight when Operate stopped or unmounted opened a
  new stream that nothing closed, and six of them took every browser
  connection to the workbench.
- Selecting another device while a state or capabilities request was in
  flight no longer files the first device's reply, and its function forms,
  under the second (#552, #584).
- Operate's Runtime Status badge reflects the machine, not the status
  request (#557, #585). It reads ATTENTION, with its reasons, while the
  software stop is latched, the startup safe state was not achieved, a
  provider is not AVAILABLE or a device is latched after going unreachable.
  UNAVAILABLE still means the status could not be read.
- Removing the automation variant in Compose also removes the providers
  only it ran (#554, #586). They stayed in the draft with no form showing
  them, and Save failed on their missing fields.
- The deploy result shows install.sh's runtime restart line (part of #556,
  #587). It will also show the startup safe state once install.sh reports
  it (anolishq/anolis#471).
- The software stop card shows one state (#553, #588). It takes the latch
  from the stop or clear reply instead of waiting for the next status read,
  and it is sticky on a long Operate page. The stop button is offered
  before the runtime's status loads. On another project's page the stop
  stays, a latch on the running runtime shows above it, re-read every 5 s,
  with a link to that project's Operate view, where it is cleared.
- The Fleet Dashboard renders at `/fleet`, from Home's button and on a
  direct load (#555, #589).

### Changed

- With no runtime running for the project, Operate names the two ways to
  reach a runtime on another machine: the workbench on the device over an
  ssh tunnel, or a tunnelled runtime port with
  `ANOLIS_WORKBENCH_RUNTIME_URL`, plus `ANOLIS_WORKBENCH_RUNTIME_TOKEN` when
  the runtime requires auth (#590, refs #510).
- The vendored anolis-provider-bread config schema is 0.8.1's (#539). It
  differs from 0.8.0's only in its version.
- Dependencies: setuptools 84.1.0 (#547), happy-dom 21.0.4 (#546), vite
  8.3.5 (#548), `@tauri-apps/cli` 2.12.4 (#549), and CI's setup-uv action
  10.3.1 (#550).

## [0.19.0] - 2026-10-23

### Added

- Local installs from the app work where sudo asks for a password (#230,
  #489). In a browser on the machine itself (127.0.0.1, localhost or
  [::1]), Onboarding and Commission's "This machine" deploy show a sudo
  password field. The password goes to `sudo -k -S` on stdin, never in argv
  or the environment, and its buffers are zeroed after use. The server
  accepts it only from a loopback client and answers 403 otherwise; it is
  never sent to a remote deploy. A wrong password reads "sudo rejected the
  password; install.sh did not run". Bound to all interfaces, the server
  also prints and opens `http://127.0.0.1:<port>`. A sudoers rule that names
  only `/usr/bin/bash` no longer matches the install, which now runs `sh`.
- Operate's startup safe-state line names the calls anolis 0.1.51 skipped
  because their device was absent at startup, each with its provider's
  reason, and any skip makes the line an error (#540,
  anolishq/anolis#461). On a boot with every device absent it used to read
  "ran but issued no call, so nothing was driven". A skipped device is not
  driven when it appears later. A runtime before 0.1.51 reads as before.

### Changed

- The sim-quickstart template pins anolis 0.1.51, and the vendored anolis
  contracts are synced to 0.1.51 (#542). The runtime HTTP OpenAPI gains the
  optional `startup_safe_state.skipped_actions` and its `SkippedAction`
  schema; the other two schemas are unchanged, and the locks record 0.1.51's
  asset digests.
- CI's rust-cache action is at digest d1527c8 (#541).

## [0.18.3] - 2026-10-22

### Security

- `anolis-provision` and the workbench check a downloaded `install.sh`
  against the `SHA256SUMS` of its release before running it, for install,
  remote, bundle and rollback (#530, #534). A mismatch stops the run, and so
  does a `SHA256SUMS` that cannot be fetched for any reason but a 404. A
  release that has no `SHA256SUMS`, or no line for `install.sh`, still runs,
  with `WARNING: install.sh not verified: anolis v<x> predates install.sh in
  SHA256SUMS` in the CLI and in the UI. That covers every anolis release
  through v0.1.49; anolis v0.1.50 is the first whose `SHA256SUMS` lists
  `install.sh`. #533 turns the warning into a refusal. Self-update gets the
  same check, but it cannot download its script yet (#535).

### Changed

- The sim-quickstart template pins anolis 0.1.50, so an install of it
  checks `install.sh` instead of warning, and the vendored anolis contracts
  are synced to 0.1.50 (#536). Only the runtime HTTP OpenAPI changes, in
  two descriptions (anolishq/anolis#453); the locks record 0.1.50's asset
  digests.

## [0.18.2] - 2026-10-21

### Upgrade notes

- **An existing install keeps the certifi it was installed with.** Run
  `pip install --upgrade pip certifi` in the environment the workbench is
  installed in. That's `~/.local/share/anolis-workbench/venv/bin/pip` for an
  install made by anolis-projects' `install-workbench-pi.sh`. For a pipx
  install: `pipx runpip anolis-workbench install --upgrade pip certifi`. A
  fresh `pip install anolis-workbench` already resolves certifi 2026.10.19 or
  later. Desktop installers need this release.
- **Debian's own trust store needs its update too.** System Python and
  Debian's `python3-certifi` read `/etc/ssl/certs`, which `ca-certificates`
  20250419+deb13u1 (DSA-6572-1) fixes on Debian 13:
  `sudo apt update && sudo apt install --only-upgrade ca-certificates`.

### Security

- certifi 2026.10.19 in `uv.lock` (#531), so the frozen server sidecar and
  the desktop bundles carry it. certifi before 2026.10.19 bundles emSign
  root CAs whose intermediate CA keys are compromised (the eMudhra
  incident). requests uses that bundle for every HTTPS call the workbench
  makes, release downloads included. pip before 26.2.2 also vendors it,
  hence the pip upgrade above.

### Changed

- Vendored anolis contracts synced to anolis 0.1.49, and the sim-quickstart
  template pins runtime 0.1.49 (#524). The schemas are unchanged; the locks
  record 0.1.49's release asset digests.
- Vendored bread config-schema envelope synced to anolis-provider-bread
  0.8.0 (#475); the schema is unchanged, only `provider_version` moves.
- The desktop wrapper builds against tauri 2.12.5 and tauri-build 2.7.4
  (#529).

## [0.18.1] - 2026-10-19

### Fixed

- `anolis-provision install` and `anolis-provision remote` list the
  configs `install.sh` found on the target and kept, under "Kept on the
  target (install.sh):", in the summary (#521, closes
  anolishq/anolis#439). When one of those lines is a warning, such as
  anolis 0.1.49's warning that a kept `runtime.yaml` points a provider at
  another project's config, a `WARNING:` line on stderr points at them.

### Changed

- Vendored contracts synced to anolis 0.1.48 (#518). The runtime-http
  description now says loopback clients need the API token unless
  `http.auth_exempt_loopback` is true. The sim-quickstart template pins
  runtime 0.1.48.

## [0.18.0] - 2026-10-18

### Upgrade notes

- The workbench now listens on `127.0.0.1` in Raspberry Pi appliance mode
  and under the `--workbench-service` systemd unit, as it already did
  elsewhere. Reach it from another machine with
  `ssh -L 3010:127.0.0.1:3010 <user>@<host>`, which the server and the
  install now print. An explicit `ANOLIS_WORKBENCH_HOST` still sets the
  bind address.
- Re-run `anolis-provision install --workbench-service` to rewrite an
  installed unit and to give the service its copy of the runtime's API
  token.
- Install this release, and re-run `install --workbench-service`, before
  upgrading the runtime to anolis 0.1.48. That runtime requires its API
  token on loopback, and an older workbench sends none, so Operate would
  get 401.

### Security

- No default serves the workbench beyond loopback. Appliance mode on a
  Raspberry Pi and the `--workbench-service` unit previously bound
  `0.0.0.0`, which let anyone who could reach the port use every page,
  Operate included, with no login.
- `--workbench-service` gives the service the installed runtime's API
  token, and nothing else from the runtime's environment file. The install
  copies it into `/etc/anolis/workbench-runtime-token`, a `0600` file owned
  by the service's user, written atomically; it never appears in the unit,
  a command line or the output, and uninstalling the service removes it.
  Operate sends it only to a runtime on this machine (loopback,
  `localhost`, or `0.0.0.0`/`::`), never to an
  `ANOLIS_WORKBENCH_RUNTIME_URL` override or another host a project's
  `http.bind` names, and an explicit `ANOLIS_WORKBENCH_RUNTIME_TOKEN` still
  wins. Without a runtime token there is no copy and Operate sends none.
- Operate refuses a project whose runtime `http.bind` is not a bare IP
  address or hostname, such as one carrying userinfo, a path or a port.
- Processes the workbench starts (a dev-launched runtime, preflight checks,
  `install.sh`, ssh) no longer get `ANOLIS_WORKBENCH_RUNTIME_TOKEN` in their
  environment. This is defence in depth only: a program the workbench
  launches runs as the service's user and can read the token copy.
- Reaching the workbench means being able to run programs as the service's
  user, since a project's host paths name the executables Launch starts.
  Treat access to the workbench as access to that account.

### Added

- Commission has a "Dev-launch variant" control that shows and sets which
  runtime variant Launch runs (#513, closes #339). Compose's variant
  selector now only picks what is being edited and is never saved. When
  the two differ, Commission and Operate show a banner such as "Editing
  automation; Launch runs manual"; Launch is not blocked. A variant that
  exists only in unsaved Compose edits is listed but cannot be chosen
  until it is saved, and removing a variant in Compose unsets a launch
  variant that named it.

### Changed

- Vendored contracts synced to anolis 0.1.47 and anolis-provider-sim
  0.2.8 (#511, #512). The runtime-http `/v0/events` description lists
  `device_removed` and no longer lists `provider_health_change`; the sim
  envelope changes only its `provider_version`.
- The sim-quickstart template pins runtime 0.1.47 and sim 0.2.8, both
  under `components` and in its `compatibility` entry (#511, #512), so a
  new quickstart project carries no version-skew warning.
- The install summaries' runtime API hint reads the token from
  `/etc/anolis/runtime.env` and passes it to `curl -H @-` on stdin, so it
  never reaches a command line, and points at `/v0/runtime/status`.

### Fixed

- Compose shows `provider.name` read-only, following the provider ID, and
  no longer renders `const` properties as disabled inputs (#507, part of
  #339). The const values are still written and still validate.
- A field that a schema conditional makes required shows why beside the
  required error, from the schema's own titles, for example "Required
  because Discovery mode is 'Manual address list'" (#508, closes #485).
- The "declared in the machine-profile but run by no runtime variant"
  warning is derived when a project is read instead of stored in the
  sidecar, so it clears once fixed (#505, closes #290). A stale copy in an
  existing sidecar is no longer served and is dropped on the next save.
- Discovery of a runtime the workbench did not start counts a `401` from
  its token-less probe as a runtime answering, so a runtime that requires
  its token on loopback is still found.
- Under the systemd unit, the server's startup lines, the tunnel hint
  among them, reach the journal (`PYTHONUNBUFFERED=1` and an explicit
  flush).

### CI

- Renovate's lock manager now moves each lock's release asset names and a
  provider lock's `provider_version` along with its tag, and the template
  manager tracks the sim-quickstart template's sim pins as well as its
  runtime pin (#515).

## [0.17.1] - 2026-10-17

### Upgrade notes

- If you reach the workbench under a name other than an IP address,
  `localhost` or the machine's hostname (plain or `.local`), such as a DNS
  name or a reverse proxy's, set `ANOLIS_WORKBENCH_ALLOWED_HOSTS` to that
  name, or the server answers 403.

### Security

- The server refuses, with 403, a request whose `Host` does not name this
  machine (an IP address, `localhost`, or the hostname, plain or `.local`)
  and a browser request whose `Origin` does not match `Host`. Names listed
  in `ANOLIS_WORKBENCH_ALLOWED_HOSTS` (comma-separated) are also accepted.
  Requests without `Origin`, such as from curl or a script, are unaffected.

## [0.17.0] - 2026-10-17

### Security

- Project and template names are checked at every entry that uses them
  to name a directory. `POST /api/provision/install`, `/remote` and
  `/bundle` answer 400 for an invalid project or template without
  starting a job, and `POST /api/projects` checks the template.
  `anolis-provision install`, `bundle` and `remote` reject an invalid
  `--project` or `--template` as a usage error (exit 2), and a fleet
  file's names are checked when it loads. An absent or empty template
  still falls back to the default.
- Removing a project directory refuses any path that is not a real
  directory strictly inside the workspace root: the root itself, a
  symlink, and a path that resolves outside it.

### Added

- Operate shows what the runtime's startup safe state did (closes #483):
  every call accepted by its provider, which calls failed, no call
  issued, outputs left as they were (`on_startup: leave`), or nothing
  declared. Runtimes older than 0.1.45 do not report it, and Operate
  shows nothing for them.
- The provision summary and Commission's deploy result show
  `install.sh`'s health lines (closes #239), including how many
  providers are running and which are not. `install.sh` reports a
  provider that is not running as a warning and still exits 0, so this
  is where it shows. Needs a project pinned to anolis 0.1.45 or later.
- After a successful local install, Onboarding offers "Open `<project>` in
  Operate" for the project the install seeded (closes #238), and the
  project selector lists that project. A local provision job's `done`
  summary carries `project`. A remote install still ends at "Go to
  projects".

### Changed

- The preflight hint for a missing runtime or provider binary no longer
  names a CMake preset or carries a Windows note for particular provider
  kinds (closes #287). It names the repo and its build docs, the same for
  every kind; how a provider is built is the provider's to document. A
  kind with no vendored envelope gets a hint to set the binary's Executable
  path in Compose.
- The commissioning handoff runbook describes one deploy story (closes
  #240): the machine-profile project is the source of truth, the `.anpkg`
  is an optional provenance record, and the staged bundle is the
  deployable. It documents the facility path (`anolis-provision bundle`,
  then `install.sh --local` on the target) and the online path
  (`anolis-provision install|remote`). Extracting an `.anpkg` and running
  the runtime against it is a validation step, done in a scratch
  directory, and no longer reads as a deploy into `/opt/anolis`. The online
  path needs the target to reach the GitHub release downloads. The handoff
  package v1 format doc states the same purpose; the format is unchanged.
- The README documents pip and a browser as the supported Raspberry Pi
  setup (closes #231): `pipx install anolis-workbench && anolis-workbench`,
  then `http://<pi>:3010` from another machine on a trusted network. It no
  longer labels the desktop app "recommended", says the Linux desktop
  bundles are x86_64 only, and gives the Python requirement as 3.10+, as
  `pyproject.toml` does.

### Fixed

- Commission's preflight panel lists every system-level validation error
  (closes #405). With two or more it threw `each_key_duplicate` and showed
  nothing, because every error is a check with the same name.
- `anolis-provision install --workbench-service` installs the service.
  It wrote the unit into `/etc/systemd/system` without sudo, so a
  non-root run printed a warning, installed nothing and still reported
  success. The unit is now copied into place with sudo, the service
  runs as the invoking user (`SUDO_USER` under sudo, not root), and
  `ExecStart=` is the running install's own `anolis-workbench`. A
  failed step now fails the install with exit 1.

## [0.16.0] - 2026-10-16

### Upgrade notes

- `anolis-provision install|remote --with-observability` now installs
  InfluxDB and Grafana on the target, and `--start-observability` is gone
  (#462). Before a local install, stop a stack the workbench started with
  `docker compose down` in `~/.anolis/observability`.
- With anolis 0.1.45 or later on the target, `install.sh` binds Grafana to
  `127.0.0.1:3000`, so by default Grafana is reached over an ssh tunnel. The
  deploy summary prints the tunnel command (#479). Earlier runtimes put
  Grafana on the target's network address.
- `ANOLIS_TELEMETRY_URL` (Operate's Grafana link) now defaults to
  `http://localhost:3000`, the end of that tunnel (#479). To keep using the
  runtime release's Docker Compose stack, which maps Grafana to host port
  3001, set `ANOLIS_TELEMETRY_URL=http://localhost:3001`.
- A runtime config that sets a non-empty `telemetry.influxdb.token` no longer
  saves, launches, deploys or bundles (#463). Authored projects drop the token
  on load; edit an imported project's source and re-import it.

### Added

- Every GitHub release asset (installers, wheel and sdist, SBOMs,
  `metrics.json`) carries a build-provenance attestation (#488, closes
  #126). Check one with
  `gh attestation verify <asset> -R anolishq/anolis-workbench`. The PyPI
  publish now waits until every asset is built and attested.
- Commission deploys the selected project to a device (#454, closes #275): a
  remote device over SSH or this machine, with a picker over the project's
  runtime variants (default `manual`). A variant that does not boot inert is
  labelled "fresh install refuses this". The section says it deploys the saved
  project, follows the job's stages, and shows the installed version, the host
  preflight, a pending reboot or the failure.
- Commission's Deploy to device offers "Also install telemetry-export" (#455)
  and "Also install observability (InfluxDB + Grafana)" (#480, closes #229).
  They reach `install.sh` as `--with-telemetry-export` and
  `--with-observability`, from the API's `with_telemetry_export: true` and
  `with_observability: true`. The deploy result shows `install.sh`'s
  observability report and heads it "Observability needs attention" when
  `install.sh` warned, since it still exits 0 then.
- After an observability install, the provision summary and Commission's
  deploy result say how to reach Grafana (#479, closes #241): the ssh tunnel
  command for the target (with its port and key), or the network address when
  `install.sh` reports Grafana on the network, and where the admin password
  lives (`/etc/anolis/observability.env` on the target, root only).
- Deploy says when the target already has a runtime config (#452, closes
  #354). `install.sh` keeps it and applies neither the project's runtime
  config nor the variant; the job emits an `existing-config` stage first, and
  its result carries the kept configs (`preserved`) and
  `runtime_config_kept`.
- Compose warns when a runtime variant runs providers and declares no
  `safety.safe_state` (#459, closes #371): the software stop would then latch
  and drive nothing.
- Operate's safe-state note names the runtime version that reported it and
  where to declare a safe state, for dev-launch and for an installed target
  (#460, closes #346 and #372). From runtime 0.1.45 it counts the actuating
  functions the active rung will not drive.
- When the runtime runs another project, Operate's advisory keeps a "Software
  stop: `<project>`" button for the running project (#461, closes #264).
  `GET /api/config` reports `runtime_url_override`.

### Changed

- **BREAKING:** `anolis-provision install|remote --with-observability` now
  means the runtime `install.sh`'s native stack (#462, closes #227): the flag
  is forwarded to `install.sh --with-observability`, which installs InfluxDB
  and Grafana as system services on the target. It used to run the release's
  Docker Compose stack from `~/.anolis/observability` on the machine running
  the workbench. Stop that stack (`docker compose down` there) before a local
  install, or its InfluxDB keeps holding `:8086`. The provision summary
  repeats `install.sh`'s observability and Grafana lines, and only those
  (#478, closes #469), since `install.sh` reports an observability failure as
  a warning and still exits 0. For a separate monitoring host, run the
  release's `anolis-<version>-observability.tar.gz` compose stack on that
  host.
- `ANOLIS_TELEMETRY_URL` (Operate's Grafana link) now defaults to
  `http://localhost:3000` instead of `http://localhost:3001` (#479): the end
  of the ssh tunnel the deploy summary prints, or Grafana itself after a local
  install. The runtime release's Docker Compose observability stack still maps
  Grafana to host port 3001, so set `ANOLIS_TELEMETRY_URL=http://localhost:3001`
  to keep using that stack.
- **BREAKING:** a non-empty `telemetry.influxdb.token` in a runtime config
  fails validation, naming `INFLUXDB_TOKEN` and the file (#463, closes #257).
  Save, dev-launch, deploy and bundle refuse it, because an authored token
  shadowed the target's own `INFLUXDB_TOKEN`. The runtime form has no token
  field. Migration no longer copies a token; an authored project that still
  has one drops it on load with a warning, and the next save removes it.
  Imported projects keep it, warn on import (#478), and are refused at deploy
  until the source is edited and re-imported.
- Launch needs a passing preflight for the project on screen (#444, closes
  #353), and a successful launch clears the result.
- The preflight result counts skipped checks as skipped, not passed, and
  carries `summary {passed, skipped, failed}` (#441).
- The provider form takes what it shows and seeds only from each provider's
  config schema (#466, closes #349). Add Provider needs an explicit kind.
- The e-stop disclaimer is provider-neutral: "If in doubt, isolate power to
  the machine." (#458, closes #450)
- Vendored contracts synced to anolis 0.1.45 and the current provider
  releases (#484). The runtime config's `safety.on_startup` and
  `health.excluded_signals` validate, and the runtime-http contract gains
  `startup_safe_state`, `safe_state_achieved` and signal `unit` and
  `description`.
- The sim-quickstart template pins runtime 0.1.45 instead of 0.1.39 (#477,
  #474, closes #470). Compose's pin fields show `MAJOR.MINOR.PATCH` as their
  placeholder.
- The executor allowlist no longer lists `anolis-runtime` or any
  `anolis-provider-*` binary, which no `Executor` call ran (#464, closes
  #284). The README's Trust Boundary section says what the allowlist guards.

### Removed

- **BREAKING:** `anolis-provision install|remote --start-observability`, with
  the workbench's Docker observability step and `docker` in the executor
  allowlist (#462, closes #227).
- `POST /api/provision/cancel/<job_id>` (#457, closes #348). It reported a
  job cancelled while `install.sh` ran on; no UI called it.

### Fixed

- A failed onboarding install no longer ends first run (#453, closes #424).
  First run lasts until a deploy has succeeded or the user has a project of
  their own; `GET /api/onboarding` gains `has_fleet_entry`.
- Reloading during an onboarding install reattaches to the same job (#457,
  closes #348).
- A client that leaves the provision status stream or the `/v0/events` proxy
  no longer logs a traceback (#476, closes #468).
- Reloading `/fleet` serves the app instead of a JSON 404 (#406, closes
  #347).
- A template that fails to load is listed as unavailable with its error
  instead of being dropped (#446, closes #356).
- The offline bundle builds for the architecture picked in Commission
  (arm64 or x86_64) instead of always arm64 (#442). `POST
  /api/provision/bundle` rejects any other arch with a 400.
- Rollback asks for confirmation before it swaps the binaries and restarts the
  service (#443).

### CI

- Renovate tracks the release tag of every upstream schema lock (#465, closes
  #369) and each template's runtime pin (#477).
- The release workflow checks every location in `version-locations.txt`
  against the requested version (#447, closes #295), and the smoke test waits
  up to about 9 minutes for PyPI's index (#440).
- A message constant is renamed so CodeQL's clear-text-logging check no longer
  flags it; the printed text is unchanged (#481).

## [0.15.0] - 2026-10-12

### Added

- Onboarding shows the install it starts (#425, closes #228). "Set up this
  device" and "Set up a remote device" used to navigate to a route that did
  not exist, so the app fell back to Home and the install ran unseen. The
  view now follows the provision job's stream in place:
  - **Running:** each stage as it arrives.
  - **Success:** the installed runtime version, the host preflight when it
    needs attention, and a pending reboot.
  - **Failure:** the error, including `install.sh`'s host preflight block with
    each fix.
  - **"Install anyway…":** offered, behind an inline confirm, only when the
    preflight's sole failure is unmet requirements. It resubmits with
    `allow_unmet_host: true`.
  - **Other cases:** a dropped stream and a failure to start each say so.
- Host checks in deploy and commission (#421, part of anolishq/anolis#318):
  - **Commission preflight** runs each provider's `--check-host` after
    `--check-config`. Unmet requirements fail the check, with the provider's
    detail and remedy; unknown requirements become a note.
  - **Deploy** reports `install.sh`'s host preflight block when it is what
    failed, and a pending reboot (`/run/reboot-required` on the target) on
    success and on failure.
  - **Installing past unmet requirements** is an explicit opt-in:
    `--allow-unmet-host` on `anolis-provision install` / `remote`, and
    `allow_unmet_host: true` on `POST /api/provision/install|remote`.
  - **The provision job's** `done` summary and `error` event carry
    `host_preflight` and `reboot_pending`.

### Changed

- Vendored contracts synced to anolis 0.1.43, bread 0.5.0 and ezo 0.4.0
  (#420). bread's `hardware.max_bus_hz` and ezo's `sample_interval_ms` are
  accepted, and the runtime-http contract gains `device_loss_latched`. On
  0.14.0, importing a profile that sets `max_bus_hz` warned that it was
  unexpected and failed save-time validation.
- The anolis schemas were resynced so that the runtime config's `safety` and
  `health` blocks are validated (#370). The vendored runtime-config schema had
  been eleven releases behind. A test now fails when the three anolis locks
  pin different tags.
- Provider config schemas resolve by the version the machine pins (#291,
  #283) instead of whichever envelope happens to be vendored. An inexact match
  still validates and warns, naming both versions.
- The provider lock file is the single declaration of provider kinds (#293,
  #285). Adding a provider is one lock plus one envelope, and
  `verify --all-providers` checks that they correspond.
- Operate's stop button reads **SOFTWARE STOP**, not E-STOP, and states inline
  that it is not the hardware emergency stop (#319). The API path stays
  `/v0/estop`.
- `paramiko` is a core dependency (#437). Onboarding offers "Set up a remote
  device" on every install, but a plain `pip install anolis-workbench`
  (including the Raspberry Pi bootstrap) left out the optional `ssh` extra, so
  remote setup failed with `No module named 'paramiko'` after the user had
  entered a target. The `ssh` extra is kept, empty, so existing
  `anolis-workbench[ssh]` and `--extra ssh` installs still resolve.

### Removed

- The workbench's own cross-provider I2C address conflict check (#421, closes
  #417). Providers publish `anolis.claim` keys and the runtime refuses a
  conflict at startup; claims exist only at runtime, so the authoring-time
  check could not see them. `x-anolis-type: i2c_address` still drives the form
  control and within-provider uniqueness.

### Fixed

- The frozen sidecar's PyInstaller hidden imports are derived from the package
  tree (#299). The hand-kept list named three modules that no longer existed
  and omitted ten that did, so a module could be left out of the desktop build
  and fail only at runtime.

## [0.14.0] - 2026-08-02

### Added

- Import an existing machine-profile project (#226): `POST /api/projects/import`
  (plus a Home-page card and the previously dead Onboarding entry) copies a
  canonical machine-profile directory (`machine-profile.yaml` + `config/` +
  `behaviors/`) into the workspace **byte-for-byte** with a `workbench.json`
  sidecar — a second project format the workbench carries verbatim and never
  re-renders. `safety.estop_topology` and ALL `runtime_profiles` variants
  survive untouched (the renderer safety-drop, variant collapse and
  invented-pins defects cannot occur on this path). Deploys hand the directory
  straight to install.sh — component pins are read verbatim from the profile
  (no release lookups, offline-clean materialize) — and the Commission bundle
  export gains a **runtime-variant selector** (`install.sh --variant`, the
  workbench half of #225). Import-time validation hard-fails on
  schema/missing-reference errors and surfaces everything else (non-inert
  manual variant, unknown kinds, envelope mismatches, project-dir-name
  mismatch) as persisted warnings. Imported projects are read-only in the
  composer (`ProfileView`); save/preflight/dev-launch/.anpkg return 409 —
  edit the profile in its source repository and re-import.
  Import sources are confined to an allowlist of roots (default: the
  operator's home directory plus the workbench data dir; override with
  `ANOLIS_IMPORT_ROOTS`), checked on the fully-resolved path so a symlink
  cannot escape them — the workbench can be operated over LAN, so a
  caller-supplied path must not reach anywhere on the host.

- `GET /api/provider-schemas` (#270, part of the #271 arc): serves the vendored
  provider `--config-schema` envelopes (executable profile v1 §2) verbatim —
  the provider-owned contracts the composer will render config forms from.
  New `core/provider_schemas.py` registry; the set of known provider kinds is
  now exactly the set of vendored envelopes.
- Schema-driven provider composer (#270 part 2b): the per-kind provider forms
  are replaced by a generic `SchemaForm` rendered from the vendored
  `--config-schema` envelopes (`frontend/src/lib/schema-form/`, no new
  runtime dependencies). Conditional fields follow the schema
  (`allOf`/`if`/`then` + `dependentRequired`): forbidden keys are hidden and
  pruned on discriminator change, titled `oneOf` consts become selects,
  `x-anolis-type: i2c_address` fields validate int-or-hex, and device-list
  keys a schema revision does not describe are preserved and shown read-only.
  Generic "Import from devices" fills i2c address arrays from the device
  address column.
- `system.json` schema v2 (#270 part 2b): provider config is stored
  provider-natively — each `topology.providers` entry is `{kind, config}`
  where `config` is exactly the document the provider's `--config-schema`
  describes; `paths.providers[].bus_path` moved into
  `config.hardware.bus_path`. v1 documents migrate on load (new
  `core/migrations.py`, persisted by `projects.get_project`, applied
  defensively in the exporter, deploy, installer and provision loaders).
  Save-time validation now checks each provider config against its envelope
  (Draft 2020-12) plus `x-anolis-unique` annotations (i2c-normalized, so
  `10` and `"0x0A"` collide), with error paths anchored under
  `$.topology.providers.<id>.config`.

### Changed

- **A project IS its deployed artifacts (#255).** `system.json` is gone as the
  source of truth: a project on disk is now a canonical machine-profile
  directory (`machine-profile.yaml` + `config/anolis-runtime.<variant>.yaml` +
  `config/provider-<kind>.<id>.yaml` + `behaviors/`) — the same layout imports
  have used since #226, and exactly what install.sh consumes. Nothing is
  rendered, synthesised or resolved at deploy time; deploying is a byte-copy.
  Existing projects migrate automatically and in place on first sight (and
  eagerly at server start), keeping the untouched original as
  `system.json.pre255.bak`.

  What this fixes, both of which could reach a bench rig:

  - **Deploys no longer invent component pins.** They were resolved from live
    GitHub releases at materialize time, so an unchanged project could ship a
    newer runtime than the one it was commissioned with — under a running rig —
    and deploying offline was impossible. Pins are authored data now, edited in
    Compose. A migrated project therefore refuses to deploy until its pins are
    filled in; that is deliberate.
  - **Composer projects with automation can be deployed at all.** The composer
    wrote `automation.enabled: true` into its only runtime config, deploy filed
    that as the `manual` variant, and install.sh refuses a non-inert `manual`
    variant — so every such deploy was rejected at the target. Automation is now
    a separate `automation` variant, and `manual` is kept inert.

  Save-time validation mirrors install.sh's three hard gates (inert `manual`
  variant, provider commands resolving to pinned components, path tokens
  carrying the profile's `machine_id`), so a project that install.sh would
  refuse is refused in the composer with a message naming the fix.

  API note: `GET`/`PUT /api/projects/{name}` now speak one `ProjectDocument`
  (profile + variants + provider configs + host paths) instead of a
  system-document/imported-document union. Every project reports
  `format: "machine-profile"`; `authored` distinguishes workbench-authored
  projects from imported read-only ones.
- Handoff packages record `exported_variant` and `omitted_variants` in
  `meta/provenance.json`. Package format v1 holds a single runtime config, so a
  multi-variant project exports its inert `manual` variant only — the recipient
  can now see that rather than assume the package is the whole machine.
- `core/renderer.py` renders provider configs as a verbatim YAML passthrough
  of the native config; the per-kind `_render_sim`/`_render_bread`/
  `_render_ezo` transforms are deleted (they live on only as the v1→v2
  migration). I2C addresses keep their authored hex-string form in rendered
  YAML (provider binaries parse both).
- `core/validator.py` keeps only cross-provider concerns; the I2C bus/address
  conflict check is capability-driven (any provider whose config declares
  `hardware.bus_path` plus addressed devices), and per-provider checks
  (required fields, duplicate device ids, `custom` kind) are subsumed by the
  envelope/unknown-kind validation in `projects.py`.
- Bundled templates store provider config in the native shape; the old v1
  templates are kept as migration test fixtures.

### Removed

- The `bioreactor-manual` and `mixed-bus-mock` templates. Since a template is
  now literally a canonical project directory, one that mirrors a real machine
  is a **fork** of it — and this pair had already drifted: the bioreactor
  template was missing `command_watchdog_ms` on all three bread devices, which
  the real `anolis-projects/projects/bioreactor-v1` carries (the firmware
  command watchdog; "0 never arms"). A fork like that cannot be kept honest by a
  test, because the source of truth lives in another repo CI cannot see.

  Real machines come from **Import** (#226), which carries every variant, the
  safety block and the docs verbatim, with no drift possible. `sim-quickstart`
  remains the one shipped template: it is synthetic, has no hardware and no
  counterpart, so there is nothing for it to drift from. `mixed-bus-mock` moved
  to `tests/fixtures/` — it was a test artifact that happened to ship in the
  wheel; nothing user-facing should offer to create a mock-bus machine.

  The default template for `anolis-provision`, the provision routes and fleet
  entries is now `sim-quickstart`.
- `catalog/providers.json`, its loaders, and `GET /api/catalog` (#270): the
  catalog's form-field data (`topology_fields`/`device_types`/`path_fields`)
  had zero consumers, and its live fields are replaced — kind display labels
  come from the schema envelopes, build hints from the
  `anolis-provider-<kind>` org convention, and provider `--check-config` now
  runs unconditionally in preflight (the verb is universal per protocol#62;
  unknown-flag binaries still degrade gracefully to "Not yet available").

### Fixed

- Operate proxied to a hardcoded `127.0.0.1:8080` instead of the port the
  running variant declares. The launcher still reported the runtime as running,
  so the UI showed a live project and then 502'd on every call to it.
- A legacy project that could not be migrated took the whole project list down
  with it (500), making every OTHER project unreachable. Migration failures are
  now reported per project and the project stays listed.
- Save no longer deletes files under `config/` that the project never
  referenced — staged provider configs and notes kept alongside the ones in use
  survive. It still reclaims the config of a provider that was renamed or
  removed, which install.sh would otherwise install for a provider the runtime
  never launches.
- Migration carries a provider config that existed only as a hand-written
  `providers/<id>.yaml` (the retired deploy path fell back to it), relocates a
  behaviour tree stored outside `behaviors/`, drops a provider with no kind from
  the runtime variants as well as the profile, and moves `providers/` aside
  rather than deleting it. A behaviour tree that cannot be found now drops the
  automation variant with a warning instead of leaving the profile referencing a
  missing file — which would have blocked every deploy of the project.
- Canonical files are written with LF endings. On Windows they were CRLF, and
  install.sh does not strip `\r`: the machine profile failed to resolve its
  `manual` variant, and the LAN-exposure rewrite silently did not match, so a
  rig meant to be reachable shipped loopback-only with no warning.
- Save-time validation now matches install.sh's inertness gate exactly (an empty
  `automation:` block, `enabled: 0`, and flags nested below the top level all
  count), rejects an off-host `http.bind` with authentication disabled (install.sh
  refuses it too, but only AFTER replacing the binaries on the target), and
  rejects a behaviour tree the project does not contain.
- Deploy refuses a project whose config path tokens name a different directory
  than it installs into. install.sh reports success in that case and the rig is
  left with configs pointing at a path nothing was written to.
- Two projects can no longer share a machine ID (`Rig_A` and `rig-a` slugify
  identically). install.sh removes `{prefix}/projects/<machine_id>` before
  installing, so deploying either would have destroyed the other's config.
- `anolis-provision bundle` and fleet provisioning worked again: both still
  looked for `templates/<name>/system.json`. Building a bundle no longer
  re-creates the workspace project, which with `force` deleted the user's
  commissioned project directory.
- Dev-launch, preflight, stop, restart and `.anpkg` export are no longer
  refused for every project. The guard that makes imported projects deploy-only
  keyed on the project FORMAT, which after #255 is `machine-profile` for
  everything; it now keys on `authored`.
- Packaged wheels ship the bundled templates again: the include glob was
  `templates/*/system.json`, which matched nothing once templates became
  canonical directories.
- Packaged wheels now include `schemas/providers/*.json` (the vendored
  provider envelopes) — the include glob previously missed the subdirectory.


## [0.13.0] - 2026-07-30

### Added

- Software E-stop button in Operate (#236): a prominent one-click control that
  engages the runtime's latching software safe-state via `POST /v0/estop`,
  independent of runtime mode. Bound to the `estop{}` block on
  `/v0/runtime/status` — shows which safe-state ladder rung a press will run, an
  honest "latch only — outputs NOT driven" warning when no software safe-state
  is declared, a latched banner with a two-step Clear, and clear labeling that
  it is **not** a substitute for the hardware backplane-cut e-stop.

### Changed

- Re-synced the vendored runtime-http OpenAPI contract to anolis v0.1.39 (#262);
  it was pinned to v0.1.30. Device health now carries `FAULT` plus
  `stale_signal_count` / `fault_signal_count` (anolishq/anolis#220) and the
  `registered` / `reported` fields (anolishq/anolis#185), so the workbench no
  longer rejects a current-runtime `/v0/providers/health` response.

### Removed

- **BREAKING:** the collapsed `--profile {manual,telemetry,automation,full}`
  provisioning taxonomy (#235). It reduced to two behaviors
  (`manual`≡`automation`, `telemetry`≡`full`) and only gated auxiliary services —
  use the orthogonal `--with-observability` / `--with-telemetry-export` flags
  (and `--variant` for the runtime variant, anolishq/anolis#225). The vestigial,
  never-consumed `FleetTarget.profile` field is removed too; a `profile:` key in
  `fleet.yaml` is now ignored.

## [0.12.0] - 2026-07-23

### Changed

- **BREAKING:** deployment is delegated entirely to `install.sh`; the workbench's
  second, in-process deploy engine was removed (#170). Rollback likewise
  delegates to `install.sh --rollback` (#171). Provisioning is now a single
  engine (`deploy.py` → `install.sh --project`).
- Telemetry-export provisioning is now delegated to `install.sh`
  (`--with-telemetry-export`) instead of a workbench-side step. Deploys request
  it via the flag/profile and install.sh provisions the service **on the target**
  (venv + config + inert-until-secrets unit) — fixing the previous behavior where
  the interim step ran on the operator's host and never configured the deployed
  service. Removed `core/telemetry_config.py`. Observability provisioning is
  unchanged (still workbench-side until anolishq/anolis#162).

### Added

- Operate can target a remote, auth-enabled device: `ANOLIS_WORKBENCH_RUNTIME_URL`
  points the `/v0/*` proxy at an already-provisioned runtime instead of the
  locally-launched one, and `ANOLIS_WORKBENCH_RUNTIME_TOKEN` attaches the
  `Authorization: Bearer` header auth-by-default installs require. Interim
  surface until the device-registry UX (anolishq/anolis#164); previously a
  laptop-hosted workbench always received 401 from a provisioned device.

### Fixed

- Operate mode selector now offers the runtime-accepted modes
  (`MANUAL`/`AUTO`/`IDLE`/`FAULT`) instead of stale execution-state labels
  (`ACTIVE`/`SAFE`/…) that the runtime rejected with HTTP 400, so operators can
  actually climb the IDLE→MANUAL→AUTO ladder from the UI (#145).
- Operate recognizes an externally-running runtime — e.g. one installed by
  `install.sh` as a systemd service — by probing the active project's loopback
  runtime port, so a machine that is set up and running is operable even though
  the workbench did not launch it (#224, #233).

### CI

- Add CI OK aggregator gate: removed `paths-ignore`, added `dorny/paths-filter`
  to detect code-vs-docs changes, gated all jobs behind the filter, and added a
  final `ok` job as the sole required status check for `main` branch protection.

## [0.11.1] - 2026-05-18

### Fixed

- Desktop release workflow: add macOS builds (`.dmg` for Apple Silicon + Intel).
- Desktop release workflow: add frontend build step to `package-desktop` job
  (Tauri requires `frontendDist` at build time).
- Desktop release workflow: fix artifact attachment — only desktop bundles and
  SBOMs are attached (no intermediate sidecar binaries).
- Normalize release asset filenames to `anolis-workbench-{version}-{arch}.{ext}`
  (no spaces, lowercase, consistent across platforms).
- Updater manifest (`latest.json`) now covers all platforms (macOS, Windows,
  Linux) with correct normalized filenames.

## [0.11.0] - 2026-05-18

### Added

- **First-run onboarding endpoint** (`GET /api/onboarding`): detects whether
  the system has projects or runtime installed; returns `first_run` flag.
- **Onboarding UI** (`Onboarding.svelte`): guided wizard with three paths —
  local install, remote SSH provisioning, and import/skip.
- **Tauri auto-updater**: `tauri-plugin-updater` integrated with GitHub
  Releases endpoint (`latest.json`).
- `scripts/generate-update-manifest.py` for CI release manifest generation.
- Updater manifest step added to `desktop-release.yml` workflow.

### Fixed

- `happy-dom` version specifier aligned to `^20.9.0` (was `^20.10.0` which
  doesn't exist, breaking `npm ci`).

## [0.10.0] - 2026-05-18

### Added

- **ParamikoSSHExecutor** for server/UI mode SSH connections: lazy-imports
  paramiko, loads system known_hosts, rejects unknown hosts (RejectPolicy).
- **`create_ssh_executor()` factory** for choosing SSH backend (CLI uses
  subprocess, server uses paramiko).
- **Provision route handlers**: `start_install`, `start_remote`, `get_status`
  (SSE progress streaming), `cancel_job`.
- Provision endpoints wired into server app.py routing.
- `paramiko` as optional `[ssh]` dependency group.
- `types-paramiko` in dev dependencies.
- Unit tests for ParamikoSSHExecutor and provision routes.

## [0.9.0] - 2026-05-18

### Added

- **Fleet provisioning** (`provision fleet` subcommand): parallel multi-target
  provisioning with configurable concurrency and per-host status tracking.
- **Rollback support** (`provision rollback` subcommand): reverts a target to
  the previous installed version using snapshot metadata.
- `FleetTarget` dataclass and `FleetResult` for structured fleet outcomes.
- `--concurrency` flag for fleet operations.
- Fleet and rollback unit tests.

## [0.8.0] - 2026-05-18

### Added

- **Observability stack deployment** (`--with-observability`): downloads and
  extracts the Docker Compose observability stack (InfluxDB + Grafana) from
  the runtime release. Optional `--start-observability` auto-starts the stack.
- **Telemetry export service** (`--with-telemetry-export`): installs the
  `anolis-telemetry-export` package, renders configuration YAML, and
  optionally installs a systemd unit.
- **Provisioning profiles** (`--profile manual|telemetry|automation|full`):
  compose observability and telemetry features into predefined bundles.
- `--behavior-tree` flag for automation/full profiles.
- `anolis_workbench.core.observability` module.
- `anolis_workbench.core.telemetry_config` module.
- `observability` entry in `compatibility-matrix.yaml` optional_components.

## [0.7.0] - 2026-05-18

### Added

- `--system` flag on install/bundle/remote subcommands: load a custom
  `system.json` instead of a template (mutually exclusive with `--template`).
- `--include-wheels` flag on bundle subcommand: downloads all transitive
  Python wheels for true air-gap installs.
- `get_system_provider_names()` in installer for component filtering from
  custom system.json files.
- `_download_wheels()` and offline `pip install` section in bundle's
  `install.sh`.
- `optional_components` section in `compatibility-matrix.yaml`.

## [0.6.0] - 2026-05-18

### Added

- **Preflight checks** (`anolis_workbench.core.preflight`): verifies target
  readiness (architecture, I2C, disk space, Python version, sudo) before
  install. Runs via the Executor abstraction for local and remote targets.
- **Systemd service management** (`anolis_workbench.core.systemd`): renders
  unit files, installs/enables/starts services, and polls health endpoint.
- `--systemd` and `--wait-ready` flags on install and remote subcommands.
- `--no-preflight` flag to skip preflight checks.

## [0.5.0] - 2026-05-18

### Added

- `anolis-provision bundle` CLI command for creating offline install bundles:
  downloads pinned binaries for a specified architecture, renders project
  configs, and assembles a self-contained directory with `install.sh` for
  air-gapped deployment to Raspberry Pi targets.
- `anolis_workbench.core.bundler` module with the bundle assembly logic.
- `anolis-provision remote` CLI command for SSH-based remote provisioning:
  downloads binaries locally, transfers and installs them on a remote target
  via SSH, and writes project configs to the remote `~/.anolis/systems/`.
- `anolis_workbench.core.executor` module: `Executor` ABC with
  `LocalExecutor` and `SubprocessSSHExecutor` implementations for
  local/remote command dispatch.

### Changed

- Refactored `installer.py` to accept an optional `Executor` for all I/O
  boundary operations (install, verify, project write). Pass 3 behavior
  unchanged — defaults to `LocalExecutor`.

## [0.4.0] - 2026-05-18

### Added

- `anolis-provision install` CLI command for local provisioning: downloads
  pinned runtime + provider binaries from GitHub Releases, verifies SHA256
  integrity, installs to a configurable prefix (default `/usr/local`), and
  creates a ready-to-launch workbench project from a bundled template.
- `anolis_workbench.core.installer` module with the provisioning domain logic.
- `ANOLIS_FRONTEND_DIR` environment variable; when set, the workbench server
  uses the specified directory as the frontend dist root instead of the
  packaged or source-tree default.  Intended for custom deployment layouts
  and test fixtures.

### CI

- `workbench_server` test fixture now creates a minimal HTML stub and directs
  the server at it via `ANOLIS_FRONTEND_DIR`, so the shell-route integration
  tests pass in local development without requiring a prior `npm run build`.

## [0.3.2] - 2026-05-18

### Security

- Sanitize `Content-Disposition` header filename in the export handler to
  prevent HTTP response-splitting; CR, LF, double-quote, and backslash are
  stripped before the value is written into the header.
- Validate project name in the `anolis-package` CLI command via
  `validate_name()`, matching the guard applied by the HTTP export handler
  and closing a path-traversal gap when the name is supplied on the command
  line.
- Replace the user-derived temp-file path in `export_project` with a fixed
  constant (`package.anpkg`), eliminating user-controlled data from all
  filesystem path operations inside the handler; the user-visible filename
  continues to be set only in the sanitized `Content-Disposition` header.
- Canonicalize `out_path` at entry to `build_package` and
  `_write_zip_deterministic` so all downstream path operations work on a
  canonical absolute path regardless of call site.

### CI

- Add explicit `permissions: read-all` to `docs.yml` and `metrics.yml`
  workflow files; previously no permissions block was declared, leaving the
  `GITHUB_TOKEN` with repository-default (potentially write-all) access.

## [0.3.1] - 2026-04-23

### Changed

- `anolis_workbench/schema/` merged into `anolis_workbench/schemas/`; `paths.py`
  and `pyproject.toml` package glob updated accordingly.
- Upstream schema locks synced to anolis `v0.1.5`.
- `desktop/src-tauri/tauri.conf.json` and `desktop/src-tauri/Cargo.toml` version
  strings aligned to `0.3.0` (were stale at `0.2.0`).

### CI

- Version-sync check wired: `version-locations.txt` now tracks `pyproject.toml`,
  `desktop/package.json`, `frontend/package.json`,
  `desktop/src-tauri/tauri.conf.json`, and `desktop/src-tauri/Cargo.toml`; CI
  calls reusable `version-sync` workflow from `anolishq/.github`.
- `frontend/package.json` version aligned to `0.3.0` (was stale scaffold value `0.0.1`).
- `.anpkg` added to `.gitignore`.

## [0.3.0] - 2026-04-21

### Added

- Upstream schema sync script (`scripts/sync-schemas.py`, W-3/W-4): fetches and updates all contract schemas from a pinned anolis release.
- Release-artifact lock verify script (W-5): CI gate that confirms committed contracts match the pinned anolis release asset; replaces the earlier contract-drift schema-diff step.
- Runtime-HTTP OpenAPI contract locked to anolis `v0.1.3` release artifact (W-6).

### Changed

- Corrected schema `$id` URIs throughout from `schemas.anolishq.dev` to `anolishq.github.io`.
- Synced `runtime-config`, `machine-profile`, and `runtime-http` contracts from anolis `v0.1.4`.
- Removed redundant top-level `schemas/` copies; all contracts now live under `contracts/`.
- Corrected contract-drift sparse-checkout paths for the post-`v0.1.2` schema layout.
- Migrated all org references from `FEASTorg` to `anolishq`.
- Frontend formatting cleanup post-`0.2.0` baseline.

### CI

- Add shared org docs-check workflow.
- Add markdownlint config; tighten lint rules.
- Pin org reusable workflow refs from `@main` to `@v1`.
- Add metrics collection to release workflow; `metrics.json` uploaded as release asset on each release.
- Bump `pytest` dependency via Dependabot.

## [0.2.0] - 2026-04-19

### Added

- Browser smoke contract tests and frontend bundle-size reporting (`c8b9345`).
- Desktop Tauri wrapper scaffold and desktop release pipeline foundation (`6adddd7`).
- Component testing lane with Vitest + Testing Library for Home/Compose/Commission, coverage wiring, and Firefox Playwright smoke target (`8b4a94d`).
- Lightweight contributor/release docs and uv-first setup guidance (`e635d2d`).

### Changed

- Finalized cutover from legacy composer assets/tests; normalized docs and runtime/control port validation (`dda1ac4`).
- Completed frontend TypeScript migration and hardening, including contract-backed types and stricter linting (`c1baca5`, `1d1373e`, `e5a83b8`).
- Hardened frontend behavior by replacing `window.confirm`, moving defaults to `/api/config`, and removing raw component `fetch`/localhost assumptions (`6522ee4`, `682fce3`).
- Established formatting and linting standards with `.editorconfig`, Prettier, and ESLint flat config (`7aeaf03`, `9f30a9d`, `d73852d`, `e24c8e1`, `77b241a`, `deb5735`).

### CI

- Added Dependabot for npm + GitHub Actions and enabled rebase strategy (`fca946b`, `8f2ba43`).
- Hardened frontend CI with audit, svelte-check, ESLint, Playwright retry policy, and component coverage (`da2f9f7`, `c1d8aa5`, `1ec0a5e`, `1d0e2dd`, `8b4a94d`).
- Standardized Python CI on `uv sync --locked` with dev extras and pinned release jobs to Ubuntu 24.04 (`e0c5e94`, `c9cc89e`, `e3fa2c2`).
- Applied dependency upgrades via Dependabot across GitHub Actions and frontend dev dependencies (`2e24c04`, `ef22a2b`, `10f842f`, `91c4815`, `0b484b1`, `bc9b22c`, `bb5d580`, `076ff94`, `c247322`, merged via `1b33f66`, `c1f7119`, `301f5ee`, `554e606`, `a6e4b7f`, `b5b7021`, `93de2a1`, `eb62b6e`, `51c0fe9`).

### Docs

- Added explicit versioning policy (`9c9ccdf`).

### Version

- Bumped project and desktop lockstep versions from `0.1.3` to `0.2.0` (`2993f68`).

## [0.1.3] - 2026-04-18

### Changed

- Added `argparse`-based CLI `--version` handling and tightened smoke timeout behavior (`44aa1de`).

### Release

- Tagged as `v0.1.3` (tag points to `44aa1de`).

## [0.1.2] - 2026-04-18

### Changed

- Improved smoke-test observability with verbose output and pip timeout handling (`523760a`).

## [0.1.1] - 2026-04-18

### Fixed

- Ensured built frontend `dist/` is packaged in wheel artifacts (`367983e`).
- Added exponential backoff for PyPI propagation during smoke install (`a34f76c`).
- Allowed release workflow reruns by skipping already-existing PyPI artifacts (`3cb5536`).

## [0.1.0] - 2026-04-18 (inferred)

### Added

- Initial extraction of `anolis-workbench` from monorepo and repository normalization (`77304b6`, `72af0f8`, `424e4a1`, `d4693e8`, `ed4212e`, `40579a2`).
- Workbench API OpenAPI v1 contract, validator, and CI wiring (`01548b2`).
- Unified `anolis_workbench` package structure replacing split composer/workbench layout (`aedc9b8`).
- Python packaging and publish foundation with hatchling, uv, and release/smoke workflows (`9303832`).
- Svelte 5 + Vite frontend scaffold and full SPA implementation (`ac3a2b6`, `96a9e07`).

### Fixed

- Early CI correctness and portability fixes for mypy/ruff, Linux `ctypes.windll`, and workflow/frontend build ordering (`59c5d1a`, `480f76e`, `97c01aa`, `8fc1cea`, `8fcb9e6`, `3c61c84`, `4a599dc`).
