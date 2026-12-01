# Jira Cloud integration

ReproDrop files bug reports as Jira Cloud issues: summary, description with steps to reproduce,
expected and actual results, environment, console errors, failed requests and a link back to the
report, with screenshots attached. Jira is optional; ReproDrop works fully without it.

It uses **OAuth 2.0 authorization code grants (3LO)** with your own Atlassian app, so no credentials
are shared with anyone and nothing goes through a third party.

## Try it without Atlassian (mock mode)

If `JIRA_CLIENT_ID` and `JIRA_CLIENT_SECRET` aren't set, `JIRA_MODE=auto` uses a built-in mock. In
Integrations, **Connect Jira** completes immediately with a fake site that has three projects. Issues
you create open on a preview page that shows exactly what would be sent to Jira, rendered from
Atlassian Document Format, plus the raw request body. Mock issues live in memory and disappear when the
server restarts. Automated tests always use the mock.

## Set up a real connection

### 1. Create an OAuth app

1. Open the [Atlassian developer console](https://developer.atlassian.com/console/myapps/) and choose
   **Create → OAuth 2.0 integration**. Name it, e.g. "ReproDrop (Acme)".
2. **Permissions → Jira API → Add**, then **Configure** and add these **classic** scopes:

   | Scope             | Used for                                                            |
   | ----------------- | ------------------------------------------------------------------- |
   | `read:jira-work`  | Listing projects, issue types and priorities (create metadata)      |
   | `write:jira-work` | Creating issues and adding attachments                              |
   | `read:jira-user`  | Showing which Atlassian account is connected (`/rest/api/3/myself`) |

   ReproDrop also requests `offline_access` in the authorization URL to get refresh tokens; it isn't
   configured in the console.

3. **Authorization → OAuth 2.0 (3LO) → Configure**, and set the callback URL to:

   ```
   <APP_URL>/api/integrations/jira/callback
   ```

   e.g. `https://bugs.example.com/api/integrations/jira/callback`. It must match `APP_URL` exactly.
   For local development use `http://localhost:3000/api/integrations/jira/callback`.

4. **Settings**: copy the **Client ID** and **Secret**.
5. If people other than the app's owner will connect Jira, open **Distribution** and enable sharing.
   Atlassian asks a few questions about personal data; ReproDrop stores only the connected account's
   display name and the OAuth tokens.

### 2. Configure ReproDrop

```env
JIRA_CLIENT_ID=your-client-id
JIRA_CLIENT_SECRET=your-client-secret
# JIRA_MODE=auto   switches to live automatically when both are set
```

Restart the server.

### 3. Connect and choose defaults

An organization **admin** opens **Integrations → Connect Jira**, signs in at Atlassian and approves
access. Back in ReproDrop:

1. If the account can reach more than one Jira site, choose the site.
2. Choose the default **project**, **issue type** (Bug is preselected when available) and,
   optionally, **priority**. Only priorities allowed for that project and issue type are offered.
3. Optionally turn on **Create a Jira issue automatically for every new report**.

Anyone in the organization can then click **Create Jira issue** on a report. Each report links to at
most one issue.

## What gets sent

`POST /rest/api/3/issue`:

- `summary`: `[RD-42] <report title>`, single line, at most 255 characters
- `description`: Atlassian Document Format with Summary, Steps to reproduce (ordered list), Expected
  result, Actual result, Environment, Console errors (up to 10, plus the first stack trace), Failed
  network requests (up to 15), and the report URL. Content is capped to stay under Jira's 32,767
  character limit.
- `priority` only when you chose one

Screenshots are then uploaded with `POST /rest/api/3/issue/{key}/attachments` (multipart field `file`,
`X-Atlassian-Token: no-check`). If an upload fails, the issue is kept and the report shows which files
failed.

## Endpoints used

All calls go to `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3/…` with a bearer token. They
were checked against Atlassian's OAuth 2.0 (3LO) documentation and the Jira REST v3 OpenAPI spec.

| Purpose                 | Endpoint                                                                                                | Scope                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Authorize               | `GET https://auth.atlassian.com/authorize` (`audience=api.atlassian.com`, `prompt=consent`)             | —                            |
| Exchange code / refresh | `POST https://auth.atlassian.com/oauth/token` (JSON body)                                               | `offline_access` for refresh |
| Sites                   | `GET https://api.atlassian.com/oauth/token/accessible-resources`                                        | —                            |
| Connected account       | `GET /rest/api/3/myself`                                                                                | `read:jira-user`             |
| Projects                | `GET /rest/api/3/project/search?action=create`                                                          | `read:jira-work`             |
| Issue types             | `GET /rest/api/3/issue/createmeta/{project}/issuetypes`                                                 | `read:jira-work`             |
| Priorities              | `GET /rest/api/3/issue/createmeta/{project}/issuetypes/{type}` (allowed values of the `priority` field) | `read:jira-work`             |
| Create issue            | `POST /rest/api/3/issue`                                                                                | `write:jira-work`            |
| Attach file             | `POST /rest/api/3/issue/{key}/attachments`                                                              | `write:jira-work`            |

`GET /rest/api/3/priority` is deprecated and `/priority/search` needs the admin scope
`manage:jira-configuration`, so priorities come from create metadata instead.

## Security

- The OAuth `state` is random, single-use, expires after 10 minutes and is bound to the user,
  organization and browser session that started the flow.
- Access and refresh tokens are encrypted with AES-256-GCM using `ENCRYPTION_KEY`
  (see [../architecture/security.md](../architecture/security.md#encryption-of-integration-credentials)).
- Atlassian rotates refresh tokens on every use and disables the old one. ReproDrop refreshes inside a
  database row lock so concurrent requests can't spend the same token.
- Jira's own permissions still apply: issues are created as the connected Atlassian user, in projects
  they can create issues in.
- **Disconnect** deletes the stored credentials. Atlassian has no revocation endpoint for 3LO apps, so
  also remove the app at <https://id.atlassian.com/manage-profile/apps> to revoke its access fully.

## Troubleshooting

| Symptom                                              | Cause and fix                                                                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Atlassian shows _redirect_uri is not registered_     | The callback URL in the console doesn't match `APP_URL/api/integrations/jira/callback` exactly (scheme, host, port, path).                                          |
| _This Jira authorization link has expired_           | More than 10 minutes passed, or the page was reloaded. Click Connect again.                                                                                         |
| _Started in a different session_                     | The flow began in another browser or after signing in again. Start again in the same tab.                                                                           |
| _Your account has no Jira sites this app can access_ | The Atlassian account isn't a member of any Jira Cloud site, or access wasn't granted to one.                                                                       |
| _Needs reconnect_ on the Integrations page           | The refresh token expired (Atlassian expires rotating refresh tokens after 90 days of inactivity), the user's password changed, or access was revoked. Reconnect.   |
| _Jira says you don't have permission_                | The connected user can't create issues in that project. Pick another project or connect a different account.                                                        |
| A required field error on create                     | The project's create screen requires a field ReproDrop doesn't set (for example a custom field). Make it optional for the chosen issue type or choose another type. |
| Screenshots missing on the issue                     | Attachments are disabled on the Jira site, or the file exceeds Jira's attachment limit. The report lists the failed files.                                          |

## Limitations

- Jira Cloud only (not Data Center or Server).
- Required custom fields aren't supported yet.
- One linked issue per report.
- The live OAuth flow is covered by automated tests against a simulated Atlassian server, but has not
  yet been verified against a real Jira Cloud site. Run the
  [real-site checklist](jira-live-test.md) with your own Atlassian app before relying on it.
