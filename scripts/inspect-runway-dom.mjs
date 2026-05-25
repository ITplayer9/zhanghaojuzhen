import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const DEFAULT_CDP_URL = "http://127.0.0.1:9222";
const DEFAULT_PAGE_HINT = "https://app.runwayml.com/video-tools/teams/sentuless/ai-tools/generate";

function parseArgs(argv) {
  const options = {
    cdpUrl: DEFAULT_CDP_URL,
    pageHint: DEFAULT_PAGE_HINT,
    openModelMenu: false,
    output: "",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--open-model-menu") {
      options.openModelMenu = true;
      continue;
    }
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
      options.output = argv[index + 1];
      index += 1;
    }
  }

  return options;
}

async function connectToRunwayPage({ cdpUrl, pageHint }) {
  const browser = await chromium.connectOverCDP(cdpUrl);
  const context = browser.contexts()[0];
  if (!context) {
    throw new Error("No browser context was exposed by the CDP connection.");
  }

  const candidates = context.pages().filter((candidate) => candidate.url().includes(pageHint));
  const page = candidates.find((candidate) => candidate.url().includes("tool=video")) || candidates[0];
  if (!page) {
    throw new Error("Could not find a Runway page matching: " + pageHint);
  }

  await page.waitForLoadState("domcontentloaded");
  await page.waitForSelector("[role='textbox'][aria-label='Prompt']");
  return { browser, page };
}

async function captureRunwayReport(page) {
  return page.evaluate(() => {
    const normalizeText = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const getRect = (element) => {
      const rect = element.getBoundingClientRect();
      return {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" &&
        style.visibility !== "hidden" &&
        rect.width > 0 &&
        rect.height > 0;
    };
    const describe = (element) => element ? {
      tag: element.tagName.toLowerCase(),
      type: element.getAttribute("type"),
      role: element.getAttribute("role"),
      ariaLabel: element.getAttribute("aria-label"),
      placeholder: element.getAttribute("placeholder"),
      contenteditable: element.getAttribute("contenteditable"),
      text: normalizeText(element.innerText || element.textContent),
      rect: getRect(element),
      outerHTML: element.outerHTML.slice(0, 8000),
    } : null;
    const findButton = (predicate) => Array.from(document.querySelectorAll("button")).find((element) => visible(element) && predicate(element));

    const prompt = document.querySelector("[role='textbox'][aria-label='Prompt'][contenteditable='true']");
    const referenceButton = findButton((element) => normalizeText(element.innerText || element.textContent) === "Reference");
    const modelTrigger = findButton((element) => normalizeText(element.getAttribute("aria-label")) === "Video models");
    const generateButton = findButton((element) => normalizeText(element.innerText || element.textContent) === "Generate");
    const aspectTrigger = findButton((element) => normalizeText(element.getAttribute("aria-label")) === "Aspect ratio");
    const resolutionTrigger = findButton((element) => normalizeText(element.getAttribute("aria-label")) === "Resolution");
    const durationTrigger = findButton((element) => normalizeText(element.getAttribute("aria-label")) === "Duration");
    const fileInput = Array.from(document.querySelectorAll("input[type='file']")).find((element) => {
      const accept = normalizeText(element.getAttribute("accept")).toLowerCase();
      return accept.includes("image") || accept.includes("video");
    });

    const modelListbox = Array.from(document.querySelectorAll("[role='listbox'][aria-label='Video models']")).find(visible);
    const modelOptions = modelListbox
      ? Array.from(modelListbox.querySelectorAll("[role='option']")).map(describe)
      : [];

    return {
      page: {
        title: document.title,
        url: location.href,
      },
      upload: {
        referenceButton: describe(referenceButton),
        fileInput: describe(fileInput),
      },
      prompt: describe(prompt),
      controls: {
        modelTrigger: describe(modelTrigger),
        aspectTrigger: describe(aspectTrigger),
        resolutionTrigger: describe(resolutionTrigger),
        durationTrigger: describe(durationTrigger),
        generateButton: describe(generateButton),
      },
      modelMenu: {
        listbox: describe(modelListbox),
        options: modelOptions,
      },
    };
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { browser, page } = await connectToRunwayPage(options);
  if (options.openModelMenu) {
    const isOpen = await page.locator("[role='listbox'][aria-label='Video models']").count();
    if (!isOpen) {
      await page.locator("button[aria-label='Video models']").click();
      await page.waitForSelector("[role='listbox'][aria-label='Video models']", { timeout: 5000 });
    }
  }

  const report = await captureRunwayReport(page);
  if (options.output) {
    const json = JSON.stringify(report, null, 2);
    const outputPath = path.resolve(options.output);
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, json, "utf8");
    console.log(JSON.stringify({
      outputPath,
      page: report.page,
      promptRole: report.prompt && report.prompt.role,
      modelOptions: report.modelMenu.options.map((option) => option.text),
    }, null, 2));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }

  // A CDP-connected browser may keep the event loop alive even after the read-only
  // inspection succeeds, so disconnect from the transport by exiting explicitly.
  if (browser) {
    process.exit(0);
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exitCode = 1;
});
