import assert from "node:assert/strict";
import { mock } from "node:test";
import { beginLeaveTransition, useTransitionStore } from "./store";

// 実時間の経過ではなく仮想時計で判定する。tick しない限り時間は進まず、
// 「timeout を待たずに解決した」ことを環境の速さに左右されず確かめられる
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });

// ブラウザの window のうち、遷移の待機が使う分だけを用意する（仮想時計のタイマーを渡す）
Object.assign(globalThis, {
  window: {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  },
});

/** fake timer の timeout を待ち続ける実装に戻ったときハングしないよう、実時計で期限を付ける */
function resolveWithin<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = realSetTimeout(
      () => reject(new Error(`did not resolve within ${ms}ms`)),
      ms,
    );
    (timer as NodeJS.Timeout).unref?.();
    promise.then((value) => {
      realClearTimeout(timer);
      resolve(value);
    }, reject);
  });
}

async function main() {
  // 待っている途中で WebGL 不可が分かったら、timeout を待たずに覆わず進む
  let startedAt = Date.now();
  const pending = beginLeaveTransition();
  useTransitionStore.getState().setShaderUnavailable();
  assert.equal(await resolveWithin(pending, 2000), 0);
  assert.ok(Date.now() - startedAt < 500, "resolves without the 1s wait");
  assert.equal(useTransitionStore.getState().overlay, "none");

  // 分かったあとの遷移は最初から待たない
  startedAt = Date.now();
  assert.equal(await resolveWithin(beginLeaveTransition(), 2000), 0);
  assert.ok(Date.now() - startedAt < 500, "later navigations do not wait");

  mock.timers.reset();
  console.log("transitionStore tests passed");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
