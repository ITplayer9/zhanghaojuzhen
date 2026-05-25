import { chromium } from "playwright-core";

const cdpUrl = process.argv[2] || "http://127.0.0.1:9222";

async function main() {
  const browser = await chromium.connectOverCDP(cdpUrl);
  const contexts = browser.contexts();
  const report = [];

  for (const [contextIndex, context] of contexts.entries()) {
    const pages = context.pages();
    for (const [pageIndex, page] of pages.entries()) {
      let title = "";
      try {
        title = await page.title();
      } catch (error) {
        title = `ERROR: ${error instanceof Error ? error.message : String(error)}`;
      }

      report.push({
        contextIndex,
        pageIndex,
        url: page.url(),
        title,
      });
    }
  }

  console.log(JSON.stringify({ contextCount: contexts.length, pages: report }, null, 2));
  process.exit(0);
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exitCode = 1;
});
