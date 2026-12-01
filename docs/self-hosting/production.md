# Production deployment

This guide assumes you've tried ReproDrop with Docker Compose and want to run it for a team.

## Architecture

```
browser / extension ──HTTPS──▶ reverse proxy (TLS) ──HTTP──▶ reprodrop container(s) ──▶ Postgres
                                                                       └──────────────▶ S3-compatible storage
```

The container is stateless when attachments are in object storage, so you can run more than one
replica behind a load balancer. With local disk storage, run a single replica with a persistent volume.

## Checklist

1. **HTTPS.** Terminate TLS at a reverse proxy (Caddy, nginx, Traefik, a cloud load balancer). Set
   `APP_URL=https://bugs.example.com` and `TRUST_PROXY=true`. Session cookies become `Secure`
   automatically and HSTS is sent.
2. **Secrets.** Generate them once and keep them in your secret manager:
   ```bash
   openssl rand -base64 48   # APP_SECRET
   openssl rand -base64 32   # ENCRYPTION_KEY
   ```
   Set `AUTO_GENERATE_SECRETS=false` so a missing secret stops the server instead of generating a new one.
3. **Database.** Use a managed Postgres (13+) or your own with backups and point-in-time recovery. Set
   `DATABASE_URL`, including `?sslmode=require` if your provider needs it.
4. **Attachments.** Use object storage for durability and multiple replicas:

   ```env
   STORAGE_DRIVER=s3
   S3_BUCKET=reprodrop-attachments
   S3_REGION=eu-central-1
   S3_ACCESS_KEY_ID=…
   S3_SECRET_ACCESS_KEY=…
   # S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com   (R2, Garage, SeaweedFS, MinIO…)
   ```

   Keep the bucket private. Give the key only `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on the
   bucket and `s3:ListBucket` for the health check.

   On a host without a persistent disk, for example a free tier that wipes the filesystem on
   restart, `STORAGE_DRIVER=postgres` keeps attachments in the database instead. It suits small
   instances: every screenshot counts against the database size, so keep `MAX_UPLOAD_BYTES` and
   retention modest. See [render.md](render.md).

5. **Sign-ups.** After your team has joined, set `ALLOW_SIGNUP=false`. Admins add members from
   Settings → Members.
6. **Extension origin.** Publish the extension privately and set
   `EXTENSION_ALLOWED_ORIGINS=chrome-extension://<your-extension-id>`.
7. **Jira.** Create a production OAuth app with your real callback URL; see
   [../integrations/jira.md](../integrations/jira.md).
8. **Retention.** Pick a retention period per organization in Settings → Privacy (default 90 days)
   and leave `RETENTION_SWEEP_INTERVAL_MINUTES` enabled.
9. **Monitoring.** Probe `GET /api/health`. Logs are JSON on stdout; ship them to your log system.
   Request logs never contain cookies, tokens or share links.
10. **Backups.** Back up the database and the bucket (or `/data` volume). Test a restore.

## Example: single host with Caddy

```yaml
# docker-compose.prod.yml
services:
  web:
    image: reprodrop/reprodrop:local # or your registry's tag
    restart: unless-stopped
    env_file: .env.production
    environment:
      NODE_ENV: production
      TRUST_PROXY: "true"
    volumes:
      - app-data:/data
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    command: caddy reverse-proxy --from bugs.example.com --to web:3000
    volumes:
      - caddy-data:/data
volumes:
  app-data:
  caddy-data:
```

## Scaling notes

- Rate limits are kept in memory per process. With several replicas, also rate limit at the proxy.
- The retention sweep runs in every replica; it's idempotent, but you can set
  `RETENTION_SWEEP_INTERVAL_MINUTES=0` on all but one.
- Run migrations from one place: either keep `MIGRATE_ON_START=true` on a single replica or run
  `node dist/server.js` once with it on before scaling up.

## Upgrading

1. Read the release notes.
2. Back up the database.
3. Deploy the new image. Pending migrations apply on start.

## Rotating secrets

- `APP_SECRET`: replace it and restart. Outstanding file links stop working (they last minutes);
  sessions and share links are unaffected.
- `ENCRYPTION_KEY`: move the current key to `ENCRYPTION_KEY_PREVIOUS`, set a new `ENCRYPTION_KEY`, and
  restart. Jira tokens are re-encrypted with the new key as they refresh. After a day or two of normal
  use (or after reconnecting Jira), remove the old key.
