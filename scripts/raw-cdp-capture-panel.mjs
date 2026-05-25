import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, "..");
const contentScriptPath = path.join(workspaceRoot, "extension", "content.js");
const contentStylePath = path.join(workspaceRoot, "extension", "content.css");

const DEFAULT_CDP_URL = "http://127.0.0.1:9222";
const DEFAULT_PAGE_HINT = "https://app.runwayml.com/video-tools/";
const DEFAULT_OUTPUT_PATH = path.join(workspaceRoot, "output", "runway-panel-live.png");

function parseArgs(argv) {
  const options = {
    cdpUrl: DEFAULT_CDP_URL,
    pageHint: DEFAULT_PAGE_HINT,
    outputPath: DEFAULT_OUTPUT_PATH,
    panelLeft: null,
    panelTop: null,
    mode: "live",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--cdp-url") {
      options.cdpUrl = argv[index + 1];
      index += 1;
      continue;
    }
    if (value === "--page-hint") {
      options.pageHint = argv[index + 1];
      index += 1;
      continue;
    }
    if (value === "--output") {
      options.outputPath = path.resolve(argv[index + 1]);
      index += 1;
      continue;
    }
    if (value === "--panel-left") {
      options.panelLeft = Number(argv[index + 1]);
      index += 1;
      continue;
    }
    if (value === "--panel-top") {
      options.panelTop = Number(argv[index + 1]);
      index += 1;
      continue;
    }
    if (value === "--preview") {
      options.mode = "preview";
      continue;
    }
    if (value === "--live") {
      options.mode = "live";
    }
  }

  return options;
}

async function fetchTargets(cdpUrl) {
  const response = await fetch(`${cdpUrl}/json/list`);
  if (!response.ok) {
    throw new Error(`Failed to fetch CDP target list: ${response.status} ${response.statusText}`);
  }
  return response.json();
}

function scoreTarget(target, pageHint) {
  const url = String(target?.url || "");
  if (String(target?.type || "") !== "page" || !url) {
    return -1;
  }

  let score = 0;
  if (url.includes(pageHint)) score += 400;
  if (url.includes("app.runwayml.com/video-tools/")) score += 240;
  if (url.includes("/ai-tools/generate")) score += 180;
  if (url.includes("tool=video")) score += 120;
  if (!url.includes("/login")) score += 240;
  if (url.includes("sessionId=")) score += 30;
  return score;
}

function selectTarget(targets, pageHint) {
  const ranked = targets
    .map((target) => ({
      target,
      score: scoreTarget(target, pageHint),
    }))
    .filter((entry) => entry.score >= 0)
    .sort((left, right) => right.score - left.score);
  return ranked[0]?.target || null;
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
      this.ws.addEventListener("close", () => resolve(), { once: true });
      this.ws.close();
    });
  }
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

