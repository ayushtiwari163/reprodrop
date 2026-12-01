# Verifying Jira against a real Atlassian site

ReproDrop's Jira integration is covered by automated tests against a simulated Atlassian server
(`apps/api/test/jira.test.ts`) and by the built-in mock. Automated tests never use a real Atlassian
account. This checklist is the manual test that confirms it works against **real Jira Cloud**. Run
it before claiming Jira support works end to end, and again after changes to `packages/jira` or
`apps/api/src/services/jira.ts`.

Use a throwaway Jira Cloud site (Atlassian's free plan is enough) with fictional data. Don't use a
production site.

## Setup

1. Create a free Jira Cloud site and a **Scrum or Kanban** software project, e.g. key `RDT`.
2. Create an OAuth 2.0 (3LO) app as described in [jira.md](jira.md#1-create-an-oauth-app), with the
   callback `http://localhost:3000/api/integrations/jira/callback`.
3. In `.env`, set `JIRA_CLIENT_ID`, `JIRA_CLIENT_SECRET` and `APP_URL=http://localhost:3000`, then run
   `docker compose up --build` (or `pnpm dev`). Integrations should no longer show "Mock mode".

## Checklist

Record the date, ReproDrop commit and result of each step.

| #   | Step                                                                                    | Expected                                                                                                                                                                                                                           |
| --- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Integrations → **Connect Jira**, approve at Atlassian                                   | Back on Integrations with "Jira connected"; account name shown                                                                                                                                                                     |
| 2   | If the account has several sites, choose one                                            | Site name and URL shown; projects load                                                                                                                                                                                             |
| 3   | Choose project `RDT`, issue type **Bug**, priority **High**, save                       | "Jira defaults saved"; only that project's priorities are offered                                                                                                                                                                  |
| 4   | Record a bug with the extension, including at least two screenshots, and submit         | Report appears in ReproDrop                                                                                                                                                                                                        |
| 5   | On the report, **Create Jira issue**                                                    | Issue key links to `https://<site>.atlassian.net/browse/RDT-…`                                                                                                                                                                     |
| 6   | Open the issue in Jira                                                                  | Summary `[RD-n] <title>`; description shows Summary, Steps to reproduce (numbered), Expected/Actual (if filled), Environment, Console errors, Failed network requests and the report link; priority High; all screenshots attached |
| 7   | Turn on **Create a Jira issue automatically**, submit another report from the extension | The extension's success page shows the new issue key                                                                                                                                                                               |
| 8   | Wait more than an hour (the access token expires), then create another issue            | Works without reconnecting (refresh token rotation). The `integration_tokens.updated_at` row changes                                                                                                                               |
| 9   | Revoke the app at <https://id.atlassian.com/manage-profile/apps>, then create an issue  | ReproDrop shows "Needs reconnect"; nothing crashes                                                                                                                                                                                 |
| 10  | **Reconnect Jira**                                                                      | Works again; project defaults are kept                                                                                                                                                                                             |
| 11  | **Disconnect**                                                                          | Credentials removed; existing issue links on reports stay                                                                                                                                                                          |
| 12  | Try a project where the user can't create issues                                        | Clear "don't have permission" message                                                                                                                                                                                              |

## After a successful run

Update the Limitations section of [jira.md](jira.md) to say
"Verified against Jira Cloud on YYYY-MM-DD (commit `abc1234`)", and update the Jira row of the
README's **Project status** table. If any step fails, open an issue with the step number and the
server log lines around the failure (they never contain tokens).
