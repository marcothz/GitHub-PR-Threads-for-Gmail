// Background service worker.
// - Relays toolbar clicks and keyboard shortcuts to the Gmail content script.
// - Fetches PR and issue status from the GitHub GraphQL API (the token never reaches Gmail's page).

const GMAIL_ORIGIN = "https://mail.google.com/";
const GITHUB_GRAPHQL = "https://api.github.com/graphql";
const CACHE_TTL_MS = 60 * 1000;

/** @type {Map<string, {at: number, result: object}>} */
const cache = new Map();

const PR_STATUS_QUERY = `
  query ($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        url
        state
        isDraft
        reviewDecision
        headRefOid
        commits(last: 1) {
          nodes { commit { statusCheckRollup { state } } }
        }
        viewerDidAuthor
        viewerLatestReview { state commit { oid } }
        viewerLatestReviewRequest { id }
      }
    }
  }
`;

const ISSUE_STATUS_QUERY = `
  query ($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      issue(number: $number) {
        url
        state
        stateReason
      }
    }
  }
`;

// Clean up asks for many PRs and issues at once: one aliased query per batch.
const STATES_BATCH_SIZE = 50;

const STATE_FIELDS = `
  __typename
  ... on PullRequest { state }
  ... on Issue { state stateReason }
`;

// ---- Toolbar / shortcut -------------------------------------------------

async function sendToGmail(tab, type) {
  if (!tab?.id || !tab.url?.startsWith(GMAIL_ORIGIN)) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type });
  } catch (err) {
    console.warn("[gh-pr-threads] Could not reach Gmail tab. Reload it.", err);
  }
}

const COMMAND_MESSAGES = {
  "find-pr-emails": "FIND_PR_EMAILS",
  "delete-pr-emails": "DELETE_PR_EMAILS",
  "clean-up-closed": "CLEAN_UP_CLOSED",
};

chrome.action.onClicked.addListener((tab) => sendToGmail(tab, "FIND_PR_EMAILS"));

chrome.commands.onCommand.addListener(async (command, tab) => {
  const type = COMMAND_MESSAGES[command];
  if (!type) return;
  const target =
    tab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  sendToGmail(target, type);
});

// ---- GitHub -------------------------------------------------------------

async function getToken() {
  const { githubToken } = await chrome.storage.local.get("githubToken");
  return githubToken || null;
}

function classifyGraphqlErrors(errors) {
  const text = errors.map((e) => `${e.type ?? ""} ${e.message ?? ""}`).join(" ");
  if (/SAML|SSO/i.test(text)) return "SSO_REQUIRED";
  if (/INSUFFICIENT_SCOPES/.test(text)) return "MISSING_SCOPE";
  if (/NOT_FOUND|Could not resolve/i.test(text)) return "NOT_FOUND";
  if (/FORBIDDEN|Resource not accessible/i.test(text)) return "NOT_FOUND";
  return "UNKNOWN";
}

/**
 * @returns {Promise<{ok: true, status: object} | {ok: false, error: string}>}
 */
async function fetchStatus(kind, repo, number) {
  const token = await getToken();
  if (!token) return { ok: false, error: "NO_TOKEN" };
  const isIssue = kind === "Issue";

  const [owner, name] = repo.split("/");
  let response;
  try {
    response = await fetch(GITHUB_GRAPHQL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: isIssue ? ISSUE_STATUS_QUERY : PR_STATUS_QUERY,
        variables: { owner, name, number: Number(number) },
      }),
    });
  } catch {
    return { ok: false, error: "NETWORK" };
  }

  if (response.status === 401) return { ok: false, error: "BAD_TOKEN" };
  if (response.status === 403) {
    const sso = response.headers.get("x-github-sso");
    return { ok: false, error: sso ? "SSO_REQUIRED" : "NOT_FOUND" };
  }
  if (!response.ok) return { ok: false, error: "UNKNOWN" };

  const json = await response.json();
  if (isIssue) return issueResult(json);
  const pr = json.data?.repository?.pullRequest;
  if (!pr) {
    return { ok: false, error: json.errors ? classifyGraphqlErrors(json.errors) : "NOT_FOUND" };
  }

  const rollup = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup;
  const myReview = pr.viewerLatestReview;
  const myRequest = pr.viewerLatestReviewRequest;
  return {
    ok: true,
    status: {
      url: pr.url,
      // OPEN | DRAFT | MERGED | CLOSED
      state: pr.state === "OPEN" && pr.isDraft ? "DRAFT" : pr.state,
      // APPROVED | CHANGES_REQUESTED | REVIEW_REQUIRED | null
      reviewDecision: pr.reviewDecision,
      // SUCCESS | FAILURE | ERROR | PENDING | EXPECTED | null
      checks: rollup?.state ?? null,
      // The token owner's own part in the review. GitHub drops a review
      // request once you submit a review, so a request next to an earlier
      // review means you were asked to review again.
      viewer: {
        isAuthor: Boolean(pr.viewerDidAuthor),
        // APPROVED | CHANGES_REQUESTED | COMMENTED | DISMISSED | PENDING | null
        review: myReview?.state ?? null,
        // Whether your latest review was on the PR's current head commit.
        reviewIsCurrent: myReview ? myReview.commit?.oid === pr.headRefOid : null,
        // Covers requests made to you and to a team you are on. Which team is
        // left out on purpose: reading a team needs the read:org scope, and
        // without it GitHub rejects the whole query.
        requested: Boolean(myRequest),
      },
    },
  };
}

