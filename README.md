# GitHub PR Threads for Gmail

Chrome extension (Manifest V3) for GitHub pull request notifications in Gmail.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/github-pr-threads-for-gma/fclgmbaligcklgjbbepegfjacmhikaan)**

## Features

- **PR status under the subject**: state (Open, Draft, Merged, Closed), review
  decision (Approved, Changes requested, Review required) and CI checks
  (passing, failing, running). The state chip links to the PR on GitHub.
  The ↻ button next to the chips fetches the status again, skipping the
  cache; its tooltip shows when the status was last fetched.
- **Your review at a glance**: while the PR is open, a chip shows your own
  part in the review, with the icons GitHub uses in its reviewer list:
  review requested (from you or a team you're on), re-review requested,
  approved, changes requested, commented, draft review in progress, or
  dismissed. Its tooltip notes when new commits arrived after your review.
  No chip on your own PRs or on PRs nobody asked you to review.
- **Issues too**: issue notifications (`(Issue #N)` in the subject) get the
  same bar, with the issue's state (Open, Closed, Closed as not planned,
  Closed as duplicate) and the Find all / Delete all buttons.
- **Find all for the PR**: runs
  `from:notifications@github.com subject:"[owner/repo]" subject:"PR #N"`.
- **Delete all for the PR**: runs the same search, selects only the rows
  whose subject names this repository and PR, asks for confirmation and
  clicks Gmail's own Delete button. Emails go to Trash (Gmail offers Undo
  and keeps them for 30 days). Only the current page of results is
  affected; run it again if there are more.
- **Trash closed GitHub threads**: a button at the end of the toolbar above
  any mail list (Inbox, a label, a search). It reads the GitHub notifications on the
  current page, asks GitHub for the state of their PRs and issues (one
  request per 50 of them), and moves to Trash the ones that are merged or closed (issues
  closed for any reason count), after you confirm. Open PRs and issues,
  anything your token can't read and every other email stay. Only the current
  page is affected; to go through a label faster, search for
  `label:<name> from:notifications@github.com` and run it there.

## Triggers

| Action | Button under the subject | Shortcut | Toolbar icon |
| --- | --- | --- | --- |
| Find all | Find all for PR #N | `Alt+Shift+P` | yes |
| Delete all | Delete all for PR #N | `Alt+Shift+D` | no |
| Trash closed threads | Trash closed GitHub threads (list toolbar) | `Alt+Shift+C` | no |

Find all and Delete all work on an open PR email and on the extension's
search results page; Trash closed GitHub threads works on any mail list.
Change them at `chrome://extensions/shortcuts`.

## Gmail markup

Deletion drives Gmail's interface, so it relies on Gmail's markup. All
selectors live in the `GMAIL` object at the top of `content.js`; if Gmail
changes, update them there.

## Setup

1. Install the extension from the
   [Chrome Web Store](https://chromewebstore.google.com/detail/github-pr-threads-for-gma/fclgmbaligcklgjbbepegfjacmhikaan).
2. Open the extension's **Details → Extension options** and save a GitHub
   personal access token:
   - Fine-grained: read-only *Pull requests*, *Issues*, *Commit statuses* and *Contents*.
   - Classic: `repo` scope.
   - Authorize it for your organization's SSO if required.
3. Reload Gmail.

To run it from source instead, open `chrome://extensions`, turn on
**Developer mode**, click **Load unpacked** and select this folder (or click
**Reload** if it was already installed), then follow steps 2 and 3.

## How the status is fetched

`content.js` asks `background.js` for the status; the background worker calls
the GitHub GraphQL API with the token and caches successful results for 60
seconds. The ↻ refresh button bypasses that cache. The token is kept in `chrome.storage.local` and never reaches Gmail's
page.

## Files

- `manifest.json` – config, permissions, shortcut.
- `content.js` – runs in Gmail: parses the subject, renders the status bar, runs the search.
- `content.css` – status chips, button and toast styles.
- `background.js` – shortcut/toolbar relay and GitHub API calls.
- `options.html`, `options.js` – token settings page.
- `icons/` – extension icons (16, 32, 48, 128 px).
- `store/` – Chrome Web Store listing texts and release scripts.
- `PRIVACY.md` – privacy policy.

## Releasing

Bump `"version"` in `manifest.json` in the pull request, and merge it.

On every push to `main`, the [Release workflow](.github/workflows/release.yml)
reads the manifest version. If `v<version>` isn't tagged yet, it tags the
commit, builds the zips and creates the GitHub release. It then waits for
approval in the `chrome-web-store` environment (Actions → the run → Review
deployments) before it uploads the new version to the Chrome Web Store for
review. A push that doesn't change the version releases nothing.

To release by hand instead, push a tag that matches the manifest:

```bash
git tag v<version> && git push origin v<version>
```

The store upload needs credentials. Set them up once with
`./store/setup-webstore-api.sh`, which walks you through Google Cloud and
saves them as GitHub secrets and variables. Without them, the workflow still
creates the GitHub release and skips the store.

A new version can't be submitted while the previous one is still in review.
Approve the store step once the review ends, or, if it already failed for
that reason, re-run the job.

## Credits

Review icons are from [Octicons](https://github.com/primer/octicons) by
GitHub, released under the MIT License (notice in `content.js`).

## License

MIT. See [LICENSE](LICENSE).
