import assert from "node:assert/strict";
import {
  actionForGesture,
  BUDDY_ACTION_S,
  BUDDY_FEET_PAD,
  BUDDY_REACH_TOP,
  BUDDY_REACH_X,
  BUDDY_REST,
  buddyActionPose,
  clampFeet,
  buddyFootprint,
  buddyModelHeight,
  buddySleepPose,
  buddySpots,
  classifyRelease,
  flickOnRelease,
  SWIPE_MAX_MS,
  SWIPE_MAX_REST_MS,
  SWIPE_MIN_PX,
  SWIPE_MIN_SPEED,
  clampZoom,
  BUDDY_ZOOM_MAX,
  BUDDY_ZOOM_MIN,
  homeSpot,
  isDoubleTap,
  LONG_PRESS_MS,
  lookAroundYaw,
  LOOK_AROUND_S,
  nearestSpot,
  pathIsClear,
  pickIdleChoice,
  pickTapAction,
  pickWalkTarget,
  spotIsFree,
  TAP_ACTIONS,
  walkCycle,
  type BuddyAction,
  type Rect,
} from "./sontaBuddy";

const ACTIONS = Object.keys(BUDDY_ACTION_S) as BuddyAction[];

function seq(...values: number[]) {
  let i = 0;
  return () => values[i++ % values.length];
}

function testActionPosesStartAndEndAtRest() {
  for (const a of ACTIONS) {
    const len = BUDDY_ACTION_S[a];
    assert.deepEqual(buddyActionPose(a, 0), BUDDY_REST, `${a} at 0`);
    assert.deepEqual(buddyActionPose(a, len), BUDDY_REST, `${a} at end`);
    assert.deepEqual(buddyActionPose(a, NaN), BUDDY_REST, `${a} at NaN`);
    // 終わりの直前は、ほぼ休みの姿勢（途切れずにつながる）
    const near = buddyActionPose(a, len - 1e-4);
    for (const key of [
      "hop",
      "armL",
      "armR",
      "lean",
      "roll",
      "headPitch",
    ] as const) {
      assert.ok(Math.abs(near[key]) < 0.02, `${a} ${key} near end`);
    }
    assert.ok(Math.abs(near.squashY - 1) < 0.02, `${a} squash near end`);
    // 途中ではどこかで何かが動き、記号が出る
    const mid = buddyActionPose(a, len / 2);
    assert.ok(mid.glyph, `${a} glyph`);
    for (const v of Object.values(mid)) {
      if (typeof v === "number") assert.ok(Number.isFinite(v), `${a} finite`);
    }
  }
}

function testFlipsAndSpinsComplete() {
  // 宙返り・回転は 1 回転して終わる（向きが元に戻る）
  const flip = buddyActionPose("backflip", BUDDY_ACTION_S.backflip * 0.95);
  assert.ok(Math.abs(Math.abs(flip.flipX) - Math.PI * 2) < 1e-6);
  const spin = buddyActionPose("spinLeft", BUDDY_ACTION_S.spinLeft * 0.9);
  assert.ok(Math.abs(spin.spinY + Math.PI * 2) < 1e-6);
  const spinR = buddyActionPose("spinRight", BUDDY_ACTION_S.spinRight * 0.9);
  assert.ok(Math.abs(spinR.spinY - Math.PI * 2) < 1e-6);
  // ジャンプは足元より上へ
  assert.ok(buddyActionPose("jump", 0.42).hop > 0.2);
  assert.ok(buddyActionPose("superJump", 0.65).hop > 0.6);
}

function testReducedMotionKeepsOnlySmallMoves() {
  for (const a of ACTIONS) {
    for (let t = 0.05; t < BUDDY_ACTION_S[a]; t += 0.05) {
      const p = buddyActionPose(a, t, true);
      assert.equal(p.hop, 0);
      assert.equal(p.squashY, 1);
      assert.equal(p.spinY, 0);
      assert.equal(p.flipX, 0);
      assert.equal(p.roll, 0);
      assert.ok(Math.abs(p.lean) <= (8 * Math.PI) / 180 + 1e-9);
    }
  }
  // 手を振る腕は残る
  assert.ok(buddyActionPose("wave", 0.8, true).armR > 1);
}

function testSleepPose() {
  const s0 = buddySleepPose(0);
  assert.equal(s0.eyesClosed, 0);
  const s = buddySleepPose(5);
  assert.ok(Math.abs(s.eyesClosed - 1) < 1e-9);
  assert.equal(s.glyph, "Zzz");
  assert.ok(s.headPitch > 0, "head droops forward");
  assert.ok(Number.isFinite(buddySleepPose(NaN).squashY));
}

