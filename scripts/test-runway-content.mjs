import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, "..");
const contentScriptPath = path.join(workspaceRoot, "extension", "content.js");
const contentStylePath = path.join(workspaceRoot, "extension", "content.css");
const REAL_REFERENCE_FIXTURE_CANDIDATES = [
  {
    label: "runway-browser-view.png",
    url: new URL("../output/runway-browser-view.png", import.meta.url),
    type: "image/png",
  },
  {
    label: "runway-panel-live.png",
    url: new URL("../output/runway-panel-live.png", import.meta.url),
    type: "image/png",
  },
  {
    label: "appIcon.png",
    url: new URL("../../../node_modules/playwright-core/lib/server/chromium/appIcon.png", import.meta.url),
    type: "image/png",
  },
];

const DEFAULT_CDP_URL = "http://127.0.0.1:9222";
const DEFAULT_TARGET_URL = "https://app.runwayml.com/video-tools/teams/sentuless/ai-tools/generate?mode=tools&tool=video&newSession=true";
const DEFAULT_LOCAL_CHROME = path.join(process.env.ProgramFiles || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe");
const DEBUG_TEST = process.env.RCQ_DEBUG_TEST === "1";

function parseArgs(argv) {
  const options = {
    cdpUrl: DEFAULT_CDP_URL,
    targetUrl: DEFAULT_TARGET_URL,
    browserPath: DEFAULT_LOCAL_CHROME,
    useLocalBrowser: false,
    realMode: false,
    realPrompt: "Codex manual queue test prompt",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--cdp-url") {
      options.cdpUrl = argv[index + 1];
      index += 1;
      continue;
    }
    if (value === "--target-url") {
      options.targetUrl = argv[index + 1];
      index += 1;
      continue;
    }
    if (value === "--browser-path") {
      options.browserPath = argv[index + 1];
      index += 1;
      continue;
    }
    if (value === "--local") {
      options.useLocalBrowser = true;
      continue;
    }
    if (value === "--real-submit") {
      options.realMode = true;
      continue;
    }
    if (value === "--real") {
      options.realMode = true;
      continue;
    }
    if (value === "--real-prompt") {
      options.realPrompt = argv[index + 1];
      index += 1;
    }
  }

  return options;
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function debugLog(...args) {
  if (!DEBUG_TEST) {
    return;
  }
  console.error("[RCQ-DEBUG]", ...args);
}

function createRecorder(target) {
  target.tests = [];
  return (name, ok, details = {}) => {
    target.tests.push({ name, ok: !!ok, ...details });
  };
}

function buildRealPrompt(basePrompt) {
  const normalized = normalizeText(basePrompt) || "Codex real acceptance x2";
  return `${normalized} :: ${new Date().toISOString()}`;
}

async function resolveRealReferenceFixture() {
  const failures = [];

  for (const candidate of REAL_REFERENCE_FIXTURE_CANDIDATES) {
    const filePath = fileURLToPath(candidate.url);
    try {
      const bytes = await fs.readFile(filePath);
      return {
        label: candidate.label,
        name: path.basename(filePath),
        type: candidate.type || "application/octet-stream",
        size: bytes.byteLength,
        filePath,
        relativePath: path.relative(workspaceRoot, filePath).replace(/\\/g, "/"),
        base64: bytes.toString("base64"),
      };
    } catch (error) {
      if (error && error.code === "ENOENT") {
        failures.push(candidate.label);
        continue;
      }
      throw error;
    }
  }

  throw new Error(`No real PNG fixture found. Tried: ${failures.join(", ")}`);
}

function pushStatusHistory(history, tasks) {
  const task = Array.isArray(tasks) ? tasks[0] : null;
  if (!task) {
    return;
  }

  const nextEntry = {
    time: Date.now(),
    status: task.status,
    repeatDone: task.repeatDone,
    repeatCount: task.repeatCount,
    note: task.note,
  };
  const previous = history[history.length - 1];
  if (
    previous
    && previous.status === nextEntry.status
    && previous.repeatDone === nextEntry.repeatDone
    && previous.repeatCount === nextEntry.repeatCount
    && previous.note === nextEntry.note
  ) {
    return;
  }
  history.push(nextEntry);
}

function summarizeAttempt(trace = [], attemptNo) {
  const items = trace.filter((entry) => Number(entry?.attemptNo) === Number(attemptNo));
  return {
    attemptNo,
    promptCleared: items.filter((entry) => entry.event === "prompt-cleared").length,
    referencesClearStarted: items.filter((entry) => entry.event === "references-clear-start").length,
    referenceCloseClicks: items.filter((entry) => entry.event === "reference-close-click").length,
    referencesCleared: items.filter((entry) => entry.event === "references-cleared").length,
    referencesUploaded: items.filter((entry) => entry.event === "references-uploaded").length,
    referencesReady: items.filter((entry) => entry.event === "references-ready").length,
    promptWritten: items.filter((entry) => entry.event === "prompt-written").length,
    generateClicks: items.filter((entry) => entry.event === "generate-clicked").length,
    taskRunning: items.filter((entry) => entry.event === "task-running").length,
    busySeen: items.filter((entry) => entry.event === "busy-seen").length,
    resultIncrease: items.filter((entry) => entry.event === "result-increase").length,
    repeatProgress: items.filter((entry) => entry.event === "task-repeat-progress").length,
    completed: items.filter((entry) => entry.event === "task-completed").length,
  };
}

async function connectBrowser(options) {
  const browser = await chromium.launch({
    headless: true,
    executablePath: options.browserPath,
    args: ["--disable-gpu", "--no-first-run", "--no-default-browser-check"],
  });

  return {
    browser,
    ownedBrowser: true,
    mode: "local",
  };
}

function normalizeTargetUrlForCompare(value) {
  try {
    const url = new URL(String(value || ""));
    return `${url.origin}${url.pathname}`;
  } catch (error) {
    return String(value || "");
  }
}

async function fetchCdpTargets(cdpUrl) {
  let response;
  try {
    response = await fetch(`${cdpUrl}/json/list`);
  } catch (error) {
    throw new Error(`Cannot reach CDP target list at ${cdpUrl}/json/list`);
  }
  if (!response.ok) {
    throw new Error(`Failed to fetch CDP target list: ${response.status} ${response.statusText}`);
  }
  return response.json();
}

function scoreRealRunwayTarget(target, targetUrl) {
  const url = String(target?.url || "");
  if (!url || String(target?.type || "") !== "page") {
    return -1;
  }
  if (!url.includes("app.runwayml.com") || url.includes("/login")) {
    return -1;
  }
  const wantsVideoTool = String(targetUrl || "").includes("tool=video");
  const looksLikeRunwayGeneratePage = url.includes("app.runwayml.com/video-tools/")
    && url.includes("/ai-tools/generate")
    && url.includes("mode=tools");
  if (wantsVideoTool && !url.includes("tool=video") && !looksLikeRunwayGeneratePage) {
    return -1;
  }

  let score = 0;
  if (url === targetUrl) {
    score += 1000;
  }
  if (normalizeTargetUrlForCompare(url) === normalizeTargetUrlForCompare(targetUrl)) {
    score += 700;
  }
  if (url.includes("app.runwayml.com/video-tools/")) {
    score += 400;
  }
  if (url.includes("tool=video")) {
    score += 220;
  } else if (wantsVideoTool && looksLikeRunwayGeneratePage) {
    score += 120;
  }
  if (url.includes("/ai-tools/generate")) {
    score += 180;
  }
  if (!url.includes("/login")) {
    score += 80;
  }
  return score;
}

function summarizeTarget(target) {
  if (!target) {
    return null;
  }
  return {
    id: target.id || null,
    type: target.type || null,
    title: target.title || "",
    url: target.url || "",
    webSocketDebuggerUrl: target.webSocketDebuggerUrl || "",
  };
}

function selectRealRunwayTarget(targets, targetUrl) {
  const ranked = Array.from(targets || [])
    .map((target) => ({
      target,
      score: scoreRealRunwayTarget(target, targetUrl),
    }))
    .filter((entry) => entry.score > 0 && entry.target?.webSocketDebuggerUrl)
    .sort((left, right) => right.score - left.score);

  return ranked[0] || null;
}

class CdpConnection {
  constructor(webSocketUrl) {
    this.webSocketUrl = webSocketUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  async open() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.webSocketUrl);
      this.ws = ws;

      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", (event) => {
        reject(new Error(`WebSocket error: ${event?.message || "unknown error"}`));
      }, { once: true });

      ws.addEventListener("message", (event) => {
        const payload = JSON.parse(String(event.data));
        if (!Object.prototype.hasOwnProperty.call(payload, "id")) {
          return;
        }

        const pending = this.pending.get(payload.id);
        if (!pending) {
          return;
        }

        this.pending.delete(payload.id);
        if (payload.error) {
          pending.reject(new Error(payload.error.message || JSON.stringify(payload.error)));
          return;
        }
        pending.resolve(payload.result);
      });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    const message = JSON.stringify({ id, method, params });

    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(message);
    });
  }

  async close() {
    if (!this.ws) {
      return;
    }
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        resolve();
      };

      this.ws.addEventListener("close", () => finish(), { once: true });
      try {
        this.ws.close();
      } catch (error) {
        finish();
        return;
      }
      setTimeout(() => finish(), 800);
    });
  }
}

function serializeRuntimeArg(arg) {
  return arg === undefined ? "undefined" : JSON.stringify(arg);
}

function buildRuntimeExpression(fn, args = []) {
  return `(${fn.toString()})(${args.map((arg) => serializeRuntimeArg(arg)).join(", ")})`;
}

async function evaluateJson(connection, expression) {
  const result = await connection.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
    allowUnsafeEvalBlockedByCSP: true,
  });

  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "Runtime.evaluate failed");
  }

  return result.result?.value;
}

async function evaluatePageFunction(connection, fn, ...args) {
  return evaluateJson(connection, buildRuntimeExpression(fn, args));
}

async function waitForCdpCondition(connection, fn, { args = [], timeoutMs = 10000, intervalMs = 160, errorMessage = "Timed out waiting for page condition." } = {}) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const result = await evaluatePageFunction(connection, fn, ...args);
    if (result) {
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(errorMessage);
}

