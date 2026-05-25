import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, "..");
const contentScriptPath = path.join(workspaceRoot, "extension", "content.js");

const DEFAULT_CDP_URL = "http://127.0.0.1:9222";
const DEFAULT_PAGE_HINT = "https://app.runwayml.com/video-tools/";

function parseArgs(argv) {
  const options = {
    cdpUrl: DEFAULT_CDP_URL,
    pageHint: DEFAULT_PAGE_HINT,
    probePromptWrite: false,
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
    if (value === "--probe-prompt-write") {
      options.probePromptWrite = true;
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

function selectTarget(targets, pageHint) {
  const pages = targets.filter((target) => target.type === "page");
  return pages.find((target) => String(target.url || "").includes(pageHint))
    || pages.find((target) => String(target.url || "").includes("app.runwayml.com/video-tools/"))
    || null;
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

function toExpression(source) {
  return source;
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const targets = await fetchTargets(options.cdpUrl);
  const target = selectTarget(targets, options.pageHint);
  if (!target || !target.webSocketDebuggerUrl) {
    throw new Error(`No CDP page target found for hint: ${options.pageHint}`);
  }

  const contentScriptSource = await fs.readFile(contentScriptPath, "utf8");
  const connection = new CdpConnection(target.webSocketDebuggerUrl);

  await connection.open();
  await connection.send("Runtime.enable");
  await connection.send("Page.enable");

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
      return true;
    })();
  `);

  await evaluateJson(connection, toExpression(contentScriptSource));

  const report = await evaluateJson(connection, `
    (() => {
      const ext = window.RunwayBatchQueueExtension;
      if (!ext) {
        return { error: "RunwayBatchQueueExtension was not injected." };
      }

      const addFake = ({ controlKey, selector, text = "", ariaLabel = "", dataTestId = "", role = "button" }) => {
        const node = document.createElement(role === "button" ? "div" : "button");
        if (role) node.setAttribute("role", role);
        node.textContent = text;
        if (ariaLabel) node.setAttribute("aria-label", ariaLabel);
        if (dataTestId) node.setAttribute("data-testid", dataTestId);
        if (controlKey === "generate") node.setAttribute("data-soft-disabled", "false");
        Object.assign(node.style, {
          position: "fixed",
          left: "24px",
          top: "24px",
          width: "160px",
          height: "44px",
          zIndex: "2147483000",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#33415c",
          color: "#fff",
        });
        document.body.appendChild(node);
        const ok = ext.debugControlMatchesSelector(controlKey, selector, { allowDisabled: true });
        node.remove();
        return ok;
      };

      return {
        page: {
          title: document.title,
          url: location.href,
        },
        inspect: ext.inspect(),
        uploadInput: ext.debugFindUploadInput(),
        candidates: {
          reference: ext.debugCollectControlCandidates("reference", { allowDisabled: true }),
          model: ext.debugCollectControlCandidates("model", { allowDisabled: true }),
          aspect: ext.debugCollectControlCandidates("aspect", { allowDisabled: true }),
          resolution: ext.debugCollectControlCandidates("resolution", { allowDisabled: true }),
          duration: ext.debugCollectControlCandidates("duration", { allowDisabled: true }),
          generate: ext.debugCollectControlCandidates("generate", { allowDisabled: true }),
        },
        fakeChecks: {
          modelRoleFakeIgnored: addFake({
            controlKey: "model",
            selector: "button[aria-label='Video models'][data-testid='select-base-model']",
            text: "Seedance 2.0",
            ariaLabel: "Video models",
            dataTestId: "select-base-model",
            role: "button",
          }),
          aspectRoleFakeIgnored: addFake({
            controlKey: "aspect",
            selector: "button[aria-label='Aspect ratio']",
            text: "16:9",
            ariaLabel: "Aspect ratio",
            role: "button",
          }),
          resolutionRoleFakeIgnored: addFake({
            controlKey: "resolution",
            selector: "button[aria-label='Resolution']",
            text: "720p",
            ariaLabel: "Resolution",
            role: "button",
          }),
          durationRoleFakeIgnored: addFake({
            controlKey: "duration",
            selector: "button[aria-label='Duration']",
            text: "10s",
            ariaLabel: "Duration",
            role: "button",
          }),
          generateRoleFakeIgnored: addFake({
            controlKey: "generate",
            selector: "button[data-soft-disabled], [role='button'][data-soft-disabled]",
            text: "Generate",
            role: "button",
          }),
        },
      };
    })();
  `);

  if (options.probePromptWrite) {
    report.promptWriteProbe = await evaluateJson(connection, `
      (() => {
        const ext = window.RunwayBatchQueueExtension;
        const prompt = ext.findPromptInput();
        if (!prompt) {
          return { ok: false, reason: "Prompt input not found." };
        }

        const readPrompt = () => String(prompt.innerText || prompt.textContent || "").replace(/\\s+/g, " ").trim();
        const original = readPrompt();

        ext.setReactInputValue(prompt, "Codex prompt probe");
        const afterWrite = readPrompt();
        ext.setReactInputValue(prompt, original);
        const afterRestore = readPrompt();

        return {
          ok: afterWrite === "Codex prompt probe" && afterRestore === original,
          original,
          afterWrite,
          afterRestore,
        };
      })();
    `);
  }

  console.log(JSON.stringify(report, null, 2));
  await connection.close();
  process.exit(0);
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exitCode = 1;
});
