import { mkdir } from "node:fs/promises";
import { devices, webkit } from "playwright";

import { artworkSvg, nowPlaying, respond } from "./fixtures.mjs";

const base = process.env.BASE_URL ?? "http://127.0.0.1:4173";
const out = process.env.OUT_DIR ?? "e2e/out";

const pages = [
  ["home", "/"],
  ["pull", "/", { action: "pull" }],
  ["home-scrolled", "/", { scroll: 700 }],
  ["library", "/library"],
  ["library-albums", "/library?view=albums"],
  ["library-artists", "/library?view=artists"],
  ["library-tracks", "/library?view=tracks"],
  ["library-genres", "/library?view=genres"],
  ["search", "/search"],
  ["search-results", "/search?q=ken"],
  ["album", "/albums/al0"],
  ["album-scrolled", "/albums/al0", { scroll: 500 }],
  ["artist", "/artists/ar0"],
  ["playlists", "/playlists"],
  ["playlist", "/playlists/pl0"],
  ["favorites", "/favorites"],
  ["history", "/history"],
  ["profile", "/profile"],
  ["profile-2", "/profile", { scroll: 600 }],
  ["profile-3", "/profile", { scroll: 1200 }],
  ["profile-4", "/profile", { scroll: 1800 }],
  ["upload", "/upload"],
  ["admin", "/admin"],
  ["admin-libraries", "/admin", { tab: "Библиотеки" }],
  ["admin-storages", "/admin", { tab: "Хранилища" }],
  ["admin-users", "/admin", { tab: "Пользователи" }],
  ["admin-audit", "/admin", { tab: "Журнал" }],
  ["admin-roles", "/admin/roles"],
  ["admin-tags", "/admin/tags"],
  ["player", "/", { action: "player" }],
  ["player-queue", "/", { action: "queue" }],
  ["track-menu", "/albums/al0", { action: "menu" }],
  ["library-scrolled", "/library", { scroll: 400 }],
  ["artist-scrolled", "/artists/ar0", { scroll: 450 }],
];

const targets = [
  { name: "iphone", device: devices["iPhone 15 Pro"], themes: ["dark", "light"], only: null },
  {
    name: "desktop",
    device: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    themes: ["dark", "light"],
    only: ["home", "library-albums", "album", "player", "player-queue", "playlist", "track-menu"],
  },
  {
    name: "desktop-xl",
    device: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
    themes: ["dark"],
    only: ["player", "player-queue"],
  },
];

async function route(context) {
  await context.route("**/api/**", async (request) => {
    const url = new URL(request.request().url());
    if (url.pathname.startsWith("/api/v1/artwork/") || url.pathname.endsWith("/artwork")) {
      await request.fulfill({ contentType: "image/svg+xml", body: artworkSvg(url.pathname) });
      return;
    }
    if (url.pathname.startsWith("/api/v1/stream/")) {
      await request.fulfill({ status: 404, body: "" });
      return;
    }
    if (request.request().method() !== "GET") {
      await request.fulfill({ status: 204, body: "" });
      return;
    }
    const { body, total } = respond(url.pathname, url.searchParams);
    await request.fulfill({
      contentType: "application/json",
      headers: total !== undefined ? { "X-Total-Count": String(total) } : {},
      body: JSON.stringify(body),
    });
  });
}

async function scrollBy(page, amount) {
  await page.evaluate((value) => {
    const candidates = [document.scrollingElement, ...document.querySelectorAll("main, [data-scroll-root]")];
    for (const element of candidates) {
      if (element && element.scrollHeight > element.clientHeight + 10) {
        element.scrollTop = value;
      }
    }
    window.scrollTo(0, value);
  }, amount);
  await page.waitForTimeout(700);
}

