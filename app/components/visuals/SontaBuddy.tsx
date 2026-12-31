"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  NoToneMapping,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Group,
  type Object3D,
  type OrthographicCamera,
} from "three";
import { HOME_SECTION_EVENT } from "../../lib/homeSections";
import { prefersReducedMotion } from "../../lib/pageTransitionTiming";
import {
  actionForGesture,
  BUDDY_ACTION_S,
  BUDDY_IDLE_TO_YAWN_S,
  BUDDY_REST,
  buddyActionPose,
  buddyModelHeight,
  buddySleepPose,
  BUDDY_REACH_TOP,
  buddySpots,
  clampFeet,
  classifyRelease,
  flickOnRelease,
  clampZoom,
  homeSpot,
  isDoubleTap,
  LONG_PRESS_MS,
  lookAroundYaw,
  LOOK_AROUND_S,
  nearestSpot,
  pickIdleChoice,
  pickTapAction,
  pickWalkTarget,
  spotIsFree,
  TAP_SLOP_PX,
  walkCycle,
  WALK_SPEED_HEIGHTS,
  type BuddyAction,
  type BuddyPose,
  type FeetPoint,
  type Rect,
  type Viewport,
} from "../../lib/sontaBuddy";
import { SONTA_MODEL_HEIGHT } from "../../lib/sontaMotion";
import CanvasBoundary from "./CanvasBoundary";
import { createSontaRig, trackPointer, type SontaRig } from "./sontaRig";

/**
 * 描画範囲（モデルの単位。足元 y=0、高さ 1.22）。跳ねる・宙返り・腕を上げる分だけ上に余白をとる。
 * 横は腕を広げた幅と、回転したときの奥行き
 */
const FRAME = { left: -1.55, right: 1.55, bottom: -0.12, top: 2.5 };
const FRAME_W = FRAME.right - FRAME.left;
const FRAME_H = FRAME.top - FRAME.bottom;
/** 体の中心（宙返り・回転の支点） */
const PIVOT_Y = 0.6;
/** 本文・ボタン・画面の端から空ける間隔（CSS px） */
const GAP = 8;
const MAX_DT_S = 0.1;
const MAX_DPR = 2;
/** 障害物を測り直す間隔（ms）。あとから出る要素・フォント・アドレスバーの伸縮に追従する */
const REMEASURE_MS = 2000;
/** スクロールが止まってから測り直すまで（ms） */
const SCROLL_SETTLE_MS = 180;
/** タッチの当たり判定の最小の大きさ（CSS px） */
const MIN_TOUCH_TARGET = 44;
/** ドラッグの回転の速さ（ラジアン / CSS px） */
const DRAG_YAW_PER_PX = 0.014;
const DRAG_PITCH_PER_PX = 0.006;
const DRAG_PITCH_MAX = 0.55;
/** Idle・サムズアップのクリップの再生速度（腕の振りを落ち着かせる） */
const ARM_CLIP_SPEED = 0.55;
/** 腕の角度が目標へ近づく速さ（1/秒）。大きく速い振りをなめらかに丸める */
const ARM_FOLLOW = 7;
/** 頭の上の記号の下端を、画面の上端から最低これだけ下に置く（記号の高さ＋余白、CSS px） */
const GLYPH_TOP_PX = 30;
/** 置いてから、ふさがれた場所を離れるまでの猶予（ms） */
const DROP_HOLD_MS = 2500;
/** ドラッグを離してから正面へ戻り始めるまで（秒） */
const SPRING_DELAY_S = 1.2;

/**
 * 本文の中で避ける要素。見出し・文章・リンク・ボタン・画像・入力欄など、読んだり押したりするもの。
 * 余白（セクションの空き）には入ってよい
 */
const AVOID_SELECTOR = [
  "[data-sonta-avoid]",
  "header",
  "nav",
  "footer",
  "[role=dialog]",
  "main :is(h1,h2,h3,h4,h5,h6,p,a,button,input,textarea,select,label,img,picture,video,canvas,iframe,li,pre,blockquote,figure,table,dl,summary,[role=button])",
].join(",");
/** 本文に空きが無いとき（スマホの長い文章など）でも避ける、画面に固定された部品 */
const FIXED_SELECTOR = "[data-sonta-avoid], header, nav, [role=dialog]";

type Obstacles = { all: Rect[] };

function measure(selector: string, own: Element | null, vp: Viewport): Rect[] {
  const out: Rect[] = [];
  document.querySelectorAll<HTMLElement>(selector).forEach((el) => {
    if (own?.contains(el)) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    if (
      r.right <= 0 ||
      r.bottom <= 0 ||
      r.left >= vp.width ||
      r.top >= vp.height
    )
      return;
    out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  });
  return out;
}

function visibleViewport(): Viewport {
  const de = document.documentElement;
  return {
    width: Math.min(window.innerWidth, de.clientWidth || window.innerWidth),
    height: Math.min(window.innerHeight, de.clientHeight || window.innerHeight),
  };
}

type Pointer = { x: number; y: number };

type Gesture = {
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastT: number;
  at: number;
  moved: boolean;
  longFired: boolean;
  pinchDist: number;
  pinchZoom: number;
  pinched: boolean;
  /** 2 本指のひねりの、始めの角度と体の向き */
  pinchAngle: number;
  pinchYaw: number;
  /** つかんだときの足元（運ぶ） */
  feetX: number;
  feetY: number;
  /** 運んでいる（ドラッグ＆ドロップ）。Shift を押しながらのドラッグは回す */
  carrying: boolean;
};

/** 描画ループと DOM のイベントで共有する状態（React の再描画はしない） */
type Ctl = {
  reduced: boolean;
  viewport: Viewport;
  /** 基本の大きさ（モデルの高さ、CSS px）。置き場所はこの大きさで探す */
  baseH: number;
  /** 確定した拡大率（Canvas の大きさ）と、ピンチ・ホイール中の拡大率 */
  zoom: number;
  liveZoom: number;
  obstacles: Obstacles;
  spots: FeetPoint[];
  /** 本文に空きが無く、固定の部品だけ避けている */
  parked: boolean;
  feet: FeetPoint | null;
  target: FeetPoint | null;
  moveMode: "walk" | "float";
  moveSpeed: number;
  walkPhase: number;
  facing: number;
  action: { name: BuddyAction; t: number } | null;
  lastAction: BuddyAction | null;
  sleepAfterAction: boolean;
  sleepT: number | null;
  lookT: number | null;
  floatT: number | null;
  idleIn: number;
  lastActivity: number;
  dragYaw: number;
  dragPitch: number;
  yawVel: number;
  sinceRelease: number;
  pointers: Map<number, Pointer>;
  gesture: Gesture | null;
  lastTap: { x: number; y: number; at: number } | null;
  /** 運んでいる間の横の速さ（px/秒）と、それによる体の傾き */
  carryVx: number;
  /** いま当てている腕の角度（目標の姿勢へなめらかに追う） */
  arms: { l: number; r: number; fl: number; fr: number };
  carryRoll: number;
  /** 置いた時刻。少しの間は、置いた場所から動かない */
  droppedAt: number;
  /** 描画を 1 枚進めてほしい（動きを減らす設定の demand 描画） */
  kick: (() => void) | null;
  rig: SontaRig | null;
};

