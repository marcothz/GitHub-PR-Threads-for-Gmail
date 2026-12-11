// Runs inside Gmail. Reads the open email's subject, extracts the GitHub
// repository and PR or issue number, shows its status, and lets you search
// for or trash every email about the same PR or issue.

(() => {
  "use strict";

  const BAR_CLASS = "ghpr-bar";
  const TOAST_ID = "ghpr-toast";
  const DIALOG_ID = "ghpr-dialog";

  // Matches GitHub notification subjects such as:
  //   "Re: [GetAmbush/utility-belt] feat(...): Some title (UTI-131) (PR #473)"
  //   "Re: [GetAmbush/meriton-ridealong] WEB-06 · Create a visit (Issue #84)"
  const SUBJECT_RE = /\[([\w.-]+\/[\w.-]+)\].*\((PR|Issue) #(\d+)\)/;

  // Matches the search this extension runs, so shortcuts also work on the
  // search results page (where no email is open).
  const SEARCH_HASH_RE =
    /^#search\/from:notifications@github\.com subject:"\[([\w.-]+\/[\w.-]+)\]" subject:"(PR|Issue) #(\d+)"/;

  // Gmail's own markup. These are not public APIs: if Gmail changes them,
  // this is the place to update.
  const GMAIL = {
    subject: "h2.hP",
    main: 'div[role="main"]',
    listRow: "tr.zA",
    rowCheckbox: '[role="checkbox"]',
    toolbar: '[gh="tm"]',
    // The toolbar's row of actions (select, refresh, more… pager). On search
    // results the toolbar also holds the filter chips above this row.
    toolbarActions: ".aqK",
    deleteButton: '[act="10"]',
    rowSubject: ".bog",
    rowSender: "[email]",
  };

  const GITHUB_SENDER = "notifications@github.com";

  const STATE_LABELS = {
    OPEN: { text: "Open", tone: "open" },
    DRAFT: { text: "Draft", tone: "draft" },
    MERGED: { text: "Merged", tone: "merged" },
    CLOSED: { text: "Closed", tone: "closed" },
    // Issues, coloured as GitHub does: done is purple, not planned is grey.
    COMPLETED: { text: "Closed", tone: "merged" },
    NOT_PLANNED: { text: "Closed as not planned", tone: "draft" },
    DUPLICATE: { text: "Closed as duplicate", tone: "draft" },
  };

  const REVIEW_LABELS = {
    APPROVED: { text: "Approved", tone: "good" },
    CHANGES_REQUESTED: { text: "Changes requested", tone: "bad" },
    REVIEW_REQUIRED: { text: "Review required", tone: "wait" },
  };

  const CHECK_LABELS = {
    SUCCESS: { text: "Checks passing", tone: "good" },
    FAILURE: { text: "Checks failing", tone: "bad" },
    ERROR: { text: "Checks failing", tone: "bad" },
    PENDING: { text: "Checks running", tone: "wait" },
    EXPECTED: { text: "Checks running", tone: "wait" },
  };

  // Your own part in the review, with the icons GitHub shows next to each
  // reviewer. Icon paths come from Octicons 19.8.0 (16px):
  //   Copyright (c) 2023 GitHub Inc. Released under the MIT License:
  //   https://github.com/primer/octicons/blob/main/LICENSE
  //   Permission is hereby granted, free of charge, to any person obtaining a
  //   copy of this software and associated documentation files (the
  //   "Software"), to deal in the Software without restriction, including
  //   without limitation the rights to use, copy, modify, merge, publish,
  //   distribute, sublicense, and/or sell copies of the Software, and to
  //   permit persons to whom the Software is furnished to do so, subject to
  //   the following conditions: The above copyright notice and this
  //   permission notice shall be included in all copies or substantial
  //   portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT
  //   WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
  //   THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
  //   NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
  //   LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
  //   OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
  //   WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
  const OCTICONS = {
    dotFill:
      "M8 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z",
    check:
      "M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z",
    fileDiff:
      "M1 1.75C1 .784 1.784 0 2.75 0h7.586c.464 0 .909.184 1.237.513l2.914 2.914c.329.328.513.773.513 1.237v9.586A1.75 1.75 0 0 1 13.25 16H2.75A1.75 1.75 0 0 1 1 14.25Zm1.75-.25a.25.25 0 0 0-.25.25v12.5c0 .138.112.25.25.25h10.5a.25.25 0 0 0 .25-.25V4.664a.25.25 0 0 0-.073-.177l-2.914-2.914a.25.25 0 0 0-.177-.073ZM8 3.25a.75.75 0 0 1 .75.75v1.5h1.5a.75.75 0 0 1 0 1.5h-1.5v1.5a.75.75 0 0 1-1.5 0V7h-1.5a.75.75 0 0 1 0-1.5h1.5V4A.75.75 0 0 1 8 3.25Zm-3 8a.75.75 0 0 1 .75-.75h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1-.75-.75Z",
    comment:
      "M1 2.75C1 1.784 1.784 1 2.75 1h10.5c.966 0 1.75.784 1.75 1.75v7.5A1.75 1.75 0 0 1 13.25 12H9.06l-2.573 2.573A1.458 1.458 0 0 1 4 13.543V12H2.75A1.75 1.75 0 0 1 1 10.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h4.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z",
    sync:
      "M1.705 8.005a.75.75 0 0 1 .834.656 5.5 5.5 0 0 0 9.592 2.97l-1.204-1.204a.25.25 0 0 1 .177-.427h3.646a.25.25 0 0 1 .25.25v3.646a.25.25 0 0 1-.427.177l-1.38-1.38A7.002 7.002 0 0 1 1.05 8.84a.75.75 0 0 1 .656-.834ZM8 2.5a5.487 5.487 0 0 0-4.131 1.869l1.204 1.204A.25.25 0 0 1 4.896 6H1.25A.25.25 0 0 1 1 5.75V2.104a.25.25 0 0 1 .427-.177l1.38 1.38A7.002 7.002 0 0 1 14.95 7.16a.75.75 0 0 1-1.49.178A5.5 5.5 0 0 0 8 2.5Z",
    x:
      "M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.749.749 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L8 9.06l-3.22 3.22a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z",
  };

  const MY_REVIEW_LABELS = {
    PENDING: { text: "Review in progress", icon: "dotFill", tone: "muted", title: "You have a review draft that isn't submitted yet" },
    REREQUESTED: { text: "Re-review requested", icon: "sync", tone: "wait", title: "You were asked to review this PR again" },
    REQUESTED: { text: "Your review requested", icon: "dotFill", tone: "wait", title: "You were asked to review this PR" },
    APPROVED: { text: "You approved", icon: "check", tone: "good", title: "You approved this PR" },
    CHANGES_REQUESTED: { text: "You requested changes", icon: "fileDiff", tone: "bad", title: "You requested changes on this PR" },
    COMMENTED: { text: "You commented", icon: "comment", tone: "muted", title: "You reviewed this PR with comments" },
    DISMISSED: { text: "Your review was dismissed", icon: "x", tone: "muted", title: "Your review on this PR was dismissed" },
  };

  const ERROR_MESSAGES = {
    NO_TOKEN: { text: "Connect GitHub to see the PR status", action: "options" },
    BAD_TOKEN: { text: "GitHub token is invalid. Update it", action: "options" },
    SSO_REQUIRED: { text: "Authorize your token for this organization's SSO", action: "options" },
    NOT_FOUND: { text: "No access to this {kind} with your token", action: "options" },
    MISSING_SCOPE: { text: "Your token is missing a permission. Update it", action: "options" },
    NETWORK: { text: "Could not reach GitHub. Retry", action: "retry" },
    UNKNOWN: { text: "Could not load the {kind} status. Retry", action: "retry" },
  };

  // ---- Helpers ------------------------------------------------------------

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const isVisible = (el) => Boolean(el && el.offsetParent !== null);
  const firstVisible = (selector, root = document) =>
    [...root.querySelectorAll(selector)].find(isVisible) ?? null;

  // Gmail reacts to mousedown/mouseup, not only to click.
  function simulateClick(el) {
    for (const type of ["mousedown", "mouseup", "click"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
  }

  function plural(count, word) {
    return `${count} ${word}${count === 1 ? "" : "s"}`;
  }

  // ---- Parsing & search ---------------------------------------------------

  // kind is "PR" or "Issue", as GitHub writes it in the subject.
  /** @returns {{repo: string, kind: string, number: string, label: string} | null} */
  function toThread(match) {
    if (!match) return null;
    const [, repo, kind, number] = match;
    return { repo, kind, number, label: `${kind} #${number}` };
  }

  function parseSubject(subject) {
    return toThread(subject?.match(SUBJECT_RE));
  }

  function parseSearchHash() {
    const decoded = decodeURIComponent(window.location.hash.replace(/\+/g, " "));
    return toThread(decoded.match(SEARCH_HASH_RE));
  }

  // The PR or issue of the open email, or of this extension's search results page.
  function getCurrentPr() {
    const subjectEl = firstVisible(GMAIL.subject);
    if (subjectEl) return parseSubject(subjectEl.textContent);
    return parseSearchHash();
  }

  function buildQuery({ repo, label }) {
    return [
      "from:notifications@github.com",
      `subject:"[${repo}]"`,
      `subject:"${label}"`,
    ].join(" ");
  }

  function runSearch(query) {
    const encoded = encodeURIComponent(query).replace(/%20/g, "+");
    window.location.hash = `#search/${encoded}`;
  }

  function showToast(message) {
    document.getElementById(TOAST_ID)?.remove();
    const toast = document.createElement("div");
    toast.id = TOAST_ID;
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
  }

  function findPrEmails() {
    const pr = getCurrentPr();
    if (!pr) {
      showToast("Open a GitHub PR or issue notification first.");
      return;
    }
    runSearch(buildQuery(pr));
  }

  // ---- Delete all ---------------------------------------------------------

  function visibleRows() {
    const main = firstVisible(GMAIL.main);
    return main ? [...main.querySelectorAll(GMAIL.listRow)].filter(isVisible) : [];
  }

  // Waits until the results list stops changing, so we never act on the
  // view that was on screen before the search.
  async function waitForResults({ minWaitMs = 1000, timeoutMs = 10000 } = {}) {
    const start = Date.now();
    let lastSignature = null;
    let stableTicks = 0;

    while (Date.now() - start < timeoutMs) {
      await sleep(250);
      const rows = visibleRows();
      const signature = `${rows.length}|${rows[0]?.innerText.slice(0, 80) ?? ""}`;
      stableTicks = signature === lastSignature ? stableTicks + 1 : 0;
      lastSignature = signature;
      if (Date.now() - start >= minWaitMs && stableTicks >= 3) return rows;
    }
    return visibleRows();
  }

  // Double check on top of the search: only rows whose subject names this
  // repository and PR or issue are ever selected.
  function rowMatchesPr(row, pr) {
    const text = row.innerText;
    return text.includes(`[${pr.repo}]`) && text.includes(`(${pr.label})`);
  }

  function setChecked(row, checked) {
    const box = row.querySelector(GMAIL.rowCheckbox);
    if (!box) return false;
    const isChecked = box.getAttribute("aria-checked") === "true";
    if (isChecked !== checked) simulateClick(box);
    return true;
  }

  // A Gmail-like confirmation dialog. Resolves true when confirmed.
  function confirmDialog({ title: titleText, paragraphs, confirmText }) {
    return new Promise((resolve) => {
      document.getElementById(DIALOG_ID)?.remove();

      const backdrop = document.createElement("div");
      backdrop.id = DIALOG_ID;

      const dialog = document.createElement("div");
      dialog.className = "ghpr-dialog";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.setAttribute("aria-labelledby", "ghpr-dialog-title");

      const title = document.createElement("h2");
      title.id = "ghpr-dialog-title";
      title.textContent = titleText;

      const children = [title];
      for (const text of paragraphs) {
        const p = document.createElement("p");
        p.textContent = text;
        children.push(p);
      }

      const actions = document.createElement("div");
      actions.className = "ghpr-dialog-actions";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "ghpr-dialog-cancel";
      cancel.textContent = "Cancel";
      const confirm = document.createElement("button");
      confirm.type = "button";
      confirm.className = "ghpr-dialog-confirm";
      confirm.textContent = confirmText;
      actions.append(cancel, confirm);
      children.push(actions);

      dialog.append(...children);
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);

      const close = (result) => {
        backdrop.remove();
        resolve(result);
      };
      cancel.addEventListener("click", () => close(false));
      confirm.addEventListener("click", () => close(true));
      backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop) close(false);
      });
      // Keep Gmail's keyboard shortcuts from firing while the dialog is open.
      backdrop.addEventListener("keydown", (event) => {
        event.stopPropagation();
        if (event.key === "Escape") close(false);
      });
      confirm.focus();
    });
  }

  function confirmDelete({ pr, count, skipped }) {
    const paragraphs = [
      `All emails about ${pr.repo} ${pr.label} on this page. ` +
        "You can undo right after, and Gmail keeps them in Trash for 30 days.",
    ];
    if (skipped > 0) {
      paragraphs.push(`${plural(skipped, "other result")} on this page will be left alone.`);
    }
    return confirmDialog({
      title: `Move ${plural(count, "conversation")} to Trash?`,
      paragraphs,
      confirmText: "Move to Trash",
    });
  }

  // Selects exactly the given rows and clicks Gmail's own Delete button, which
  // moves them to Trash and shows Gmail's "moved to Trash" message with Undo.
  async function trashRows(selected, others) {
    others.forEach((row) => setChecked(row, false));
    for (const row of selected) {
      if (!setChecked(row, true)) {
        showToast("Could not select the emails. Gmail's layout may have changed.");
        return;
      }
      await sleep(30);
    }
    await sleep(250);

    const toolbar = firstVisible(GMAIL.toolbar);
    const deleteButton = toolbar && firstVisible(GMAIL.deleteButton, toolbar);
    if (!deleteButton) {
      showToast("Could not find Gmail's Delete button. Delete the selected emails yourself.");
      return;
    }
    simulateClick(deleteButton);
  }

  let busy = false;

  async function deletePrEmails(pr = getCurrentPr()) {
    if (busy) return;
    if (!pr) {
      showToast("Open a GitHub PR or issue notification first.");
      return;
    }
    busy = true;
    try {
      showToast(`Finding emails for ${pr.label}…`);
      runSearch(buildQuery(pr));
      const rows = await waitForResults();
      document.getElementById(TOAST_ID)?.remove();

      const matching = rows.filter((row) => rowMatchesPr(row, pr));
      const others = rows.filter((row) => !rowMatchesPr(row, pr));
      if (matching.length === 0) {
        showToast(`No emails found for ${pr.label}.`);
        return;
      }

      const confirmed = await confirmDelete({
        pr,
        count: matching.length,
        skipped: others.length,
      });
      if (!confirmed) return;

      await trashRows(matching, others);
    } finally {
      busy = false;
    }
  }

  // ---- Trash closed GitHub threads ----------------------------------------

  const CLEAN_UP_CLASS = "ghpr-cleanup";

  // How each terminal state is counted in the confirmation dialog.
  const TERMINAL_NOUNS = {
    "PR:MERGED": "merged PR",
    "PR:CLOSED": "closed PR",
    "Issue:COMPLETED": "closed issue",
    "Issue:CLOSED": "closed issue",
    "Issue:NOT_PLANNED": "issue closed as not planned",
    "Issue:DUPLICATE": "issue closed as duplicate",
  };

  const CLEAN_UP_ERRORS = {
    NO_TOKEN: "Connect GitHub in the extension options first.",
    BAD_TOKEN: "Your GitHub token is invalid. Update it in the extension options.",
    NETWORK: "Could not reach GitHub. Try again.",
    UNKNOWN: "Could not check the status on GitHub. Try again.",
  };

  // Same key as threadKey in background.js: keep the two in sync.
  const threadKey = ({ kind, repo, number }) => `${kind}:${repo}#${number}`;
  const countThreads = (count) => (count === 1 ? "1 PR or issue" : `${count} PRs and issues`);

  // The GitHub PR or issue a list row is about, or null. Only rows sent by
  // GitHub's notifications address count, and only their subject is read.
  function parseRow(row) {
    const fromGithub = [...row.querySelectorAll(GMAIL.rowSender)].some(
      (el) => el.getAttribute("email") === GITHUB_SENDER
    );
    if (!fromGithub) return null;
    return parseSubject(row.querySelector(GMAIL.rowSubject)?.textContent);
  }

  // A mailbox list is on screen (Inbox, a label, a search…) and no email is open.
  function isListView() {
    return !firstVisible(GMAIL.subject) && visibleRows().length > 0;
  }

  function cleanUpSummary(threads, states) {
    const counts = new Map();
    for (const thread of threads) {
      const noun = TERMINAL_NOUNS[`${thread.kind}:${states[threadKey(thread)].state}`] ?? "closed item";
      counts.set(noun, (counts.get(noun) ?? 0) + 1);
    }
    return [...counts].map(([noun, count]) => plural(count, noun)).join(", ");
  }

  async function cleanUpClosed() {
    if (busy) return;
    if (!isListView()) {
      showToast("Open your Inbox, a label or a search to trash closed GitHub threads.");
      return;
    }
    busy = true;
    try {
      const view = window.location.hash;
      const rows = visibleRows();
      const parsed = rows.map((row) => ({ row, thread: parseRow(row) }));
      const github = parsed.filter((entry) => entry.thread);
      if (github.length === 0) {
        showToast("No GitHub PR or issue notifications on this page.");
        return;
      }

      const threads = [...new Map(github.map(({ thread }) => [threadKey(thread), thread])).values()];
      showToast(`Checking ${countThreads(threads.length)} on GitHub…`);

      let result;
      try {
        result = await chrome.runtime.sendMessage({
          type: "GET_STATES",
          items: threads.map(({ kind, repo, number }) => ({ kind, repo, number })),
        });
      } catch {
        result = { ok: false, error: "UNKNOWN" };
      }
      document.getElementById(TOAST_ID)?.remove();

      if (!result?.ok) {
        showToast(CLEAN_UP_ERRORS[result?.error] ?? CLEAN_UP_ERRORS.UNKNOWN);
        return;
      }

      const { states } = result;
      const isClosed = (thread) => states[threadKey(thread)]?.terminal === true;
      const closedThreads = threads.filter(isClosed);
      const unknown = threads.filter((thread) => !states[threadKey(thread)]).length;
      if (closedThreads.length === 0) {
        showToast(
          unknown > 0
            ? `No closed GitHub threads on this page. ${countThreads(unknown)} couldn't be checked.`
            : "No closed GitHub threads on this page: every PR and issue is still open."
        );
        return;
      }

      const selectedEntries = github.filter(({ thread }) => isClosed(thread));
      const selected = selectedEntries.map(({ row }) => row);
      const others = rows.filter((row) => !selected.includes(row));

      const paragraphs = [
        `Notifications on this page about ${cleanUpSummary(closedThreads, states)}. ` +
          "You can undo right after, and Gmail keeps them in Trash for 30 days.",
      ];
      if (others.length > 0) {
        const unreadable = unknown > 0 ? `, including ${countThreads(unknown)} your token can't read` : "";
        paragraphs.push(`${plural(others.length, "other conversation")} on this page will be left alone${unreadable}.`);
      }

      const confirmed = await confirmDialog({
        title: `Move ${plural(selected.length, "conversation")} to Trash?`,
        paragraphs,
        confirmText: "Move to Trash",
      });
      if (!confirmed) return;

      // Gmail may have refreshed or changed the list while we waited.
      // A row node still on screen must also still show the same thread, in
      // case Gmail reused it for another conversation.
      const unchanged = selectedEntries.every(({ row, thread }) => {
        const current = row.isConnected && isVisible(row) ? parseRow(row) : null;
        return current !== null && threadKey(current) === threadKey(thread);
      });
      if (window.location.hash !== view || !unchanged) {
        showToast("The list changed in the meantime. Run Trash closed GitHub threads again.");
        return;
      }
      await trashRows(selected, others);
    } finally {
      busy = false;
    }
  }

  // Adds a "Trash closed GitHub threads" button at the end of the toolbar's
  // action row, after the pager.
  function injectCleanUpButton() {
    const toolbar = firstVisible(GMAIL.toolbar);
    const actions = toolbar && firstVisible(GMAIL.toolbarActions, toolbar);
    const existing = document.querySelector(`.${CLEAN_UP_CLASS}`);
    if (!actions || !isListView()) {
      if (existing && !isVisible(existing)) existing.remove();
      return;
    }
    if (existing && actions.contains(existing)) return;
    existing?.remove();

    const button = barButton(
      "Trash closed GitHub threads",
      `ghpr-btn ghpr-btn--danger ${CLEAN_UP_CLASS}`,
      "Move notifications about merged or closed PRs and issues on this page to Trash (Alt+Shift+C)",
      cleanUpClosed
    );
    actions.appendChild(button);
  }

  // ---- Status rendering ---------------------------------------------------

  function chip({ text, tone }, href, kind = "PR") {
    const el = document.createElement(href ? "a" : "span");
    el.className = `ghpr-chip ghpr-chip--${tone}`;
    el.textContent = text;
    if (href) {
      el.href = href;
      el.target = "_blank";
      el.rel = "noopener noreferrer";
      el.title = `Open this ${kind === "Issue" ? "issue" : "PR"} on GitHub`;
    }
    return el;
  }

  // Picks which of MY_REVIEW_LABELS describes you, or null for no chip:
  // on your own PR, or when nobody asked you and you never reviewed it.
  function myReviewKey(viewer) {
    if (!viewer || viewer.isAuthor) return null;
    const reviewed = ["APPROVED", "CHANGES_REQUESTED", "COMMENTED"].includes(viewer.review);
    if (viewer.review === "PENDING") return "PENDING";
    if (viewer.requested) return reviewed ? "REREQUESTED" : "REQUESTED";
    return MY_REVIEW_LABELS[viewer.review] ? viewer.review : null;
  }

  function octicon(name) {
    // Built node by node: Gmail enforces Trusted Types, so no innerHTML.
    const svgNs = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNs, "svg");
    svg.setAttribute("class", "ghpr-icon");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svgNs, "path");
    path.setAttribute("d", OCTICONS[name]);
    svg.append(path);
    return svg;
  }

  function myReviewChip(viewer) {
    const key = myReviewKey(viewer);
    if (!key) return null;
    const { text, icon, tone, title } = MY_REVIEW_LABELS[key];

    const notes = [title];
    if (viewer.reviewIsCurrent === false && key !== "DISMISSED") {
      notes.push("New commits since your review");
    }

    const el = document.createElement("span");
    el.className = `ghpr-chip ghpr-chip--mine ghpr-chip--mine-${tone}`;
    el.title = notes.join(". ");
    el.append(octicon(icon), document.createTextNode(text));
    return el;
  }

  function renderLoading(statusEl, pr) {
    const note = document.createElement("span");
    note.className = "ghpr-note";
    note.textContent = `Loading ${pr.kind === "Issue" ? "issue" : "PR"} status…`;
    statusEl.replaceChildren(note);
  }

  function renderError(statusEl, errorCode, pr) {
    const message = ERROR_MESSAGES[errorCode] ?? ERROR_MESSAGES.UNKNOWN;
    const text = message.text.replace("{kind}", pr.kind === "Issue" ? "issue" : "PR");
    const { action } = message;
    const link = document.createElement("button");
    link.type = "button";
    link.className = "ghpr-link";
    link.textContent = text;
    link.addEventListener("click", (event) => {
      event.stopPropagation();
      if (action === "options") chrome.runtime.sendMessage({ type: "OPEN_OPTIONS" });
      else loadStatus(statusEl, pr, { fresh: true });
    });
    statusEl.replaceChildren(link);
  }

  function renderStatus(statusEl, status, pr) {
    const chips = [chip(STATE_LABELS[status.state] ?? STATE_LABELS.OPEN, status.url, pr.kind)];
    if (pr.kind === "Issue") {
      statusEl.replaceChildren(...chips);
      return;
    }

    // Review and checks only matter while the PR is still open.
    if (status.state === "OPEN" || status.state === "DRAFT") {
      const review = REVIEW_LABELS[status.reviewDecision];
      if (review) chips.push(chip(review));
      const checks = CHECK_LABELS[status.checks];
      if (checks) chips.push(chip(checks));
      const mine = myReviewChip(status.viewer);
      if (mine) chips.push(mine);
    }
    statusEl.replaceChildren(...chips);
  }

  function formatTime(timestamp) {
    return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  // While refreshing, keep the current chips on screen (dimmed) instead of
  // replacing them with "Loading…", so the bar doesn't jump.
  function setRefreshing(statusEl, refreshing) {
    const button = statusEl.parentElement?.querySelector(".ghpr-refresh");
    statusEl.classList.toggle("ghpr-status--stale", refreshing);
    statusEl.setAttribute("aria-busy", String(refreshing));
    if (button) {
      button.disabled = refreshing;
      button.classList.toggle("ghpr-refresh--spinning", refreshing);
    }
  }

  function updateRefreshTitle(statusEl, result, pr) {
    const button = statusEl.parentElement?.querySelector(".ghpr-refresh");
    if (!button) return;
    const fetchedAt = result?.ok ? result.status.fetchedAt : null;
    const what = pr.kind === "Issue" ? "issue" : "PR";
    button.title = fetchedAt
      ? `Refresh ${what} status (updated at ${formatTime(fetchedAt)})`
      : `Refresh ${what} status`;
  }

  async function loadStatus(statusEl, pr, { fresh = false } = {}) {
    const key = `${pr.repo}#${pr.number}`;
    const hasChips = statusEl.querySelector(".ghpr-chip") !== null;
    if (fresh && hasChips) setRefreshing(statusEl, true);
    else renderLoading(statusEl, pr);

    let result;
    try {
      result = await chrome.runtime.sendMessage({
        type: "GET_PR_STATUS",
        kind: pr.kind,
        repo: pr.repo,
        number: pr.number,
        fresh,
      });
    } catch {
      result = { ok: false, error: "UNKNOWN" };
    }

    // The user may have moved to another email while we were waiting.
    if (!statusEl.isConnected || statusEl.dataset.prKey !== key) return;

    setRefreshing(statusEl, false);
    updateRefreshTitle(statusEl, result, pr);
    if (result?.ok) renderStatus(statusEl, result.status, pr);
    else renderError(statusEl, result?.error, pr);
  }

  // ---- Injection ----------------------------------------------------------

  function barButton(text, className, title, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = text;
    button.title = title;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      onClick();
    });
    return button;
  }

  // Adds a bar under the subject: PR or issue status chips + actions.
  function injectBar() {
    const subjectEl = firstVisible(GMAIL.subject);
    if (!subjectEl) return;

    const pr = parseSubject(subjectEl.textContent);
    const container = subjectEl.parentElement;
    const existing = container.querySelector(`.${BAR_CLASS}`);

    if (!pr) {
      existing?.remove();
      return;
    }
    const key = `${pr.repo}#${pr.number}`;
    if (existing?.dataset.prKey === key) return;
    existing?.remove();

    const bar = document.createElement("div");
    bar.className = BAR_CLASS;
    bar.dataset.prKey = key;

    const statusEl = document.createElement("span");
    statusEl.className = "ghpr-status";
    statusEl.dataset.prKey = key;

    const findButton = barButton(
      `Find all for ${pr.label}`,
      "ghpr-btn",
      `Search Gmail for every notification about ${pr.repo} ${pr.label} (Alt+Shift+P)`,
      () => runSearch(buildQuery(pr))
    );
    const deleteButton = barButton(
      `Delete all for ${pr.label}`,
      "ghpr-btn ghpr-btn--danger",
      `Move every notification about ${pr.repo} ${pr.label} to Trash (Alt+Shift+D)`,
      () => deletePrEmails(pr)
    );

    const refreshLabel = `Refresh ${pr.kind === "Issue" ? "issue" : "PR"} status`;
    const refreshButton = barButton(
      "\u21bb",
      "ghpr-refresh",
      refreshLabel,
      () => loadStatus(statusEl, pr, { fresh: true })
    );
    refreshButton.setAttribute("aria-label", refreshLabel);

    bar.append(statusEl, refreshButton, findButton, deleteButton);
    subjectEl.insertAdjacentElement("afterend", bar);
    loadStatus(statusEl, pr);
  }

  // Gmail is a single-page app: watch the DOM and re-check after changes.
  let pending = null;
  const observer = new MutationObserver(() => {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      injectBar();
      injectCleanUpButton();
    }, 250);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  injectBar();
  injectCleanUpButton();

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "FIND_PR_EMAILS") findPrEmails();
    if (message?.type === "DELETE_PR_EMAILS") deletePrEmails();
    if (message?.type === "CLEAN_UP_CLOSED") cleanUpClosed();
  });
})();
