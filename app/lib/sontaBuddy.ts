/**
 * 全ページに常駐する Sontaくん（SontaBuddy）の、描画に依存しない計算。
 * - リアクション（ジャンプ・宙返り・手を振る・びっくり・ダンスなど）の姿勢の時間変化
 * - タップ・ダブルタップ・長押し・スワイプ・ドラッグの判定
 * - 本文・ボタン・ナビを避けた空き場所の探索と、そこへ歩いて行けるかの判定
 * three を読み込まないので、テストから安全に import できる。
 */

const DEG = Math.PI / 180;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const u = clamp((x - e0) / (e1 - e0), 0, 1);
  return u * u * (3 - 2 * u);
}

/** e0〜e1 の区間だけ山になる（両端で 0、中央で 1） */
function bump(e0: number, e1: number, x: number): number {
  if (x <= e0 || x >= e1) return 0;
  return Math.sin(((x - e0) / (e1 - e0)) * Math.PI);
}

// ---------------------------------------------------------------------------
// リアクション
// ---------------------------------------------------------------------------

export type BuddyAction =
  | "jump"
  | "superJump"
  | "wave"
  | "surprise"
  | "spinLeft"
  | "spinRight"
  | "backflip"
  | "dance"
  | "thumbsUp"
  | "bow"
  | "yawn"
  | "wake"
  | "land";

/** 各リアクションの長さ（秒） */
export const BUDDY_ACTION_S: Readonly<Record<BuddyAction, number>> = {
  jump: 0.9,
  superJump: 1.3,
  wave: 2.6,
  surprise: 1.1,
  spinLeft: 1.0,
  spinRight: 1.0,
  backflip: 1.25,
  dance: 3.2,
  thumbsUp: 3,
  bow: 1.4,
  yawn: 2.6,
  wake: 0.9,
  land: 0.6,
};

/** タップ（クリック）で選ぶリアクション。同じものが続かないように選ぶ */
export const TAP_ACTIONS: readonly BuddyAction[] = [
  "jump",
  "wave",
  "surprise",
  "spinRight",
  "thumbsUp",
  "bow",
];

/** 直前と違うリアクションをひとつ選ぶ。random は 0 以上 1 未満 */
export function pickTapAction(
  previous: BuddyAction | null,
  random: () => number = Math.random,
): BuddyAction {
  const pool = TAP_ACTIONS.filter((a) => a !== previous);
  const r = clamp(random(), 0, 0.999999);
  return pool[Math.floor(r * pool.length)] ?? TAP_ACTIONS[0];
}

/**
 * リアクション中に、通常の姿勢へ重ねる量。角度はラジアン、長さはモデルの単位（高さ 1.22）。
 * arm は腕を横へ上げる角度（0＝下ろしたまま、π/2＝水平、π＝真上）
 */
export type BuddyPose = {
  /** 足元を持ち上げる高さ */
  hop: number;
  /** 縦の拡大率（横は 1/√squashY で体積をおおむね保つ） */
  squashY: number;
  /** 体の中心まわりの回転（Y＝左右の回転、X＝前後の宙返り、Z＝左右の傾き） */
  spinY: number;
  flipX: number;
  roll: number;
  /** 前へのお辞儀（正で前へ倒れる） */
  lean: number;
  armL: number;
  armR: number;
  /** 前腕の振り（手を振る・踊る） */
  forearmL: number;
  forearmR: number;
  headYaw: number;
  headPitch: number;
  headRoll: number;
  /** 目を閉じる量（0..1） */
  eyesClosed: number;
  /** 頭の上に出す記号（なければ null） */
  glyph: string | null;
};

export const BUDDY_REST: BuddyPose = {
  hop: 0,
  squashY: 1,
  spinY: 0,
  flipX: 0,
  roll: 0,
  lean: 0,
  armL: 0,
  armR: 0,
  forearmL: 0,
  forearmR: 0,
  headYaw: 0,
  headPitch: 0,
  headRoll: 0,
  eyesClosed: 0,
  glyph: null,
};