async function setInputFilesViaCdp(connection, selector, filePaths) {
  await connection.send("DOM.enable");
  const handle = await connection.send("Runtime.evaluate", {
    expression: `document.querySelector(${JSON.stringify(selector)})`,
    returnByValue: false,
    awaitPromise: true,
    allowUnsafeEvalBlockedByCSP: true,
  });

  const objectId = handle?.result?.objectId;
  if (!objectId) {
    throw new Error(`File input not found for selector: ${selector}`);
  }

  await connection.send("DOM.setFileInputFiles", {
    objectId,
    files: Array.from(filePaths || []),
  });

  await evaluatePageFunction(connection, (inputSelector) => {
    const input = document.querySelector(inputSelector);
    if (!(input instanceof HTMLInputElement)) {
      return false;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, selector);
}

async function connectToRealRunwayTarget(options) {
  const targets = await fetchCdpTargets(options.cdpUrl);
  debugLog("Fetched CDP targets", Array.isArray(targets) ? targets.length : 0);
  const selected = selectRealRunwayTarget(targets, options.targetUrl);
  if (!selected) {
    const availablePages = Array.from(targets || [])
      .filter((target) => String(target?.type || "") === "page")
      .map((target) => `${target.title || "(untitled)"} -> ${target.url || ""}`)
      .join(" | ");
    throw new Error(`未找到已登录的 Runway 视频业务页。当前 page targets: ${availablePages}`);
  }

  const connection = new CdpConnection(selected.target.webSocketDebuggerUrl);
  await connection.open();
  await connection.send("Runtime.enable");
  await connection.send("Page.enable");
  await connection.send("Page.bringToFront").catch(() => {});
  debugLog("Selected target", selected.target.url);

  return {
    connection,
    target: selected.target,
    score: selected.score,
  };
}

async function ensureContext(browser) {
  const existing = browser.contexts()[0];
  if (existing) {
    return existing;
  }
  return browser.newContext({ viewport: { width: 1660, height: 1440 } });
}

async function resetExtension(page) {
  await page.evaluate(() => {
    const existing = window.RunwayBatchQueueExtension;
    if (existing?.scheduler) {
      try {
        existing.scheduler.resetRuntimeState({ abortActive: true });
      } catch (error) {}
      try {
        existing.scheduler.stop();
      } catch (error) {}
    }

    try {
      delete window.RunwayBatchQueueExtension;
    } catch (error) {
      window.RunwayBatchQueueExtension = undefined;
    }

    try {
      delete window.__RCQ_FORCE_BOOTSTRAP;
    } catch (error) {
      window.__RCQ_FORCE_BOOTSTRAP = undefined;
    }

    const panel = document.getElementById("rcq-root");
    if (panel) {
      panel.remove();
    }
  });
}

async function injectExtension(page, options = {}) {
  const forceBootstrap = !!options.forceBootstrap;
  await resetExtension(page);
  if (forceBootstrap) {
    await page.evaluate(() => {
      window.__RCQ_FORCE_BOOTSTRAP = true;
    });
  }
  await page.addStyleTag({ path: contentStylePath });
  await page.addScriptTag({ path: contentScriptPath });
  await page.waitForFunction(() => !!window.RunwayBatchQueueExtension);
}

async function resetExtensionViaCdp(connection) {
  await evaluatePageFunction(connection, () => {
    const existing = window.RunwayBatchQueueExtension;
    if (existing?.scheduler) {
      try {
        existing.scheduler.resetRuntimeState({ abortActive: true });
      } catch (error) {}
      try {
        existing.scheduler.stop();
      } catch (error) {}
    }

    try {
      delete window.RunwayBatchQueueExtension;
    } catch (error) {
      window.RunwayBatchQueueExtension = undefined;
    }

    try {
      delete window.__RCQ_FORCE_BOOTSTRAP;
    } catch (error) {
      window.__RCQ_FORCE_BOOTSTRAP = undefined;
    }

    const panel = document.getElementById("rcq-root");
    if (panel) {
      panel.remove();
    }

    const injectedStyle = document.getElementById("__rcq-live-test-style");
    if (injectedStyle) {
      injectedStyle.remove();
    }

    return true;
  });
}

async function injectExtensionViaCdp(connection, options = {}) {
  const styleSource = await fs.readFile(contentStylePath, "utf8");
  const scriptSource = await fs.readFile(contentScriptPath, "utf8");
  const forceBootstrap = !!options.forceBootstrap;

  await resetExtensionViaCdp(connection);
  await evaluatePageFunction(connection, (styleId, styleText, shouldForceBootstrap) => {
    if (shouldForceBootstrap) {
      window.__RCQ_FORCE_BOOTSTRAP = true;
    }

    const style = document.createElement("style");
    style.id = styleId;
    style.textContent = styleText;
    (document.head || document.documentElement).appendChild(style);
    return true;
  }, "__rcq-live-test-style", styleSource, forceBootstrap);
  await evaluateJson(connection, scriptSource);
  await waitForCdpCondition(connection, () => !!window.RunwayBatchQueueExtension, {
    timeoutMs: 10000,
    intervalMs: 120,
    errorMessage: "RunwayBatchQueueExtension was not injected into the live page.",
  });
}

async function createRunwayTestPage(context, targetUrl) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1660, height: 1440 });
  await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  return page;
}

function scoreExistingRunwayPage(page, targetUrl) {
  const url = String(page?.url?.() || "");
  if (!url) {
    return -1;
  }

  let score = 0;
  if (url === targetUrl) {
    score += 400;
  }
  if (url.includes("app.runwayml.com/video-tools/")) {
    score += 240;
  }
  if (url.includes("/ai-tools/generate")) {
    score += 160;
  }
  if (url.includes("mode=tools")) {
    score += 80;
  }
  if (!url.includes("/login")) {
    score += 220;
  }
  return score;
}

async function findExistingRunwayPage(context, targetUrl) {
  const ranked = context.pages()
    .map((page) => ({
      page,
      score: scoreExistingRunwayPage(page, targetUrl),
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);

  for (const entry of ranked) {
    await entry.page.waitForLoadState("domcontentloaded").catch(() => {});
    const hasPrompt = await entry.page.locator("[role='textbox'][aria-label='Prompt']")
      .count()
      .then((count) => count > 0)
      .catch(() => false);
    if (hasPrompt) {
      return {
        page: entry.page,
        source: "existing-prompt-page",
      };
    }
  }

  const best = ranked[0];
  if (!best) {
    return null;
  }

  return {
    page: best.page,
    source: "existing-runway-page",
  };
}

async function getRunwayTestPage(context, options) {
  if (!options.useLocalBrowser) {
    const existing = await findExistingRunwayPage(context, options.targetUrl);
    if (existing) {
      return {
        page: existing.page,
        owned: false,
        source: existing.source,
      };
    }
  }

  const page = await createRunwayTestPage(context, options.targetUrl);
  return {
    page,
    owned: true,
    source: "new-target-page",
  };
}

function buildSyntheticHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Runway Synthetic Harness V3</title>
  <style>
    body {
      margin: 0;
      font-family: Arial, sans-serif;
      background: #11161f;
      color: #f5f8ff;
    }
    #app {
      position: relative;
      width: 100vw;
      min-height: 100vh;
      padding: 48px 56px 180px;
      overflow: hidden;
    }
    .rail {
      width: 920px;
    }
    .control {
      min-height: 36px;
      padding: 0 14px;
      border: 1px solid rgba(255,255,255,0.14);
      border-radius: 10px;
      background: #1c2432;
      color: #f5f8ff;
      cursor: pointer;
    }
    .control-large {
      min-height: 44px;
    }
    #real-reference-wrap {
      display: inline-flex;
      flex-direction: column;
      gap: 8px;
      padding: 12px;
      border: 1px solid rgba(255,255,255,0.08);
      border-radius: 14px;
      background: rgba(255,255,255,0.03);
    }
    #reference-spinner {
      display: none;
      color: #9fc4ff;
      font-size: 12px;
    }
    #reference-spinner[data-open="true"] {
      display: block;
    }
    #reference-preview,
    #results {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 14px;
    }
    .ref-thumb,
    .result-card {
      position: relative;
      padding: 10px 12px;
      border: 1px solid rgba(255,255,255,0.08);
      border-radius: 12px;
      background: rgba(255,255,255,0.04);
    }
    .ref-thumb {
      width: 150px;
    }
    .ref-thumb img,
    .result-card img {
      display: block;
      width: 100%;
      height: 96px;
      margin-top: 8px;
      border-radius: 10px;
      background: linear-gradient(135deg, #284a8f, #214f4c);
      object-fit: cover;
    }
    .ref-remove {
      position: absolute;
      top: 8px;
      right: 8px;
      min-width: 28px;
      min-height: 28px;
      border: 1px solid rgba(255,255,255,0.16);
      border-radius: 999px;
      background: rgba(7, 12, 22, 0.9);
      color: #fff;
      cursor: pointer;
    }
    #prompt-wrap {
      margin-top: 18px;
      width: 820px;
      border: 1px solid rgba(255,255,255,0.14);
      border-radius: 16px;
      background: rgba(255,255,255,0.03);
      padding: 12px;
    }
    #real-prompt {
      min-height: 180px;
      outline: none;
      line-height: 1.6;
      white-space: pre-wrap;
    }
    .toolbar {
      position: fixed;
      left: 56px;
      bottom: 52px;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .listbox {
      position: fixed;
      display: none;
      min-width: 220px;
      border: 1px solid rgba(255,255,255,0.16);
      border-radius: 12px;
      background: #0d1420;
      padding: 6px;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.42);
      z-index: 1000;
    }
    .listbox[data-open="true"] {
      display: block;
    }
    .option {
      display: flex;
      align-items: center;
      min-height: 34px;
      padding: 0 10px;
      border-radius: 8px;
      cursor: pointer;
    }
    .option:hover {
      background: rgba(255,255,255,0.08);
    }
    #model-listbox {
      left: 310px;
      bottom: 102px;
      width: 280px;
    }
    #aspect-listbox {
      left: 310px;
      bottom: 146px;
    }
    #resolution-listbox {
      left: 430px;
      bottom: 146px;
    }
    #duration-listbox {
      left: 538px;
      bottom: 146px;
    }
    #busy-indicator {
      margin-top: 16px;
      color: #9bf0cb;
    }
  </style>
