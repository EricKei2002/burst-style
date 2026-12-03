import assert from "node:assert/strict";
import { HOME_SECTIONS } from "./homeSections";
import { buildSiteCopy } from "./siteCopy";

// スマホでは tagline1 と tagline2 の間の <br> が出ない。英語は空白でつなぎ、和文は句点の後に空けない
const en = buildSiteCopy("en").hero;
const ja = buildSiteCopy("ja").hero;

assert.equal(en.taglineSeparator, " ");
assert.equal(ja.taglineSeparator, "");
assert.ok(
  (en.tagline1 + en.taglineSeparator + en.tagline2).includes("experiences. As"),
  "EN: sentences are separated by a space",
);
assert.ok(
  (ja.tagline1 + ja.taglineSeparator + ja.tagline2).includes("形にする。Web"),
  "JA: no space after the full stop",
);

// ヘッダーと下部タブの項目はセクション（キー 1〜4・番号 01/04）と一対一。作品一覧への項目は置かない
for (const locale of ["en", "ja"] as const) {
  assert.deepEqual(
    Object.keys(buildSiteCopy(locale).header.tabShort),
    [...HOME_SECTIONS],
    `${locale}: one tab per section`,
  );
}

// 見えている文字がある操作は、読み上げ名がその文字で始まる（WCAG 2.5.3 Label in Name）
for (const locale of ["en", "ja"] as const) {
  const { demos, about, projects } = buildSiteCopy(locale);
  const pairs: [visible: string, name: string][] = [
    [demos.csharp.tabDesign, demos.csharp.designTabAria],
    [demos.csharp.tabSource, demos.csharp.sourceTabAria],
    ["C", demos.csharp.clearAria],
    [demos.todo.tabPreview, demos.todo.previewTabAria],
    [demos.todo.tabCode, demos.todo.codeTabAria],
    [demos.todo.delete, demos.todo.todoDeleteAria(1)],
    ["Play Video", about.videoPlay("Title")],
    ["01 Title", projects.padButton("01", "Title")],
  ];
  for (const [visible, name] of pairs) {
    assert.ok(
      name.startsWith(visible),
      `${locale}: "${name}" starts with "${visible}"`,
    );
  }
}

console.log("siteCopy tests passed");