/** 跳ねる：ためて（縮む）→ 跳ぶ（伸びる）→ 着地（縮む） */
function hopCurve(t: number, start: number, air: number, height: number) {
  const crouch = bump(start - 0.18, start + 0.02, t);
  const up = bump(start, start + air, t);
  const land = bump(start + air - 0.04, start + air + 0.2, t);
  return {
    hop: height * up,
    squashY: 1 - 0.1 * crouch + 0.08 * up - 0.09 * land,
  };
}

/**
 * リアクションの時刻 t（秒）での姿勢。0 秒と終わりでは BUDDY_REST と同じ（途切れずつながる）。
 * reduced（動きを減らす設定）では、跳ねる・回る・傾く動きを 0 にして、腕と頭の小さな動きだけ残す
 */
export function buddyActionPose(
  action: BuddyAction,
  t: number,
  reduced = false,
): BuddyPose {
  const len = BUDDY_ACTION_S[action];
  if (!Number.isFinite(t) || t <= 0 || t >= len) return BUDDY_REST;
  const p: BuddyPose = { ...BUDDY_REST };
  const tau = Math.PI * 2;
  switch (action) {
    case "jump": {
      Object.assign(p, hopCurve(t, 0.2, 0.45, 0.32));
      const arms = bump(0.15, 0.75, t);
      p.armL = p.armR = 70 * DEG * arms;
      p.headPitch = -8 * DEG * bump(0.2, 0.7, t);
      p.glyph = "♪";
      break;
    }
    case "superJump": {
      Object.assign(p, hopCurve(t, 0.25, 0.8, 0.9));
      const arms = bump(0.2, 1.1, t);
      p.armL = p.armR = 150 * DEG * arms;
      p.headPitch = -14 * DEG * arms;
      p.glyph = "!";
      break;
    }
    case "wave": {
      // 腕はゆっくり上げ下ろしし、手首から先を 1 秒に 1.3 往復だけ振る
      const up = smoothstep(0, 0.55, t) * (1 - smoothstep(2.05, 2.6, t));
      p.armR = 145 * DEG * up;
      p.forearmR = 28 * DEG * Math.sin(t * tau * 1.3) * up;
      p.headRoll = 8 * DEG * up;
      p.roll = -3 * DEG * up;
      p.glyph = "Hi!";
      break;
    }
    case "surprise": {
      Object.assign(p, hopCurve(t, 0.06, 0.3, 0.18));
      const arms = smoothstep(0.02, 0.15, t) * (1 - smoothstep(0.7, 1.1, t));
      p.armL = p.armR = 120 * DEG * arms;
      p.forearmL = p.forearmR = 20 * DEG * arms;
      p.headPitch = -12 * DEG * arms;
      p.lean = -6 * DEG * arms;
      p.glyph = "!?";
      break;
    }
    case "spinLeft":
    case "spinRight": {
      const dir = action === "spinLeft" ? -1 : 1;
      Object.assign(p, hopCurve(t, 0.15, 0.6, 0.22));
      p.spinY = dir * tau * smoothstep(0.12, 0.85, t);
      const arms = bump(0.1, 0.95, t);
      p.armL = p.armR = 80 * DEG * arms;
      p.glyph = "~";
      break;
    }
    case "backflip": {
      Object.assign(p, hopCurve(t, 0.2, 0.75, 0.75));
      // 後ろ向きに 1 回転（負の X 回転＝頭が後ろへ）
      p.flipX = -tau * smoothstep(0.25, 0.92, t);
      const arms = bump(0.15, 1.0, t);
      p.armL = p.armR = 160 * DEG * arms;
      p.glyph = "★";
      break;
    }
    case "dance": {
      const env = smoothstep(0, 0.25, t) * (1 - smoothstep(2.9, 3.2, t));
      const beat = t * 2.4; // 1 秒に 2.4 拍
      const s = Math.sin(beat * Math.PI);
      p.hop = 0.06 * Math.abs(s) * env;
      p.squashY = 1 - 0.04 * Math.abs(Math.cos(beat * Math.PI)) * env;
      p.roll = 10 * DEG * s * env;
      p.spinY = 22 * DEG * Math.sin(beat * Math.PI * 0.5) * env;
      // 腕は体の拍の半分の速さで振る（振り回して見えないように）
      const armS = Math.sin(beat * Math.PI * 0.5);
      const armC = Math.cos(beat * Math.PI * 0.5);
      p.armL = (100 + 45 * armS) * DEG * env;
      p.armR = (100 - 45 * armS) * DEG * env;
      p.forearmL = 25 * DEG * armC * env;
      p.forearmR = -25 * DEG * armC * env;
      p.headRoll = -8 * DEG * s * env;
      p.glyph = "♪♫";
      break;
    }
    case "thumbsUp": {
      // 腕・跳ねは GLB の A_ThumbsUp と sontaRig が受け持つ。ここでは記号だけ
      p.glyph = "Good!";
      break;
    }
    case "bow": {
      const b = smoothstep(0.05, 0.45, t) * (1 - smoothstep(0.95, 1.35, t));
      p.lean = 32 * DEG * b;
      p.headPitch = 12 * DEG * b;
      p.armL = p.armR = 10 * DEG * b;
      p.glyph = "♡";
      break;
    }
    case "yawn": {
      // 伸びをしながら大あくび（腕を上げ、頭を反らし、目を細める）
      const s = smoothstep(0.1, 0.9, t) * (1 - smoothstep(1.8, 2.5, t));
      p.armL = p.armR = 165 * DEG * s;
      p.squashY = 1 + 0.07 * s;
      p.headPitch = -18 * DEG * s;
      p.lean = -5 * DEG * s;
      p.eyesClosed = 0.8 * s;
      p.glyph = "~o~";
      break;
    }
    case "land": {
      // 運ばれて置かれた：着地で縮んで、少し跳ね返る
      const squish = bump(0, 0.25, t);
      const rebound = bump(0.2, 0.5, t);
      p.squashY = 1 - 0.14 * squish + 0.04 * rebound;
      p.hop = 0.05 * rebound;
      p.armL = p.armR = 50 * DEG * bump(0, 0.5, t);
      p.glyph = "!";
      break;
    }
    case "wake": {
      Object.assign(p, hopCurve(t, 0.08, 0.32, 0.16));
      const arms = bump(0.05, 0.7, t);
      p.armL = p.armR = 60 * DEG * arms;
      p.headPitch = -6 * DEG * arms;
      p.glyph = "!";
      break;
    }
  }
  if (reduced) {
    p.hop = 0;
    p.squashY = 1;
    p.spinY = 0;
    p.flipX = 0;
    p.roll = 0;
    p.lean = clamp(p.lean, -8 * DEG, 8 * DEG);
  }
  return p;
}

