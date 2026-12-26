# Orca Relay

The relay that connects the Orca mobile app to a desktop host. Phones and
desktops never talk to each other directly: each opens an outbound WebSocket
to a relay cell, the relay pairs the two sessions, and it splices frames
between them. A director assigns hosts to cells and coordinates migrations;
cells carry the user connections.

This directory is an independent pnpm workspace inside the Orca monorepo. Run
its commands from `cloud/`, not the repository root. The exception is linting and
formatting: the root `oxlint` and `oxfmt` cover this directory. Oversized files listed in the
root `.oxfmtrc.json` are exempt for now: braces and formatting would push them past their size
cap, so split one, then take it off the list. The source is covered by
the repository's root [MIT license](../LICENSE).

The [2026-10-21 security review](docs/relay-security-2026-10-21.md) records
dependency/container scans, remaining upstream advisories, CI coverage, and
the validation required before rolling out the updated images and host pins.

## Packages

- `packages/relay-contract`: the wire contract shared by the relay, the
  desktop app, and the mobile app (frame shapes, close codes, admission budgets,
  splice state machine).
- `apps/relay`: the relay server. The same image runs as a director or a cell
  depending on `ORCA_RELAY_ROLE`.
- `apps/relay-fence-broker`: a private, IAM-only service that owns the durable
  mutation lease, the Terraform checkout, and the narrow Compute mutation used
  when a registered target is superseded. The workflow that calls it holds read
  and invoke rights only, never those mutation permissions.
- `apps/push` and `packages/push-contract`: the mobile push gateway that holds
  the APNs key and sends to phones through APNs and FCM, and its wire contract.
  Deployment and operations are owned by the private `stablyai/orca-cloud` repository.
- `packages/connector-contract`: the wire contract between Orca and the
  connector service, which receives Slack, Linear and GitHub events for signed-in
  Orcas. The hosted service is run by Orca and is not in this repository; Orca
  talks to it only through this contract.

## Mobile push gateway

`apps/push` is a separate Cloud Run service from the relay. Phones never hold an
Orca credential for it: the desktop host authenticates with the same X25519
key it uses for the relay, answering an encrypted challenge to mint a 24 hour
session, then registers each paired phone's native push token and asks the
gateway to push. The gateway queues each event as its own notification,
enforces per-host quotas and request limits, and retires a
registration as soon as Apple or Google reports the token unregistered.
Provider push is the only ordinary mobile OS-banner path. The notification
socket is retained only for live dismissal and reconnect tray reconciliation;
it never creates or recovers banners. Desktop notification categories remain
authoritative.
Each delivery is persisted as one notification event. Before deploying an
incompatible queue format, stop all older push gateway revisions and clear only
unpublished push delivery fixtures; no queue preservation or migration is required.
FCM notification messages are inherently collapsible while offline and have a
small concurrent collapse-key budget, so every pending alert is not guaranteed.

Storage follows the relay pattern: PostgreSQL in production, SQLite for tests
and local development. Configure it with `ORCA_PUSH_PUBLIC_URL`, `ORCA_PUSH_FCM_PROJECT_ID`,
`ORCA_PUSH_DATABASE_URL`, the three APNs variables (`ORCA_PUSH_APNS_KEY`,
`ORCA_PUSH_APNS_KEY_ID`, `ORCA_PUSH_APPLE_TEAM_ID`, all three or none), and
optionally `ORCA_PUSH_APNS_TOPIC`. The FCM credential comes from
the runtime service account, so no key material is configured for Android. See
[push gateway operations](https://github.com/stablyai/orca-cloud/blob/main/cloud/docs/push-gateway.md) for deployment and recovery.

Logging is aggregate counters only. Tokens, notification titles, notification
bodies, and full host fingerprints never reach a log line.

## Deployment configuration

The relay runtime and wire contracts are public. Production and staging Terraform,
backend configuration, operator tools, runbooks, broker image assembly, and deployment
workflows live in the private `stablyai/orca-cloud` repository. That repository pins
an immutable public source revision and combines it with its deployment configuration.

`Cloud Verify` here builds and tests public runtime code, audits dependencies, scans
relay and push images, and checks for secrets without cloud credentials. Private CI
also validates Terraform, scans the SQL proxy and broker, and runs deployment contracts.

## Local development

```sh
cd cloud
pnpm install
pnpm build
pnpm test
```

`pnpm test` runs the SQLite-backed suites. Tests that need PostgreSQL run only
when `ORCA_RELAY_TEST_POSTGRES_URL` points at a disposable PostgreSQL 16 or 17
database, for example:

```sh
docker run --rm -d --name orca-relay-pg -e POSTGRES_HOST_AUTH_METHOD=trust \
  -e POSTGRES_DB=orca_relay_test -p 55440:5432 postgres:16-alpine
ORCA_RELAY_TEST_POSTGRES_URL=postgres://postgres@127.0.0.1:55440/orca_relay_test \
  pnpm --filter @orca-cloud/relay test
docker rm -f orca-relay-pg
```

Configuration is validated in `apps/relay/src/config.ts`. The default
`combined` relay role requires these environment variables before it can start:

- `ORCA_RELAY_PUBLIC_URL` and `ORCA_RELAY_CELL_URL`: relay origins. Loopback
  origins can use HTTP for local development.
- `ORCA_RELAY_AUTH_ISSUER` and `ORCA_RELAY_JWKS_URL`: the test issuer and its
  JWKS endpoint. Serve a disposable JWKS locally for offline readiness checks.
- `ORCA_RELAY_ADMIN_AUDIENCE` and `ORCA_RELAY_DEPLOY_SERVICE_ACCOUNT`: the
  audience and service account identity expected by admin authentication.
- `ORCA_RELAY_ASSIGNMENT_SIGNING_KEY`: a disposable signing key of at least
  32 characters for local development.

A director role also requires at least one cell in `ORCA_RELAY_CELLS_JSON`.
The database defaults to SQLite when no PostgreSQL URL is supplied.

## Self-hosting a relay

`apps/relay` is Orca's own WebSocket relay service; it is not `frpc` and does
not depend on it. A reverse proxy can expose the relay over HTTPS/WSS while
desktop and mobile peers make outbound connections, avoiding inbound access to
the home network. The combined relay role and Dockerfile are available for a
single-node deployment.

The relay repository contains the relay service, not a complete self-hosted
Orca account/authentication service. The relay validates JWTs using
`ORCA_RELAY_AUTH_ISSUER` and `ORCA_RELAY_JWKS_URL`, while clients obtain relay
tokens from the separate `/v1/desktop/auth/relay-token` endpoint. That endpoint
currently defaults to Orca's configured cloud-auth API; `ORCA_RELAY_URL` only
changes the relay director origin. Therefore, pointing a client at a new relay
is not sufficient by itself: deployment also needs a compatible token issuer
and token endpoint, and the relay must trust that issuer. Desktop builds can
override the relay-token URL with `ORCA_CLOUD_RELAY_TOKEN_URL`, but that setting
does not create the service. This repository does not provide the compatible
auth service or a turnkey end-to-end self-hosted deployment.

For production, use PostgreSQL (`DATABASE_URL`) and terminate TLS at the
reverse proxy. Keep WebSocket upgrade support enabled and do not buffer or
limit the relay path. File RPCs are already paged through `files.readChunk`
and `files.readTerminalArtifactChunk`; they do not need to fit in an Artifact
JSON response, but relayed file bytes still count toward the server's network
traffic.
