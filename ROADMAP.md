# Roadmap

This is a direction, not a promise. ReproDrop has one maintainer, so dates aren't given. Ideas and
votes are welcome in [Discussions → Ideas](https://github.com/ayushtiwari163/reprodrop/discussions/categories/ideas);
work that's ready to pick up becomes an issue.

## Now

- **Extension releases.** Attach the extension zip to every GitHub Release (from v0.1.1).
- **Published Docker image** on GitHub Container Registry, for amd64 and arm64.
- **Chrome Web Store listing**, so the extension updates itself.
- **Jira verified against a real Atlassian site**, following
  [docs/integrations/jira-live-test.md](docs/integrations/jira-live-test.md).

## Next

- **Usage stats that stay on your server**: first report, Jira connected, weekly active teams,
  visible to your admins only and never sent anywhere.
- **Linear** and **GitHub Issues** integrations.
- **Slack** and **Microsoft Teams** notifications for new reports.
- Required Jira custom fields.

## Later

- Session replay (opt-in, with the same consent and redaction rules as today).
- Opt-in, AI-assisted reproduction summaries. Never on by default; nothing sent to a third party
  without an explicit setting.
- Duplicate detection.
- Team analytics.
- Firefox support.

## Not planned

- Recording without the reporter's explicit consent, or without a visible indicator.
- Capturing form values, cookies, request bodies or authorization headers.
- Sending captured data to the maintainer or any third party by default.