function testTapActionsAvoidRepeats() {
  for (const prev of TAP_ACTIONS) {
    for (let r = 0; r < 1; r += 0.05) {
      const next = pickTapAction(prev, () => r);
      assert.notEqual(next, prev);
      assert.ok(TAP_ACTIONS.includes(next));
    }
  }
  assert.ok(TAP_ACTIONS.includes(pickTapAction(null, () => 0.9999999)));
  assert.ok(TAP_ACTIONS.includes(pickTapAction(null, () => 5)));
}

function testGestures() {
  assert.equal(classifyRelease(0, 0, 120), "tap");
  assert.equal(classifyRelease(6, -5, 200), "tap");
  // 動かさずに長く押した → 長押し（タップにはしない）
  assert.equal(classifyRelease(2, 2, LONG_PRESS_MS + 10), "drag");
  assert.equal(classifyRelease(0, -80, 150), "swipeUp");
  assert.equal(classifyRelease(0, 80, 150), "swipeDown");
  assert.equal(classifyRelease(-80, 10, 150), "swipeLeft");
  assert.equal(classifyRelease(80, -10, 150), "swipeRight");
  // ゆっくり動かした → ドラッグ（回す）
  assert.equal(classifyRelease(120, 0, 900), "drag");
  assert.equal(classifyRelease(60, 0, 400), "drag");
  assert.equal(classifyRelease(NaN, NaN, NaN), "drag");

  const a = { x: 100, y: 100, at: 1000 };
  assert.equal(isDoubleTap(null, a), false);
  assert.equal(isDoubleTap(a, { x: 110, y: 105, at: 1200 }), true);
  assert.equal(isDoubleTap(a, { x: 110, y: 105, at: 1500 }), false);
  assert.equal(isDoubleTap(a, { x: 200, y: 100, at: 1100 }), false);

  assert.equal(actionForGesture("doubleTap"), "backflip");
  assert.equal(actionForGesture("longPress"), "dance");
  assert.equal(actionForGesture("swipeUp"), "superJump");
  assert.equal(actionForGesture("swipeLeft"), "spinLeft");
  assert.equal(actionForGesture("swipeRight"), "spinRight");
  assert.equal(actionForGesture("swipeDown"), "bow");

  assert.equal(clampZoom(10), BUDDY_ZOOM_MAX);
  assert.equal(clampZoom(0), BUDDY_ZOOM_MIN);
  assert.equal(clampZoom(NaN), 1);
  assert.equal(clampZoom(1.3), 1.3);
}

function testFlickOnRelease() {
  assert.equal(flickOnRelease("touch", 0, -80, 150, 10), "swipeUp");
  assert.equal(flickOnRelease("touch", 0, 80, 150, 10), "swipeDown");
  assert.equal(flickOnRelease("touch", -80, 0, 150, 10), "swipeLeft");
  assert.equal(flickOnRelease("pen", 80, 0, 150, 10), "swipeRight");
  // 境界：時間・距離・速さ・離す前の静止
  const ms = SWIPE_MAX_MS;
  const rest = SWIPE_MAX_REST_MS;
  assert.equal(flickOnRelease("touch", 200, 0, ms, rest), "swipeRight");
  assert.equal(flickOnRelease("touch", 200, 0, ms + 1, 10), null);
  assert.equal(flickOnRelease("touch", 200, 0, ms, rest + 1), null);
  assert.equal(flickOnRelease("touch", SWIPE_MIN_PX, 0, 100, 10), "swipeRight");
  assert.equal(flickOnRelease("touch", SWIPE_MIN_PX - 1, 0, 100, 10), null);
  assert.equal(
    flickOnRelease("touch", SWIPE_MIN_SPEED * 300 - 1, 0, 300, 10),
    null,
  );
  // ゆっくり動かした・押した所へ戻した → 置く
  assert.equal(flickOnRelease("touch", 120, 0, 900, 10), null);
  assert.equal(flickOnRelease("touch", 3, 3, 200, 10), null);
  // マウスのドラッグは、速くても運ぶ
  assert.equal(flickOnRelease("mouse", 0, -200, 150, 0), null);
  assert.equal(flickOnRelease("touch", NaN, NaN, NaN, NaN), null);
}

function testIdleMotion() {
  assert.equal(lookAroundYaw(0), 0);
  assert.equal(lookAroundYaw(LOOK_AROUND_S), 0);
  assert.ok(Math.abs(lookAroundYaw(LOOK_AROUND_S / 4)) > 0.3);
  const w = walkCycle(0.21);
  assert.ok(w.bob > 0 && w.footL > 0 && w.footR === 0);
  assert.ok(Number.isFinite(walkCycle(NaN).roll));
  assert.equal(
    pickIdleChoice(true, () => 0.1),
    "walk",
  );
  for (let r = 0; r < 1; r += 0.02) {
    assert.notEqual(
      pickIdleChoice(false, () => r),
      "walk",
    );
  }
}

