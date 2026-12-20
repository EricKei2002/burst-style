"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

// three・R3F・GLB は、ここから先を読み込むときに初めて取りに行く（初期の JS に含めない）
const SontaBuddy = dynamic(() => import("./SontaBuddy"), { ssr: false });

/** 最初の操作がなくても、この時間がたったら空き時間に読み込む（ms） */
const IDLE_LOAD_MS = 6000;

/**
 * 全ページに常駐する Sontaくん（SontaBuddy）の遅延ロード。layout に置く。
 * - 最初の描画・LCP を邪魔しないよう、最初の操作（ポインター・タッチ・スクロール・キー）か、
 *   IDLE_LOAD_MS 後の空き時間まで読み込まない
 * - 極端な低スペック（メモリ 2GB 以下・2 コア以下）と、データ節約モードでは出さない
 */
export default function SontaBuddyLoader() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const nav = navigator as Navigator & {
      deviceMemory?: number;
      connection?: { saveData?: boolean };
    };
    if ((nav.deviceMemory ?? 8) <= 2 || (nav.hardwareConcurrency ?? 8) <= 2)
      return;
    if (nav.connection?.saveData === true) return;

    let idleId = 0;
    const types = [
      "pointerdown",
      "pointermove",
      "touchstart",
      "scroll",
      "keydown",
    ] as const;
    const cleanup = () => {
      for (const type of types) window.removeEventListener(type, activate);
      window.clearTimeout(timer);
      if (idleId && typeof window.cancelIdleCallback === "function")
        window.cancelIdleCallback(idleId);
    };
    function activate() {
      cleanup();
      const go = () => setShow(true);
      if (typeof window.requestIdleCallback === "function") {
        idleId = window.requestIdleCallback(go, { timeout: 1500 });
      } else {
        setTimeout(go, 300);
      }
    }
    for (const type of types)
      window.addEventListener(type, activate, { passive: true, once: true });
    const timer = window.setTimeout(activate, IDLE_LOAD_MS);
    return cleanup;
  }, []);

  return show ? <SontaBuddy /> : null;
}
