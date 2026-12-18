// Home の最初の画面が「Hello, I'm Eric Kei.」だけで、カードの背景・枠・影を敷いていないことを確かめる。
// 英語・日本語、PC 幅・スマホ幅のそれぞれで見る。
// 先に `npm run build && npm start` でサーバーを立ててから `npm run test:hero-intro`。
import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const DESKTOP = { width: 1280, height: 800 };
const MOBILE = { width: 390, height: 844 };
const LOCALE_KEY = "burst-style-locale";

// 3D は対象外。ヘッドレスで重くならないように切る
const browser = await chromium.launch({ args: ["--disable-3d-apis"] });

try {
  for (const locale of ["en", "ja"]) {
    for (const [label, viewport] of [
      ["desktop", DESKTOP],
      ["mobile", MOBILE],
    ]) {
      const page = await browser.newPage({ viewport });
      await page.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [LOCALE_KEY, locale],
      );
      await page.goto(BASE + "/", { waitUntil: "load" });
      await page.waitForFunction(
        (lang) => document.documentElement.lang === lang,
        locale,
      );

      // 挨拶の領域（スキル一覧のカルーセルより前）に出る文字は挨拶だけ
      const greeting = page.locator("#top h1");
      await greeting.waitFor();
      const text = (await greeting.innerText()).replace(/\s+/g, " ").trim();
      assert.match(text, /^> Hello, I'm Eric Kei\. ?_?$/, `${locale} ${label}`);

      const top = await page.locator("#top").innerText();
      for (const gone of [
        "ESTABLISHING",
        "Burst Style",
        "/Enter",
        "~/home",
        "tty0",
      ]) {
        assert.ok(!top.includes(gone), `${locale} ${label}: no "${gone}"`);
      }

      // 挨拶を包む要素にカードの見た目（背景・枠・角丸・影）が無い
      const box = await page.$eval(".hero-greeting", (el) => {
        const s = getComputedStyle(el);
        return {
          background: s.backgroundColor,
          border: s.borderTopWidth,
          radius: s.borderTopLeftRadius,
          shadow: s.boxShadow,
          panel: el.closest(".instrument-panel") !== null,
        };
      });
      assert.deepEqual(
        box,
        {
          background: "rgba(0, 0, 0, 0)",
          border: "0px",
          radius: "0px",
          shadow: "none",
          panel: false,
        },
        `${locale} ${label}: no card`,
      );

      // 見出しが横にはみ出さない
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      assert.equal(overflow, false, `${locale} ${label}: no horizontal scroll`);

      console.log(`ok ${locale} ${label}: greeting only, no card`);
      await page.close();
    }
  }
} finally {
  await browser.close();
}
