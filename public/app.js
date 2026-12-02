const form = document.querySelector("#release-notes-form");
const status = document.querySelector("#status");
const output = document.querySelector("#markdownOutput");
const submitButton = document.querySelector("#submitButton");
const copyButton = document.querySelector("#copyButton");
const downloadButton = document.querySelector("#downloadButton");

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

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(form);
  saveValues(formData);

  setBusy(true);
  setStatus("Generating release notes...");
  output.value = "";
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

    output.value = body.markdown;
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
