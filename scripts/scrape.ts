import { existsSync, readFileSync } from "node:fs";
import { openDatabase, defaultDatabasePath } from "../lib/db.ts";
import { monthsAgo, toStatement, type ScrapedAccount } from "../lib/scrape-map.ts";
import { sqliteSql } from "../lib/sql.ts";
import { importFile } from "../lib/store.ts";

type ScrapeResult = {
  success: boolean;
  accounts?: ScrapedAccount[];
  errorType?: string;
  errorMessage?: string;
};

const ENV_PATH = new URL("../.env.scrapers", import.meta.url);

function loadEnv(path: URL): Record<string, string> {
  if (!existsSync(path)) return {};
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value) values[key] = value;
  }
  return values;
}

function required(env: Record<string, string>, keys: string[]): Record<string, string> | null {
  const picked: Record<string, string> = {};
  for (const key of keys) {
    const value = process.env[key] || env[key];
    if (!value) return null;
    picked[key] = value;
  }
  return picked;
}

const chrome = ["/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => existsSync(path));
const showBrowser = Boolean(process.env.DISPLAY);

// Max is not here: since israeli-bank-scrapers 6.13.2 it logs in through Max's web API, not this page.
const loginUrl = {
  discount: "https://start.telebank.co.il/login/#/LOGIN_PAGE",
} as const;

const progressText: Record<string, string> = {
  INITIALIZING: "starting Chrome",
  START_SCRAPING: "starting the scrape",
  LOGGING_IN: "submitting the login form",
  LOGIN_SUCCESS: "signed in, downloading transactions",
  LOGIN_FAILED: "the site rejected the login",
  CHANGE_PASSWORD: "the site asked for a new password",
  END_SCRAPING: "download finished",
  TERMINATING: "closing Chrome",
};

function clock(): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
}

function log(scope: string, message: string, error = false): void {
  const line = `${clock()} ${scope}: ${message}`;
  if (error) console.error(line);
  else console.log(line);
}

function since(started: number): string {
  return `${Math.round((Date.now() - started) / 1000)}s`;
}

function publicError(message: string): string {
  const stripped = message.replace(/https?:\/\/\S+/g, (url) => {
    try {
      const parsed = new URL(url);
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return "a url";
    }
  });
  return stripped.length > 300 ? `${stripped.slice(0, 300)}…` : stripped;
}

function stillWorking(scope: string, started: number, message: string): () => void {
  const timer = setInterval(() => {
    log(scope, `${message} (${since(started)})`);
  }, 15_000);
  timer.unref();
  return () => clearInterval(timer);
}

function botWall(title: string, url: string): boolean {
  return /radware|captcha|anomaly detected/i.test(title) || /radware/i.test(url);
}

async function siteBlocked(companyId: keyof typeof loginUrl): Promise<boolean> {
  const started = Date.now();
  log(companyId, showBrowser ? "opening a Chrome window to check the login page" : "opening Chrome to check the login page");
  const stop = stillWorking(companyId, started, "still waiting for the login page");
  const puppeteer = (await import("puppeteer")).default;
  const browser = await puppeteer.launch({
    headless: !showBrowser,
    ...(chrome ? { executablePath: chrome } : {}),
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
    timeout: 60_000,
  });
  try {
    const page = await browser.newPage();
    log(companyId, "Chrome is open, loading the login page");
    await page.goto(loginUrl[companyId], { waitUntil: "domcontentloaded", timeout: 30_000 });
    log(companyId, "page responded, waiting a few seconds for it to settle");
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    const blocked = botWall(await page.title(), page.url());
    log(
      companyId,
      blocked
        ? `bot check instead of the login form (${since(started)}). No password was sent.`
        : `login page is up (${since(started)})`,
      blocked,
    );
    return blocked;
  } finally {
    stop();
    await browser.close();
  }
}

async function scrape(companyId: "discount" | "max", credentials: Record<string, string>): Promise<ScrapeResult> {
  const { CompanyTypes, createScraper } = await import("israeli-bank-scrapers");
  const scraper = createScraper({
    companyId: CompanyTypes[companyId],
    startDate: monthsAgo(3, new Date()),
    showBrowser,
    combineInstallments: false,
    futureMonthsToScrape: 0,
    timeout: 120_000,
    defaultTimeout: 120_000,
    ...(chrome ? { executablePath: chrome } : {}),
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  scraper.onProgress((_id, payload) => {
    log(companyId, progressText[payload.type] ?? payload.type);
  });
  return scraper.scrape(credentials);
}

async function main() {
  const env = loadEnv(ENV_PATH);
  const jobs: Array<{ companyId: "discount" | "max"; credentials: Record<string, string> }> = [];
  const discount = required(env, ["DISCOUNT_ID", "DISCOUNT_PASSWORD", "DISCOUNT_NUM"]);
  if (discount) {
    jobs.push({
      companyId: "discount",
      credentials: { id: discount.DISCOUNT_ID, password: discount.DISCOUNT_PASSWORD, num: discount.DISCOUNT_NUM },
    });
  }
  const max = required(env, ["MAX_USERNAME", "MAX_PASSWORD"]);
  if (max) {
    jobs.push({
      companyId: "max",
      credentials: { username: max.MAX_USERNAME, password: max.MAX_PASSWORD },
    });
  }
  const start = monthsAgo(3, new Date()).toISOString().slice(0, 10);
  log("scrape", `last 3 months, from ${start}`);
  log("scrape", chrome ? `browser ${chrome}` : "browser bundled with the scraper");
  log("scrape", showBrowser ? "a Chrome window stays open while this runs" : "Chrome stays hidden");
  if (!discount) log("discount", "skipped. Add DISCOUNT_ID, DISCOUNT_PASSWORD, and DISCOUNT_NUM to .env.scrapers.");
  if (!max) log("max", "skipped. Add MAX_USERNAME and MAX_PASSWORD to .env.scrapers.");
  if (!jobs.length) {
    log("scrape", "nothing to fetch. See scrapers.env.example.", true);
    process.exitCode = 1;
    return;
  }

  const db = sqliteSql(openDatabase(defaultDatabasePath()));
  for (const job of jobs) {
    const started = Date.now();
    try {
      if (job.companyId in loginUrl && (await siteBlocked(job.companyId as keyof typeof loginUrl))) {
        process.exitCode = 1;
        continue;
      }
      log(job.companyId, "signing in and downloading");
      const stop = stillWorking(job.companyId, started, "still working");
      let result: ScrapeResult;
      try {
        result = await scrape(job.companyId, job.credentials);
      } finally {
        stop();
      }
      if (!result.success || !result.accounts) {
        const detail = [result.errorType, result.errorMessage].filter(Boolean).join(" ");
        log(job.companyId, `failed: ${publicError(detail || "unknown error")} (${since(started)})`, true);
        process.exitCode = 1;
        continue;
      }
      const statement = toStatement(job.companyId, result.accounts);
      log(job.companyId, `saving ${statement.transactions.length} transactions`);
      const imported = await importFile(db, Buffer.from(JSON.stringify(statement)), `${job.companyId}-scrape.json`);
      if (imported.duplicate_file) {
        log(job.companyId, `no change since the last scrape, all ${statement.transactions.length} transactions already saved (${since(started)})`);
        continue;
      }
      log(
        job.companyId,
        `${result.accounts.length} accounts, ${imported.parsed} rows read, ${imported.inserted} new, ${imported.skipped_duplicates} already saved (${since(started)})`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      log(job.companyId, `failed: ${publicError(message)} (${since(started)})`, true);
      process.exitCode = 1;
    }
  }
}

await main();