async function shoot(browser, target, theme) {
  const context = await browser.newContext({
    ...target.device,
    colorScheme: theme,
    serviceWorkers: "block",
    locale: "ru-RU",
  });
  await context.addInitScript(
    ([selectedTheme, player]) => {
      localStorage.setItem("mc-theme", selectedTheme);
      localStorage.setItem(
        "mc-player",
        JSON.stringify({ state: { ...player, volume: 0.8, shuffle: false, repeat: "off" }, version: 0 }),
      );
    },
    [theme, nowPlaying],
  );
  await route(context);
  const page = await context.newPage();
  page.on("pageerror", (error) => console.log(`[${target.name}/${theme}] pageerror: ${error.message}`));

  for (const [name, path, options = {}] of pages) {
    if (target.only && !target.only.includes(name)) {
      continue;
    }
    try {
      await page.goto(base + path, { waitUntil: "networkidle" });
      await page.waitForTimeout(600);
      if (options.tab) {
        await page.locator("button", { hasText: options.tab }).first().click({ timeout: 5000 });
        await page.waitForTimeout(500);
      }
      if (options.scroll) {
        await scrollBy(page, options.scroll);
      }
      if (options.action === "player" || options.action === "queue") {
        await page
          .locator('[aria-label="Открыть плеер"]:visible, [aria-label="Развернуть плеер"]:visible')
          .first()
          .click({ timeout: 5000 });
        await page.waitForTimeout(900);
        if (options.action === "queue") {
          await page
            .locator('[aria-label="Очередь"]:visible, button:has-text("Очередь"):visible')
            .last()
            .click({ timeout: 5000 });
          await page.waitForTimeout(600);
        }
      }
      if (options.action === "menu") {
        const trigger = page.locator('[aria-label="Действия с треком"]:visible').nth(1);
        await trigger.scrollIntoViewIfNeeded();
        await page.waitForTimeout(400);
        await trigger.click({ timeout: 5000 });
        const opened = await page
          .locator('[role="menu"]')
          .waitFor({ state: "visible", timeout: 3000 })
          .then(() => true)
          .catch(() => false);
        if (!opened) {
          console.log(`[${target.name}/${theme}/${name}] menu did not open`);
        }
        await page.waitForTimeout(400);
        await page.waitForTimeout(500);
      }
      if (options.action === "pull") {
        const result = await page.evaluate(async () => {
          const main = document.querySelector("main");
          if (!main) {
            return "no main";
          }
          const fire = (type, y) => {
            const event = new Event(type, { bubbles: true, cancelable: true });
            const point = [{ identifier: 1, target: main, clientX: 200, clientY: y }];
            Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : point });
            Object.defineProperty(event, "changedTouches", { value: point });
            main.dispatchEvent(event);
          };
          window.__mcFire = fire;
          fire("touchstart", 200);
          for (let step = 1; step <= 10; step += 1) {
            fire("touchmove", 200 + step * 20);
            await new Promise((resolve) => setTimeout(resolve, 16));
          }
          return "ok";
        });
        console.log(`[${target.name}/${theme}/${name}] pull: ${result}`);
        await page.waitForTimeout(150);
        await page.screenshot({ path: `${out}/${target.name}-${theme}-${name}-pulling.png` });
        await page.evaluate(() => window.__mcFire("touchend", 400));
        await page.waitForTimeout(200);
      }
      await page.screenshot({ path: `${out}/${target.name}-${theme}-${name}.png` });
      const overflow = await page.evaluate(() => {
        const width = document.documentElement.clientWidth;
        const roots = [document.scrollingElement, ...document.querySelectorAll("main")];
        const wide = roots
          .filter((element) => element && element.scrollWidth > element.clientWidth + 1)
          .map((element) => `${element.tagName.toLowerCase()} scrollWidth=${element.scrollWidth}`);
        const offenders = [];
        for (const element of document.querySelectorAll("main *")) {
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 || rect.right <= width + 1) {
            continue;
          }
          let parent = element.parentElement;
          let scroller = false;
          while (parent && parent.tagName !== "MAIN") {
            const style = getComputedStyle(parent);
            if (["auto", "scroll", "hidden", "clip"].includes(style.overflowX)) {
              scroller = true;
              break;
            }
            parent = parent.parentElement;
          }
          if (!scroller) {
            offenders.push(`${element.tagName.toLowerCase()}.${String(element.className).slice(0, 70)} right=${Math.round(rect.right)}`);
          }
        }
        return [...wide, ...offenders.slice(-4)];
      });
      if (overflow.length > 0) {
        console.log(`[${target.name}/${theme}/${name}] horizontal overflow: ${overflow.join(" | ")}`);
      }
    } catch (error) {
      console.log(`[${target.name}/${theme}/${name}] failed: ${error.message.split("\n")[0]}`);
    }
  }
  await context.close();
}

async function recordScroll(browser) {
  const context = await browser.newContext({
    ...devices["iPhone 15 Pro"],
    colorScheme: "dark",
    serviceWorkers: "block",
    recordVideo: { dir: `${out}/video`, size: { width: 393, height: 659 } },
  });
  await context.addInitScript((player) => {
    localStorage.setItem("mc-theme", "dark");
    localStorage.setItem(
      "mc-player",
      JSON.stringify({ state: { ...player, volume: 0.8, shuffle: false, repeat: "off" }, version: 0 }),
    );
  }, nowPlaying);
  await route(context);
  const page = await context.newPage();
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const scrollTo = (value) =>
    page.evaluate((top) => document.querySelector("main")?.scrollTo({ top, behavior: "smooth" }), value);
  await scrollTo(600);
  await page.waitForTimeout(1500);
  await scrollTo(300);
  await page.waitForTimeout(1500);
  await page.goto(`${base}/library`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  await page.locator('[aria-label="Открыть плеер"]').first().click();
  await page.waitForTimeout(1200);
  await page.locator('[aria-label="Свернуть плеер"]').first().click();
  await page.waitForTimeout(1000);
  await context.close();
}

await mkdir(out, { recursive: true });
const browser = await webkit.launch();
for (const target of targets) {
  for (const theme of target.themes) {
    await shoot(browser, target, theme);
  }
}
await recordScroll(browser).catch((error) => console.log(`video failed: ${error.message.split("\n")[0]}`));
await browser.close();