</head>
<body>
  <div id="app">
    <div class="rail">
      <div id="real-reference-wrap">
        <button id="real-reference-trigger" class="control control-large" type="button">Reference</button>
        <input id="real-reference-input" type="file" multiple accept="image/png,image/jpeg,video/*" style="display:none">
        <div id="reference-state">0 files</div>
        <div id="reference-spinner" role="progressbar">Uploading thumbnails...</div>
        <div id="reference-preview"></div>
      </div>

      <div id="prompt-wrap">
        <div id="real-prompt" role="textbox" aria-label="Prompt" contenteditable="true"><p><br></p></div>
      </div>

      <div id="busy-indicator" hidden>Generating...</div>
      <div id="results"></div>
    </div>

    <div class="toolbar">
      <div class="select-wrap">
        <button id="real-aspect-trigger" class="control" type="button" aria-label="Aspect ratio"><span class="select-trigger-text">16:9</span></button>
        <div aria-hidden="true" data-testid="hidden-select-container" style="border:0;clip:rect(0,0,0,0);clip-path:inset(50%);height:1px;margin:-1px;overflow:hidden;padding:0;position:fixed;width:1px;white-space:nowrap;top:0;left:0;">
          <label><select tabindex="-1" title=""><option></option><option value="16:9">16:9</option><option value="21:9">21:9</option><option value="4:3">4:3</option><option value="1:1">1:1</option><option value="3:4">3:4</option><option value="9:16">9:16</option></select></label>
        </div>
      </div>
      <div class="select-wrap">
        <button id="real-resolution-trigger" class="control" type="button" aria-label="Resolution"><span class="select-trigger-text">720p</span></button>
        <div aria-hidden="true" data-testid="hidden-select-container" style="border:0;clip:rect(0,0,0,0);clip-path:inset(50%);height:1px;margin:-1px;overflow:hidden;padding:0;position:fixed;width:1px;white-space:nowrap;top:0;left:0;">
          <label><select tabindex="-1" title=""><option></option><option value="480p">480p</option><option value="720p">720p</option><option value="1080p">1080p</option></select></label>
        </div>
      </div>
      <div class="select-wrap">
        <button id="real-duration-trigger" class="control" type="button" aria-label="Duration"><span class="select-trigger-text">10s</span></button>
        <div aria-hidden="true" data-testid="hidden-select-container" style="border:0;clip:rect(0,0,0,0);clip-path:inset(50%);height:1px;margin:-1px;overflow:hidden;padding:0;position:fixed;width:1px;white-space:nowrap;top:0;left:0;">
          <label><select tabindex="-1" title=""><option></option><option value="5">5 seconds</option><option value="10">10 seconds</option><option value="15">15 seconds</option></select></label>
        </div>
      </div>
      <button id="real-model-trigger" class="control control-large" type="button" aria-label="Video models" data-testid="select-base-model"><span class="select-trigger-text">Seedance 2.0</span></button>
      <button id="real-generate-trigger" class="control control-large" type="button" data-soft-disabled="false">Generate</button>
    </div>

    <div id="model-listbox" class="listbox" role="dialog" aria-label="Video models">
      <div class="option" role="option"><span slot="label">Seedance 2.0</span></div>
      <div class="option" role="option"><span slot="label">Gen-4.5</span></div>
      <div class="option" role="option"><span slot="label">Kling O3 4K</span></div>
      <div class="option" role="option"><span slot="label">Kling 3.0 Pro</span></div>
    </div>

    <div id="aspect-listbox" class="listbox" role="listbox" aria-label="Aspect ratio">
      <div class="option" role="option"><span slot="label">16:9</span></div>
      <div class="option" role="option"><span slot="label">21:9</span></div>
      <div class="option" role="option"><span slot="label">4:3</span></div>
      <div class="option" role="option"><span slot="label">1:1</span></div>
      <div class="option" role="option"><span slot="label">3:4</span></div>
      <div class="option" role="option"><span slot="label">9:16</span></div>
    </div>

    <div id="resolution-listbox" class="listbox" role="listbox" aria-label="Resolution">
      <div class="option" role="option"><span slot="label">480p</span></div>
      <div class="option" role="option"><span slot="label">720p</span></div>
      <div class="option" role="option"><span slot="label">1080p</span></div>
    </div>

    <div id="duration-listbox" class="listbox" role="listbox" aria-label="Duration">
      <div class="option" role="option"><span slot="label">5s</span></div>
      <div class="option" role="option"><span slot="label">10s</span></div>
      <div class="option" role="option"><span slot="label">15s</span></div>
    </div>
  </div>

  <script>
    (() => {
      window.__syntheticEvents = [];
      const BLANK_PIXEL = "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=";
      const DEFAULTS = {
        aspect: "16:9",
        resolution: "720p",
        duration: "10s",
      };

      function pushEvent(name, details = {}) {
        window.__syntheticEvents.push({
          name,
          details,
          time: Date.now(),
        });
      }

      const prompt = document.getElementById("real-prompt");
      prompt.__lexicalEditor = {
        parseEditorState(state) {
          return state;
        },
        setEditorState(state) {
          prompt.innerHTML = "";
          const paragraphs = (((state || {}).root || {}).children || []);
          if (!paragraphs.length) {
            const p = document.createElement("p");
            p.appendChild(document.createElement("br"));
            prompt.appendChild(p);
            return;
          }
          paragraphs.forEach((paragraph) => {
            const p = document.createElement("p");
            const text = (paragraph.children || []).map((child) => child.text || "").join("");
            if (text) {
              p.textContent = text;
            } else {
              p.appendChild(document.createElement("br"));
            }
            prompt.appendChild(p);
          });
        },
      };

      prompt.addEventListener("input", () => {
        pushEvent("prompt-input", {
          text: String(prompt.innerText || prompt.textContent || "").replace(/\\s+/g, " ").trim(),
        });
      });

      const dropdowns = [
        { key: "model", triggerId: "real-model-trigger", listboxId: "model-listbox" },
        { key: "aspect", triggerId: "real-aspect-trigger", listboxId: "aspect-listbox" },
        { key: "resolution", triggerId: "real-resolution-trigger", listboxId: "resolution-listbox" },
        { key: "duration", triggerId: "real-duration-trigger", listboxId: "duration-listbox" },
      ];

      function closeAllListboxes() {
        document.querySelectorAll(".listbox, [role='dialog'][aria-label='Video models']").forEach((listbox) => {
          listbox.dataset.open = "false";
          listbox.style.display = "none";
        });
      }

      dropdowns.forEach(({ key, triggerId, listboxId }) => {
        const trigger = document.getElementById(triggerId);
        const listbox = document.getElementById(listboxId);

        trigger.addEventListener("click", () => {
          const nextOpen = listbox.dataset.open !== "true";
          closeAllListboxes();
          if (nextOpen) {
            listbox.dataset.open = "true";
            listbox.style.display = "block";
          }
        });

        Array.from(listbox.querySelectorAll("[role='option']")).forEach((option) => {
          option.addEventListener("click", () => {
            const label = option.querySelector("[slot='label']");
            const value = label ? label.textContent : option.textContent;
            const textNode = trigger.querySelector(".select-trigger-text");
            if (textNode) {
              textNode.textContent = value;
            } else {
              trigger.textContent = value;
            }

            const nativeSelect = trigger.parentElement ? trigger.parentElement.querySelector("select") : null;
            if (nativeSelect) {
              const match = Array.from(nativeSelect.options).find((nativeOption) => {
                const optionValue = nativeOption.value ? nativeOption.value + (nativeOption.value.match(/^\d+$/) ? "s" : "") : "";
                return nativeOption.value === value
                  || nativeOption.textContent === value
                  || optionValue === value;
              });
              if (match) {
                nativeSelect.value = match.value;
              }
            }
            pushEvent("param-selected", { key, value });
            closeAllListboxes();
          });
        });
      });

      document.addEventListener("click", (event) => {
        if (!event.target.closest(".listbox") && !event.target.closest(".toolbar")) {
          closeAllListboxes();
        }
      });

      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          closeAllListboxes();
        }
      });

      const referenceInput = document.getElementById("real-reference-input");
      const referenceState = document.getElementById("reference-state");
      const referenceSpinner = document.getElementById("reference-spinner");
      const referencePreview = document.getElementById("reference-preview");
      const aspectTrigger = document.getElementById("real-aspect-trigger");
      const resolutionTrigger = document.getElementById("real-resolution-trigger");
      const durationTrigger = document.getElementById("real-duration-trigger");
      let uploadToken = 0;

      function syncInputFilesCount(nextCount) {
        const transfer = new DataTransfer();
        const current = Array.from(referenceInput.files || []);
        current.slice(0, nextCount).forEach((file) => transfer.items.add(file));
        try {
          referenceInput.files = transfer.files;
        } catch (error) {
          Object.defineProperty(referenceInput, "files", {
            configurable: true,
            value: transfer.files,
          });
        }
      }

      function syncReferenceState() {
        const visibleCount = referencePreview.querySelectorAll(".ref-thumb").length;
        referenceState.textContent = visibleCount + " files";
        syncInputFilesCount(visibleCount);
      }

      function makeThumb(fileName) {
        const thumb = document.createElement("div");
        thumb.className = "ref-thumb";
        thumb.setAttribute("data-ref-name", fileName);
        const title = document.createElement("div");
        title.textContent = fileName;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "ref-remove";
        remove.setAttribute("aria-label", "Remove reference");
        remove.setAttribute("title", "Remove reference");
        remove.textContent = "×";
        remove.addEventListener("click", () => {
          pushEvent("reference-remove-click", { fileName });
          thumb.remove();
          syncReferenceState();
        });
        const image = document.createElement("img");
        image.alt = fileName;
        image.src = BLANK_PIXEL;
        thumb.appendChild(title);
        thumb.appendChild(remove);
        thumb.appendChild(image);
        return thumb;
      }

      function finishUpload(files, token) {
        if (token !== uploadToken) {
          return;
        }
        referenceSpinner.dataset.open = "false";
        referencePreview.innerHTML = "";
        files.forEach((file) => {
          referencePreview.appendChild(makeThumb(file.name));
        });
        syncReferenceState();
        aspectTrigger.querySelector(".select-trigger-text").textContent = DEFAULTS.aspect;
        resolutionTrigger.querySelector(".select-trigger-text").textContent = DEFAULTS.resolution;
        durationTrigger.querySelector(".select-trigger-text").textContent = DEFAULTS.duration;
        aspectTrigger.parentElement.querySelector("select").value = DEFAULTS.aspect;
        resolutionTrigger.parentElement.querySelector("select").value = DEFAULTS.resolution;
        durationTrigger.parentElement.querySelector("select").value = DEFAULTS.duration.replace(/s$/i, "");
        pushEvent("reference-upload-ready", { count: files.length });
      }

      referenceInput.addEventListener("change", () => {
        const files = Array.from(referenceInput.files || []);
        uploadToken += 1;
        const currentToken = uploadToken;
        referencePreview.innerHTML = "";
        referenceSpinner.dataset.open = "true";
        referenceState.textContent = files.length + " files";
        pushEvent("reference-upload-start", { count: files.length });
        window.setTimeout(() => finishUpload(files, currentToken), 420);
      });

      const generateButton = document.getElementById("real-generate-trigger");
      const busyIndicator = document.getElementById("busy-indicator");
      const results = document.getElementById("results");
      let resultIndex = 0;
      let busy = false;

      function setBusy(nextBusy) {
        busy = nextBusy;
        generateButton.dataset.softDisabled = nextBusy ? "true" : "false";
        generateButton.disabled = nextBusy;
        busyIndicator.hidden = !nextBusy;
      }

      function appendResultCard() {
        resultIndex += 1;
        const card = document.createElement("article");
        card.className = "result-card";
        card.dataset.resultIndex = String(resultIndex);
        const title = document.createElement("div");
        title.textContent = "Result " + resultIndex;
        const promptButton = document.createElement("button");
        promptButton.type = "button";
        promptButton.textContent = "See full prompt";
        const image = document.createElement("img");
        image.alt = "Synthetic result " + resultIndex;
        image.src = BLANK_PIXEL;
        card.appendChild(title);
        card.appendChild(promptButton);
        card.appendChild(image);
        results.appendChild(card);
        pushEvent("result-appended", { resultIndex });
      }

      generateButton.addEventListener("click", (event) => {
        if (busy) {
          return;
        }
        pushEvent("generate-click", {
          clientX: event.clientX,
          clientY: event.clientY,
        });
        setBusy(true);
        window.setTimeout(() => {
          appendResultCard();
        }, 900);
        window.setTimeout(() => {
          setBusy(false);
        }, 2200);
      });
    })();
  </script>