function createCtl(reduced: boolean): Ctl {
  return {
    reduced,
    viewport: { width: 0, height: 0 },
    baseH: 0,
    zoom: 1,
    liveZoom: 1,
    obstacles: { all: [] },
    spots: [],
    parked: false,
    feet: null,
    target: null,
    moveMode: "walk",
    moveSpeed: 0,
    walkPhase: 0,
    facing: 0,
    action: null,
    lastAction: null,
    sleepAfterAction: false,
    sleepT: null,
    lookT: null,
    floatT: null,
    idleIn: 3,
    lastActivity: performance.now(),
    dragYaw: 0,
    dragPitch: 0,
    yawVel: 0,
    sinceRelease: 99,
    pointers: new Map(),
    gesture: null,
    lastTap: null,
    carryVx: 0,
    arms: { l: 0, r: 0, fl: 0, fr: 0 },
    carryRoll: 0,
    droppedAt: -Infinity,
    kick: null,
    rig: null,
  };
}

function startAction(ctl: Ctl, name: BuddyAction) {
  ctl.action = { name, t: 0 };
  ctl.lastAction = name;
  ctl.sleepT = null;
  ctl.sleepAfterAction = false;
  ctl.lookT = null;
  if (name === "thumbsUp") ctl.rig?.thumbsUp();
  ctl.kick?.();
}

/** 足元の位置と、いまの拡大率での Canvas の大きさ・置き方（CSS px） */
function layoutFor(feet: FeetPoint, modelPx: number) {
  const k = modelPx / SONTA_MODEL_HEIGHT;
  return {
    k,
    left: feet.x + FRAME.left * k,
    top: feet.y - FRAME.top * k,
  };
}

// ---------------------------------------------------------------------------
// ボーンに重ねる回転（モデルの軸で指定し、親ボーンの空間へ直して掛ける）
// ---------------------------------------------------------------------------

const qTmp = new Quaternion();
const qParent = new Quaternion();
const vAxis = new Vector3();
const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Y = new Vector3(0, 1, 0);
const AXIS_Z = new Vector3(0, 0, 1);

/** root から見た obj の回転（拡大率は無視） */
function quatInRoot(obj: Object3D, root: Object3D, out: Quaternion) {
  out.identity();
  for (let n: Object3D | null = obj; n && n !== root; n = n.parent) {
    out.premultiply(n.quaternion);
  }
  return out;
}

/** bone を、モデル（root）の空間の軸 axis まわりに angle だけ回す */
function turnBone(
  bone: Object3D | null,
  root: Object3D,
  axis: Vector3,
  angle: number,
) {
  if (!bone || !bone.parent || Math.abs(angle) < 1e-5) return;
  quatInRoot(bone.parent, root, qParent).invert();
  vAxis.copy(axis).applyQuaternion(qParent).normalize();
  bone.quaternion.premultiply(qTmp.setFromAxisAngle(vAxis, angle));
}

/** bone を、モデルの空間で上へ dy だけ動かす */
function liftBone(bone: Object3D | null, root: Object3D, dy: number) {
  if (!bone || !bone.parent) return;
  // アニメーションは足の位置を毎フレーム書き戻さないので、元の位置からのずれとして置く（足すと溜まって飛んでいく）
  const rest = ((bone.userData.restPosition as Vector3 | undefined) ??=
    bone.position.clone());
  bone.position.copy(rest);
  if (Math.abs(dy) < 1e-5) return;
  quatInRoot(bone.parent, root, qParent).invert();
  vAxis.set(0, dy, 0).applyQuaternion(qParent);
  bone.position.add(vAxis);
}

const vBase = new Vector3();
const vTip = new Vector3();
const vFrom = new Vector3();
const vTo = new Vector3();
const qAim = new Quaternion();
/** 上げ始めの角度。ここまでに、アニメーションの腕の向きから目標の向きへ移し切る */
const ARM_BLEND = 0.6;
/** 腕を上げる上限（真上まで上げると、長い右腕が頭に重なる） */
const ARM_MAX = 140 * (Math.PI / 180);
/** 腕を上げたとき、前腕を上腕よりどれだけ上へ向けるか（肘で上へ曲げ、手を顔の前ではなく外の上へ） */
const ELBOW_UP = 40 * (Math.PI / 180);
/** 腕を体の前へ出す量（体に埋まらない程度） */
const ARM_FORWARD = 0.15;
/** 前腕の振りの上限（肘がねじれて見えない範囲） */
const WIGGLE_MAX = 0.35;

/** モデルの空間で、base→tip の向き（単位ベクトル）を out に入れる */
function boneDir(base: Object3D, tip: Object3D, root: Object3D, out: Vector3) {
  root.worldToLocal(base.getWorldPosition(vBase));
  root.worldToLocal(tip.getWorldPosition(vTip));
  return out.subVectors(vTip, vBase).normalize();
}

/** bone を回して、モデルの空間での向き from を to へ向ける */
function aimBone(bone: Object3D, root: Object3D, from: Vector3, to: Vector3) {
  if (!bone.parent) return;
  qAim.setFromUnitVectors(from, to);
  quatInRoot(bone.parent, root, qParent);
  qTmp.copy(qParent).invert().multiply(qAim).multiply(qParent);
  bone.quaternion.premultiply(qTmp);
  bone.updateWorldMatrix(false, true);
}

/**
 * 腕を上げる（angle＝0 でアニメーションのまま、π/2＝真横、上限 ARM_MAX）。wiggle は前腕の振り。
 * GLB の腕は左右で長さも曲がり方も違う（右はサムズアップの腕で、前腕が長く肘が胸の前へ曲がる）。
 * 骨ごとに角度を足すと左右で上がり方がずれ、肘も折れる。肩ごと回すと右手が顔に重なる。そこで
 * 1) 上腕（肩→肘）をモデルの空間で「真下から外へ angle 開いた向き」へ向け、
 * 2) 前腕は上腕より少し上（外の上）へ向ける。肘は上へ曲がるだけなので逆には曲がらない
 */