/** 寝ている姿勢（t は寝始めからの秒）。ゆっくり呼吸し、頭が少し前へ垂れる */
export function buddySleepPose(t: number): BuddyPose {
  const s = Number.isFinite(t) ? Math.max(t, 0) : 0;
  const sink = smoothstep(0, 1.2, s);
  const breath = Math.sin(s * ((Math.PI * 2) / 3.6));
  return {
    ...BUDDY_REST,
    squashY: 1 - 0.04 * sink + 0.018 * breath * sink,
    lean: 7 * DEG * sink,
    headPitch: 16 * DEG * sink,
    headRoll: 10 * DEG * sink,
    roll: 3 * DEG * sink,
    eyesClosed: sink,
    glyph: "Zzz",
  };
}

// ---------------------------------------------------------------------------
// 歩く・漂う・見回す（待機中の動き）
// ---------------------------------------------------------------------------

/** 歩く速さ（モデルの高さの何倍 / 秒） */
export const WALK_SPEED_HEIGHTS = 0.9;
/** 一歩の周期（秒） */
export const STEP_PERIOD_S = 0.42;

/** 歩いているときの、体の揺れ・足の上げ下げ（phase は歩き始めからの秒） */
export function walkCycle(phase: number): {
  bob: number;
  roll: number;
  footL: number;
  footR: number;
} {
  const p = Number.isFinite(phase) ? phase : 0;
  const s = Math.sin((p / STEP_PERIOD_S) * Math.PI);
  return {
    bob: 0.035 * Math.abs(s),
    roll: 6 * DEG * s,
    footL: 0.05 * Math.max(0, s),
    footR: 0.05 * Math.max(0, -s),
  };
}

