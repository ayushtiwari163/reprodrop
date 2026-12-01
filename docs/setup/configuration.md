# Configuration reference

ReproDrop reads environment variables (and a `.env` file in the working directory or repository root).
They're validated at startup by `packages/config`; an invalid configuration stops the server with a
list of every problem. Empty values count as unset.

## Core

| Variable           | Default            | Description                                                                                                                                                                         |
| ------------------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_URL`          | (required)         | Public URL of the dashboard, e.g. `https://bugs.example.com`. Used for report links, share links, cookie security and the Jira callback (`APP_URL/api/integrations/jira/callback`). |
| `DATABASE_URL`     | (required)         | Postgres connection string.                                                                                                                                                         |
| `PORT`             | `3000`             | HTTP port.                                                                                                                                                                          |
| `HOST`             | `0.0.0.0`          | Interface to bind.                                                                                                                                                                  |
| `NODE_ENV`         | `development`      | `production` enables the strict `Origin` check and production logging.                                                                                                              |
| `LOG_LEVEL`        | `info`             | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`.                                                                                                                     |
| `TRUST_PROXY`      | `false`            | Set `true` behind a reverse proxy so client IPs (rate limits, audit log) come from `X-Forwarded-For`.                                                                               |
| `MIGRATE_ON_START` | `false`            | Apply pending migrations on start. The Docker image sets `true`.                                                                                                                    |
| `SEED_DEMO_DATA`   | `false`            | Create the demo user and sample reports on start (once). Don't use on public servers.                                                                                               |
| `ALLOW_SIGNUP`     | `true`             | Allow anyone who can reach the server to create an account. Turn off after your team has signed up.                                                                                 |
| `RATE_LIMIT_MAX`   | `300`              | Requests per minute per IP across the API. Sign-in, sign-up, submissions and uploads have tighter limits.                                                                           |
| `WEB_DIST_DIR`     | `../web/dist`      | Where the dashboard build lives. Set by the Docker image.                                                                                                                           |
| `MIGRATIONS_DIR`   | `infra/migrations` | Where SQL migrations live. Set by the Docker image.                                                                                                                                 |

## Secrets

| Variable                  | Default   | Description                                                                                                                                                          |
| ------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_SECRET`              | generated | At least 32 characters. Signs attachment URLs. Generate with `openssl rand -base64 48`. Changing it invalidates outstanding file links (they're short-lived anyway). |
| `ENCRYPTION_KEY`          | generated | 32 bytes, base64. Encrypts Jira OAuth tokens. Generate with `openssl rand -base64 32`. Keep it safe: losing it means reconnecting Jira.                              |
| `ENCRYPTION_KEY_PREVIOUS` | —         | Comma-separated old keys that may still decrypt during rotation. See [security.md](../architecture/security.md#encryption-of-integration-credentials).               |
| `AUTO_GENERATE_SECRETS`   | `true`    | When a secret is missing, generate it and store it in `DATA_DIR/secrets.json` (mode 600). Set `false` to require explicit secrets.                                   |
| `DATA_DIR`                | `./data`  | Holds `secrets.json` and, with local storage, uploads. Relative paths resolve against the `.env` file's directory.                                                   |

## Attachments

| Variable                                   | Default            | Description                                                                                      |
| ------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------ |
| `STORAGE_DRIVER`                           | `local`            | `local` (disk) or `s3` (any S3-compatible store).                                                |
| `STORAGE_LOCAL_DIR`                        | `DATA_DIR/uploads` | Directory for `local`.                                                                           |
| `S3_BUCKET`                                | —                  | Required for `s3`. The bucket stays private; ReproDrop streams files after checking signed URLs. |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | —                  | Required for `s3`.                                                                               |
| `S3_REGION`                                | `us-east-1`        | Region (any value works for most self-hosted stores).                                            |
| `S3_ENDPOINT`                              | —                  | Custom endpoint for R2, Garage, SeaweedFS, MinIO… Leave empty for AWS.                           |
| `S3_FORCE_PATH_STYLE`                      | `true`             | Path-style URLs; most self-hosted stores need this.                                              |
| `MAX_UPLOAD_BYTES`                         | `8388608`          | Largest screenshot accepted (bytes).                                                             |
| `SIGNED_URL_TTL_SECONDS`                   | `900`              | Lifetime of file links shown in the dashboard.                                                   |

## Extension

| Variable                    | Default                | Description                                                                                                                                                                            |
| --------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EXTENSION_ALLOWED_ORIGINS` | `chrome-extension://*` | Comma-separated origins allowed to call `/api/v1` from a browser. In production, pin your extension's ID: `chrome-extension://<id>`. Requests still need a valid API token either way. |

## Jira

| Variable             | Default | Description                                                                           |
| -------------------- | ------- | ------------------------------------------------------------------------------------- |
| `JIRA_MODE`          | `auto`  | `auto` (live when credentials are set, otherwise mock), `live`, `mock` or `disabled`. |
| `JIRA_CLIENT_ID`     | —       | OAuth 2.0 (3LO) client id from the Atlassian developer console.                       |
| `JIRA_CLIENT_SECRET` | —       | Its secret.                                                                           |

See [../integrations/jira.md](../integrations/jira.md).

## Retention

| Variable                           | Default | Description                                                                                                                              |
| ---------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `RETENTION_SWEEP_INTERVAL_MINUTES` | `60`    | How often expired reports are purged. `0` disables the sweep. The retention period itself is set per organization in Settings → Privacy. |

## Docker Compose only

| Variable                                            | Default     | Description                                                              |
| --------------------------------------------------- | ----------- | ------------------------------------------------------------------------ |
| `WEB_PORT`                                          | `3000`      | Host port for the app.                                                   |
| `POSTGRES_PORT`                                     | `54329`     | Host port for Postgres, bound to 127.0.0.1.                              |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | `reprodrop` | Database credentials. Change the password for anything beyond local use. |