function escapeForTemplateLiteral(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${");
}

function buildBootstrapExpression(options) {
  const requestedPanelLeft = Number.isFinite(options.panelLeft) ? options.panelLeft : null;
  const requestedPanelTop = Number.isFinite(options.panelTop) ? options.panelTop : null;
  const mode = options.mode === "preview" ? "preview" : "live";

  return `
    (async () => {
      const ext = window.RunwayBatchQueueExtension;
      if (!ext) {
        return { ok: false, reason: "Panel bootstrap failed." };
      }

      if (${JSON.stringify(mode)} === "preview") {
        ext.debugStageSyntheticFiles([
          { name: "demo-a.png", content: "demo-a", type: "image/png" },
          { name: "demo-b.jpg", content: "demo-b", type: "image/jpeg" },
          { name: "demo-c.png", content: "demo-c", type: "image/png" }
        ], { replace: true });

        const stagedFiles = ext.debugGetStagedFiles().files || [];
        if (stagedFiles[0]) {
          ext.debugUpdateStagedFileAlias(stagedFiles[0].id, "test-ref");
        }
        if (stagedFiles[1]) {
          ext.debugUpdateStagedFileAlias(stagedFiles[1].id, "cafe-shot");
        }

        ext.debugReplaceTasks([
          {
            prompt: "示例 Prompt A",
            selectedEntryIds: stagedFiles[0] && stagedFiles[1] ? [stagedFiles[0].id, stagedFiles[1].id] : [],
            selectedParams: {
              model: "Seedance 2.0",
              aspect: "16:9",
              resolution: "720p",
              duration: "15s"
            }
          },
          {
            prompt: "示例 Prompt B",
            selectedEntryIds: stagedFiles[2] ? [stagedFiles[2].id] : [],
            selectedParams: {
              model: "Gen-4.5",
              aspect: "9:16",
              resolution: "1080p",
              duration: "10s"
            }
          }
        ]);

        ext.panel.setBanner("Preview only, will not submit.", "info");
      } else {
        ext.debugConfigureSmokeMode({ mode: "real", prompt: "" });
        ext.debugClearTrace();
        ext.debugClearStagedFiles();
        ext.debugReplaceTasks([]);
        await ext.debugSyncParameterOptions({ includeModelOptions: true });
        ext.panel.setBanner("Live panel injected. You can edit tasks and test the real workflow.", "info");
      }

      const requestedPanelLeft = ${requestedPanelLeft === null ? "null" : requestedPanelLeft};
      const requestedPanelTop = ${requestedPanelTop === null ? "null" : requestedPanelTop};
      if (requestedPanelLeft !== null && requestedPanelTop !== null && typeof ext.panel.applyPanelPosition === "function") {
        ext.panel.applyPanelPosition({
          left: requestedPanelLeft,
          top: requestedPanelTop,
        });
      }

      if (ext.panel.refs.panelBody) {
        ext.panel.refs.panelBody.scrollTop = 0;
      }

      await new Promise((resolve) => window.setTimeout(resolve, 320));

      const rect = document.getElementById("rcq-root")?.getBoundingClientRect();
      return {
        ok: !!rect,
        mode: ${JSON.stringify(mode)},
        pageTitle: document.title,
        pageUrl: location.href,
        pageParameters: typeof ext.readPageParameterValues === "function" ? ext.readPageParameterValues() : null,
        stagedFiles: typeof ext.debugGetStagedFiles === "function" ? ext.debugGetStagedFiles() : null,
        tasks: typeof ext.debugGetTasks === "function" ? ext.debugGetTasks() : [],
        panelRect: rect ? {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        } : null,
      };
    })();
  `;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const targets = await fetchTargets(options.cdpUrl);
  const target = selectTarget(targets, options.pageHint);
  if (!target || !target.webSocketDebuggerUrl) {
    throw new Error(`No CDP page target found for hint: ${options.pageHint}`);
  }

  const contentScriptSource = await fs.readFile(contentScriptPath, "utf8");
  const contentStyleSource = await fs.readFile(contentStylePath, "utf8");
  const connection = new CdpConnection(target.webSocketDebuggerUrl);

  await connection.open();
  await connection.send("Runtime.enable");
  await connection.send("Page.enable");
  await connection.send("Page.bringToFront");

  await evaluateJson(connection, `
    (() => {
      try {
        delete window.RunwayBatchQueueExtension;
      } catch (error) {
        window.RunwayBatchQueueExtension = undefined;
      }

      const panel = document.getElementById("rcq-root");
      if (panel) {
        panel.remove();
      }

      const existingStyle = document.getElementById("codex-rcq-style");
      if (existingStyle) {
        existingStyle.remove();
      }

      return true;
    })();
  `);

  await evaluateJson(connection, `
    (() => {
      const style = document.createElement("style");
      style.id = "codex-rcq-style";
      style.textContent = \`${escapeForTemplateLiteral(contentStyleSource)}\`;
      document.documentElement.appendChild(style);
      return true;
    })();
  `);

  await evaluateJson(connection, contentScriptSource);
  const overlayState = await evaluateJson(connection, buildBootstrapExpression(options));

  const screenshot = await connection.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
  });

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await fs.writeFile(options.outputPath, Buffer.from(screenshot.data, "base64"));

  console.log(JSON.stringify({
    outputPath: options.outputPath,
    page: {
      title: target.title,
      url: target.url,
    },
    overlayState,
  }, null, 2));

  await connection.close();
  process.exit(0);
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exitCode = 1;
});