function testSizes() {
  // スマホは小さく、PC は大きめ（上限あり）
  assert.ok(buddyModelHeight(390, 844) <= 72);
  assert.ok(buddyModelHeight(390, 844) >= 52);
  assert.ok(buddyModelHeight(1440, 900) >= 96);
  assert.ok(buddyModelHeight(1440, 900) <= 150);
  assert.equal(buddyModelHeight(0, 0), 0);
}

function testSpots() {
  const vp = { width: 1000, height: 800 };
  const h = 120;
  const gap = 8;
  // 中央に本文、下に横長のナビ
  const obstacles: Rect[] = [
    { left: 300, top: 100, right: 700, bottom: 700 },
    { left: 0, top: 760, right: 1000, bottom: 800 },
  ];
  const spots = buddySpots(vp, obstacles, h, gap);
  assert.ok(spots.length > 0);
  for (const s of spots) {
    assert.ok(spotIsFree(s, h, vp, obstacles, gap));
    const r = buddyFootprint(s, h);
    assert.ok(r.left >= gap && r.right <= vp.width - gap);
    assert.ok(r.top >= gap && r.bottom <= vp.height - gap);
  }
  // 本文の中・ナビの上には置かない
  assert.equal(spotIsFree({ x: 500, y: 400 }, h, vp, obstacles, gap), false);
  assert.equal(spotIsFree({ x: 100, y: 790 }, h, vp, obstacles, gap), false);

  // 空きが無ければ候補も無い
  assert.deepEqual(
    buddySpots(vp, [{ left: 0, top: 0, right: 1000, bottom: 800 }], h, gap),
    [],
  );
  assert.deepEqual(buddySpots({ width: 0, height: 0 }, [], h, gap), []);

  // 最初は下・右寄り
  const home = homeSpot(spots);
  assert.ok(home && home.x > 700);
  // 本文をまたいで左右の余白を行き来しない
  const left = { x: 150, y: 600 };
  const right = { x: 850, y: 600 };
  assert.equal(pathIsClear(left, right, h, vp, obstacles, gap), false);
  assert.equal(
    pathIsClear({ x: 850, y: 300 }, right, h, vp, obstacles, gap),
    true,
  );
  for (let i = 0; i < 20; i++) {
    const r = Math.random;
    const target = pickWalkTarget(right, spots, h, vp, obstacles, gap, r);
    if (target) {
      assert.ok(target.x > 700, "stays on the right side");
      assert.ok(pathIsClear(right, target, h, vp, obstacles, gap));
    }
  }
  assert.equal(
    pickWalkTarget(right, [], h, vp, obstacles, gap, seq(0.5)),
    null,
  );
  assert.deepEqual(
    nearestSpot({ x: 0, y: 0 }, [
      { x: 5, y: 5 },
      { x: 50, y: 50 },
    ]),
    {
      x: 5,
      y: 5,
    },
  );
  assert.equal(nearestSpot({ x: 0, y: 0 }, []), null);
}

function testFeetStayOnScreen() {
  const vp = { width: 400, height: 800 };
  const h = 60;
  // 下端に置いても足の下に余白が残る
  for (const s of buddySpots(vp, [], h, 8)) {
    assert.ok(s.y + h * BUDDY_FEET_PAD <= vp.height - 8);
  }
  // 運んで画面の外へ出しても、画面の中に戻る
  const c = clampFeet({ x: -50, y: 2000 }, h, vp);
  assert.ok(c.x >= h * BUDDY_REACH_X);
  assert.ok(c.y <= vp.height - h * BUDDY_FEET_PAD);
  const top = clampFeet({ x: 9999, y: -10 }, h, vp);
  assert.ok(
    top.x <= vp.width - h * BUDDY_REACH_X && top.y >= h * BUDDY_REACH_TOP,
  );
  const nan = clampFeet({ x: NaN, y: NaN }, h, vp);
  assert.ok(Number.isFinite(nan.x) && Number.isFinite(nan.y));
}

testActionPosesStartAndEndAtRest();
testFlipsAndSpinsComplete();
testReducedMotionKeepsOnlySmallMoves();
testSleepPose();
testTapActionsAvoidRepeats();
testGestures();
testFlickOnRelease();
testIdleMotion();
testSizes();
testSpots();
testFeetStayOnScreen();
console.log("sontaBuddy tests passed");