function raiseArm(
  upper: Object3D | null,
  fore: Object3D | null,
  hand: Object3D | null,
  root: Object3D,
  side: number,
  rawAngle: number,
  rawWiggle: number,
) {
  // GLB のクリップは前腕を動かさない。毎フレーム元の曲げに戻さないと、回転が溜まって肘がねじれる
  if (fore) {
    const rest = ((fore.userData.restQuaternion as Quaternion | undefined) ??=
      fore.quaternion.clone());
    fore.quaternion.copy(rest);
  }
  const angle = Math.min(Math.max(rawAngle, 0), ARM_MAX);
  const wiggle = Math.min(Math.max(rawWiggle, -WIGGLE_MAX), WIGGLE_MAX);
  if (upper?.parent && fore && hand && angle > 1e-3) {
    const w = Math.min(1, angle / ARM_BLEND);
    upper.updateWorldMatrix(true, true);
    boneDir(upper, fore, root, vFrom);
    vTo
      .set(side * Math.sin(angle), -Math.cos(angle), ARM_FORWARD)
      .normalize()
      .sub(vFrom)
      .multiplyScalar(w)
      .add(vFrom)
      .normalize();
    aimBone(upper, root, vFrom, vTo);
    // 前腕：上腕より ELBOW_UP だけ外の上へ向ける（真上で止める）
    boneDir(fore, hand, root, vFrom);
    const foreAngle = Math.min(angle + ELBOW_UP, Math.PI);
    vTo
      .set(side * Math.sin(foreAngle), -Math.cos(foreAngle), ARM_FORWARD)
      .normalize()
      .sub(vFrom)
      .multiplyScalar(w)
      .add(vFrom)
      .normalize();
    aimBone(fore, root, vFrom, vTo);
  }
  turnBone(fore, root, AXIS_Z, side * wiggle);
}

type Bones = {
  head: Object3D | null;
  armL: Object3D | null;
  armR: Object3D | null;
  foreL: Object3D | null;
  foreR: Object3D | null;
  handL: Object3D | null;
  handR: Object3D | null;
  footL: Object3D | null;
  footR: Object3D | null;
  /** 腕のある側（モデルの x の符号）。腕を横へ上げる回転の向きを決める */
  sideL: number;
  sideR: number;
};

function findBones(rig: SontaRig): Bones {
  rig.root.updateMatrixWorld(true);
  const side = (name: string, fallback: number) => {
    const b = rig.bone(name);
    if (!b) return fallback;
    const p = rig.root.worldToLocal(b.getWorldPosition(new Vector3()));
    return p.x === 0 ? fallback : Math.sign(p.x);
  };
  return {
    head: rig.bone("Head"),
    armL: rig.bone("UpperArm_L"),
    armR: rig.bone("UpperArm_R"),
    foreL: rig.bone("Forearm_L"),
    foreR: rig.bone("Forearm_R"),
    handL: rig.bone("Hand_L"),
    handR: rig.bone("Hand_R"),
    footL: rig.bone("Foot_L"),
    footR: rig.bone("Foot_R"),
    sideL: side("UpperArm_L", 1),
    sideR: side("UpperArm_R", -1),
  };
}

// ---------------------------------------------------------------------------
// 描画（Canvas の中）
// ---------------------------------------------------------------------------

type ActorProps = {
  ctlRef: React.RefObject<Ctl>;
  boxRef: React.RefObject<HTMLDivElement | null>;
  frontRef: React.RefObject<HTMLDivElement | null>;
  hitRef: React.RefObject<HTMLDivElement | null>;
  glyphRef: React.RefObject<HTMLSpanElement | null>;
  onReady(): void;
};

const CORNER_XS = [-0.5, 0.5];
const CORNER_YS = [0, SONTA_MODEL_HEIGHT];
const CORNER_ZS = [-0.4, 0.4];