</body>
</html>`;
}

async function createSyntheticPage(context) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1660, height: 1440 });
  await page.setContent(buildSyntheticHtml(), { waitUntil: "domcontentloaded" });
  await injectExtension(page, { forceBootstrap: true });
  return page;
}

async function waitForTaskStatuses(page, expectedStatuses, timeoutMs = 40000) {
  return page.waitForFunction((statuses) => {
    const ext = window.RunwayBatchQueueExtension;
    if (!ext) {
      return false;
    }
    const tasks = ext.debugGetTasks();
    if (tasks.length < statuses.length) {
      return false;
    }
    return statuses.every((status, index) => tasks[index]?.status === status);
  }, expectedStatuses, { timeout: timeoutMs });
}

function indexOfTrace(trace, predicate) {
  return trace.findIndex(predicate);
}

function traceEvent(trace, predicate) {
  return trace.find(predicate) || null;
}

async function runSyntheticTests(page, report) {
  const record = createRecorder(report);
  const params = {
    model: "Gen-4.5",
    aspect: "9:16",
    resolution: "1080p",
    duration: "15s",
  };

  report.inspect = await page.evaluate(() => window.RunwayBatchQueueExtension.inspect());
  report.candidateDumps = await page.evaluate(() => ({
    reference: window.RunwayBatchQueueExtension.debugCollectControlCandidates("reference", { allowDisabled: true }),
    model: window.RunwayBatchQueueExtension.debugCollectControlCandidates("model", { allowDisabled: true }),
    aspect: window.RunwayBatchQueueExtension.debugCollectControlCandidates("aspect", { allowDisabled: true }),
    resolution: window.RunwayBatchQueueExtension.debugCollectControlCandidates("resolution", { allowDisabled: true }),
    duration: window.RunwayBatchQueueExtension.debugCollectControlCandidates("duration", { allowDisabled: true }),
    generate: window.RunwayBatchQueueExtension.debugCollectControlCandidates("generate", { allowDisabled: true }),
  }));

  const fakeCases = [
    { controlKey: "reference", realSelector: "#real-reference-trigger", fakeText: "Reference" },
    { controlKey: "model", realSelector: "#real-model-trigger", fakeAriaLabel: "Video models", fakeText: "Seedance 2.0" },
    { controlKey: "aspect", realSelector: "#real-aspect-trigger", fakeAriaLabel: "Aspect ratio", fakeText: "16:9" },
    { controlKey: "resolution", realSelector: "#real-resolution-trigger", fakeAriaLabel: "Resolution", fakeText: "720p" },
    { controlKey: "duration", realSelector: "#real-duration-trigger", fakeAriaLabel: "Duration", fakeText: "10s" },
    { controlKey: "generate", realSelector: "#real-generate-trigger", fakeText: "Generate" },
  ];

  async function runFakeControlCase(config, scenario) {
    return page.evaluate(({ config, scenario }) => {
      const ext = window.RunwayBatchQueueExtension;
      const fake = document.createElement("button");
      fake.type = "button";
      fake.id = `fake-${config.controlKey}-${scenario}`;
      fake.textContent = config.fakeText || "";
      fake.className = "control";
      if (config.fakeAriaLabel) {
        fake.setAttribute("aria-label", config.fakeAriaLabel);
      }
      if (config.controlKey === "model") {
        fake.setAttribute("data-testid", "select-base-model");
      }
      if (config.controlKey === "generate") {
        fake.setAttribute("data-soft-disabled", "false");
      }

      Object.assign(fake.style, {
        position: "fixed",
        left: scenario === "offscreen" ? "-9999px" : "24px",
        top: scenario === "offscreen" ? "40px" : "24px",
        width: "150px",
        height: "44px",
        zIndex: "2147483000",
      });

      document.body.appendChild(fake);

      let cover = null;
      if (scenario === "covered") {
        cover = document.createElement("div");
        Object.assign(cover.style, {
          position: "fixed",
          left: "24px",
          top: "24px",
          width: "150px",
          height: "44px",
          background: "rgba(0, 0, 0, 0.01)",
          zIndex: "2147483001",
        });
        document.body.appendChild(cover);
      }

      const ok = ext.debugControlMatchesSelector(config.controlKey, config.realSelector, { allowDisabled: true });

      if (cover) {
        cover.remove();
      }
      fake.remove();
      return ok;
    }, { config, scenario });
  }

  for (const config of fakeCases) {
    record(`${config.controlKey}: visible fake ignored`, await runFakeControlCase(config, "visible"));
    record(`${config.controlKey}: offscreen fake ignored`, await runFakeControlCase(config, "offscreen"));
    record(`${config.controlKey}: covered fake ignored`, await runFakeControlCase(config, "covered"));
  }

  const fakeUploadInputIgnored = await page.evaluate(() => {
    const ext = window.RunwayBatchQueueExtension;
    const fakeInput = document.createElement("input");
    fakeInput.id = "fake-upload-input";
    fakeInput.type = "file";
    fakeInput.multiple = true;
    fakeInput.accept = "image/png,video/*";
    fakeInput.tabIndex = -1;
    fakeInput.style.display = "none";
    document.body.appendChild(fakeInput);
    const detected = ext.debugFindUploadInput();
    fakeInput.remove();
    return detected;
  });
  record("reference: fake hidden file input ignored", fakeUploadInputIgnored?.id === "real-reference-input", fakeUploadInputIgnored || {});

  const writeResults = await page.evaluate(() => {
    const ext = window.RunwayBatchQueueExtension;
    const prompt = ext.findPromptInput();
    const readPrompt = () => String(prompt.innerText || prompt.textContent || "").replace(/\\s+/g, " ").trim();

    ext.setReactInputValue(prompt, "Synthetic prompt A");
    const first = readPrompt();
    ext.setReactInputValue(prompt, "Synthetic prompt B");
    const second = readPrompt();
    ext.setReactInputValue(prompt, "");
    const third = readPrompt();

    return { first, second, third };
  });
  record("prompt write: empty -> prompt", writeResults.first === "Synthetic prompt A", writeResults);
  record("prompt write: prompt A -> prompt B", writeResults.second === "Synthetic prompt B", writeResults);
  record("prompt write: prompt -> empty", writeResults.third === "", writeResults);

  const humanizedPromptWrite = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    const prompt = ext.findPromptInput();
    window.__syntheticEvents.length = 0;
    ext.debugSetRandomSequence(new Array(32).fill(0.5));
    const startedAt = Date.now();
    await ext.writePromptHumanized(prompt, "Humanized prompt typing check");
    const finishedAt = Date.now();
    ext.debugClearRandomSequence();
    const promptEvents = window.__syntheticEvents.filter((entry) => entry.name === "prompt-input");
    return {
      duration: finishedAt - startedAt,
      eventCount: promptEvents.length,
      events: promptEvents,
      finalText: String(prompt.innerText || prompt.textContent || "").replace(/\\s+/g, " ").trim(),
    };
  });
  record(
    "prompt humanized: writes in multiple staged input events",
    humanizedPromptWrite.finalText === "Humanized prompt typing check"
      && humanizedPromptWrite.eventCount >= 4
      && humanizedPromptWrite.duration >= 300
      && humanizedPromptWrite.duration <= 6000,
    humanizedPromptWrite
  );

  const physicalClickJitter = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    const button = document.getElementById("real-generate-trigger");
    const rect = button.getBoundingClientRect();
    window.__syntheticEvents.length = 0;
    ext.debugSetRandomSequence(new Array(24).fill(0.25));
    button.disabled = false;
    button.dataset.softDisabled = "false";
    await ext.physicalClick(button);
    ext.debugClearRandomSequence();
    const event = window.__syntheticEvents.find((entry) => entry.name === "generate-click");
    const centerX = rect.left + (rect.width / 2);
    const centerY = rect.top + (rect.height / 2);
    return {
      event,
      centerX,
      centerY,
      dx: event ? event.details.clientX - centerX : null,
      dy: event ? event.details.clientY - centerY : null,
    };
  });
  record(
    "physical click: uses jittered coordinates instead of exact center",
    !!physicalClickJitter.event
      && Math.abs(physicalClickJitter.dx) <= 10.5
      && Math.abs(physicalClickJitter.dy) <= 5.5
      && (Math.abs(physicalClickJitter.dx) > 0.1 || Math.abs(physicalClickJitter.dy) > 0.1),
    physicalClickJitter
  );

  await page.evaluate(() => {
    const ext = window.RunwayBatchQueueExtension;
    ext.debugConfigureRuntime({
      uiActionDelayMinMs: 15,
      uiActionDelayMaxMs: 45,
      generateHesitationMinMs: 25,
      generateHesitationMaxMs: 60,
      typingDelayMinMs: 8,
      typingDelayMaxMs: 16,
    });
  });

  const bootstrapInfo = await page.evaluate((expectedParams) => {
    const ext = window.RunwayBatchQueueExtension;
    const before = ext.debugGetTasks();
    ext.debugUpdateTask(before[0].id, { selectedParams: expectedParams });
    const secondTask = ext.debugCreateTask();
    return {
      beforeCount: before.length,
      afterCount: ext.debugGetTasks().length,
      secondTask,
    };
  }, params);
  record("boot: initial blank task exists", bootstrapInfo.beforeCount === 1, bootstrapInfo);
  record(
    "new task params inherit previous task instead of page values",
    bootstrapInfo.secondTask?.selectedParams?.model === params.model
      && bootstrapInfo.secondTask?.selectedParams?.aspect === params.aspect
      && bootstrapInfo.secondTask?.selectedParams?.resolution === params.resolution
      && bootstrapInfo.secondTask?.selectedParams?.duration === params.duration,
    bootstrapInfo
  );

  const panelParameterOptions = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    await ext.debugSyncParameterOptions({ includeModelOptions: true });
    const firstTaskCard = document.querySelector('#rcq-root [data-task-id="1"]');
    const visibleModelDialog = Array.from(document.querySelectorAll("[role='dialog'][aria-label='Video models']"))
      .find((element) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return rect.width > 0
          && rect.height > 0
          && style.visibility !== "hidden"
          && style.display !== "none";
      }) || null;
    return {
      inspect: ext.inspect(),
      fieldTags: {
        model: firstTaskCard?.querySelector('[data-action="toggle-param-menu"][data-param-key="model"]')?.tagName?.toLowerCase() || null,
        aspect: firstTaskCard?.querySelector('[data-action="toggle-param-menu"][data-param-key="aspect"]')?.tagName?.toLowerCase() || null,
        resolution: firstTaskCard?.querySelector('[data-action="toggle-param-menu"][data-param-key="resolution"]')?.tagName?.toLowerCase() || null,
        duration: firstTaskCard?.querySelector('[data-action="toggle-param-menu"][data-param-key="duration"]')?.tagName?.toLowerCase() || null,
      },
      fieldOptions: {
        model: Array.from(firstTaskCard?.querySelectorAll('[data-role="param-menu"][data-param-key="model"] [data-action="select-param-option"]') || []).map((option) => option.getAttribute("data-param-value")),
        aspect: Array.from(firstTaskCard?.querySelectorAll('[data-role="param-menu"][data-param-key="aspect"] [data-action="select-param-option"]') || []).map((option) => option.getAttribute("data-param-value")),
        resolution: Array.from(firstTaskCard?.querySelectorAll('[data-role="param-menu"][data-param-key="resolution"] [data-action="select-param-option"]') || []).map((option) => option.getAttribute("data-param-value")),
        duration: Array.from(firstTaskCard?.querySelectorAll('[data-role="param-menu"][data-param-key="duration"] [data-action="select-param-option"]') || []).map((option) => option.getAttribute("data-param-value")),
      },
      visibleModelDialog: !!visibleModelDialog,
    };
  });
  record(
    "task card params render as dropdown buttons",
    panelParameterOptions.fieldTags.model === "button"
      && panelParameterOptions.fieldTags.aspect === "button"
      && panelParameterOptions.fieldTags.resolution === "button"
      && panelParameterOptions.fieldTags.duration === "button",
    panelParameterOptions.fieldTags
  );
  record(
    "task card model options mirror page options",
    JSON.stringify(panelParameterOptions.inspect.panelParameterOptions?.model) === JSON.stringify(["Seedance 2.0", "Gen-4.5", "Kling O3 4K", "Kling 3.0 Pro"]),
    panelParameterOptions.inspect.panelParameterOptions?.model || []
  );
  record(
    "task card aspect options mirror hidden select",
    JSON.stringify(panelParameterOptions.inspect.panelParameterOptions?.aspect) === JSON.stringify(["16:9", "21:9", "4:3", "1:1", "3:4", "9:16"]),
    panelParameterOptions.inspect.panelParameterOptions?.aspect || []
  );
  record(
    "task card resolution options mirror hidden select",
    JSON.stringify(panelParameterOptions.inspect.panelParameterOptions?.resolution) === JSON.stringify(["480p", "720p", "1080p"]),
    panelParameterOptions.inspect.panelParameterOptions?.resolution || []
  );
  record(
    "task card duration options mirror hidden select",
    JSON.stringify(panelParameterOptions.inspect.panelParameterOptions?.duration) === JSON.stringify(["5s", "10s", "15s"]),
    panelParameterOptions.inspect.panelParameterOptions?.duration || []
  );
  record(
    "parameter sync closes model dialog after collecting options",
    !panelParameterOptions.visibleModelDialog,
    panelParameterOptions
  );

  const dropdownInteraction = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    const card = document.querySelector('#rcq-root [data-task-id="1"]');
    const trigger = card?.querySelector('[data-action="toggle-param-menu"][data-param-key="aspect"]');
    if (!(trigger instanceof HTMLButtonElement) || !(card instanceof HTMLElement)) {
      return { ok: false, reason: "aspect trigger missing" };
    }

    trigger.click();
    await new Promise((resolve) => window.setTimeout(resolve, 0));

    const menu = card.querySelector('[data-role="param-menu"][data-param-key="aspect"]');
    const option = card.querySelector('[data-action="select-param-option"][data-param-key="aspect"][data-param-value="1:1"]');
    const menuOpenBefore = menu instanceof HTMLElement ? !menu.hidden : false;
    if (!(option instanceof HTMLButtonElement) || !(menu instanceof HTMLElement)) {
      return { ok: false, reason: "aspect option missing", menuOpenBefore };
    }

    option.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
    }));

    await new Promise((resolve) => window.setTimeout(resolve, 0));

    const task = ext.debugGetTasks()[0];
    const triggerText = card.querySelector('[data-action="toggle-param-menu"][data-param-key="aspect"] [data-role="param-value"]')?.textContent?.trim() || "";
    const selectedOption = card.querySelector('[data-action="select-param-option"][data-param-key="aspect"][data-selected="true"]');

    return {
      ok: true,
      menuOpenBefore,
      menuHiddenAfter: menu.hidden,
      taskAspect: task?.selectedParams?.aspect || "",
      triggerText,
      selectedOptionValue: selectedOption?.getAttribute("data-param-value") || "",
    };
  });
  record(
    "param dropdown: mousedown selects value, closes menu, and refreshes trigger",
    dropdownInteraction.ok
      && dropdownInteraction.menuOpenBefore
      && dropdownInteraction.menuHiddenAfter
      && dropdownInteraction.taskAspect === "1:1"
      && dropdownInteraction.triggerText === "1:1"
      && dropdownInteraction.selectedOptionValue === "1:1",
    dropdownInteraction
  );

  const errorHeal = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    ext.debugReplaceTasks([{ prompt: "", selectedEntryIds: [], selectedParams: {} }]);
    ext.debugClearTrace();
    ext.scheduler.start();

    const startedAt = Date.now();
    while (Date.now() - startedAt < 15000) {
      const tasks = ext.debugGetTasks();
      if (tasks[0]?.status === ext.TaskStatus.ERROR) {
        const textarea = document.querySelector('#rcq-root [data-task-id="1"] textarea[data-field="prompt"]');
        textarea.value = "Recovered prompt";
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        return {
          before: tasks[0],
          after: ext.debugGetTasks()[0],
        };
      }
      await new Promise((resolve) => window.setTimeout(resolve, 160));
    }

    return {
      timeout: true,
      tasks: ext.debugGetTasks(),
    };
  });
  record("error task auto-heals back to PENDING after input", errorHeal.after?.status === "PENDING", errorHeal);

  const scrollPreserved = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    ext.debugReplaceTasks(Array.from({ length: 8 }, (_, index) => ({
      prompt: `Scroll task ${index + 1}`,
      selectedEntryIds: [],
      selectedParams: {
        model: "Seedance 2.0",
        aspect: "16:9",
        resolution: "720p",
        duration: "10s",
      },
    })));

    const panelBody = document.querySelector('#rcq-root [data-role="panel-body"]');
    const deleteButton = document.querySelector('#rcq-root [data-task-id="6"] [data-action="delete-task"]');
    if (!(panelBody instanceof HTMLElement) || !(deleteButton instanceof HTMLButtonElement)) {
      return { ok: false, reason: "scroll test elements missing" };
    }

    panelBody.scrollTop = panelBody.scrollHeight;
    const before = panelBody.scrollTop;
    deleteButton.click();
    await new Promise((resolve) => window.setTimeout(resolve, 0));

    return {
      ok: true,
      before,
      after: panelBody.scrollTop,
      remainingCount: ext.debugGetTasks().length,
    };
  });
  record(
    "panel scroll: deleting lower task preserves scroll position",
    scrollPreserved.ok
      && scrollPreserved.remainingCount === 7
      && Math.abs(scrollPreserved.after - scrollPreserved.before) <= 8,
    scrollPreserved
  );

  const repeatCardState = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    ext.debugReplaceTasks([{
      prompt: "Locked prompt",
      selectedEntryIds: [],
      repeatCount: 3,
      repeatDone: 2,
      status: ext.TaskStatus.COMPLETED,
      selectedParams: {
        model: "Seedance 2.0",
        aspect: "16:9",
        resolution: "720p",
        duration: "10s",
      },
    }]);

    const card = document.querySelector('#rcq-root [data-task-id="1"]');
    const repeatInput = card?.querySelector('input[data-field="repeat-count"]');
    const promptInput = card?.querySelector('textarea[data-field="prompt"]');
    const modelTrigger = card?.querySelector('[data-action="toggle-param-menu"][data-param-key="model"]');
    const materialTrigger = card?.querySelector('[data-action="toggle-material-picker"]');
    const cloneButton = card?.querySelector('[data-action="clone-task"]');
    const deleteButton = card?.querySelector('[data-action="delete-task"]');

    const initialState = {
      promptDisabled: !!promptInput?.disabled,
      modelDisabled: !!modelTrigger?.disabled,
      materialDisabled: !!materialTrigger?.disabled,
      repeatDisabled: !!repeatInput?.disabled,
      cloneDisabled: !!cloneButton?.disabled,
      deleteDisabled: !!deleteButton?.disabled,
      progressText: card?.querySelector('[data-role="repeat-progress"]')?.textContent?.trim() || "",
    };

    repeatInput.value = "2";
    repeatInput.dispatchEvent(new Event("input", { bubbles: true }));
    const afterShrink = ext.debugGetTasks()[0];

    repeatInput.value = "5";
    repeatInput.dispatchEvent(new Event("input", { bubbles: true }));
    const afterExpand = ext.debugGetTasks()[0];

    const cloned = ext.debugCloneTask(1);

    return {
      initialState,
      afterShrink,
      afterExpand,
      cloned,
    };
  });
  record(
    "repeat lock: completed history task freezes core fields but keeps repeat editable",
    repeatCardState.initialState?.promptDisabled
      && repeatCardState.initialState?.modelDisabled
      && repeatCardState.initialState?.materialDisabled
      && !repeatCardState.initialState?.repeatDisabled
      && !repeatCardState.initialState?.cloneDisabled
      && repeatCardState.initialState?.deleteDisabled,
    repeatCardState
  );
  record(
    "repeat update: shrinking target at or below progress stays completed",
    repeatCardState.afterShrink?.status === "COMPLETED"
      && repeatCardState.afterShrink?.repeatCount === 2
      && repeatCardState.afterShrink?.repeatDone === 2,
    repeatCardState
  );
  record(
    "repeat update: increasing target wakes completed task back to pending",
    repeatCardState.afterExpand?.status === "PENDING"
      && repeatCardState.afterExpand?.repeatCount === 5
      && repeatCardState.afterExpand?.repeatDone === 2,
    repeatCardState
  );
  record(
    "clone task: creates fresh pending task with cleared repeat progress",
    repeatCardState.cloned?.status === "PENDING"
      && repeatCardState.cloned?.repeatCount === 1
      && repeatCardState.cloned?.repeatDone === 0
      && repeatCardState.cloned?.prompt === "Locked prompt",
    repeatCardState
  );

  const runningLockState = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    ext.debugClearStagedFiles();
    ext.debugStageSyntheticFiles([
      { name: "alpha.png", content: "alpha", type: "image/png" },
      { name: "beta.jpg", content: "beta", type: "image/jpeg" },
    ], { replace: true });
    const files = ext.debugGetStagedFiles().files;
    ext.debugReplaceTasks([{
      prompt: "Run while adding tasks",
      selectedEntryIds: [files[0].id],
      selectedParams: {
        model: "Seedance 2.0",
        aspect: "16:9",
        resolution: "720p",
        duration: "10s",
      },
    }]);
    ext.scheduler.start();
    await new Promise((resolve) => window.setTimeout(resolve, 260));
    const beforeAdd = ext.debugGetTasks();
    const addedTask = ext.debugCreateTask();
    const removeDisabledWhileRunning = Array.from(document.querySelectorAll('#rcq-root [data-action="remove-file"]'))
      .every((button) => button.disabled);
    const addButtonDisabled = document.querySelector('#rcq-root [data-action="add-task"]').disabled;
    ext.scheduler.stop();
    await new Promise((resolve) => window.setTimeout(resolve, 120));
    const removeEnabledAfterStop = Array.from(document.querySelectorAll('#rcq-root [data-action="remove-file"]'))
      .every((button) => !button.disabled);
    return {
      beforeCount: beforeAdd.length,
      afterCount: ext.debugGetTasks().length,
      addedTask,
      removeDisabledWhileRunning,
      addButtonDisabled,
      removeEnabledAfterStop,
    };
  });
  record("continuous queue: add-task button stays enabled while running", runningLockState.addButtonDisabled === false, runningLockState);
  record("continuous queue: new PENDING task can be added while running", runningLockState.afterCount === runningLockState.beforeCount + 1, runningLockState);
  record("running file lock: existing file delete buttons disabled while running", runningLockState.removeDisabledWhileRunning, runningLockState);
  record("running file lock: file delete buttons re-enable after stop", runningLockState.removeEnabledAfterStop, runningLockState);

  const fallbackParamsResult = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    ext.debugClearStagedFiles();
    ext.debugReplaceTasks([{
      prompt: "Prompt only with missing params",
      selectedEntryIds: [],
      selectedParams: {
        model: "",
        aspect: "",
        resolution: "",
        duration: "",
      },
    }]);
    ext.debugClearTrace();
    window.__syntheticEvents.length = 0;
    ext.scheduler.start();

    const startedAt = Date.now();
    while (Date.now() - startedAt < 20000) {
      const task = ext.debugGetTasks()[0];
      if (task && (task.status === ext.TaskStatus.COMPLETED || task.status === ext.TaskStatus.ERROR)) {
        return {
          task,
          trace: ext.debugGetTrace(),
          controls: ext.inspect().controls,
        };
      }
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    }

    return {
      timeout: true,
      task: ext.debugGetTasks()[0],
      trace: ext.debugGetTrace(),
      controls: ext.inspect().controls,
    };
  });
  record("param fallback: missing params do not block execution", fallbackParamsResult.task?.status === "COMPLETED", fallbackParamsResult);
  record(
    "param fallback: runtime fills values back onto task",
    !!fallbackParamsResult.task?.selectedParams?.model
      && !!fallbackParamsResult.task?.selectedParams?.aspect
      && !!fallbackParamsResult.task?.selectedParams?.resolution
      && !!fallbackParamsResult.task?.selectedParams?.duration,
    fallbackParamsResult
  );

  const generateCooldownResult = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    window.__syntheticEvents.length = 0;
    ext.debugClearTrace();
    ext.debugClearStagedFiles();
    ext.debugReplaceTasks([{
      prompt: "Generate cooldown wait",
      selectedEntryIds: [],
      selectedParams: {
        model: "Seedance 2.0",
        aspect: "16:9",
        resolution: "720p",
        duration: "10s",
      },
    }]);

    const generateButton = document.getElementById("real-generate-trigger");
    const releaseDelayMs = 12000;
    const releaseAt = Date.now() + releaseDelayMs;
    generateButton.disabled = true;
    generateButton.dataset.softDisabled = "true";
    window.__syntheticEvents.push({ name: "generate-blocked", details: {}, time: Date.now() });
    window.setTimeout(() => {
      generateButton.disabled = false;
      generateButton.dataset.softDisabled = "false";
      window.__syntheticEvents.push({ name: "generate-released", details: {}, time: Date.now() });
    }, releaseDelayMs);

    ext.scheduler.start();

    const startedAt = Date.now();
    while (Date.now() - startedAt < 32000) {
      const task = ext.debugGetTasks()[0];
      if (task && (task.status === ext.TaskStatus.COMPLETED || task.status === ext.TaskStatus.ERROR)) {
        return {
          task,
          trace: ext.debugGetTrace(),
          pageEvents: window.__syntheticEvents.slice(),
          logs: ext.scheduler.logs.map((entry) => entry.message),
          releaseAt,
        };
      }
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    }

    return {
      timeout: true,
      task: ext.debugGetTasks()[0],
      trace: ext.debugGetTrace(),
      pageEvents: window.__syntheticEvents.slice(),
      logs: ext.scheduler.logs.map((entry) => entry.message),
      releaseAt,
    };
  });
  const generateReleasedEvent = generateCooldownResult.pageEvents.find((entry) => entry.name === "generate-released");
  const generateClickEvent = generateCooldownResult.pageEvents.find((entry) => entry.name === "generate-click");
  record(
    "generate wait: disabled button is polled until ready, not failed immediately",
    !generateCooldownResult.timeout
      && generateCooldownResult.task?.status === "COMPLETED"
      && !!generateReleasedEvent
      && !!generateClickEvent
      && generateClickEvent.time >= generateReleasedEvent.time
      && generateCooldownResult.logs.some((message) => String(message || "").includes("Generate")),
    generateCooldownResult
  );

  const repeatQueueResult = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    window.__syntheticEvents.length = 0;
    document.getElementById("results").innerHTML = "";
    ext.debugClearTrace();
    ext.debugClearStagedFiles();
    ext.debugReplaceTasks([{
      prompt: "Repeat queue prompt",
      selectedEntryIds: [],
      repeatCount: 3,
      repeatDone: 0,
      selectedParams: {
        model: "Seedance 2.0",
        aspect: "16:9",
        resolution: "720p",
        duration: "10s",
      },
    }]);

    ext.scheduler.start();

    const startedAt = Date.now();
    const statusHistory = [];
    while (Date.now() - startedAt < 70000) {
      const task = ext.debugGetTasks()[0];
      if (task) {
        statusHistory.push({
          status: task.status,
          repeatDone: task.repeatDone,
          repeatCount: task.repeatCount,
        });
      }
      if (task?.status === ext.TaskStatus.COMPLETED) {
        return {
          timeout: false,
          task,
          trace: ext.debugGetTrace(),
          resultSignals: ext.inspect().resultSignals,
          pageEvents: window.__syntheticEvents.slice(),
          statusHistory,
        };
      }
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    }

    return {
      timeout: true,
      task: ext.debugGetTasks()[0],
      trace: ext.debugGetTrace(),
      resultSignals: ext.inspect().resultSignals,
      pageEvents: window.__syntheticEvents.slice(),
      statusHistory,
    };
  });
  record(
    "repeat queue: one task requeues until repeatCount is fully consumed",
    !repeatQueueResult.timeout
      && repeatQueueResult.task?.status === "COMPLETED"
      && repeatQueueResult.task?.repeatDone === 3
      && repeatQueueResult.task?.repeatCount === 3
      && repeatQueueResult.resultSignals.totalCount >= 3
      && repeatQueueResult.statusHistory.some((entry) => entry.status === "PENDING" && entry.repeatDone === 1)
      && repeatQueueResult.statusHistory.some((entry) => entry.status === "PENDING" && entry.repeatDone === 2),
    repeatQueueResult
  );

  const repeatWithReferenceResult = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    window.__syntheticEvents.length = 0;
    document.getElementById("results").innerHTML = "";
    ext.debugClearTrace();
    ext.debugClearStagedFiles();
    ext.debugStageSyntheticFiles([
      { name: "repeat-ref-a.png", content: "repeat-ref-a", type: "image/png" },
      { name: "repeat-ref-b.png", content: "repeat-ref-b", type: "image/png" },
    ], { replace: true });
    const staged = ext.debugGetStagedFiles().files;
    ext.debugReplaceTasks([{
      prompt: "Repeat with reference",
      selectedEntryIds: staged.map((file) => file.id),
      repeatCount: 2,
      repeatDone: 0,
      selectedParams: {
        model: "Seedance 2.0",
        aspect: "16:9",
        resolution: "720p",
        duration: "10s",
      },
    }]);

    ext.scheduler.start();

    const startedAt = Date.now();
    const statusHistory = [];
    let forcedSecondAttempt = false;
    let boostedGenerateClicks = 0;
    const resultsRoot = document.getElementById("results");
    const appendBoostResultCard = (index) => {
      const card = document.createElement("div");
      card.className = "result-card";
      card.style.width = "320px";
      card.style.minHeight = "180px";

      const title = document.createElement("p");
      title.textContent = `Boosted result ${index}`;
      const promptButton = document.createElement("button");
      promptButton.type = "button";
      promptButton.textContent = "See full prompt";
      const image = document.createElement("img");
      image.src = "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=";
      image.alt = `Boost ${index}`;
      image.style.width = "320px";
      image.style.height = "180px";
      image.style.objectFit = "cover";

      card.appendChild(title);
      card.appendChild(promptButton);
      card.appendChild(image);
      resultsRoot.appendChild(card);
    };

    while (Date.now() - startedAt < 55000) {
      const generateClickCount = window.__syntheticEvents.filter((entry) => entry.name === "generate-click").length;
      while (boostedGenerateClicks < generateClickCount) {
        boostedGenerateClicks += 1;
        appendBoostResultCard(boostedGenerateClicks);
      }

      const task = ext.debugGetTasks()[0];
      if (
        !forcedSecondAttempt
        && task
        && task.status === ext.TaskStatus.RUNNING
        && generateClickCount >= 1
        && (Date.now() - task.startedAt) > 1200
      ) {
        ext.debugUpdateTask(task.id, {
          status: ext.TaskStatus.PENDING,
          repeatDone: 1,
        });
        forcedSecondAttempt = true;
      }

      if (task) {
        statusHistory.push({
          status: task.status,
          repeatDone: task.repeatDone,
          note: task.note,
        });
      }
      if (task?.status === ext.TaskStatus.COMPLETED) {
        return {
          timeout: false,
          task,
          trace: ext.debugGetTrace(),
          resultSignals: ext.inspect().resultSignals,
          statusHistory,
        };
      }
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    }

    return {
      timeout: true,
      task: ext.debugGetTasks()[0],
      trace: ext.debugGetTrace(),
      resultSignals: ext.inspect().resultSignals,
      statusHistory,
    };
  });
  const repeatRefTrace = repeatWithReferenceResult.trace || [];
  const repeatRefFirstGenerate = indexOfTrace(repeatRefTrace, (entry) => entry.event === "generate-clicked" && entry.attemptNo === 1);
  const repeatRefSecondPromptClear = indexOfTrace(repeatRefTrace, (entry) => entry.event === "prompt-cleared" && entry.attemptNo === 2);
  const repeatRefSecondClearStart = indexOfTrace(repeatRefTrace, (entry) => entry.event === "references-clear-start" && entry.attemptNo === 2);
  const repeatRefSecondClose = indexOfTrace(repeatRefTrace, (entry) => entry.event === "reference-close-click" && entry.attemptNo === 2);
  const repeatRefSecondCleared = indexOfTrace(repeatRefTrace, (entry) => entry.event === "references-cleared" && entry.attemptNo === 2);
  const repeatRefSecondGenerate = indexOfTrace(repeatRefTrace, (entry) => entry.event === "generate-clicked" && entry.attemptNo === 2);
  record(
    "repeat queue with reference: second attempt wipes prompt and reference before re-submit",
    !repeatWithReferenceResult.timeout
      && repeatWithReferenceResult.task?.status === "COMPLETED"
      && repeatWithReferenceResult.task?.repeatDone === 2
      && repeatRefFirstGenerate >= 0
      && repeatRefSecondPromptClear > repeatRefFirstGenerate
      && repeatRefSecondClearStart > repeatRefFirstGenerate
      && repeatRefSecondClose > repeatRefFirstGenerate
      && repeatRefSecondCleared > repeatRefSecondClose
      && repeatRefSecondGenerate > repeatRefSecondCleared
      && repeatWithReferenceResult.resultSignals.totalCount >= 2,
    repeatWithReferenceResult
  );
  await page.evaluate(() => {
    const results = document.getElementById("results");
    if (results) {
      results.innerHTML = "";
    }
  });

  const queueResult = await page.evaluate(async () => {
    const ext = window.RunwayBatchQueueExtension;
    window.__syntheticEvents.length = 0;
    document.getElementById("results").innerHTML = "";
    ext.debugClearTrace();
    ext.debugClearStagedFiles();
    ext.debugStageSyntheticFiles([
      { name: "alpha.png", content: "alpha", type: "image/png" },
      { name: "beta.jpg", content: "beta", type: "image/jpeg" },
    ], { replace: true });
    const files = ext.debugGetStagedFiles().files;
    ext.debugReplaceTasks([
      {
        prompt: "Queue prompt one",
        selectedEntryIds: [files[0].id, files[1].id],
        selectedParams: {
          model: "Gen-4.5",
          aspect: "9:16",
          resolution: "1080p",
          duration: "15s",
        },
      },
      {
        prompt: "Queue prompt two",
        selectedEntryIds: [],
        selectedParams: {
          model: "Seedance 2.0",
          aspect: "1:1",
          resolution: "720p",
          duration: "10s",
        },
      },
    ]);

    ext.scheduler.start();

    const startedAt = Date.now();
    let maxRunning = 0;
    let boostedGenerateClicks = 0;
    const resultsRoot = document.getElementById("results");
    const appendBoostResultCard = (index) => {
      const card = document.createElement("div");
      card.className = "result-card";
      card.style.width = "320px";
      card.style.minHeight = "180px";

      const title = document.createElement("p");
      title.textContent = `Queue boost ${index}`;
      const promptButton = document.createElement("button");
      promptButton.type = "button";
      promptButton.textContent = "See full prompt";
      const image = document.createElement("img");
      image.src = "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=";
      image.alt = `Queue boost ${index}`;
      image.style.width = "320px";
      image.style.height = "180px";
      image.style.objectFit = "cover";

      card.appendChild(title);
      card.appendChild(promptButton);
      card.appendChild(image);
      resultsRoot.appendChild(card);
    };

    while (Date.now() - startedAt < 65000) {
      const generateClickCount = window.__syntheticEvents.filter((entry) => entry.name === "generate-click").length;
      while (boostedGenerateClicks < generateClickCount) {
        boostedGenerateClicks += 1;
        appendBoostResultCard(boostedGenerateClicks);
      }

      const tasks = ext.debugGetTasks();
      const runningCount = tasks.filter((task) => task.status === ext.TaskStatus.RUNNING).length;
      maxRunning = Math.max(maxRunning, runningCount);
      if (tasks.length === 2 && tasks.every((task) => task.status === ext.TaskStatus.COMPLETED)) {
        return {
          timeout: false,
          maxRunning,
          tasks,
          trace: ext.debugGetTrace(),
          controls: ext.inspect().controls,
          resultSignals: ext.inspect().resultSignals,
          referenceState: ext.debugCaptureReferenceState(),
          pageEvents: window.__syntheticEvents.slice(),
          visiblePreviewCount: document.querySelectorAll("#reference-preview .ref-thumb").length,
        };
      }
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    }

    return {
      timeout: true,
      maxRunning,
      tasks: ext.debugGetTasks(),
      trace: ext.debugGetTrace(),
      controls: ext.inspect().controls,
      resultSignals: ext.inspect().resultSignals,
      referenceState: ext.debugCaptureReferenceState(),
      pageEvents: window.__syntheticEvents.slice(),
      visiblePreviewCount: document.querySelectorAll("#reference-preview .ref-thumb").length,
    };
  });

  const trace = queueResult.trace || [];
  const promptCleared1 = indexOfTrace(trace, (entry) => entry.event === "prompt-cleared" && entry.taskId === 1);
  const model1 = indexOfTrace(trace, (entry) => entry.event === "param-applied" && entry.taskId === 1 && entry.key === "model");
  const refsCleared1 = indexOfTrace(trace, (entry) => entry.event === "references-cleared" && entry.taskId === 1);
  const refsUploaded1 = indexOfTrace(trace, (entry) => entry.event === "references-uploaded" && entry.taskId === 1);
  const refsReady1 = indexOfTrace(trace, (entry) => entry.event === "references-ready" && entry.taskId === 1);
  const aspect1 = indexOfTrace(trace, (entry) => entry.event === "param-applied" && entry.taskId === 1 && entry.key === "aspect");
  const resolution1 = indexOfTrace(trace, (entry) => entry.event === "param-applied" && entry.taskId === 1 && entry.key === "resolution");
  const duration1 = indexOfTrace(trace, (entry) => entry.event === "param-applied" && entry.taskId === 1 && entry.key === "duration");
  const prompt1 = indexOfTrace(trace, (entry) => entry.event === "prompt-written" && entry.taskId === 1);
  const generate1 = indexOfTrace(trace, (entry) => entry.event === "generate-clicked" && entry.taskId === 1);
  const promptCleared2 = indexOfTrace(trace, (entry) => entry.event === "prompt-cleared" && entry.taskId === 2);
  const clearClick2 = indexOfTrace(trace, (entry) => entry.event === "reference-close-click" && entry.taskId === 2);
  const refsReady2 = indexOfTrace(trace, (entry) => entry.event === "references-ready" && entry.taskId === 2 && entry.expectedCount === 0);
  const generate2 = indexOfTrace(trace, (entry) => entry.event === "generate-clicked" && entry.taskId === 2);
  const uploadReadyEvent = queueResult.pageEvents.find((entry) => entry.name === "reference-upload-ready");
  const firstGenerateEvent = queueResult.pageEvents.find((entry) => entry.name === "generate-click");

  record("queue e2e: completed without timeout", !queueResult.timeout, queueResult);
  record("queue e2e: single running task at a time", queueResult.maxRunning <= 1, queueResult);
  record("queue e2e: both tasks completed", queueResult.tasks.every((task) => task.status === "COMPLETED"), queueResult);
  record("queue e2e: second task clears prior references", queueResult.referenceState.inputCount === 0 && queueResult.visiblePreviewCount === 0, queueResult);
  record("queue e2e: result count increased twice", queueResult.resultSignals.totalCount >= 2, queueResult);
  record(
    "execution order: clear prompt -> clear refs -> model -> upload -> ready -> aspect/resolution/duration -> prompt -> generate",
    promptCleared1 >= 0
      && refsCleared1 > promptCleared1
      && model1 > refsCleared1
      && refsUploaded1 > model1
      && refsReady1 > refsUploaded1
      && aspect1 > refsReady1
      && resolution1 > aspect1
      && duration1 > resolution1
      && prompt1 > duration1
      && generate1 > prompt1,
    queueResult
  );
  record(
    "upload wait: synthetic thumbnail ready happens before first generate",
    !!uploadReadyEvent && !!firstGenerateEvent && uploadReadyEvent.time < firstGenerateEvent.time,
    queueResult
  );
  record(
    "clear refs: no-material task physically clears old previews before generate",
    clearClick2 >= 0 && refsReady2 > clearClick2 && generate2 > refsReady2,
    queueResult
  );
  record(
    "clear prompt: next task clears previous prompt before writing new one",
    promptCleared2 >= 0 && generate2 > promptCleared2,
    queueResult
  );
}

async function runRealPageTests(connection, target, report) {
  const record = createRecorder(report);
  debugLog("runRealPageTests:start", target?.url || "");
  await connection.send("Page.bringToFront").catch(() => {});
  const state = await evaluatePageFunction(connection, () => ({
    url: location.href,
    title: document.title,
    hasPrompt: !!document.querySelector("[role='textbox'][aria-label='Prompt']"),
  }));
  report.page = state;
  report.selectedTarget = summarizeTarget(target);

  if (!state.hasPrompt) {
    report.skipped = true;
    report.reason = state.url.includes("/login")
      ? "Runway page is currently at the login flow, so real DOM tests were skipped."
      : "Prompt textbox is not available on the current page.";
    return;
  }

  await injectExtensionViaCdp(connection);
  debugLog("runRealPageTests:injected");

  report.inspect = await evaluatePageFunction(connection, () => window.RunwayBatchQueueExtension.inspect());
  report.overlayState = await evaluatePageFunction(connection, () => {
    const modelDialog = Array.from(document.querySelectorAll("[role='dialog'][aria-label='Video models']"))
      .find((element) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return rect.width > 0
          && rect.height > 0
          && style.visibility !== "hidden"
          && style.display !== "none";
      }) || null;
    return {
      modelDialogOpen: !!modelDialog,
    };
  });
  report.candidateDumps = await evaluatePageFunction(connection, () => ({
    reference: window.RunwayBatchQueueExtension.debugCollectControlCandidates("reference", { allowDisabled: true }),
    model: window.RunwayBatchQueueExtension.debugCollectControlCandidates("model", { allowDisabled: true }),
    aspect: window.RunwayBatchQueueExtension.debugCollectControlCandidates("aspect", { allowDisabled: true }),
    resolution: window.RunwayBatchQueueExtension.debugCollectControlCandidates("resolution", { allowDisabled: true }),
    duration: window.RunwayBatchQueueExtension.debugCollectControlCandidates("duration", { allowDisabled: true }),
    generate: window.RunwayBatchQueueExtension.debugCollectControlCandidates("generate", { allowDisabled: true }),
  }));

  record(
    "real prompt node resolved to Lexical textbox",
    report.inspect.promptInput?.role === "textbox" && report.inspect.promptInput?.ariaLabel === "Prompt",
    report.inspect.promptInput || {}
  );
  record("real upload input detected", !!report.inspect.referenceState && !!report.inspect.controls.reference, report.inspect.referenceState || {});
  record("real reference trigger detected", !!report.inspect.controls.reference, report.inspect.controls.reference || {});
  record("real model trigger detected", !!report.inspect.controls.model, report.inspect.controls.model || {});
  record("real aspect trigger detected", !!report.inspect.controls.aspect, report.inspect.controls.aspect || {});
  record("real resolution trigger detected", !!report.inspect.controls.resolution, report.inspect.controls.resolution || {});
  record("real duration trigger detected", !!report.inspect.controls.duration, report.inspect.controls.duration || {});
  record("real generate trigger detected", !!report.inspect.controls.generate, report.inspect.controls.generate || {});
  record("real parameter sync closes model dialog", !report.overlayState.modelDialogOpen, report.overlayState);

  const writeResults = await evaluatePageFunction(connection, () => {
    const ext = window.RunwayBatchQueueExtension;
    const prompt = ext.findPromptInput();
    const readPrompt = () => String(prompt.innerText || prompt.textContent || "").replace(/\\s+/g, " ").trim();

    ext.setReactInputValue(prompt, "Real prompt A");
    const first = readPrompt();
    ext.setReactInputValue(prompt, "Real prompt B");
    const second = readPrompt();
    ext.setReactInputValue(prompt, "");
    const third = readPrompt();

    return { first, second, third };
  });

  record("real prompt write: empty -> prompt", writeResults.first.includes("Real prompt A"), writeResults);
  record("real prompt write: prompt A -> prompt B", writeResults.second.includes("Real prompt B"), writeResults);
  record("real prompt write: prompt -> empty", writeResults.third === "", writeResults);

  const realFakeCases = [
    {
      controlKey: "reference",
      realSelector: "[data-codex-real-control='reference']",
      fakeText: "Reference",
    },
    {
      controlKey: "model",
      realSelector: "[data-codex-real-control='model']",
      fakeAriaLabel: "Video models",
      fakeText: "Seedance 2.0",
    },
    {
      controlKey: "aspect",
      realSelector: "[data-codex-real-control='aspect']",
      fakeAriaLabel: "Aspect ratio",
      fakeText: "16:9",
    },
    {
      controlKey: "resolution",
      realSelector: "[data-codex-real-control='resolution']",
      fakeAriaLabel: "Resolution",
      fakeText: "720p",
    },
    {
      controlKey: "duration",
      realSelector: "[data-codex-real-control='duration']",
      fakeAriaLabel: "Duration",
      fakeText: "15s",
    },
    {
      controlKey: "generate",
      realSelector: "[data-codex-real-control='generate']",
      fakeText: "Generate",
    },
  ];

  for (const config of realFakeCases) {
    const ok = await evaluatePageFunction(connection, ({ config }) => {
      const ext = window.RunwayBatchQueueExtension;
      const existingTagged = document.querySelector(config.realSelector);
      if (existingTagged) {
        existingTagged.removeAttribute("data-codex-real-control");
      }

      let real = null;
      if (config.controlKey === "model") {
        real = document.querySelector("button[aria-label='Video models'][data-testid='select-base-model']");
      } else if (config.controlKey === "aspect") {
        real = document.querySelector("button[aria-label='Aspect ratio']");
      } else if (config.controlKey === "resolution") {
        real = document.querySelector("button[aria-label='Resolution']");
      } else if (config.controlKey === "duration") {
        real = document.querySelector("button[aria-label='Duration']");
      } else if (config.controlKey === "generate") {
        real = Array.from(document.querySelectorAll("button, [role='button']")).find((element) => String(element.textContent || "").replace(/\\s+/g, " ").trim() === "Generate") || null;
      } else if (config.controlKey === "reference") {
        real = Array.from(document.querySelectorAll("button, [role='button']")).find((element) => String(element.textContent || "").replace(/\\s+/g, " ").trim() === "Reference") || null;
      }

      if (!real) {
        return false;
      }

      real.setAttribute("data-codex-real-control", config.controlKey);

      const fake = document.createElement("button");
      fake.type = "button";
      fake.textContent = config.fakeText || "";
      if (config.fakeAriaLabel) {
        fake.setAttribute("aria-label", config.fakeAriaLabel);
      }
      if (config.controlKey === "model") {
        fake.setAttribute("data-testid", "select-base-model");
      }
      if (config.controlKey === "generate") {
        fake.setAttribute("data-soft-disabled", "false");
      }
      Object.assign(fake.style, {
        position: "fixed",
        left: "24px",
        top: "24px",
        width: "150px",
        height: "44px",
        zIndex: "2147483000",
      });

      document.body.appendChild(fake);
      const result = ext.debugControlMatchesSelector(config.controlKey, config.realSelector, { allowDisabled: true });
      fake.remove();
      real.removeAttribute("data-codex-real-control");
      return result;
    }, { config });

    record(`real locator: ${config.controlKey} beats visible fake`, ok, { controlKey: config.controlKey });
  }
  debugLog("runRealPageTests:done");
}

async function runRealSmokeTest(connection, target, report, options = {}) {
  const record = createRecorder(report);
  const smokeMode = options.mode === "real" ? "real" : "dry-run";
  const repeatCount = smokeMode === "real" ? 2 : 1;
  const promptText = smokeMode === "real"
    ? buildRealPrompt(options.promptText)
    : (options.promptText || "Codex manual queue test prompt");
  const runtimeConfig = smokeMode === "real"
    ? {
        busyStartTimeoutMs: 60000,
        resultSettleTimeoutMs: 480000,
        generateReadyTimeoutMs: 180000,
        referenceReadyTimeoutMs: 600000,
      }
    : {};
  const fixture = smokeMode === "real" ? await resolveRealReferenceFixture() : null;
  debugLog("runRealSmokeTest:start", smokeMode, target?.url || "");
  await connection.send("Page.bringToFront").catch(() => {});

  const state = await evaluatePageFunction(connection, () => ({
    url: location.href,
    title: document.title,
    hasPrompt: !!document.querySelector("[role='textbox'][aria-label='Prompt']"),
  }));
  report.pageUrl = state.url;
  report.pageTitle = state.title;
  report.mode = smokeMode;
  report.requestedPrompt = promptText;
  report.repeatCount = repeatCount;
  report.referenceFixture = fixture
    ? {
        label: fixture.label,
        name: fixture.name,
        type: fixture.type,
        size: fixture.size,
        relativePath: fixture.relativePath,
      }
    : null;
  report.selectedTarget = summarizeTarget(target);

  if (!state.hasPrompt) {
    report.skipped = true;
    report.reason = "Real smoke test was requested, but the page is not in a logged-in generate state.";
    return;
  }

  await injectExtensionViaCdp(connection);
  debugLog("runRealSmokeTest:injected");
  await evaluatePageFunction(connection, (config) => {
    const ext = window.RunwayBatchQueueExtension;
    ext.debugConfigureSmokeMode({ mode: config.mode, prompt: config.prompt });
    ext.debugConfigureRuntime(config.runtime || {});
    ext.debugClearStagedFiles();
    ext.debugReplaceTasks([]);
    ext.debugClearTrace();
    return {
      stagedFiles: ext.debugGetStagedFiles(),
      runtimeConfig: ext.debugGetRuntimeConfig(),
      smokeState: ext.debugGetSmokeState(),
    };
  }, {
    mode: smokeMode,
    prompt: promptText,
    runtime: runtimeConfig,
  });

  if (smokeMode === "real" && fixture) {
    await setInputFilesViaCdp(connection, "#rcq-file-input", [fixture.filePath]);
    await waitForCdpCondition(connection, () => {
      const ext = window.RunwayBatchQueueExtension;
      const staged = ext?.debugGetStagedFiles?.();
      return Number(staged?.totalCount || 0) === 1 ? staged : null;
    }, {
      timeoutMs: 10000,
      intervalMs: 160,
      errorMessage: "Timed out waiting for the injected panel to stage one native file.",
    });
  }

  const bootstrapState = await evaluatePageFunction(connection, async (config) => {
    const ext = window.RunwayBatchQueueExtension;
    let selectedEntryIds = [];

    if (config.useExistingStagedFiles) {
      selectedEntryIds = (ext.debugGetStagedFiles().files || []).map((file) => file.id);
    } else if (config.fixture) {
      const staged = ext.debugStageBinaryFiles([config.fixture], { replace: true });
      selectedEntryIds = (staged.files || []).map((file) => file.id);
    }

    ext.debugReplaceTasks([{
      prompt: config.prompt,
      selectedEntryIds,
      repeatCount: config.repeatCount,
      repeatDone: 0,
      selectedParams: ext.inspect().pageParameters,
    }]);
    const beforeClearTrace = ext.debugGetTrace();
    ext.debugClearTrace();
    const beforeStart = {
      runMode: ext.scheduler.runMode,
      tasks: ext.debugGetTasks(),
      trace: ext.debugGetTrace(),
    };
    ext.scheduler.start();
    return {
      beforeClearTrace,
      beforeStart,
      afterStart: {
        runMode: ext.scheduler.runMode,
        tasks: ext.debugGetTasks(),
        trace: ext.debugGetTrace(),
      },
      pageParameters: ext.inspect().pageParameters,
      stagedFiles: ext.debugGetStagedFiles(),
      runtimeConfig: ext.debugGetRuntimeConfig(),
      smokeState: ext.debugGetSmokeState(),
    };
  }, {
    mode: smokeMode,
    prompt: promptText,
    repeatCount,
    runtime: runtimeConfig,
    useExistingStagedFiles: smokeMode === "real" && !!fixture,
    fixture: fixture
      && smokeMode !== "real"
      ? {
          name: fixture.name,
          type: fixture.type,
          base64: fixture.base64,
          alias: "real-submit-fixture",
        }
      : null,
  });
  debugLog("runRealSmokeTest:bootstrapState", bootstrapState);
  if (smokeMode === "real" && Number(bootstrapState?.stagedFiles?.totalCount || 0) !== 1) {
    throw new Error("Failed to stage exactly one real PNG fixture into the live page.");
  }

  const startedAt = Date.now();
  const timeoutMs = smokeMode === "real" ? (120000 + (repeatCount * 480000)) : 45000;
  const statusHistory = [];
  let snapshot = null;

  while (Date.now() - startedAt < timeoutMs) {
    snapshot = await evaluatePageFunction(connection, () => {
      const ext = window.RunwayBatchQueueExtension;
      return {
        smokeState: ext.debugGetSmokeState(),
        tasks: ext.debugGetTasks(),
        trace: ext.debugGetTrace(),
        inspect: ext.inspect(),
      };
    });
    pushStatusHistory(statusHistory, snapshot?.tasks || []);

    const tasks = snapshot.tasks || [];
    if (tasks.length && tasks.every((task) => task.status === "COMPLETED" || task.status === "ERROR")) {
      debugLog("runRealSmokeTest:terminal", tasks.map((task) => ({ id: task.id, status: task.status, note: task.note })));
      break;
    }

    await new Promise((resolve) => setTimeout(resolve, smokeMode === "real" ? 800 : 1000));
  }

  report.timedOut = !snapshot || !(snapshot.tasks || []).length
    ? true
    : (snapshot.tasks || []).some((task) => task.status !== "COMPLETED" && task.status !== "ERROR");
  report.interceptedBeforeGenerate = !!snapshot?.smokeState?.interceptedBeforeGenerate;
  report.generateClickable = !!snapshot?.smokeState?.generateClickable;
  report.generateDescriptor = snapshot?.smokeState?.generateDescriptor || null;
  report.tasks = snapshot?.tasks || [];
  report.trace = snapshot?.trace || [];
  report.statusHistory = statusHistory;
  report.attempts = Array.from({ length: repeatCount }, (_, index) => summarizeAttempt(report.trace, index + 1));
  report.resultSignals = snapshot?.inspect?.resultSignals || null;
  report.smokeState = snapshot?.smokeState || null;
  report.message = snapshot?.smokeState?.message || "";
  const smokeDetails = {
    mode: report.mode,
    pageUrl: report.pageUrl,
    timedOut: report.timedOut,
    interceptedBeforeGenerate: report.interceptedBeforeGenerate,
    generateClickable: report.generateClickable,
    generateDescriptor: report.generateDescriptor,
    tasks: report.tasks,
    statusHistory: report.statusHistory,
    attempts: report.attempts,
    resultSignals: report.resultSignals,
    smokeState: report.smokeState,
    message: report.message,
    referenceFixture: report.referenceFixture,
  };

  if (smokeMode === "dry-run") {
    if (report.message) {
      console.log(report.message);
    }
    record(
      "real smoke: dry-run intercepted before generate",
      !report.timedOut && report.interceptedBeforeGenerate && report.generateClickable && !!report.generateDescriptor,
      smokeDetails
    );
  } else {
    const trace = report.trace || [];
    const finalTask = report.tasks[0] || null;
    const firstBaseline = traceEvent(trace, (entry) => entry.event === "baseline-captured" && entry.attemptNo === 1);
    const firstRepeatProgress = traceEvent(trace, (entry) => entry.event === "task-repeat-progress" && entry.repeatDone === 1 && entry.repeatCount === repeatCount);
    const firstRepeatProgressIndex = indexOfTrace(trace, (entry) => entry.event === "task-repeat-progress" && entry.repeatDone === 1 && entry.repeatCount === repeatCount);
    const secondPromptClearedIndex = indexOfTrace(trace, (entry) => entry.event === "prompt-cleared" && entry.attemptNo === 2);
    const secondReferencesClearStartIndex = indexOfTrace(trace, (entry) => entry.event === "references-clear-start" && entry.attemptNo === 2);
    const secondReferenceCloseIndex = indexOfTrace(trace, (entry) => entry.event === "reference-close-click" && entry.attemptNo === 2);
    const secondReferencesClearedIndex = indexOfTrace(trace, (entry) => entry.event === "references-cleared" && entry.attemptNo === 2);
    const secondGenerateClickedIndex = indexOfTrace(trace, (entry) => entry.event === "generate-clicked" && entry.attemptNo === 2);
    const completedIndex = indexOfTrace(trace, (entry) => entry.event === "task-completed" && entry.repeatDone === repeatCount);
    const firstAttempt = report.attempts.find((attempt) => attempt.attemptNo === 1) || summarizeAttempt(trace, 1);
    const secondAttempt = report.attempts.find((attempt) => attempt.attemptNo === 2) || summarizeAttempt(trace, 2);
    const sawPendingAfterFirst = report.statusHistory.some((entry) => entry.status === "PENDING" && entry.repeatDone === 1);
    const resultCountIncreasedTwice = Number(report.resultSignals?.totalCount || 0) >= (Number(firstBaseline?.baseline || 0) + 2);
    const noErrors = report.tasks.every((task) => task.status !== "ERROR");
    report.finalVerdict = {
      firstAttemptSubmitted: firstAttempt.generateClicks >= 1,
      firstAttemptBusy: firstAttempt.busySeen >= 1,
      firstAttemptResultIncrease: firstAttempt.resultIncrease >= 1,
      requeuedPending: !!firstRepeatProgress && sawPendingAfterFirst,
      secondAttemptPromptCleared: secondPromptClearedIndex > firstRepeatProgressIndex && secondPromptClearedIndex >= 0,
      secondAttemptReferenceClearStarted: secondReferencesClearStartIndex > firstRepeatProgressIndex && secondReferencesClearStartIndex >= 0,
      secondAttemptReferenceClosed: secondReferenceCloseIndex > firstRepeatProgressIndex && secondReferenceCloseIndex >= 0,
      secondAttemptReferenceCleared: secondReferencesClearedIndex > firstRepeatProgressIndex && secondReferencesClearedIndex >= 0,
      secondAttemptSubmitted: secondAttempt.generateClicks >= 1 && secondGenerateClickedIndex > secondReferencesClearedIndex,
      secondAttemptBusy: secondAttempt.busySeen >= 1,
      secondAttemptResultIncrease: secondAttempt.resultIncrease >= 1,
      finalCompleted: completedIndex >= 0 && finalTask?.status === "COMPLETED" && finalTask?.repeatDone === repeatCount,
      resultCountIncreasedTwice,
      noErrors,
    };
    report.finalVerdict.ok = Object.values(report.finalVerdict).every((value) => value === true);
    record(
      "real smoke: real submit repeat x2 completed with wipe between attempts",
      !report.timedOut && report.finalVerdict.ok,
      {
        ...smokeDetails,
        finalVerdict: report.finalVerdict,
      }
    );
  }

  await evaluatePageFunction(connection, () => {
    const ext = window.RunwayBatchQueueExtension;
    ext.debugConfigureSmokeMode({ mode: "real", prompt: "" });
    ext.debugConfigureRuntime({});
    ext.debugClearStagedFiles();
    return ext.debugGetSmokeState();
  });
  debugLog("runRealSmokeTest:done", {
    timedOut: report.timedOut,
    interceptedBeforeGenerate: report.interceptedBeforeGenerate,
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  debugLog("main:start", { useLocalBrowser: options.useLocalBrowser, realMode: options.realMode, targetUrl: options.targetUrl });
  const report = {
    browserMode: options.useLocalBrowser ? "local" : "raw-cdp-target",
    targetUrl: options.targetUrl,
    synthetic: {},
    real: {},
    realSmoke: {},
  };
  let localBrowserConnection = null;
  let syntheticPage = null;
  let realTargetConnection = null;

  try {
    if (options.useLocalBrowser) {
      localBrowserConnection = await connectBrowser(options);
      const context = await ensureContext(localBrowserConnection.browser);
      syntheticPage = await createSyntheticPage(context);
      await runSyntheticTests(syntheticPage, report.synthetic);
      report.real.skipped = true;
      report.real.reason = "Real CDP page checks are skipped in --local mode.";
      report.realSmoke.skipped = true;
      report.realSmoke.reason = "Real smoke mode only runs against an already-open debug Chrome session.";
    } else {
      report.synthetic.skipped = true;
      report.synthetic.reason = "Synthetic tests run only in --local mode.";
      realTargetConnection = await connectToRealRunwayTarget(options);
      report.realPageSource = "selected-cdp-target";
      report.selectedTarget = summarizeTarget(realTargetConnection.target);
      await runRealPageTests(realTargetConnection.connection, realTargetConnection.target, report.real);
      debugLog("main:realPageTestsComplete", { skipped: !!report.real.skipped });
      if (report.real.skipped) {
        report.realSmoke.skipped = true;
        report.realSmoke.reason = report.real.reason || "Real DOM checks did not reach a testable generate page.";
      } else {
        await runRealSmokeTest(realTargetConnection.connection, realTargetConnection.target, report.realSmoke, {
          mode: options.realMode ? "real" : "dry-run",
          promptText: options.realPrompt,
        });
      }
    }
  } finally {
    debugLog("main:finally");
    if (syntheticPage) {
      await syntheticPage.close().catch(() => {});
    }
    if (localBrowserConnection?.ownedBrowser) {
      await localBrowserConnection.browser.close().catch(() => {});
    }
    if (realTargetConnection) {
      await realTargetConnection.connection.close().catch(() => {});
    }
  }

  const failedTests = [
    ...(report.synthetic.tests || []),
    ...(report.real.tests || []),
    ...(report.realSmoke.tests || []),
  ].filter((test) => !test.ok);

  console.log(JSON.stringify(report, null, 2));
  if (failedTests.length) {
    process.exitCode = 1;
  }
  process.exit(process.exitCode || 0);
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exitCode = 1;
});