/** 見回す：頭を左右へ（t は秒、長さ LOOK_AROUND_S） */
export const LOOK_AROUND_S = 3.2;
export function lookAroundYaw(t: number): number {
  if (!Number.isFinite(t) || t <= 0 || t >= LOOK_AROUND_S) return 0;
  const env = smoothstep(0, 0.4, t) * (1 - smoothstep(2.7, 3.2, t));
  return 38 * DEG * Math.sin((t / LOOK_AROUND_S) * Math.PI * 2) * env;
}

/** 放置してからあくびをするまでの時間（秒）。あくびのあと寝る */
export const BUDDY_IDLE_TO_YAWN_S = 22;

export type IdleChoice = "walk" | "look" | "float" | "stay" | "wave";

/**
 * 待機中の次の動き。random は 0 以上 1 未満。
 * 歩ける所が無ければ（canWalk=false）その場の動きだけ選ぶ
 */
export function pickIdleChoice(
  canWalk: boolean,
  random: () => number = Math.random,
): IdleChoice {
  const r = clamp(random(), 0, 0.999999);
  if (canWalk) {
    if (r < 0.45) return "walk";
    if (r < 0.65) return "look";
    if (r < 0.8) return "float";
    if (r < 0.93) return "stay";
    return "wave";
  }
  if (r < 0.4) return "look";
  if (r < 0.7) return "float";
  if (r < 0.9) return "stay";
  return "wave";
}

// ---------------------------------------------------------------------------
// ジェスチャー
// ---------------------------------------------------------------------------

/** これ以内の移動（CSS px）はタップ・長押し扱い */
export const TAP_SLOP_PX = 10;
/** 長押しの時間（ms） */
export const LONG_PRESS_MS = 550;
/** ダブルタップの間隔（ms）と距離（CSS px） */
export const DOUBLE_TAP_MS = 320;
export const DOUBLE_TAP_PX = 36;
/** スワイプ：これより短い時間・長い距離・速い速度 */
export const SWIPE_MAX_MS = 380;
export const SWIPE_MIN_PX = 36;
export const SWIPE_MIN_SPEED = 0.3; // px/ms
/** 離す前にこれより長く止まっていたら、払ったのではなく「置いた」（ms） */
export const SWIPE_MAX_REST_MS = 80;

export type ReleaseKind =
  "tap" | "swipeUp" | "swipeDown" | "swipeLeft" | "swipeRight" | "drag";

/** 指（ボタン）を離したときの判定。dx・dy は押した位置からの移動（y は下が正） */
export function classifyRelease(
  dx: number,
  dy: number,
  durationMs: number,
): ReleaseKind {
  const x = Number.isFinite(dx) ? dx : 0;
  const y = Number.isFinite(dy) ? dy : 0;
  const ms = Number.isFinite(durationMs) ? Math.max(durationMs, 1) : 1e9;
  const dist = Math.hypot(x, y);
  if (dist <= TAP_SLOP_PX) return ms < LONG_PRESS_MS ? "tap" : "drag";
  if (
    ms <= SWIPE_MAX_MS &&
    dist >= SWIPE_MIN_PX &&
    dist / ms >= SWIPE_MIN_SPEED
  ) {
    if (Math.abs(y) > Math.abs(x)) return y < 0 ? "swipeUp" : "swipeDown";
    return x < 0 ? "swipeLeft" : "swipeRight";
  }
  return "drag";
}

/**
 * 運んでいる途中で離したとき、素早く払った（フリック）ならその向き、置いたなら null。
 * restMs は最後に動いてから離すまでの時間。マウスのドラッグは速くても必ず運ぶ
 */
export function flickOnRelease(
  pointerType: string,
  dx: number,
  dy: number,
  durationMs: number,
  restMs: number,
): Exclude<ReleaseKind, "tap" | "drag"> | null {
  if (pointerType === "mouse" || !(restMs <= SWIPE_MAX_REST_MS)) return null;
  const kind = classifyRelease(dx, dy, durationMs);
  return kind === "tap" || kind === "drag" ? null : kind;
}

/** 2 回のタップがダブルタップか */
export function isDoubleTap(
  prev: { x: number; y: number; at: number } | null,
  next: { x: number; y: number; at: number },
): boolean {
  if (!prev) return false;
  const dt = next.at - prev.at;
  return (
    dt >= 0 &&
    dt <= DOUBLE_TAP_MS &&
    Math.hypot(next.x - prev.x, next.y - prev.y) <= DOUBLE_TAP_PX
  );
}