function BuddyActor({
  ctlRef,
  boxRef,
  frontRef,
  hitRef,
  glyphRef,
  onReady,
}: ActorProps) {
  const [rig, setRig] = useState<SontaRig | null>(null);
  const bonesRef = useRef<Bones | null>(null);
  const baseRef = useRef<Group>(null);
  const pivotRef = useRef<Group>(null);
  const elapsed = useRef(0);
  const pointerRef = useRef<ReturnType<typeof trackPointer> | null>(null);
  const lastBox = useRef("");
  const lastHit = useRef("");
  const lastHitOn = useRef<boolean | null>(null);
  const lastGlyph = useRef<string | null>("");
  const corner = useRef(new Vector3());
  const get = useThree((s) => s.get);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const readyRef = useRef(onReady);

  useEffect(() => {
    readyRef.current = onReady;
  }, [onReady]);

  useEffect(() => {
    const ctl = ctlRef.current;
    ctl.kick = invalidate;
    return () => {
      ctl.kick = null;
    };
  }, [ctlRef, invalidate]);

  // 描画範囲 FRAME がちょうど Canvas に収まる正射影
  useEffect(() => {
    const camera = get().camera as OrthographicCamera;
    camera.zoom = size.height / FRAME_H;
    camera.position.set(
      (FRAME.left + FRAME.right) / 2,
      (FRAME.bottom + FRAME.top) / 2,
      10,
    );
    // R3F は作るときにカメラを原点へ向けるので、真正面（傾けない）に戻す。
    // 傾いていると、描画と当たり判定・記号の位置がずれる
    camera.rotation.set(0, 0, 0);
    camera.updateProjectionMatrix();
    invalidate();
  }, [get, size.height, invalidate]);

  useEffect(() => {
    const ctl = ctlRef.current;
    let cancelled = false;
    let made: SontaRig | null = null;
    createSontaRig({
      animate: !ctl.reduced,
      blink: !ctl.reduced,
      clipSpeed: ARM_CLIP_SPEED,
    })
      .then((r) => {
        if (cancelled) {
          r.dispose();
          return;
        }
        made = r;
        bonesRef.current = findBones(r);
        ctl.rig = r;
        setRig(r);
        readyRef.current();
        invalidate();
      })
      .catch(() => {
        // 読めなければ出さない
      });
    return () => {
      cancelled = true;
      made?.dispose();
      ctl.rig = null;
    };
  }, [ctlRef, invalidate]);

  // マウス・ペンの位置（頭と体で追う）
  useEffect(() => {
    if (ctlRef.current.reduced) return;
    const tracker = trackPointer({});
    pointerRef.current = tracker;
    return () => {
      tracker.dispose();
      pointerRef.current = null;
    };
  }, [ctlRef]);

  useFrame((_, delta) => {
    const ctl = ctlRef.current;
    const base = baseRef.current;
    const pivot = pivotRef.current;
    const bones = bonesRef.current;
    const box = boxRef.current;
    if (!rig || !base || !pivot || !bones || !box) return;
    const dt = Math.min(Math.max(delta, 0), MAX_DT_S);
    elapsed.current += dt;
    const now = performance.now();
    const h = ctl.baseH;
    let animating = false;

    // --- 場所が無ければ隠す
    const front = frontRef.current;
    if (!ctl.feet || h <= 0) {
      if (lastBox.current !== "hidden") {
        box.style.visibility = "hidden";
        if (front) front.style.visibility = "hidden";
        lastBox.current = "hidden";
      }
      return;
    }

    // --- 放置であくび → 寝る
    if (
      !ctl.reduced &&
      ctl.sleepT === null &&
      !ctl.action &&
      !ctl.gesture &&
      now - ctl.lastActivity > BUDDY_IDLE_TO_YAWN_S * 1000
    ) {
      ctl.target = null;
      startAction(ctl, "yawn");
      ctl.sleepAfterAction = true;
    }

    // --- リアクションを進める
    if (ctl.action) {
      ctl.action.t += dt;
      animating = true;
      if (ctl.action.t >= BUDDY_ACTION_S[ctl.action.name]) {
        ctl.action = null;
        if (ctl.sleepAfterAction) {
          ctl.sleepAfterAction = false;
          ctl.sleepT = 0;
        }
      }
    }
    if (ctl.sleepT !== null) ctl.sleepT += dt;

    // --- 待機中の動き（歩く・漂う・見回す・手を振る）
    if (
      !ctl.reduced &&
      !ctl.action &&
      ctl.sleepT === null &&
      !ctl.gesture &&
      !ctl.target
    ) {
      ctl.idleIn -= dt;
      if (ctl.idleIn <= 0) {
        ctl.idleIn = 2.5 + Math.random() * 3.5;
        const target =
          !ctl.parked && ctl.spots.length > 0
            ? pickWalkTarget(
                ctl.feet,
                ctl.spots,
                h,
                ctl.viewport,
                ctl.obstacles.all,
                GAP,
              )
            : null;
        const choice = pickIdleChoice(target !== null);
        if (choice === "walk" && target) {
          ctl.target = target;
          ctl.moveMode =
            Math.abs(target.y - ctl.feet.y) > h * 0.5 ? "float" : "walk";
          ctl.moveSpeed = WALK_SPEED_HEIGHTS * h;
        } else if (choice === "look") {
          ctl.lookT = 0;
        } else if (choice === "float") {
          ctl.floatT = 0;
        } else if (choice === "wave") {
          startAction(ctl, "wave");
        }
      }
    }
    if (ctl.lookT !== null) {
      ctl.lookT += dt;
      if (ctl.lookT >= LOOK_AROUND_S) ctl.lookT = null;
    }
    if (ctl.floatT !== null) {
      ctl.floatT += dt;
      if (ctl.floatT >= 4) ctl.floatT = null;
    }

    // --- 移動
    let walking = false;
    if (ctl.target) {
      const dx = ctl.target.x - ctl.feet.x;
      const dy = ctl.target.y - ctl.feet.y;
      const d = Math.hypot(dx, dy);
      const stepPx = ctl.moveSpeed * dt;
      if (d <= stepPx || ctl.reduced) {
        ctl.feet = { ...ctl.target };
        ctl.target = null;
      } else {
        ctl.feet = {
          x: ctl.feet.x + (dx / d) * stepPx,
          y: ctl.feet.y + (dy / d) * stepPx,
        };
        if (Math.abs(dx) > 1) ctl.facing = Math.sign(dx);
        walking = ctl.moveMode === "walk";
        ctl.walkPhase += dt;
      }
      animating = true;
    }
    if (!walking) ctl.walkPhase = 0;

    // --- ドラッグの慣性と、正面への戻り
    if (!ctl.gesture) {
      ctl.sinceRelease += dt;
      if (Math.abs(ctl.yawVel) > 1e-3) {
        ctl.dragYaw += ctl.yawVel * dt;
        ctl.yawVel *= Math.exp(-2.5 * dt);
        animating = true;
      } else {
        ctl.yawVel = 0;
      }
      if (ctl.sinceRelease > SPRING_DELAY_S) {
        const turns = Math.round(ctl.dragYaw / (Math.PI * 2)) * Math.PI * 2;
        const k = 1 - Math.exp(-3 * dt);
        ctl.dragYaw += (turns - ctl.dragYaw) * k;
        ctl.dragPitch += (0 - ctl.dragPitch) * k;
        if (
          Math.abs(ctl.dragYaw - turns) < 1e-3 &&
          Math.abs(ctl.dragPitch) < 1e-3
        ) {
          ctl.dragYaw = 0;
          ctl.dragPitch = 0;
        } else {
          animating = true;
        }
      }
    } else {
      animating = true;
    }

    // --- 姿勢を組み立てる
    let pose: BuddyPose = ctl.action
      ? buddyActionPose(ctl.action.name, ctl.action.t, ctl.reduced)
      : ctl.sleepT !== null
        ? buddySleepPose(ctl.sleepT)
        : BUDDY_REST;
    // 運ばれている：ばんざいして、動かす向きと逆へ揺れる（振り子）
    const carrying = ctl.gesture?.carrying === true;
    const rollGoal = carrying
      ? Math.max(-0.5, Math.min(0.5, -ctl.carryVx * 0.0012))
      : 0;
    ctl.carryRoll += (rollGoal - ctl.carryRoll) * (1 - Math.exp(-8 * dt));
    ctl.carryVx *= Math.exp(-6 * dt);
    if (carrying) {
      pose = {
        ...pose,
        armL: Math.max(pose.armL, 2.3),
        armR: Math.max(pose.armR, 2.3),
        headPitch: pose.headPitch - 0.15,
        glyph: pose.glyph ?? "わっ",
      };
      animating = true;
    }
    if (ctl.reduced) ctl.carryRoll = 0;
    else pose = { ...pose, roll: pose.roll + ctl.carryRoll };
    const t = elapsed.current;
    const walk = walking ? walkCycle(ctl.walkPhase) : null;
    // ふわふわ（宇宙なので、立っていても少し浮き沈みする）。漂う間は大きめ
    const floatAmp =
      ctl.reduced || ctl.sleepT !== null || carrying
        ? 0
        : ctl.target && ctl.moveMode === "float"
          ? 0.09
          : ctl.floatT !== null
            ? 0.02 + 0.07 * Math.sin((ctl.floatT / 4) * Math.PI)
            : 0.02;
    const floatY = floatAmp * (0.5 + 0.5 * Math.sin(t * 2.2));
    // 歩く向きへ体を向ける（基本の向き 27° に足す。顔のテクスチャが崩れない範囲）
    const walkYaw =
      ctl.target && ctl.facing ? (ctl.facing > 0 ? 0.25 : -0.85) : 0;

    // ポインター（マウス・ペン）を、画面上の Sontaくんの位置からのずれにする
    let pointer: { nx: number; ny: number } | null = null;
    if (ctl.sleepT === null && !ctl.gesture) {
      const p = pointerRef.current?.read() ?? null;
      if (p) {
        const cx = ctl.feet.x;
        const cy = ctl.feet.y - h * 0.6;
        pointer = {
          nx: (p.x - cx) / Math.max(1, ctl.viewport.width * 0.35),
          ny: (cy - p.y) / Math.max(1, ctl.viewport.height * 0.35),
        };
      }
    }
    rig.update(dt, pointer);
    rig.setEyesClosed(pose.eyesClosed);

    // 足元を支点に：跳ねる・ふわふわ・お辞儀・左右の傾き・伸び縮み
    const squash = pose.squashY;
    const side = 1 / Math.sqrt(Math.max(0.5, squash));
    // 画面の上端が近いときは跳ねる高さを抑え、上げた手の先が画面の外へ出ないようにする
    const pxPerUnit = (h * ctl.liveZoom) / SONTA_MODEL_HEIGHT;
    const headroom =
      ctl.feet.y / Math.max(1e-3, pxPerUnit) -
      BUDDY_REACH_TOP * SONTA_MODEL_HEIGHT;
    const hop = Math.min(pose.hop, Math.max(0, headroom));
    base.position.set(0, hop + floatY + (walk?.bob ?? 0), 0);
    base.rotation.set(pose.lean, 0, pose.roll + (walk?.roll ?? 0));
    base.scale.set(side, squash, side);
    // 体の中心を支点に：宙返り・回転・ドラッグ
    pivot.rotation.set(
      pose.flipX + ctl.dragPitch,
      pose.spinY + ctl.dragYaw + walkYaw,
      0,
    );

    // ボーン：腕を上げる・振る、足を上げる、頭を向ける
    const root = rig.root;
    const arms = ctl.arms;
    const follow = 1 - Math.exp(-ARM_FOLLOW * dt);
    arms.l += (pose.armL - arms.l) * follow;
    arms.r += (pose.armR - arms.r) * follow;
    arms.fl += (pose.forearmL - arms.fl) * follow;
    arms.fr += (pose.forearmR - arms.fr) * follow;
    if (
      Math.abs(pose.armL - arms.l) + Math.abs(pose.armR - arms.r) > 1e-3 ||
      Math.abs(pose.forearmL - arms.fl) + Math.abs(pose.forearmR - arms.fr) >
        1e-3
    )
      animating = true;
    raiseArm(
      bones.armL,
      bones.foreL,
      bones.handL,
      root,
      bones.sideL,
      arms.l,
      arms.fl,
    );
    raiseArm(
      bones.armR,
      bones.foreR,
      bones.handR,
      root,
      bones.sideR,
      arms.r,
      arms.fr,
    );
    liftBone(bones.footL, root, walk?.footL ?? 0);
    liftBone(bones.footR, root, walk?.footR ?? 0);
    const lookYaw = ctl.lookT !== null ? lookAroundYaw(ctl.lookT) : 0;
    turnBone(bones.head, root, AXIS_Y, pose.headYaw + lookYaw);
    turnBone(bones.head, root, AXIS_X, pose.headPitch);
    turnBone(bones.head, root, AXIS_Z, pose.headRoll);

    // --- 画面上の置き場所（足元を基準に、Canvas の枠を動かす）
    const L = layoutFor(ctl.feet, h * ctl.zoom);
    const scale = ctl.liveZoom / ctl.zoom;
    const boxStyle = `translate3d(${L.left.toFixed(1)}px,${L.top.toFixed(1)}px,0) scale(${scale.toFixed(4)})`;
    if (lastBox.current !== boxStyle) {
      box.style.visibility = "visible";
      box.style.transform = boxStyle;
      if (front) {
        front.style.visibility = "visible";
        front.style.transform = boxStyle;
      }
      lastBox.current = boxStyle;
    }

    // --- 当たり判定：モデルの外形（腕・頭を含む箱）を画面へ写した範囲の楕円
    base.updateMatrixWorld(true);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const c = corner.current;
    for (const x of CORNER_XS) {
      for (const y of CORNER_YS) {
        for (const z of CORNER_ZS) {
          c.set(x, y, z).applyMatrix4(root.matrixWorld);
          minX = Math.min(minX, c.x);
          maxX = Math.max(maxX, c.x);
          minY = Math.min(minY, c.y);
          maxY = Math.max(maxY, c.y);
        }
      }
    }
    const k = L.k; // 1 単位あたりの CSS px（Canvas の中）
    let hx = (minX - FRAME.left) * k;
    let hw = (maxX - minX) * k;
    let hy = (FRAME.top - maxY) * k;
    let hh = (maxY - minY) * k;
    // 外形の箱は少し大きいので 85% に。ただし指で触れる大きさは確保する
    const shrink = 0.85;
    hx += (hw * (1 - shrink)) / 2;
    hy += (hh * (1 - shrink)) / 2;
    hw *= shrink;
    hh *= shrink;
    const minT = MIN_TOUCH_TARGET / Math.max(0.01, scale);
    if (hw < minT) {
      hx -= (minT - hw) / 2;
      hw = minT;
    }
    if (hh < minT) {
      hy -= (minT - hh) / 2;
      hh = minT;
    }
    const hit = hitRef.current;
    const hitKey = `${hx.toFixed(1)},${hy.toFixed(1)},${hw.toFixed(1)},${hh.toFixed(1)}`;
    if (hit && lastHit.current !== hitKey) {
      hit.style.transform = `translate(${hx.toFixed(1)}px,${hy.toFixed(1)}px)`;
      hit.style.width = `${hw.toFixed(1)}px`;
      hit.style.height = `${hh.toFixed(1)}px`;
      lastHit.current = hitKey;
    }
    // モデルは本文の後ろに描くので、本文と重なっている間は当たり判定を切り、本文の操作を優先する
    // （触っている最中は切らない）
    if (hit) {
      const r = {
        left: L.left + hx * scale,
        top: L.top + hy * scale,
        right: L.left + (hx + hw) * scale,
        bottom: L.top + (hy + hh) * scale,
      };
      const covered = ctl.obstacles.all.some(
        (o) =>
          r.left < o.right &&
          r.right > o.left &&
          r.top < o.bottom &&
          r.bottom > o.top,
      );
      const on = ctl.gesture !== null || !covered;
      if (lastHitOn.current !== on) {
        hit.style.pointerEvents = on ? "" : "none";
        lastHitOn.current = on;
      }
    }

    // --- 頭の上の記号
    const glyphEl = glyphRef.current;
    if (glyphEl) {
      const g = pose.glyph;
      if (g !== lastGlyph.current) {
        glyphEl.textContent = g ?? "";
        glyphEl.dataset.show = g ? "true" : "false";
        lastGlyph.current = g;
      }
      if (g) {
        const gx = ((minX + maxX) / 2 - FRAME.left) * k;
        // 画面の上端が近いときは、記号を頭に重ねてでも画面の内側に出す（box は足元を中心に scale される）
        const oy = FRAME.top * k;
        const minGy = oy + (GLYPH_TOP_PX - L.top - oy) / scale;
        const gy = Math.max((FRAME.top - maxY) * k, minGy);
        glyphEl.style.transform = `translate(${gx.toFixed(1)}px,${gy.toFixed(1)}px) translate(-50%,-100%)`;
      }
    }

    // 動きを減らす設定（demand 描画）では、動いている間だけ次の 1 枚を頼む
    if (ctl.reduced && animating) invalidate();
  });

  if (!rig) return null;
  return (
    <group ref={baseRef}>
      <group ref={pivotRef} position={[0, PIVOT_Y, 0]}>
        <group position={[0, -PIVOT_Y, 0]}>
          <primitive object={rig.root} />
        </group>
      </group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// 本体（DOM・置き場所・操作）
// ---------------------------------------------------------------------------

/**
 * 全ページに常駐する Sontaくん。layout に置くので、ページを移動しても消えない。
 * - 本文・ボタン・ナビ（AVOID_SELECTOR）を避けた空き場所に立ち、ときどき歩く・漂う・見回す・手を振る。
 *   スクロールやページ移動で場所がふさがれたら、近くの空き場所へ漂って移る。
 *   スマホの長い文章などで空きが無ければ、固定の部品（ヘッダー・下タブ・計器）だけ避けて隅に立つ
 * - 触れるのはモデルの上だけ（当たり判定の楕円）。ほかは pointer-events:none で、ページの操作・スクロールを妨げない
 *   - ドラッグ：運ぶ（離すと着地する。指・ペンで素早く払ったときはスワイプ）／ホイール・ピンチ：拡大縮小
 *   - Shift＋ドラッグ：回す（離すと慣性で回り、少しして正面へ戻る）／2 本指のひねり：回す
 *   - タップ（クリック）：ジャンプ・手を振る・びっくり・回転・サムズアップ・お辞儀のどれか
 *   - ダブルタップ：宙返り／長押し：ダンス／スワイプ：上＝大ジャンプ・下＝お辞儀・左右＝その向きに回転
 * - 放置するとあくびをして寝る（何か操作すると起きる）。マウスの方を頭と体で追う
 * - 動きを減らす設定：歩かず・漂わず・寝ず、跳ねる・回る動きも止める（腕と頭の小さな動きだけ）。
 *   描画は必要なときだけ（demand）
 * - Canvas は小さな枠だけ（dpr 最大 2）。タブを離れたら描画を止める
 * - <html data-sonta-buddy="running|static"> で状態を確かめられる
 */
export default function SontaBuddy() {
  const pathname = usePathname();
  const [reduced] = useState(prefersReducedMotion);
  const [ctl] = useState(() => createCtl(reduced));
  const ctlRef = useRef(ctl);
  const [dpr] = useState(() =>
    Math.min(Math.max(window.devicePixelRatio || 1, 1), MAX_DPR),
  );
  const [hidden, setHidden] = useState(() => document.hidden);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  // Canvas の大きさ（モデルの高さ × 確定した拡大率）。変わったときだけ再描画する
  const [modelPx, setModelPx] = useState(() =>
    buddyModelHeight(window.innerWidth, window.innerHeight),
  );
  const boxRef = useRef<HTMLDivElement>(null);
  const hitRef = useRef<HTMLDivElement>(null);
  const frontRef = useRef<HTMLDivElement>(null);
  const glyphRef = useRef<HTMLSpanElement>(null);
  const remeasureRef = useRef<() => void>(() => {});

  // 開発中だけ、ブラウザから状態を触れるようにする（本番のビルドには入らない）
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    (window as Window & { __sontaBuddy?: Ctl }).__sontaBuddy = ctl;
  }, [ctl]);

  // 障害物を測り、置き場所の候補を作る。いまの場所がふさがれていたら移る
  useEffect(() => {
    let frame = 0;
    let scrollTimer = 0;
    const run = () => {
      frame = 0;
      const vp = visibleViewport();
      const baseH = buddyModelHeight(vp.width, vp.height);
      ctl.viewport = vp;
      ctl.baseH = baseH;
      const own = boxRef.current;
      const all = measure(AVOID_SELECTOR, own, vp);
      const fixed = measure(FIXED_SELECTOR, own, vp);
      ctl.obstacles = { all };
      let spots = buddySpots(vp, all, baseH, GAP);
      ctl.parked = spots.length === 0;
      if (ctl.parked) spots = buddySpots(vp, fixed, baseH, GAP);
      ctl.spots = spots;
      const obstacles = ctl.parked ? fixed : all;
      if (!spots.length) {
        ctl.feet = null;
        ctl.target = null;
      } else if (!ctl.feet) {
        ctl.feet = homeSpot(spots);
      } else if (
        !ctl.gesture &&
        performance.now() - ctl.droppedAt > DROP_HOLD_MS
      ) {
        const goal = ctl.target ?? ctl.feet;
        // 本文に空きが無いときは、右下（スマホは下タブの上）の決まった場所で待つ
        const home = ctl.parked ? homeSpot(spots) : null;
        if (
          home &&
          (Math.abs(home.x - goal.x) > 2 || Math.abs(home.y - goal.y) > 2)
        ) {
          ctl.target = home;
          ctl.moveMode = "float";
          ctl.moveSpeed = WALK_SPEED_HEIGHTS * baseH * 3;
        } else if (!spotIsFree(goal, baseH, vp, obstacles, GAP)) {
          // ふさがれた：近くの空き場所へ漂って移る（動きを減らす設定ではすぐ移る）
          const next = nearestSpot(ctl.feet, spots);
          if (next) {
            ctl.target = next;
            ctl.moveMode = "float";
            ctl.moveSpeed = WALK_SPEED_HEIGHTS * baseH * 3;
          }
        }
      }
      setModelPx(Math.round(baseH * ctl.zoom));
      ctl.kick?.();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    const onScroll = () => {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(schedule, SCROLL_SETTLE_MS);
    };
    const onVisibility = () => setHidden(document.hidden);
    remeasureRef.current = schedule;
    schedule();
    const timer = window.setInterval(schedule, REMEASURE_MS);
    void document.fonts?.ready.then(schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener(HOME_SECTION_EVENT, onScroll);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(scrollTimer);
      window.clearInterval(timer);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener(HOME_SECTION_EVENT, onScroll);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ctl]);

  // ページを移動したら、新しいページの配置が落ち着いてから測り直し、跳ねて迎える
  const firstPath = useRef(true);
  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    const a = window.setTimeout(() => remeasureRef.current(), 450);
    const b = window.setTimeout(() => {
      remeasureRef.current();
      if (!ctl.action) startAction(ctl, ctl.reduced ? "wave" : "jump");
    }, 1300);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [pathname, ctl]);

  // 放置の判定（ページのどこでも、操作があれば起きる）
  useEffect(() => {
    const onActivity = (e: Event) => {
      ctl.lastActivity = performance.now();
      if (ctl.sleepT === null && !ctl.sleepAfterAction) return;
      // Sontaくん自身へのタップは、タップの処理が起こす（びっくり）
      if (e.target instanceof Node && hitRef.current?.contains(e.target))
        return;
      startAction(ctl, "wake");
    };
    const opts = { passive: true, capture: true } as const;
    const types = ["pointermove", "pointerdown", "keydown", "wheel", "scroll"];
    for (const type of types) window.addEventListener(type, onActivity, opts);
    return () => {
      for (const type of types)
        window.removeEventListener(type, onActivity, opts);
    };
  }, [ctl]);

  // 操作：モデルの上（当たり判定の楕円）だけで受ける
  useEffect(() => {
    const hit = hitRef.current;
    if (!hit) return;
    let longTimer = 0;
    let zoomTimer = 0;

    const commitZoom = () => {
      ctl.zoom = ctl.liveZoom;
      setModelPx(Math.round(ctl.baseH * ctl.zoom));
      ctl.kick?.();
    };
    const pinchAngle = () => {
      const [a, b] = [...ctl.pointers.values()];
      return a && b ? Math.atan2(b.y - a.y, b.x - a.x) : 0;
    };
    const pinchDistance = () => {
      const [a, b] = [...ctl.pointers.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.stopPropagation();
      ctl.lastActivity = performance.now();
      ctl.pointers.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
      });
      if (hit.contains(e.target as Node)) {
        try {
          hit.setPointerCapture(e.pointerId);
        } catch {
          // 取れなくても、window のリスナーで追う
        }
      }
      if (ctl.pointers.size === 1) {
        ctl.gesture = {
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          lastT: e.timeStamp,
          at: e.timeStamp,
          moved: false,
          longFired: false,
          pinchDist: 0,
          pinchZoom: ctl.liveZoom,
          pinched: false,
          pinchAngle: 0,
          pinchYaw: ctl.dragYaw,
          feetX: ctl.feet?.x ?? e.clientX,
          feetY: ctl.feet?.y ?? e.clientY,
          carrying: false,
        };
        ctl.target = null;
        window.clearTimeout(longTimer);
        longTimer = window.setTimeout(() => {
          const g = ctl.gesture;
          if (!g || g.moved || g.pinched || ctl.pointers.size !== 1) return;
          g.longFired = true;
          startAction(ctl, actionForGesture("longPress"));
        }, LONG_PRESS_MS);
      } else if (ctl.pointers.size === 2 && ctl.gesture) {
        ctl.gesture.pinched = true;
        ctl.gesture.carrying = false;
        ctl.gesture.pinchDist = pinchDistance();
        ctl.gesture.pinchZoom = ctl.liveZoom;
        ctl.gesture.pinchAngle = pinchAngle();
        ctl.gesture.pinchYaw = ctl.dragYaw;
        window.clearTimeout(longTimer);
      }
      ctl.kick?.();
    };

    const onMove = (e: PointerEvent) => {
      const p = ctl.pointers.get(e.pointerId);
      const g = ctl.gesture;
      if (!p || !g) return;
      e.stopPropagation();
      p.x = e.clientX;
      p.y = e.clientY;
      if (g.pinched) {
        if (ctl.pointers.size >= 2 && g.pinchDist > 0) {
          ctl.liveZoom = clampZoom(
            g.pinchZoom * (pinchDistance() / g.pinchDist),
          );
          // 2 本指でひねると回る
          let turn = pinchAngle() - g.pinchAngle;
          if (turn > Math.PI) turn -= Math.PI * 2;
          if (turn < -Math.PI) turn += Math.PI * 2;
          ctl.dragYaw = g.pinchYaw + turn * 1.5;
          ctl.sinceRelease = 0;
        }
        ctl.kick?.();
        return;
      }
      if (
        !g.moved &&
        Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > TAP_SLOP_PX
      ) {
        g.moved = true;
        window.clearTimeout(longTimer);
      }
      if (g.moved && !e.shiftKey) {
        // ドラッグ＆ドロップ：つかんだ位置からのずれだけ足元を動かす（画面の中に収める）
        g.carrying = true;
        ctl.sleepT = null;
        ctl.sleepAfterAction = false;
        const dtMs = Math.max(1, e.timeStamp - g.lastT);
        ctl.carryVx = ((e.clientX - g.lastX) / dtMs) * 1000;
        ctl.feet = clampFeet(
          {
            x: g.feetX + (e.clientX - g.startX),
            y: g.feetY + (e.clientY - g.startY),
          },
          ctl.baseH,
          ctl.viewport,
        );
      } else if (g.moved) {
        // Shift を押しながらのドラッグ：回す
        const dx = e.clientX - g.lastX;
        const dy = e.clientY - g.lastY;
        const dtMs = Math.max(1, e.timeStamp - g.lastT);
        ctl.dragYaw += dx * DRAG_YAW_PER_PX;
        ctl.dragPitch = Math.min(
          DRAG_PITCH_MAX,
          Math.max(-DRAG_PITCH_MAX, ctl.dragPitch + dy * DRAG_PITCH_PER_PX),
        );
        ctl.yawVel = ((dx * DRAG_YAW_PER_PX) / dtMs) * 1000;
        ctl.sinceRelease = 0;
      }
      g.lastX = e.clientX;
      g.lastY = e.clientY;
      g.lastT = e.timeStamp;
      ctl.kick?.();
    };

    const onUp = (e: PointerEvent) => {
      if (!ctl.pointers.has(e.pointerId)) return;
      e.stopPropagation();
      ctl.pointers.delete(e.pointerId);
      const g = ctl.gesture;
      if (!g || ctl.pointers.size > 0) return;
      ctl.gesture = null;
      ctl.sinceRelease = 0;
      window.clearTimeout(longTimer);
      ctl.lastActivity = performance.now();
      if (g.pinched) {
        commitZoom();
        return;
      }
      if (g.carrying) {
        const flick =
          e.type === "pointercancel"
            ? null
            : flickOnRelease(
                e.pointerType,
                e.clientX - g.startX,
                e.clientY - g.startY,
                e.timeStamp - g.at,
                e.timeStamp - g.lastT,
              );
        if (flick) {
          // 払った：指についてきたぶんは元の場所へ漂って戻り、リアクションを見せる
          ctl.target = { x: g.feetX, y: g.feetY };
          ctl.moveMode = "float";
          ctl.moveSpeed = WALK_SPEED_HEIGHTS * ctl.baseH * 3;
          startAction(ctl, actionForGesture(flick));
          return;
        }
        // 置いた：着地して、少しの間はそこにいる
        ctl.droppedAt = performance.now();
        ctl.idleIn = 4 + Math.random() * 3;
        startAction(ctl, "land");
        ctl.kick?.();
        return;
      }
      if (e.type === "pointercancel" || g.longFired) return;
      const kind = classifyRelease(
        e.clientX - g.startX,
        e.clientY - g.startY,
        e.timeStamp - g.at,
      );
      if (kind === "tap") {
        ctl.yawVel = 0;
        const tap = { x: e.clientX, y: e.clientY, at: e.timeStamp };
        if (isDoubleTap(ctl.lastTap, tap)) {
          ctl.lastTap = null;
          startAction(ctl, actionForGesture("doubleTap"));
        } else {
          ctl.lastTap = tap;
          const asleep = ctl.sleepT !== null || ctl.sleepAfterAction;
          // 動きを減らす設定では、跳ねる・回るリアクションを選ばず手を振るだけにする
          startAction(
            ctl,
            ctl.reduced
              ? "wave"
              : asleep
                ? "surprise"
                : pickTapAction(ctl.lastAction),
          );
        }
      } else if (kind !== "drag") {
        // Shift＋素早いドラッグもスワイプ：回したぶんは戻して、リアクションを見せる
        ctl.yawVel = 0;
        ctl.sinceRelease = SPRING_DELAY_S;
        startAction(ctl, actionForGesture(kind));
      }
      ctl.kick?.();
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      ctl.lastActivity = performance.now();
      const dy =
        e.deltaMode === 1
          ? e.deltaY * 16
          : e.deltaMode === 2
            ? e.deltaY * 400
            : e.deltaY;
      ctl.liveZoom = clampZoom(ctl.liveZoom * Math.exp(-dy * 0.0015));
      window.clearTimeout(zoomTimer);
      zoomTimer = window.setTimeout(commitZoom, 200);
      ctl.kick?.();
    };

    // 2 本目の指がモデルの外に触れても、ピンチとして追う
    const outside = (e: Event) =>
      !(e.target instanceof Node && hit.contains(e.target));
    const onWindowDown = (e: PointerEvent) => {
      if (ctl.gesture && e.pointerType === "touch" && outside(e)) onDown(e);
    };
    const onWindowMove = (e: PointerEvent) => {
      if (ctl.pointers.has(e.pointerId) && outside(e)) onMove(e);
    };
    const onWindowUp = (e: PointerEvent) => {
      if (ctl.pointers.has(e.pointerId) && outside(e)) onUp(e);
    };
    // 触っている間は、ページのスクロール・拡大（iOS のジェスチャーを含む）を止める
    const blockTouch = (e: TouchEvent) => {
      if (ctl.gesture && e.cancelable) e.preventDefault();
    };
    const blockGesture = (e: Event) => {
      if (ctl.gesture) e.preventDefault();
    };
    // トップの左右スワイプ（セクション切り替え）などに、モデルの上のタッチを渡さない
    const stop = (e: Event) => e.stopPropagation();
    const noMenu = (e: Event) => e.preventDefault();

    hit.addEventListener("pointerdown", onDown);
    hit.addEventListener("pointermove", onMove);
    hit.addEventListener("pointerup", onUp);
    hit.addEventListener("pointercancel", onUp);
    hit.addEventListener("wheel", onWheel, { passive: false });
    hit.addEventListener("touchstart", stop, { passive: true });
    hit.addEventListener("touchmove", stop, { passive: true });
    hit.addEventListener("touchend", stop, { passive: true });
    hit.addEventListener("click", stop);
    hit.addEventListener("contextmenu", noMenu);
    window.addEventListener("pointerdown", onWindowDown, true);
    window.addEventListener("pointermove", onWindowMove, true);
    window.addEventListener("pointerup", onWindowUp, true);
    window.addEventListener("pointercancel", onWindowUp, true);
    window.addEventListener("touchmove", blockTouch, { passive: false });
    window.addEventListener("gesturestart", blockGesture);
    return () => {
      window.clearTimeout(longTimer);
      window.clearTimeout(zoomTimer);
      hit.removeEventListener("pointerdown", onDown);
      hit.removeEventListener("pointermove", onMove);
      hit.removeEventListener("pointerup", onUp);
      hit.removeEventListener("pointercancel", onUp);
      hit.removeEventListener("wheel", onWheel);
      hit.removeEventListener("touchstart", stop);
      hit.removeEventListener("touchmove", stop);
      hit.removeEventListener("touchend", stop);
      hit.removeEventListener("click", stop);
      hit.removeEventListener("contextmenu", noMenu);
      window.removeEventListener("pointerdown", onWindowDown, true);
      window.removeEventListener("pointermove", onWindowMove, true);
      window.removeEventListener("pointerup", onWindowUp, true);
      window.removeEventListener("pointercancel", onWindowUp, true);
      window.removeEventListener("touchmove", blockTouch);
      window.removeEventListener("gesturestart", blockGesture);
    };
  }, [ctl]);

  // 読み込めたら、手を振って登場
  useEffect(() => {
    if (!ready) return;
    const root = document.documentElement;
    root.dataset.sontaBuddy = reduced ? "static" : "running";
    const timer = window.setTimeout(() => {
      if (!ctl.action) startAction(ctl, "wave");
    }, 600);
    return () => {
      window.clearTimeout(timer);
      delete root.dataset.sontaBuddy;
    };
  }, [ready, reduced, ctl]);

  if (failed || modelPx <= 0) return null;
  const k = modelPx / SONTA_MODEL_HEIGHT;
  const layerStyle = {
    width: FRAME_W * k,
    height: FRAME_H * k,
    // ピンチ・ホイール中の拡大は、足元を支点に CSS で（離したら Canvas の大きさを決め直す）
    transformOrigin: `${(-FRAME.left * k).toFixed(1)}px ${(FRAME.top * k).toFixed(1)}px`,
    visibility: "hidden" as const,
  };
  return (
    <>
      {/* 描画（本文の後ろ・宇宙や惑星の背景の前） */}
      <div
        ref={boxRef}
        className="sonta-buddy"
        aria-hidden="true"
        data-ready={ready ? "true" : "false"}
        style={layerStyle}
      >
        <CanvasBoundary onError={() => setFailed(true)}>
          <Canvas
            flat
            orthographic
            camera={{ near: 0.1, far: 50, position: [0, 1, 10], zoom: 1 }}
            dpr={dpr}
            frameloop={hidden ? "never" : reduced ? "demand" : "always"}
            gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
            onCreated={({ gl }) => {
              gl.toneMapping = NoToneMapping;
              gl.outputColorSpace = SRGBColorSpace;
              gl.setClearColor(0x000000, 0);
            }}
            style={{ pointerEvents: "none" }}
          >
            <BuddyActor
              ctlRef={ctlRef}
              boxRef={boxRef}
              frontRef={frontRef}
              hitRef={hitRef}
              glyphRef={glyphRef}
              onReady={() => setReady(true)}
            />
          </Canvas>
        </CanvasBoundary>
        <span ref={glyphRef} className="sonta-buddy-glyph" data-show="false" />
      </div>
      {/* 当たり判定だけ本文の前に置く（同じ位置に重ねる。見た目は持たない） */}
      <div
        ref={frontRef}
        className="sonta-buddy-front"
        aria-hidden="true"
        style={layerStyle}
      >
        <div ref={hitRef} className="sonta-buddy-hit" data-lenis-prevent="" />
      </div>
    </>
  );
}
