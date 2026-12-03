// 見えている文字が読み上げ名に含まれること（WCAG 2.5.3 Label in Name）を、
// Lighthouse と同じ axe の label-content-name-mismatch ルールと、aria-label の直接比較で確かめる。
// 先に `npm run build && npm start` でサーバーを立ててから `npm run test:label-in-name`。
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chromium } from "playwright";

// cspell:ignore labelledby
const BASE = process.env.BASE_URL || "http://localhost:3000";
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const RULE = "label-content-name-mismatch";
const PATHS = [
  "/",
  "/#about",
  "/#projects",
  "/#contact",
  "/projects/drill",
  "/projects/sonta-kun",
  "/projects/cutting-works",
  "/projects/discord-role-bot",
  "/projects/burst-style",
  "/no-such-page",
];
const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
];

/** aria-label を持つ操作要素のうち、見えている文字が読み上げ名に入っていないもの */
function findMismatches() {
  const normalize = (text) =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const isShown = (element) =>
    element.checkVisibility({ visibilityProperty: true }) &&
    !element.closest(".sr-only");
  const visibleText = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const parts = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (isShown(node.parentElement)) parts.push(node.textContent);
    }
    return normalize(parts.join(" "));
  };
  const selector = ["button", "a", "[role=button]", "[role=link]"]
    .map((s) => `${s}[aria-label]`)
    .join(",");
  return [...document.querySelectorAll(selector)]
    .filter(isShown)
    .map((element) => ({
      visible: visibleText(element),
      label: element.getAttribute("aria-label"),
    }))
    .filter(({ visible, label }) => !normalize(label).includes(visible));
}

const browser = await chromium.launch({ args: ["--disable-3d-apis"] });
const failures = new Set();
let videoButtons = 0;

try {
  for (const locale of ["en", "ja"]) {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport,
        reducedMotion: "reduce",
      });
      await context.addCookies([
        { name: "burst-style-locale", value: locale, url: BASE },
      ]);
      await context.addInitScript((value) => {
        localStorage.setItem("burst-style-locale", value);
      }, locale);

      for (const path of PATHS) {
        const label = `${locale} ${viewport.width}px ${path}`;
        const page = await context.newPage();
        await page.goto(BASE + path, { waitUntil: "load" });
        await page.waitForFunction(
          (value) => document.documentElement.lang === value,
          locale,
        );
        // 画面内に入ってから読み込まれる部品（デモなど）を出し切る
        for (let step = 0; step < 40; step++) {
          await page.mouse.wheel(0, viewport.height);
          await page.waitForTimeout(50);
        }
        await page.waitForTimeout(500);
        if (path === "/#about") {
          videoButtons += await page
            .locator("#about button", { hasText: "Play Video" })
            .count();
        }

        await page.addScriptTag({ path: AXE });
        const violations = await page.evaluate(async (rule) => {
          const result = await window.axe.run(document, {
            runOnly: { type: "rule", values: [rule] },
          });
          return result.violations.flatMap((v) => v.nodes.map((n) => n.html));
        }, RULE);
        for (const html of violations) {
          failures.add(`[axe] ${locale} ${path}: ${html.slice(0, 160)}`);
        }
        for (const m of await page.evaluate(findMismatches)) {
          failures.add(
            `[label] ${locale} ${path}: visible "${m.visible.slice(0, 60)}" / name "${m.label}"`,
          );
        }
        await page.close();
        console.log(`checked ${label}`);
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
}

// About の動画ボタンが調べられていないと素通りになるので、存在も確かめる
assert.ok(videoButtons > 0, "no video button was checked");
assert.equal(failures.size, 0, `label in name:\n${[...failures].join("\n")}`);
console.log("label-in-name tests passed");