export type GestureKind =
  Exclude<ReleaseKind, "tap" | "drag"> | "doubleTap" | "longPress";

/** ジェスチャー → リアクション（1 回のタップは pickTapAction でランダム） */
export function actionForGesture(kind: GestureKind): BuddyAction {
  switch (kind) {
    case "doubleTap":
      return "backflip";
    case "longPress":
      return "dance";
    case "swipeUp":
      return "superJump";
    case "swipeDown":
      return "bow";
    case "swipeLeft":
      return "spinLeft";
    case "swipeRight":
      return "spinRight";
  }
}

/** ズームの範囲（基本の大きさに対する倍率） */
export const BUDDY_ZOOM_MIN = 0.6;
export const BUDDY_ZOOM_MAX = 2.2;
/** 運んでいる足元を、画面の中（足が切れない範囲）に収める */
export function clampFeet(
  feet: FeetPoint,
  h: number,
  viewport: Viewport,
): FeetPoint {
  const halfW = h * BUDDY_REACH_X;
  const minX = Math.min(halfW, viewport.width / 2);
  const maxX = Math.max(viewport.width - halfW, minX);
  const minY = Math.min(h * BUDDY_REACH_TOP, viewport.height);
  const maxY = Math.max(viewport.height - h * BUDDY_FEET_PAD, minY);
  const x = Number.isFinite(feet.x) ? feet.x : viewport.width / 2;
  const y = Number.isFinite(feet.y) ? feet.y : viewport.height / 2;
  return { x: clamp(x, minX, maxX), y: clamp(y, minY, maxY) };
}

export function clampZoom(z: number): number {
  return Number.isFinite(z) ? clamp(z, BUDDY_ZOOM_MIN, BUDDY_ZOOM_MAX) : 1;
}

// ---------------------------------------------------------------------------
// 置き場所（本文・ボタン・ナビを避ける）
// ---------------------------------------------------------------------------

export type Rect = { left: number; top: number; right: number; bottom: number };
/** 足元の中心（CSS px、画面の座標） */
export type FeetPoint = { x: number; y: number };
export type Viewport = { width: number; height: number };

/** 大きさ（モデルの高さ、CSS px）。スマホ（幅 768 未満）は小さく */
export function buddyModelHeight(vw: number, vh: number): number {
  if (!(vw > 0 && vh > 0)) return 0;
  if (vw < 768) return clamp(Math.round(Math.min(vw, vh) * 0.17), 52, 72);
  return clamp(Math.round(vh * 0.16), 96, 150);
}

/**
 * 足元 feet・モデルの高さ h のときに、本文と重ならないようにする範囲。
 * 腕を広げた幅（高さの約 1.1 倍）と、高さ（頭の上まで）
 */
/**
 * 足元の下にとる余白（モデルの高さに対する割合）。足の輪郭・着地の縮み・画面の下端の欠け
 * （ブラウザのツールバー・ドックなど）で足が切れないように、画面の端・障害物から離す
 */
export const BUDDY_FEET_PAD = 0.15;
/** 腕を広げたときの横の届き（体の中心から、高さの何倍）。画面の端で手が切れないように空ける */
export const BUDDY_REACH_X = 1.05;
/** 手を上げたときの上端（足元から、高さの何倍） */
export const BUDDY_REACH_TOP = 1.3;

export function buddyFootprint(feet: FeetPoint, h: number): Rect {
  const halfW = h * 0.55;
  return {
    left: feet.x - halfW,
    right: feet.x + halfW,
    top: feet.y - h * 1.05,
    bottom: feet.y + h * BUDDY_FEET_PAD,
  };
}

function hits(a: Rect, o: Rect, gap: number): boolean {
  return (
    a.left < o.right + gap &&
    a.right > o.left - gap &&
    a.top < o.bottom + gap &&
    a.bottom > o.top - gap
  );
}