function issueResult(json) {
  const issue = json.data?.repository?.issue;
  if (!issue) {
    return { ok: false, error: json.errors ? classifyGraphqlErrors(json.errors) : "NOT_FOUND" };
  }
  // OPEN | COMPLETED | NOT_PLANNED | DUPLICATE | CLOSED (no reason given)
  const state = issue.state === "CLOSED" ? issue.stateReason ?? "CLOSED" : "OPEN";
  return { ok: true, status: { url: issue.url, state } };
}

async function getStatus(kind, repo, number, { fresh = false } = {}) {
  const key = `${kind}:${repo}#${number}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.result;

  const result = await fetchStatus(kind, repo, number);
  // Cache successes only, so fixing a token takes effect right away.
  if (result.ok) {
    result.status.fetchedAt = Date.now();
    cache.set(key, { at: result.status.fetchedAt, result });
  }
  return result;
}

// ---- Many states at once (Trash closed GitHub threads) -------------------

// Same key as threadKey in content.js: keep the two in sync.
const threadKey = ({ kind, repo, number }) => `${kind}:${repo}#${number}`;

// Same state names as fetchStatus: MERGED | CLOSED | OPEN for PRs (drafts are
// OPEN here), COMPLETED | NOT_PLANNED | DUPLICATE | CLOSED | OPEN for issues.
// null when the number turns out to be the other kind than the subject says.
function stateOf(node, kind) {
  if (!node) return null;
  if (kind === "PR" && node.__typename === "PullRequest") return node.state;
  if (kind === "Issue" && node.__typename === "Issue") {
    return node.state === "CLOSED" ? node.stateReason ?? "CLOSED" : "OPEN";
  }
  return null;
}

function isTerminal(state) {
  return Boolean(state) && state !== "OPEN";
}

/**
 * Fetches one batch with a single GraphQL request. Repositories or numbers
 * the token can't read come back as null and are left out of the result.
 * @returns {Promise<{ok: true, states: Object<string, string>} | {ok: false, error: string}>}
 */
async function fetchStatesBatch(token, items) {
  const repos = [...new Set(items.map((item) => item.repo))];
  const variables = {};
  const params = [];
  const fields = repos.map((repo, r) => {
    const [owner, name] = repo.split("/");
    variables[`o${r}`] = owner;
    variables[`n${r}`] = name;
    params.push(`$o${r}: String!`, `$n${r}: String!`);
    const numbers = [...new Set(items.filter((item) => item.repo === repo).map((item) => Number(item.number)))];
    const nodes = numbers.map((number) => `i${number}: issueOrPullRequest(number: ${number}) { ${STATE_FIELDS} }`);
    return `r${r}: repository(owner: $o${r}, name: $n${r}) { ${nodes.join(" ")} }`;
  });
  const query = `query (${params.join(", ")}) { ${fields.join(" ")} }`;

  let response;
  try {
    response = await fetch(GITHUB_GRAPHQL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
    });
  } catch {
    return { ok: false, error: "NETWORK" };
  }
  if (response.status === 401) return { ok: false, error: "BAD_TOKEN" };
  if (!response.ok) return { ok: false, error: "UNKNOWN" };

  // Partial errors (no access, SSO, not found) are expected: those items are
  // simply missing from the result, so they are never trashed.
  const json = await response.json();
  if (!json.data) return { ok: false, error: "UNKNOWN" };

  const states = {};
  for (const item of items) {
    const r = repos.indexOf(item.repo);
    const node = json.data[`r${r}`]?.[`i${Number(item.number)}`];
    const state = stateOf(node, item.kind);
    if (state) states[threadKey(item)] = state;
  }
  return { ok: true, states };
}

/**
 * @param {{kind: string, repo: string, number: string}[]} items
 * @returns {Promise<{ok: true, states: Object<string, {state: string, terminal: boolean}>} | {ok: false, error: string}>}
 */
async function getStates(items) {
  const token = await getToken();
  if (!token) return { ok: false, error: "NO_TOKEN" };

  const states = {};
  for (let i = 0; i < items.length; i += STATES_BATCH_SIZE) {
    const result = await fetchStatesBatch(token, items.slice(i, i + STATES_BATCH_SIZE));
    if (!result.ok) return result;
    for (const [key, state] of Object.entries(result.states)) {
      states[key] = { state, terminal: isTerminal(state) };
    }
  }
  return { ok: true, states };
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "githubToken" in changes) cache.clear();
});

// ---- Messages from content script / options page -------------------------

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "GET_PR_STATUS") {
    getStatus(message.kind ?? "PR", message.repo, message.number, { fresh: message.fresh })
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, error: "UNKNOWN" }));
    return true; // keep the channel open for the async response
  }
  if (message?.type === "GET_STATES") {
    getStates(message.items ?? [])
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, error: "UNKNOWN" }));
    return true;
  }
  if (message?.type === "OPEN_OPTIONS") {
    chrome.runtime.openOptionsPage();
  }
  return false;
});
