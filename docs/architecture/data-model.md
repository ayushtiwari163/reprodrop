# Data model

The schema is defined in `packages/database/src/schema.ts` with Drizzle and compiled to SQL migrations
in `infra/migrations`. All primary keys are UUIDs (`gen_random_uuid()`), all timestamps are
`timestamptz`, and every tenant-owned table carries `organization_id`.

```
users ─┬─< organization_members >─┬─ organizations
       │                           ├─< projects ─< reports ─┬─< report_events
       ├─< sessions                │                         ├─< report_attachments
       ├─< api_tokens >────────────┤                         ├─< share_links
       └─< oauth_states >──────────┤                         └── jira_issues (0..1)
                                   ├─< integrations ─── integration_tokens (1)
                                   └─< audit_logs
```

| Table                  | Purpose                                                           | Notes                                                                                                                                                                                                                           |
| ---------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                | People who sign in                                                | Unique lowercase `email`; scrypt `password_hash`; soft delete                                                                                                                                                                   |
| `organizations`        | Tenants; personal workspaces are organizations with `is_personal` | Holds privacy settings (`retention_days`, `allow_share_links`, `max_share_link_hours`, `excluded_url_patterns`) and `report_counter`; soft delete                                                                               |
| `organization_members` | User ↔ organization with a role (`owner`, `admin`, `member`)      | Unique (organization, user)                                                                                                                                                                                                     |
| `sessions`             | Dashboard sessions                                                | Primary key is the SHA-256 of the cookie token; stores the active organization and CSRF token                                                                                                                                   |
| `api_tokens`           | Extension credentials                                             | `token_hash` unique; `expires_at`, `revoked_at`, `last_used_at`                                                                                                                                                                 |
| `projects`             | Groups reports inside an organization                             | Unique (organization, slug); soft delete                                                                                                                                                                                        |
| `reports`              | One bug report                                                    | `number` is unique per organization (`RD-<number>`), allocated atomically from `organizations.report_counter`; environment columns plus an `environment` JSONB; `status`; error counts; edited `playwright_script`; soft delete |
| `report_events`        | The timeline                                                      | `seq`, `type`, `offset_ms`, `occurred_at` and the full sanitized event as JSONB (validated by the shared Zod schema)                                                                                                            |
| `report_attachments`   | Screenshots                                                       | Random `storage_key`, sniffed `mime_type`, size, dimensions, SHA-256, `client_ref` linking it to a timeline event                                                                                                               |
| `integrations`         | One per organization and provider                                 | `status` (`connected`, `needs_reauth`, `error`), Jira site and defaults in `config` JSONB                                                                                                                                       |
| `integration_tokens`   | OAuth credentials                                                 | AES-256-GCM encrypted access and refresh tokens; one row per integration                                                                                                                                                        |
| `oauth_states`         | In-flight OAuth flows                                             | Hashed state, bound to user, organization and session; single use; 10-minute expiry                                                                                                                                             |
| `jira_issues`          | Report ↔ Jira issue link                                          | Unique per report; key, URL, attachment upload results                                                                                                                                                                          |
| `share_links`          | Public read-only links                                            | Hashed token, expiry, revocation, access count                                                                                                                                                                                  |
| `audit_logs`           | Sensitive actions                                                 | Actor, action, target, metadata (never captured content), IP                                                                                                                                                                    |

## Indexes

Lists and dashboards are served by `(organization_id, created_at)` and `(organization_id, status)` on
reports, `(report_id, seq)` on events, `(organization_id, created_at)` on audit logs, plus unique
indexes on every token hash. Search uses `ILIKE` on title, description and URL within one
organization, which is adequate for tens of thousands of reports; add a trigram or full-text index if
you outgrow it.

## Deletion

- Soft-deleted rows (`deleted_at`) disappear from every query immediately.
- The retention sweep hard-deletes reports soft-deleted more than 7 days ago and reports older than
  their organization's retention period. Foreign keys cascade to events, attachments, share links and
  Jira links; files are removed from storage first.
- Deleting an organization cascades to everything it owns.

## Changing the schema

```bash
# edit packages/database/src/schema.ts
pnpm db:generate      # writes a new SQL file to infra/migrations
pnpm db:migrate       # applies it locally
```

The server applies pending migrations on start when `MIGRATE_ON_START=true` (the Docker image does).
