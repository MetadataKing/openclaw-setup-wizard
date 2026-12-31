# MetadataKing / OpenClaw Setup Wizard 2.0.0-beta.1

Plan a local-first OpenClaw deployment before making changes. This is an **experimental source beta — Linux Node 24 fixture-tested only** and a deliberate breaking replacement of the old autonomous installer. It reads a bounded JSON/JSON5 configuration and returns a redacted checklist. It does not install, pull, warm models, apply settings, launch a gateway or terminate processes.


The bundled fixture is intentionally synthetic and includes a legacy endpoint suffix; a diagnostic nonzero exit or proposed correction is expected. Do not use it as a deployment config.

## Quick start (synthetic fixture)

Use an existing Node.js 24 installation. No runtime packages, installation steps, or account credentials are needed. From the extracted source:

```sh
node src/index.js --help
node src/index.js --plan --json --config ./examples/fixture.json5
node src/index.js --plan --config ./examples/fixture.json5 --workspace .
node src/index.js --plan --config ./examples/fixture.json5 --doctor-report ./doctor-review.json
```

Use Node directly, not `npx` or a public registry. The manifest is marked private to prevent accidental npm publication. A default run reads the selected local configuration; use a synthetic, reviewed fixture for isolated testing. The file and profile switches are mutually exclusive. The default resolution honors OPENCLAW_CONFIG_PATH, OPENCLAW_STATE_DIR and OPENCLAW_PROFILE. The installed version's actual resolution should be independently verified; no CLI invocation or live environment discovery is performed. Active includes and secret references are never resolved. No existing settings are edited, even in an otherwise valid config.

The example Doctor report must first be produced separately by Doctor Pro; the file is not bundled in this project.

### Optional local model metadata

```sh
node src/index.js --plan --probe-local --config ./examples/fixture.json5
```

Only request this when you intend to contact the native machine's local Ollama service. For a conclusively identified local default-agent model (or an explicitly chosen new-setup model), the adapter requests only IPv4 loopback port 11434's catalogue and running-model metadata. No redirects, request credentials, externally configured endpoints, completion, model detail POST, download or warm-up. In WSL, loopback probes are withheld because the actual Windows-host boundary is uncertain. No requests by default. A loopback daemon can itself proxy elsewhere; metadata is not proof of local-only inference.

A Doctor Pro 3.0.0-beta.1 JSON report can optionally supply GPU and running-model check statuses. The Wizard imports only a fixed list of check codes and statuses, not free-form messages, hardware identifiers, model names or paths. It does not authenticate the report or match it to a current machine/profile; inspect the original separately. RAM snapshots and optional nominated-directory storage snapshots are advisory, not model-fit calculations. Local-model metadata cannot prove inference, tool-calling, performance or GPU utilization.

### Planning states and results

- `new-setup-review`: inspected file missing; illustrative native-host candidate fields only. No token generation; user selects the model. Confirm whether a new setup is actually intended.
- `review`: an existing config parsed; preserve all fields, including primary, fallbacks, credentials, channels and sandbox. One narrowly constrained native API suffix correction may be proposed for manual review. Intentional OpenAI-compatible providers are not changed.
- `blocked`: malformed/unreadable config, unresolved includes/references, per-agent overrides, or detected environment ambiguity. No candidates or local probe.

Exit codes: 0 limited plan completed without failed/unknown findings; 1 failed finding; 2 unsupported arguments/path or operational failure; 3 unknown/blocked. Zero does **not** certify compatibility, readiness, or security. Warnings and skips remain visible. JSON is a versioned informational contract (`schemaVersion:1`); candidates are human-readable descriptions, not a machine-applicable patch. JSON output goes to stdout only. Avoid redirecting it onto an existing file.

## Deliberate scope and known limitations

- Linux Node 24 fixture tests executed. Windows/WSL2 path rules and WSL loopback behavior tested as simulated branches, **not** natively verified. No real OpenClaw or Ollama instance, GPU, inference, network, or configuration used in tests.
- Bounded in-house JSON5 subset accepts common OpenClaw syntax, rejects duplicate keys, nonfinite numbers, unsafe recursion, malformed syntax and oversized files. Not upstream full schema validation. Includes, credentials, environment substitution and runtime effective overrides remain unresolved.
- Path checks reject symlinks, Windows device/UNC/ADS paths and WSL host mounts as recognized by lexical checks. Other mounted filesystems, filesystem races, junctions/reparse behavior and platform storage support require further review; use trusted regular-file copies/directories only. No claim of sandbox security.
- No automated changes or replacement for upstream onboarding. Existing users of old automation must explicitly review the breaking behavior; legacy flags fail closed.
- GPU inventory belongs to Doctor Pro; there is no new direct hardware scanner in the Wizard. No paid integrations.
- MIT-licensed by André Luiz (MetadataKing); see LICENSE and NOTICE.md. Shared bounded parser/path/config/readiness/probe adapters are adapted from Doctor Pro. No external dependencies adopted. Independent project, not officially affiliated with OpenClaw or Anthropic. Windows and WSL2 compatibility remains explicitly unverified.

## Run the isolated tests

```sh
node --test
```

The test suite uses temporary synthetic files, mocked HTTP and simulated platform branches. Native Windows/WSL2 fixture testing and review by a maintainer are required before making platform compatibility claims. Do not run the original 1.2.0 implementation: it performed automatic modifications.

## Current upstream references reviewed 31 December 2026

- https://docs.openclaw.ai/providers/ollama/configuration
- https://docs.openclaw.ai/providers/ollama/setup
- https://docs.openclaw.ai/providers/ollama/advanced
- https://docs.openclaw.ai/install/docker/networking-and-storage

Validate proposed fields against your installed OpenClaw version before any separately approved change.
