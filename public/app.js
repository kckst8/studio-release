import DOMPurify from "/vendor/purify.js";
import { marked } from "/vendor/marked.js";

const form = document.querySelector("#release-notes-form");
const status = document.querySelector("#status");
const output = document.querySelector("#markdownOutput");
const preview = document.querySelector("#markdownPreview");
const previewTab = document.querySelector("#previewTab");
const markdownTab = document.querySelector("#markdownTab");
const submitButton = document.querySelector("#submitButton");
const copyButton = document.querySelector("#copyButton");
const downloadButton = document.querySelector("#downloadButton");
const latestTagsButton = document.querySelector("#latestTagsButton");

const STORAGE_KEY = "release-notes-generator";

const persistedFields = ["repoUrl", "fromTag", "toTag", "releaseType", "azureOrganization", "azureProject"];

function loadSavedValues() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return;
  }

  try {
    const values = JSON.parse(raw);
    for (const fieldName of persistedFields) {
      const field = document.querySelector(`#${fieldName}`);
      if (field && typeof values[fieldName] === "string") {
        field.value = values[fieldName];
      }
    }
  } catch {
    localStorage.removeItem(STORAGE_KEY);
  }
}

function saveValues(formData) {
  const values = {};
  for (const fieldName of persistedFields) {
    values[fieldName] = String(formData.get(fieldName) ?? "");
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
}

function setBusy(isBusy) {
  submitButton.disabled = isBusy;
  submitButton.textContent = isBusy ? "Generating..." : "Generate markdown";
}

function setStatus(message) {
  status.textContent = message;
}

function setOutput(markdown) {
  output.value = markdown;
  // PR and work item titles are untrusted and embedded verbatim, so sanitize before rendering.
  preview.innerHTML = markdown ? DOMPurify.sanitize(marked.parse(markdown)) : "";
  for (const link of preview.querySelectorAll("a[href]")) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
}

function selectTab(showPreview) {
  previewTab.setAttribute("aria-selected", String(showPreview));
  markdownTab.setAttribute("aria-selected", String(!showPreview));
  preview.hidden = !showPreview;
  output.hidden = showPreview;
}

previewTab.addEventListener("click", () => selectTab(true));
markdownTab.addEventListener("click", () => selectTab(false));

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(form);
  saveValues(formData);

  setBusy(true);
  setStatus("Generating release notes...");
  setOutput("");
  copyButton.disabled = true;
  downloadButton.disabled = true;

  const payload = Object.fromEntries(formData.entries());

  try {
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const body = await response.json();
    if (!response.ok) {
      throw new Error(body.error ?? "Request failed.");
    }

    setOutput(body.markdown);
    setStatus(
      `Done. Scanned ${body.summary.pullRequestCount} merged PRs, found ${body.summary.workItemCount} linked work items, and ${body.summary.unlinkedPullRequestCount} PRs without linked work items.`,
    );
    copyButton.disabled = false;
    downloadButton.disabled = false;
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Unexpected error");
  } finally {
    setBusy(false);
  }
});

latestTagsButton.addEventListener("click", async () => {
  const repo = document.querySelector("#repoUrl").value.trim();
  latestTagsButton.disabled = true;
  setStatus("Looking up latest tags...");

  try {
    const response = await fetch(`/api/latest-tags?${new URLSearchParams({ repo })}`);
    const body = await response.json();
    if (!response.ok) {
      throw new Error(body.error ?? "Request failed.");
    }

    document.querySelector("#fromTag").value = body.fromTag;
    document.querySelector("#toTag").value = body.toTag;
    saveValues(new FormData(form));
    setStatus(`Filled in ${body.fromTag} → ${body.toTag}.`);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Unexpected error");
  } finally {
    latestTagsButton.disabled = false;
  }
});

copyButton.addEventListener("click", async () => {
  await navigator.clipboard.writeText(output.value);
  setStatus("Markdown copied to clipboard.");
});

downloadButton.addEventListener("click", () => {
  const blob = new Blob([output.value], { type: "text/markdown;charset=utf-8" });
  const link = document.createElement("a");
  const toTag = document.querySelector("#toTag").value || "release-notes";
  link.href = URL.createObjectURL(blob);
  link.download = `${toTag}-release-notes.md`;
  link.click();
  URL.revokeObjectURL(link.href);
});

async function applyServerDefaults() {
  try {
    const response = await fetch("/api/defaults");
    if (!response.ok) {
      return;
    }

    const defaults = await response.json();
    for (const [fieldName, value] of Object.entries(defaults)) {
      const field = document.querySelector(`#${fieldName}`);
      if (field && !field.value && typeof value === "string" && value) {
        field.value = value;
      }
    }
  } catch {
    // Defaults are a convenience; the form still works without them.
  }
}

loadSavedValues();
applyServerDefaults();