/** 足元 feet に置いたとき、どの障害物とも重ならず、画面の中に収まるか */
export function spotIsFree(
  feet: FeetPoint,
  h: number,
  viewport: Viewport,
  obstacles: readonly Rect[],
  gap: number,
): boolean {
  const r = buddyFootprint(feet, h);
  // 画面の端とは、腕を広げた・上げたときの手の先まで空ける（本文とは胴体の分だけ）
  if (
    feet.x - h * BUDDY_REACH_X < gap ||
    feet.y - h * BUDDY_REACH_TOP < gap ||
    feet.x + h * BUDDY_REACH_X > viewport.width - gap ||
    r.bottom > viewport.height - gap
  ) {
    return false;
  }
  return !obstacles.some((o) => hits(r, o, gap));
}

/**
 * 置ける足元の候補。画面を格子（モデルの高さの 0.3 倍ごと）に区切って調べる。
 * 下にあるほど先（床に立っているように見える）
 */
export function buddySpots(
  viewport: Viewport,
  obstacles: readonly Rect[],
  h: number,
  gap: number,
): FeetPoint[] {
  const vw = viewport.width;
  const vh = viewport.height;
  if (!(vw > 0 && vh > 0 && h > 0)) return [];
  const halfW = h * BUDDY_REACH_X;
  const step = Math.max(16, h * 0.3);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let x = halfW + gap; x <= vw - halfW - gap; x += step)
    xs.push(Math.ceil(x));
  const xEnd = Math.floor(vw - halfW - gap);
  if (xs.length && xs[xs.length - 1] !== xEnd) xs.push(xEnd);
  for (
    let y = vh - gap - h * BUDDY_FEET_PAD;
    y >= h * BUDDY_REACH_TOP + gap;
    y -= step
  )
    ys.push(Math.floor(y));
  // 画面の外へはみ出す障害物は、画面の内側だけにする
  const blockers = obstacles.filter(
    (o) => o.right > 0 && o.left < vw && o.bottom > 0 && o.top < vh,
  );
  const out: FeetPoint[] = [];
  for (const y of ys) {
    for (const x of xs) {
      const feet = { x, y };
      if (spotIsFree(feet, h, viewport, blockers, gap)) out.push(feet);
    }
  }
  return out;
}

/** a から b へまっすぐ動くあいだ、障害物に重ならないか（途中を細かく調べる） */
export function pathIsClear(
  a: FeetPoint,
  b: FeetPoint,
  h: number,
  viewport: Viewport,
  obstacles: readonly Rect[],
  gap: number,
): boolean {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(dist / Math.max(8, h * 0.25)));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (!spotIsFree(p, h, viewport, obstacles, gap)) return false;
  }
  return true;
}

/**
 * 次に向かう場所。いまの場所から障害物を通らずに行ける候補のうち、
 * 近すぎず（モデルの高さの 0.8 倍以上）遠すぎない（画面の幅の 45% 以内）ものをランダムに選ぶ
 * （候補を乱順に調べ、最初に見つかったもの）。行ける所が無ければ null
 */
export function pickWalkTarget(
  from: FeetPoint,
  spots: readonly FeetPoint[],
  h: number,
  viewport: Viewport,
  obstacles: readonly Rect[],
  gap: number,
  random: () => number = Math.random,
): FeetPoint | null {
  const maxD = Math.max(h * 1.5, viewport.width * 0.45);
  const order = spots.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(clamp(random(), 0, 0.999999) * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (const s of order) {
    const d = Math.hypot(s.x - from.x, s.y - from.y);
    if (d < h * 0.8 || d > maxD) continue;
    if (pathIsClear(from, s, h, viewport, obstacles, gap)) return s;
  }
  return null;
}

/** いまの場所に最も近い候補（なければ null） */
export function nearestSpot(
  from: FeetPoint,
  spots: readonly FeetPoint[],
): FeetPoint | null {
  let best: FeetPoint | null = null;
  let bestD = Infinity;
  for (const s of spots) {
    const d = Math.hypot(s.x - from.x, s.y - from.y);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/** 最初に置く場所：候補の中で「下ほど・右ほど」を優先する（スマホでもボトムナビの上の角） */
export function homeSpot(spots: readonly FeetPoint[]): FeetPoint | null {
  let best: FeetPoint | null = null;
  let bestScore = -Infinity;
  for (const s of spots) {
    const score = s.y + s.x * 0.6;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}
