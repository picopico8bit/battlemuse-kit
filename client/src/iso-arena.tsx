// 斜め上視点（アイソメトリック風）のドット絵リング。
// 現行デザイン「BATTLEMUSE 現行デザイン」の見た目と動きを本体へ移植したもの:
// 段々の観客席にMuseのデフォルトアバターJollyのちびドット化が並び、
// 当たりが出ると跳ねて沸く。選手はちびキャラでリング内を前後左右に
// 動き回り、技名ラベルとダメージ数字が頭上にポップする。
// 動きは現行デザインの方式そのまま: 選手は表示側で自律的に相手の周りを
// ステップし続け（目標点は相手中心・半径0.38〜0.62、0.5〜1.1秒ごとに
// 引き直し、等速0.55×(0.6+スタミナ/160)）、サーバー判定は
// パンチ／被弾／ガード／ノックバック（0.09）としてだけ反映する。
// サーバー位置を追いかける方式は両者が一緒に滑って見えるため使わない。
// 試合システム・数値はサーバーが正で、ここは表示だけを担う。
import { useEffect, useRef } from "react";
import { processPoseImage } from "./pose-image";

export type ArenaPose =
  | "idle" | "punch" | "body" | "upper" | "guard" | "hit" | "down" | "victory" | "sad";
export type ChibiVariant =
  | "partner" | "berserker" | "calculator" | "trickster" | "craftsman" | "balanced"
  // デフォルトキャラJolly（ゲスト向けマスク用。青／赤は鉢巻き・
  // トランクス・グローブのコーナー色と向きで見分ける）
  | "jolly";

export interface ArenaFighter {
  name: string;
  tactic: string;
  pose: ArenaPose;
  hp: number;
  /** ステップ速度 0.55×(0.6+stamina/160) に使う（現行デザインの式） */
  stamina: number;
  buff: boolean;
  ghost: boolean;
  variant: ChibiVariant;
  // 登録済みコーナーのちび全身（無ければアバター）画像URL。試合中は
  // 画像そのものは貼らず、描画ドットミニキャラの形のまま、登録画像
  // から拾った髪・顔・服の色と耳・ロングヘアの特徴だけを反映して
  // 誰か見分けられるようにする。未登録・ゲスト向けに伏せられた
  // コーナーは null で、variant の描画ミニキャラ（デフォルトJolly等）
  // で戦う。
  imageUrl?: string | null;
}

export interface ArenaEvent {
  seq: number;
  bluePunch: string | null;
  redPunch: string | null;
  blueDamage: number;
  redDamage: number;
  blueBlocked: boolean;
  redBlocked: boolean;
  blueMiss: boolean;
  redMiss: boolean;
  blueDown: boolean;
  redDown: boolean;
}

const W = 390;
const H = 336;
const RING = { cx: 195, cy: 202, a: 84, b: 42 };

function clamp(v: number, a: number, b: number) {
  return v < a ? a : v > b ? b : v;
}
function iso(x: number, y: number) {
  return { x: RING.cx + (x - y) * RING.a, y: RING.cy + (x + y) * RING.b };
}
function rand(a: number, b: number) {
  return a + Math.random() * (b - a);
}
function px(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}
function poly(c: CanvasRenderingContext2D, pts: { x: number; y: number }[], fill: string) {
  const first = pts[0];
  if (!first) return;
  c.beginPath();
  c.moveTo(first.x, first.y);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (p) c.lineTo(p.x, p.y);
  }
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}

// ---------- Jolly（観客） ----------
const JOLLY_MAP = [
  "....XXXXXX....",
  "..XXXXXXXXXX..",
  ".XXXXXXXXXXXX.",
  ".XXFFFFFFFFXX.",
  "XXFFFFFFFFFFXX",
  "XXFFEFFFFEFFXX",
  "XXFPPFFFFPPFXX",
  ".XFFFFMMFFFFX.",
  ".XXFFFFFFFFXX.",
  "..XXXXXXXXXX..",
  ".XXXXXXXXXXXX.",
  "XXXXXXXXXXXXXX",
  "XXXXXXXXXXXXXX",
  "..XXX....XXX..",
  "..XXX....XXX..",
  ".XXXX....XXXX.",
];
const JOLLY_BODIES = ["#f0e2c8", "#f0e2c8", "#f0e2c8", "#f6d9c9", "#d9ecd2", "#d2e4f6", "#f6d2dd", "#e6ddf6", "#f9ecc9"];
const JOLLY_ACC = ["none", "none", "cap", "bow", "glasses", "scarf", "star", "cap", "bow"];
const ACC_COLORS = ["#d43a2b", "#2b6fd4", "#f5b93f", "#3fae6a", "#e56aa0", "#7a5fd0"];

interface CrowdMember {
  x: number; y: number; s: number; body: string; acc: string; accColor: string;
  phase: number; speed: number;
}
const CROWD: CrowdMember[] = (() => {
  const out: CrowdMember[] = [];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const add = (x: number, y: number, s: number) => {
    out.push({
      x, y, s,
      body: JOLLY_BODIES[Math.floor(rnd() * JOLLY_BODIES.length)] ?? "#f0e2c8",
      acc: JOLLY_ACC[Math.floor(rnd() * JOLLY_ACC.length)] ?? "none",
      accColor: ACC_COLORS[Math.floor(rnd() * ACC_COLORS.length)] ?? "#d43a2b",
      phase: rnd() * Math.PI * 2,
      speed: 1.6 + rnd() * 1.6,
    });
  };
  for (let row = 0; row < 3; row++) {
    const y = 6 + row * 30;
    for (let i = 0; i < 11; i++) {
      const x = 34 + i * 31 + (row % 2) * 14 + (rnd() * 6 - 3);
      if (row === 0 && x > 150 && x < 240) continue;
      add(x, y, 1.55);
    }
  }
  for (let r = 0; r < 4; r++) {
    for (let j = 0; j < 3; j++) add(2 + j * 30 + r * 10 + rnd() * 4, 92 + r * 34, 1.7);
  }
  for (let r = 0; r < 4; r++) {
    for (let k = 0; k < 3; k++) add(316 - k * 30 - r * 10 + rnd() * 4, 92 + r * 34, 1.7);
  }
  add(6, 252, 2.0); add(44, 268, 2.0);
  add(356, 252, 2.0); add(318, 268, 2.0);
  out.sort((a, b) => a.y - b.y);
  return out;
})();

function drawJolly(c: CanvasRenderingContext2D, x: number, y: number, s: number, body: string, acc: string, accColor: string) {
  const pal: Record<string, string> = { X: body, F: "#fff3d6", E: "#26221e", P: "#ffb3a0", M: "#7a4a3a" };
  for (let r = 0; r < JOLLY_MAP.length; r++) {
    const row = JOLLY_MAP[r] ?? "";
    for (let col = 0; col < row.length; col++) {
      const ch = row[col];
      if (!ch || ch === ".") continue;
      c.fillStyle = pal[ch] ?? body;
      c.fillRect(Math.round(x + col * s), Math.round(y + r * s), Math.ceil(s), Math.ceil(s));
    }
  }
  c.fillStyle = accColor;
  if (acc === "cap") {
    c.fillRect(x + 3 * s, y, 8 * s, 2 * s);
    c.fillRect(x + 9 * s, y + 2 * s, 4 * s, 1 * s);
  } else if (acc === "bow") {
    c.fillRect(x + 9 * s, y, 2 * s, 2 * s);
    c.fillRect(x + 12 * s, y, 2 * s, 2 * s);
    c.fillRect(x + 11 * s, y + 1 * s, 1 * s, 1 * s);
  } else if (acc === "glasses") {
    c.fillStyle = "#26221e";
    c.fillRect(x + 4 * s, y + 4 * s, 3 * s, 1 * s); c.fillRect(x + 4 * s, y + 7 * s, 3 * s, 1 * s);
    c.fillRect(x + 4 * s, y + 5 * s, 1 * s, 2 * s); c.fillRect(x + 6 * s, y + 5 * s, 1 * s, 2 * s);
    c.fillRect(x + 8 * s, y + 4 * s, 3 * s, 1 * s); c.fillRect(x + 8 * s, y + 7 * s, 3 * s, 1 * s);
    c.fillRect(x + 8 * s, y + 5 * s, 1 * s, 2 * s); c.fillRect(x + 10 * s, y + 5 * s, 1 * s, 2 * s);
    c.fillRect(x + 7 * s, y + 5 * s, 1 * s, 1 * s);
  } else if (acc === "scarf") {
    c.fillRect(x + 2 * s, y + 9 * s, 10 * s, 2 * s);
    c.fillRect(x + 9 * s, y + 11 * s, 2 * s, 3 * s);
  } else if (acc === "star") {
    c.fillRect(x + 6 * s, y + 11 * s, 2 * s, 2 * s);
    c.fillRect(x + 5 * s, y + 12 * s, 4 * s, 1 * s);
  }
}

// ---------- ちび選手 ----------
function drawGlove(c: CanvasRenderingContext2D, gx: number, gy: number, color: string, dark: string) {
  px(c, gx - 3, gy - 3, 7, 2, color); px(c, gx - 4, gy - 1, 9, 4, color);
  px(c, gx - 3, gy + 3, 7, 2, color); px(c, gx - 4, gy + 1, 2, 2, dark);
  px(c, gx + 2, gy - 2, 2, 2, "rgba(255,255,255,.75)");
}

interface Palette {
  skin: string; skinD: string; hair: string; top: string; topD: string;
  trunks: string; glove: string; gloveD: string; shoe: string;
}
const HUMAN_PALETTES: Record<Exclude<ChibiVariant, "jolly">, Palette> = {
  // 熱血相棒: 緑髪＋黄色トップス
  partner: { skin: "#f2c49b", skinD: "#d99e6f", hair: "#2b6e5c", top: "#f5b93f", topD: "#2b6e5c", trunks: "#2456a8", glove: "#d43a2b", gloveD: "#96200f", shoe: "#26262c" },
  // カイ（猪突猛進）: 赤髪ツンツン
  berserker: { skin: "#f2c49b", skinD: "#d99e6f", hair: "#8c2f1d", top: "#33333c", topD: "#d43a2b", trunks: "#b0271a", glove: "#d43a2b", gloveD: "#96200f", shoe: "#26262c" },
  // ゴウ（鉄壁の計算屋）: 青灰髪＋メガネ
  calculator: { skin: "#f6d7b8", skinD: "#dda87c", hair: "#3a4a66", top: "#274b6e", topD: "#7fd4e8", trunks: "#1d3a56", glove: "#2b8fd4", gloveD: "#174a96", shoe: "#26262c" },
  // ミラ（トリックスター）: 紫髪＋キャップ
  trickster: { skin: "#f2c49b", skinD: "#d99e6f", hair: "#7a4fd0", top: "#4a2b6e", topD: "#e56aa0", trunks: "#5c3396", glove: "#b04fd4", gloveD: "#6e2496", shoe: "#26262c" },
  // ジン（静かな職人）: 茶髪＋鉢巻き
  craftsman: { skin: "#e8b88a", skinD: "#c98f5c", hair: "#4a3220", top: "#3f5a3a", topD: "#c9a86a", trunks: "#33502e", glove: "#3fae6a", gloveD: "#1f6e3e", shoe: "#26262c" },
  balanced: { skin: "#f2c49b", skinD: "#d99e6f", hair: "#26262c", top: "#55555f", topD: "#f5b93f", trunks: "#8c5a1d", glove: "#f08a1d", gloveD: "#96200f", shoe: "#26262c" },
};

function arms(c: CanvasRenderingContext2D, pose: ArenaPose, sleeve: string, glove: string, gloveD: string, t: number, human = false) {
  const arm = (x1: number, y1: number, x2: number, y2: number) => {
    c.strokeStyle = sleeve;
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
  };
  if (pose === "punch") { arm(6, -19, 13, -21); drawGlove(c, 16, -21, glove, gloveD); arm(-6, -19, 1, -18); drawGlove(c, 3, -18, glove, gloveD); }
  else if (pose === "body") { arm(6, -17, 12, -13); drawGlove(c, 15, -12, glove, gloveD); arm(-6, -19, 0, -19); drawGlove(c, 2, -19, glove, gloveD); }
  else if (pose === "upper") { arm(6, -18, 11, -25); drawGlove(c, 13, -28, glove, gloveD); arm(-6, -19, 0, -18); drawGlove(c, 2, -18, glove, gloveD); }
  else if (pose === "guard") { arm(6, -19, 8, -22); drawGlove(c, 9, -23, glove, gloveD); arm(-6, -19, 2, -22); drawGlove(c, 4, -23, glove, gloveD); }
  else if (pose === "hit" || pose === "down") { arm(6, -18, 10, -15); drawGlove(c, 12, -14, glove, gloveD); arm(-6, -18, -10, -15); drawGlove(c, -12, -14, glove, gloveD); }
  else if (pose === "sad") { arm(6, -18, 9, -9); drawGlove(c, 10, -7, glove, gloveD); arm(-6, -18, -9, -9); drawGlove(c, -10, -7, glove, gloveD); }
  else if (pose === "victory") {
    const up = Math.round(Math.abs(Math.sin(t * 6)) * 2);
    arm(6, -19, 10, -27 - up); drawGlove(c, 11, -30 - up, glove, gloveD);
    arm(-6, -19, -10, -27 - up); drawGlove(c, -11, -30 - up, glove, gloveD);
  } else if (human) { arm(6, -19, 9, -20); drawGlove(c, 11, -20, glove, gloveD); arm(-6, -19, 2, -19); drawGlove(c, 4, -19, glove, gloveD); }
  else { arm(6, -19, 10, -17); drawGlove(c, 12, -16, glove, gloveD); arm(-6, -19, 1, -17); drawGlove(c, 3, -16, glove, gloveD); }
}

export type FaceExpression = "glare" | "win" | "lose" | "draw";

// 登録キャラ用: 描画ミニキャラの形はそのままに、登録画像から拾った
// 色（palette）と特徴（耳・ロングヘア）だけを差し替える。
interface RegisteredLook {
  palette: Palette;
  ears: boolean;
  longHair: boolean;
}

function drawHuman(c: CanvasRenderingContext2D, cx: number, cy: number, s: number, dir: number, pose: ArenaPose, t: number, variant: Exclude<ChibiVariant, "jolly">, side?: "blue" | "red", expr?: FaceExpression, noArms = false, look?: RegisteredLook) {
  const base = look?.palette ?? HUMAN_PALETTES[variant];
  const p = side === "blue"
    ? { ...base, trunks: "#2456a8", glove: "#2b6fd4", gloveD: "#174a96" }
    : side === "red"
      ? { ...base, trunks: "#b0271a", glove: "#d43a2b", gloveD: "#96200f" }
      : base;
  c.save();
  c.translate(cx, cy);
  c.scale(dir * s, s);
  const bob = pose === "idle" || pose === "guard" ? Math.round(Math.sin(t * 7 + 2) * 0.7) : 0;
  const lean = pose === "body" ? 2 : pose === "hit" ? -2 : pose === "upper" ? 1 : pose === "sad" ? 1 : 0;
  c.translate(lean, bob + (pose === "sad" ? 2 : 0));
  if (pose === "down") { c.rotate(-0.5); c.translate(0, 4); }
  if (pose === "sad") c.rotate(0.06);
  px(c, -6, -7, 4, 6, p.skin); px(c, 3, -7, 4, 6, p.skin);
  px(c, -7, -2, 6, 2, p.shoe); px(c, 2, -2, 6, 2, p.shoe);
  px(c, -7, -1, 6, 1, p.glove); px(c, 2, -1, 6, 1, p.glove);
  px(c, -7, -12, 15, 6, p.trunks); px(c, -7, -12, 15, 2, "#f5f5f5");
  px(c, -7, -21, 14, 10, p.top); px(c, -7, -21, 14, 2, p.topD);
  px(c, -3, -18, 6, 5, p.topD);
  if (look?.longHair) {
    // 肩の横に垂れる髪（登録画像で髪が肩まで届いている場合だけ）
    px(c, -10, -27, 3, 12, p.hair); px(c, 7, -27, 3, 12, p.hair);
    px(c, -9, -15, 2, 2, p.hair); px(c, 7, -15, 2, 2, p.hair);
  }
  if (look?.ears) {
    // 三角の耳（登録画像の頭頂左右に耳がある場合だけ）
    px(c, -9, -34, 2, 2, p.hair); px(c, -10, -32, 4, 3, p.hair);
    px(c, -8, -33, 2, 2, "#e8a0a8");
    px(c, 7, -34, 2, 2, p.hair); px(c, 6, -32, 4, 3, p.hair);
    px(c, 6, -33, 2, 2, "#e8a0a8");
  }
  px(c, -7, -29, 14, 10, p.skin);
  px(c, -7, -31, 14, 4, p.hair); px(c, -7, -28, 3, 4, p.hair); px(c, 4, -28, 3, 3, p.hair);
  if (variant === "berserker") {
    px(c, -5, -33, 3, 3, p.hair); px(c, 0, -34, 3, 4, p.hair); px(c, 4, -33, 3, 3, p.hair);
  } else if (variant === "trickster") {
    px(c, -8, -33, 16, 3, "#e56aa0"); px(c, 6, -30, 6, 2, "#e56aa0");
  } else if (variant === "craftsman") {
    px(c, -8, -29, 16, 3, "#f5f5f5"); px(c, -1, -29, 3, 3, "#d43a2b");
    px(c, -10, -27, 3, 5, "#f5f5f5");
  } else if (variant === "calculator") {
    px(c, -7, -32, 14, 2, p.hair);
  }
  if (pose === "hit" || pose === "down" || pose === "sad") {
    px(c, -5, -24, 3, 1, "#26221e"); px(c, 2, -24, 3, 1, "#26221e");
  } else {
    px(c, -4, -25, 2, 2, "#26221e"); px(c, 3, -25, 2, 2, "#26221e");
    px(c, -5, -27, 3, 1, p.hair); px(c, 2, -27, 3, 1, p.hair);
  }
  if (variant === "calculator") {
    c.strokeStyle = "#26221e";
    c.lineWidth = 1;
    c.strokeRect(-6.5, -26.5, 5, 4);
    c.strokeRect(1.5, -26.5, 5, 4);
    px(c, -1, -25, 2, 1, "#26221e");
  }
  px(c, -1, -21, 4, 1, p.skinD);
  if (expr === "glare") {
    px(c, -6, -28, 3, 1, "#26221e"); px(c, -3, -27, 3, 1, "#26221e");
    px(c, 4, -28, 3, 1, "#26221e"); px(c, 1, -27, 3, 1, "#26221e");
    px(c, -2, -20, 5, 1, "#26221e"); px(c, -1, -20, 3, 1, "#ffffff");
    px(c, 0, -20, 1, 1, "#26221e");
    px(c, 7, -24, 2, 3, "#7fd4e8");
  } else if (expr === "win") {
    px(c, -5, -25, 4, 2, p.skin); px(c, 2, -25, 4, 2, p.skin);
    px(c, -5, -24, 1, 1, "#26221e"); px(c, -4, -25, 2, 1, "#26221e"); px(c, -2, -24, 1, 1, "#26221e");
    px(c, 2, -24, 1, 1, "#26221e"); px(c, 3, -25, 2, 1, "#26221e"); px(c, 5, -24, 1, 1, "#26221e");
    px(c, -3, -20, 7, 2, "#26221e"); px(c, -2, -20, 5, 1, "#ffffff");
    px(c, -11, -30, 1, 3, "#ffd75e"); px(c, -12, -29, 3, 1, "#ffd75e");
    px(c, 10, -28, 1, 3, "#ffd75e"); px(c, 9, -27, 3, 1, "#ffd75e");
  } else if (expr === "lose") {
    px(c, 1, -27, 6, 5, "rgba(122,79,208,.55)");
    px(c, -5, -25, 1, 1, "#26221e"); px(c, -3, -25, 1, 1, "#26221e");
    px(c, -4, -24, 1, 1, "#26221e");
    px(c, -5, -23, 1, 1, "#26221e"); px(c, -3, -23, 1, 1, "#26221e");
    px(c, -7, -21, 5, 2, "#f3d9a8"); px(c, -6, -22, 3, 4, "#f3d9a8");
    px(c, -10, -27, 2, 3, "#7fd4e8"); px(c, 9, -24, 2, 3, "#7fd4e8");
    px(c, -2, -19, 2, 1, "#26221e"); px(c, 1, -20, 2, 1, "#26221e");
  }
  if (!noArms) arms(c, pose, p.skin, p.glove, p.gloveD, t, true);
  c.restore();
}

// デフォルトキャラJollyの選手版（ゲスト向けマスク用）。観客Jollyと同じ丸い体・
// クリーム色の顔で、鉢巻き・トランクス・グローブのコーナー色と
// 向き（青=右向き／赤=左向き）で両コーナーを見分ける。
function drawJollyFighter(c: CanvasRenderingContext2D, cx: number, cy: number, s: number, dir: number, pose: ArenaPose, t: number, expr?: FaceExpression, noArms = false, side: "blue" | "red" = "blue") {
  c.save();
  c.translate(cx, cy);
  c.scale(dir * s, s);
  const bob = pose === "idle" || pose === "guard" ? Math.round(Math.sin(t * 7 + 1) * 0.7) : 0;
  const lean = pose === "body" ? 2 : pose === "hit" ? -2 : pose === "upper" ? 1 : pose === "sad" ? 1 : 0;
  c.translate(lean, bob + (pose === "sad" ? 2 : 0));
  if (pose === "down") { c.rotate(-0.5); c.translate(0, 4); }
  if (pose === "sad") c.rotate(0.06);
  const body = "#f0e2c8", bodyD = "#d9c49a", face = "#fff3d6";
  const cornerColor = side === "red" ? "#d43a2b" : "#2b6fd4";
  const cornerDark = side === "red" ? "#96200f" : "#174a96";
  const trunks = side === "red" ? "#b0271a" : "#2456a8";
  // 脚（クリーム色。トランクスの下から靴までつなぐ。相棒／人間と
  // 同じ位置・太さで、縁だけ濃いクリームにして明るいキャンバスでも
  // 脚として読めるようにする）
  px(c, -6, -7, 4, 6, bodyD); px(c, 3, -7, 4, 6, bodyD);
  px(c, -5, -7, 2, 5, body); px(c, 4, -7, 2, 5, body);
  // 足（コーナー色のライン入り）
  px(c, -7, -2, 6, 2, bodyD); px(c, 2, -2, 6, 2, bodyD);
  px(c, -7, -1, 6, 1, cornerColor); px(c, 2, -1, 6, 1, cornerColor);
  // 丸い体
  px(c, -7, -30, 14, 2, body);
  px(c, -9, -28, 18, 2, body);
  px(c, -10, -26, 20, 14, body);
  px(c, -9, -12, 18, 3, body);
  px(c, -10, -26, 2, 14, bodyD); px(c, 8, -26, 2, 14, bodyD);
  px(c, -9, -13, 18, 1, bodyD);
  // トランクス（コーナー色）
  px(c, -9, -11, 18, 5, trunks); px(c, -9, -11, 18, 2, "#f5f5f5");
  px(c, -2, -9, 4, 3, cornerDark);
  // 顔
  px(c, -6, -26, 12, 2, face);
  px(c, -7, -24, 14, 8, face);
  px(c, -6, -16, 12, 2, face);
  // 鉢巻き（コーナー色）＋結び目の垂れ
  px(c, -10, -30, 20, 3, cornerColor);
  px(c, -10, -28, 20, 1, cornerDark);
  px(c, -3, -30, 6, 3, cornerDark);
  px(c, -12, -28, 3, 6, cornerColor); px(c, -12, -23, 3, 1, cornerDark);
  // ほっぺ
  px(c, -8, -19, 3, 2, "#ffb3a0"); px(c, 6, -19, 3, 2, "#ffb3a0");
  if (pose === "hit" || pose === "down" || pose === "sad") {
    px(c, -5, -22, 3, 1, "#26221e"); px(c, 3, -22, 3, 1, "#26221e");
  } else {
    px(c, -4, -23, 2, 3, "#26221e"); px(c, 3, -23, 2, 3, "#26221e");
  }
  px(c, -1, -19, 3, 1, "#7a4a3a"); px(c, 0, -18, 1, 1, "#7a4a3a");
  if (expr === "glare") {
    px(c, -7, -26, 3, 1, "#26221e"); px(c, -4, -25, 3, 1, "#26221e");
    px(c, 5, -26, 3, 1, "#26221e"); px(c, 2, -25, 3, 1, "#26221e");
    px(c, -2, -18, 5, 1, "#26221e"); px(c, -1, -18, 3, 1, "#ffffff");
    px(c, 0, -18, 1, 1, "#26221e");
  } else if (expr === "win") {
    px(c, -5, -23, 4, 2, face); px(c, 2, -23, 4, 2, face);
    px(c, -5, -22, 1, 1, "#26221e"); px(c, -4, -23, 2, 1, "#26221e"); px(c, -2, -22, 1, 1, "#26221e");
    px(c, 2, -22, 1, 1, "#26221e"); px(c, 3, -23, 2, 1, "#26221e"); px(c, 5, -22, 1, 1, "#26221e");
    px(c, -3, -18, 7, 2, "#26221e"); px(c, -2, -18, 5, 1, "#ffffff");
    px(c, -13, -32, 1, 3, "#ffd75e"); px(c, -14, -31, 3, 1, "#ffd75e");
    px(c, 12, -30, 1, 3, "#ffd75e"); px(c, 11, -29, 3, 1, "#ffd75e");
  } else if (expr === "lose") {
    px(c, 1, -25, 6, 5, "rgba(122,79,208,.55)");
    px(c, -5, -23, 1, 1, "#26221e"); px(c, -3, -23, 1, 1, "#26221e");
    px(c, -4, -22, 1, 1, "#26221e");
    px(c, -5, -21, 1, 1, "#26221e"); px(c, -3, -21, 1, 1, "#26221e");
    px(c, -8, -19, 5, 2, "#f3d9a8"); px(c, -7, -20, 3, 4, "#f3d9a8");
    px(c, -12, -26, 2, 3, "#7fd4e8"); px(c, 11, -23, 2, 3, "#7fd4e8");
    px(c, -2, -17, 2, 1, "#26221e"); px(c, 1, -18, 2, 1, "#26221e");
  }
  if (!noArms) arms(c, pose, body, cornerColor, cornerDark, t);
  c.restore();
}

// ---------- 登録キャラの色・特徴の抽出 ----------
// 登録ちび全身／アバターをドット化して貼ると、細部が残って
// イラストを貼った見た目になってしまう。試合中は以前の描画ドット
// ミニキャラの形に戻し、登録画像からは髪・顔・服・差し色と
// 耳・ロングヘアの有無だけを拾って反映する。読み込み終わるまでは
// variant の描画ミニキャラで戦い、失敗したらそのまま描画
// ミニキャラに留まる（登録済みでも画面が空にならない）。
const registeredLooks = new Map<string, RegisteredLook | null>();
const registeredPending = new Set<string>();

type Rgb = { r: number; g: number; b: number };
const rgbHex = ({ r, g, b }: Rgb) =>
  `#${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
const shadeRgb = ({ r, g, b }: Rgb, f: number): Rgb => ({ r: r * f, g: g * f, b: b * f });
const lumRgb = ({ r, g, b }: Rgb) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;
const satRgb = ({ r, g, b }: Rgb) => {
  const mx = Math.max(r, g, b);
  return mx === 0 ? 0 : (mx - Math.min(r, g, b)) / mx;
};
const distRgb = (a: Rgb, b: Rgb) =>
  Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

function extractRegisteredLook(img: HTMLImageElement): RegisteredLook | null {
  const scale = Math.min(1, 160 / Math.max(img.naturalWidth, img.naturalHeight));
  const sw = Math.max(1, Math.round(img.naturalWidth * scale));
  const sh = Math.max(1, Math.round(img.naturalHeight * scale));
  const src = document.createElement("canvas");
  src.width = sw;
  src.height = sh;
  const sg = src.getContext("2d");
  if (!sg) return null;
  sg.drawImage(img, 0, 0, sw, sh);
  const data = sg.getImageData(0, 0, sw, sh).data;
  const at = (x: number, y: number) => {
    const i = (y * sw + x) * 4;
    return { r: data[i] ?? 0, g: data[i + 1] ?? 0, b: data[i + 2] ?? 0, a: data[i + 3] ?? 0 };
  };
  // キャラ本体の範囲（透明な余白を除く）
  let minX = sw, minY = sh, maxX = -1, maxY = -1;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      if (at(x, y).a > 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;

  // 本体範囲に対する割合で領域を指定し、その中の代表色を拾う。
  // 色は16段階に丸めて数え、平均色を返す。ほぼ白は背景・白目の
  // 拾い間違いを避けるため、他に候補がある限り外す。
  const pickColor = (
    x0: number, y0: number, x1: number, y1: number,
    opts?: { lightOnly?: boolean; avoid?: Rgb },
  ): Rgb | null => {
    const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
    const xa = Math.floor(minX + bw * x0), xb = Math.ceil(minX + bw * x1);
    const ya = Math.floor(minY + bh * y0), yb = Math.ceil(minY + bh * y1);
    for (let y = ya; y < yb; y++) {
      for (let x = xa; x < xb; x++) {
        const pxv = at(x, y);
        if (pxv.a <= 128) continue;
        const key = ((pxv.r >> 4) << 8) | ((pxv.g >> 4) << 4) | (pxv.b >> 4);
        const cur = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
        cur.n += 1; cur.r += pxv.r; cur.g += pxv.g; cur.b += pxv.b;
        buckets.set(key, cur);
      }
    }
    const cands = [...buckets.values()]
      .map((v) => ({ n: v.n, rgb: { r: v.r / v.n, g: v.g / v.n, b: v.b / v.n } }))
      .sort((a, b) => b.n - a.n);
    const usable = cands.filter(({ rgb }) =>
      !(rgb.r > 242 && rgb.g > 242 && rgb.b > 242)
      && (!opts?.lightOnly || lumRgb(rgb) > 0.5)
      && (!opts?.avoid || distRgb(rgb, opts.avoid) > 48));
    return (usable[0] ?? cands[0])?.rgb ?? null;
  };
  // 領域の中で不透明ピクセルが占める割合（耳・髪の形判定用）
  const coverage = (x0: number, y0: number, x1: number, y1: number, near?: Rgb) => {
    let hit = 0, total = 0;
    const xa = Math.floor(minX + bw * x0), xb = Math.ceil(minX + bw * x1);
    const ya = Math.floor(minY + bh * y0), yb = Math.ceil(minY + bh * y1);
    for (let y = ya; y < yb; y++) {
      for (let x = xa; x < xb; x++) {
        total += 1;
        const pxv = at(x, y);
        if (pxv.a > 128 && (!near || distRgb(pxv, near) < 72)) hit += 1;
      }
    }
    return total === 0 ? 0 : hit / total;
  };

  const hairRaw = pickColor(0.08, 0, 0.92, 0.24);
  const face = pickColor(0.36, 0.18, 0.64, 0.42, { lightOnly: true })
    ?? pickColor(0.36, 0.18, 0.64, 0.42)
    ?? { r: 242, g: 196, b: 155 };
  // 髪と顔が同系色（毛色の濃淡など）なら髪を落として境目を作る
  const hair = hairRaw
    ? (distRgb(hairRaw, face) < 40 ? shadeRgb(hairRaw, 0.62) : hairRaw)
    : { r: 38, g: 38, b: 44 };
  const top = pickColor(0.18, 0.46, 0.82, 0.74, { avoid: face })
    ?? { r: 85, g: 85, b: 95 };
  // 差し色: 全体で鮮やかさ×面積が一番大きい色（リボン・ライン等）。
  // 顔・服と同系色は除く。無ければ服の明色。
  const accent = (() => {
    const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
    let total = 0;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const pxv = at(x, y);
        if (pxv.a <= 128) continue;
        total += 1;
        const key = ((pxv.r >> 4) << 8) | ((pxv.g >> 4) << 4) | (pxv.b >> 4);
        const cur = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
        cur.n += 1; cur.r += pxv.r; cur.g += pxv.g; cur.b += pxv.b;
        buckets.set(key, cur);
      }
    }
    let best: Rgb | null = null;
    let bestScore = 0;
    for (const v of buckets.values()) {
      if (v.n < total * 0.005) continue;
      const rgb = { r: v.r / v.n, g: v.g / v.n, b: v.b / v.n };
      if (distRgb(rgb, face) <= 48 || distRgb(rgb, top) <= 48) continue;
      const score = satRgb(rgb) * Math.sqrt(v.n);
      if (satRgb(rgb) > 0.35 && score > bestScore) {
        bestScore = score;
        best = rgb;
      }
    }
    return best;
  })();
  const topD = accent ?? shadeRgb(top, 1.45);

  // 耳: 頭頂の左右隅が埋まっていて中央が空いている形
  const ears = coverage(0, 0, 0.2, 0.13) > 0.35
    && coverage(0.8, 0, 1, 0.13) > 0.35
    && coverage(0.36, 0, 0.64, 0.07) < 0.35;
  // ロングヘア: 肩の横に髪色が垂れている
  const longHair = coverage(0, 0.34, 0.15, 0.58, hairRaw ?? hair) > 0.22
    || coverage(0.85, 0.34, 1, 0.58, hairRaw ?? hair) > 0.22;

  return {
    palette: {
      skin: rgbHex(face),
      skinD: rgbHex(shadeRgb(face, 0.8)),
      hair: rgbHex(hair),
      top: rgbHex(top),
      topD: rgbHex(topD),
      // トランクス・グローブはコーナー色で上書きされる
      trunks: "#8c5a1d", glove: "#f08a1d", gloveD: "#96200f",
      shoe: "#26262c",
    },
    ears,
    longHair,
  };
}

function registeredLook(url: string): RegisteredLook | null {
  if (registeredLooks.has(url)) return registeredLooks.get(url) ?? null;
  if (!registeredPending.has(url)) {
    registeredPending.add(url);
    void processPoseImage(url)
      .then((processed) => new Promise<void>((resolve) => {
        const img = new Image();
        img.onload = () => {
          try {
            registeredLooks.set(url, extractRegisteredLook(img));
          } catch {
            registeredLooks.set(url, null);
          }
          resolve();
        };
        img.onerror = () => {
          registeredLooks.set(url, null);
          resolve();
        };
        img.src = processed ?? url;
      }))
      .catch(() => { registeredLooks.set(url, null); })
      .finally(() => { registeredPending.delete(url); });
  }
  return null;
}

// 観客Jollyは色・小物の組み合わせごとにスプライト化して使い回す。
// 毎フレーム全員分をドット単位で描くとスマホで描画が詰まり、
// 通信以前に動きがカクつく原因になる。
const jollySprites = new Map<string, HTMLCanvasElement>();
function jollySprite(body: string, acc: string, accColor: string): HTMLCanvasElement {
  const key = `${body}|${acc}|${accColor}`;
  const hit = jollySprites.get(key);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = 28;
  cv.height = 32;
  const g = cv.getContext("2d");
  if (g) {
    g.imageSmoothingEnabled = false;
    drawJolly(g, 0, 0, 2, body, acc, accColor);
  }
  jollySprites.set(key, cv);
  return cv;
}
function drawCrowd(c: CanvasRenderingContext2D, t: number, excite: number) {
  for (const m of CROWD) {
    const amp = 1.2 + excite * 3.2;
    const bobY = Math.abs(Math.sin(t * m.speed + m.phase)) * -amp;
    c.fillStyle = "rgba(0,0,0,.3)";
    c.beginPath();
    c.ellipse(m.x + 7 * m.s, m.y + 16 * m.s, 7 * m.s, 2.2 * m.s, 0, 0, Math.PI * 2);
    c.fill();
    c.drawImage(jollySprite(m.body, m.acc, m.accColor), m.x, m.y + bobY, 14 * m.s, 16 * m.s);
  }
}

// ---------- 会場・リング ----------
function drawStandsStatic(c: CanvasRenderingContext2D) {
  const grad = c.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "#3a2410");
  grad.addColorStop(0.55, "#2b1a0a");
  grad.addColorStop(1, "#1a0f05");
  c.fillStyle = grad;
  c.fillRect(0, 0, W, H);
  const woods = ["#c99a63", "#b8894f", "#a87842"];
  for (let row = 0; row < 3; row++) {
    const y = 26 + row * 30;
    c.fillStyle = woods[row] ?? "#b8894f";
    c.fillRect(0, y, W, 12);
    c.fillStyle = "rgba(0,0,0,.28)";
    c.fillRect(0, y + 12, W, 5);
    c.fillStyle = "rgba(255,240,210,.25)";
    for (let i = 0; i < 13; i++) c.fillRect(i * 32 + 4, y + 2, 24, 2);
  }
  for (let r = 0; r < 4; r++) {
    const yy = 118 + r * 34;
    const wood = woods[r % 3] ?? "#b8894f";
    poly(c, [{ x: 0, y: yy }, { x: 96 - r * 8, y: yy + 26 }, { x: 96 - r * 8, y: yy + 38 }, { x: 0, y: yy + 12 }], wood);
    poly(c, [{ x: W, y: yy }, { x: W - 96 + r * 8, y: yy + 26 }, { x: W - 96 + r * 8, y: yy + 38 }, { x: W, y: yy + 12 }], wood);
    poly(c, [{ x: 0, y: yy + 12 }, { x: 96 - r * 8, y: yy + 38 }, { x: 96 - r * 8, y: yy + 43 }, { x: 0, y: yy + 17 }], "rgba(0,0,0,.25)");
    poly(c, [{ x: W, y: yy + 12 }, { x: W - 96 + r * 8, y: yy + 38 }, { x: W - 96 + r * 8, y: yy + 43 }, { x: W, y: yy + 17 }], "rgba(0,0,0,.25)");
  }
}

function drawRingBase(c: CanvasRenderingContext2D) {
  const tl = iso(-1, -1), tr = iso(1, -1), br = iso(1, 1), bl = iso(-1, 1);
  const d = 30;
  poly(c, [bl, br, { x: br.x, y: br.y + d }, { x: bl.x, y: bl.y + d }], "#174a96");
  poly(c, [tl, bl, { x: bl.x, y: bl.y + d }, { x: tl.x, y: tl.y + d }], "#1d5cb8");
  poly(c, [tr, br, { x: br.x, y: br.y + d }, { x: tr.x, y: tr.y + d }], "#123a78");
  c.save();
  c.fillStyle = "#ffd75e";
  c.font = "13px sans-serif";
  c.textAlign = "center";
  c.fillText("BATTLEMUSE", RING.cx, br.y + d - 8);
  c.restore();
  poly(c, [tl, tr, br, bl], "#a8d8f0");
  c.strokeStyle = "rgba(70,130,180,.45)";
  c.lineWidth = 1;
  for (let i = -2; i <= 2; i++) {
    const p1 = iso(i / 2.5, -1), p2 = iso(i / 2.5, 1), p3 = iso(-1, i / 2.5), p4 = iso(1, i / 2.5);
    c.beginPath(); c.moveTo(p1.x, p1.y); c.lineTo(p2.x, p2.y); c.stroke();
    c.beginPath(); c.moveTo(p3.x, p3.y); c.lineTo(p4.x, p4.y); c.stroke();
  }
  c.save();
  c.translate(RING.cx, RING.cy);
  c.scale(1, 0.5);
  c.fillStyle = "rgba(43,111,212,.35)";
  c.beginPath(); c.ellipse(0, 4, 17, 13, 0, 0, Math.PI * 2); c.fill();
  for (const [tx, ty] of [[-19, -9], [-7, -15], [7, -15], [19, -9]] as const) {
    c.beginPath(); c.ellipse(tx, ty, 6, 8, 0, 0, Math.PI * 2); c.fill();
  }
  c.restore();
  poly(c, [tl, iso(-0.78, -1), iso(-1, -0.78)], "rgba(255,255,255,.5)");
  poly(c, [br, iso(0.78, 1), iso(1, 0.78)], "rgba(255,255,255,.5)");
}

const POSTS = [
  { x: -1, y: -1, color: "#f5f5f5", dark: "#b9bec7" },
  { x: 1, y: -1, color: "#d43a2b", dark: "#96200f" },
  { x: 1, y: 1, color: "#f5f5f5", dark: "#b9bec7" },
  { x: -1, y: 1, color: "#2b6fd4", dark: "#174a96" },
];
const ROPE_COLORS = ["#d43a2b", "#f5f5f5", "#2b6fd4"];
function drawRopes(c: CanvasRenderingContext2D, front: boolean) {
  const edges = front ? [[3, 2], [2, 1]] : [[0, 3], [0, 1]];
  for (let lvl = 0; lvl < 3; lvl++) {
    const lift = 16 + lvl * 13;
    for (const [ai, bi] of edges) {
      const pa = POSTS[ai ?? 0];
      const pb = POSTS[bi ?? 0];
      if (!pa || !pb) continue;
      const sa = iso(pa.x, pa.y);
      const sb = iso(pb.x, pb.y);
      const a = { x: sa.x, y: sa.y - lift };
      const b = { x: sb.x, y: sb.y - lift };
      c.strokeStyle = "rgba(0,0,0,.35)";
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(a.x, a.y + 1);
      c.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + 5, b.x, b.y + 1);
      c.stroke();
      c.strokeStyle = ROPE_COLORS[lvl] ?? "#f5f5f5";
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + 5, b.x, b.y);
      c.stroke();
    }
  }
}
function drawPosts(c: CanvasRenderingContext2D, front: boolean) {
  const idx = front ? [3, 2, 1] : [0];
  for (const i of idx) {
    const p = POSTS[i];
    if (!p) continue;
    const s = iso(p.x, p.y);
    px(c, s.x - 4, s.y - 52, 8, 54, p.color);
    px(c, s.x + 1, s.y - 52, 3, 54, p.dark);
    px(c, s.x - 5, s.y - 56, 10, 6, p.color);
    px(c, s.x - 5, s.y - 56, 10, 2, "rgba(255,255,255,.6)");
  }
}

interface Label { x: number; y: number; text: string; color: string; t: number; life: number }
interface FloatNum { x: number; y: number; text: string; color: string; t: number; life: number }

export function IsoArena({ blue, red, ev, crowd, slowmo, phase, paused }: {
  blue: ArenaFighter;
  red: ArenaFighter;
  ev: ArenaEvent | null;
  /** サーバーの歓声 0..100 */
  crowd: number;
  slowmo: boolean;
  /** lobby | prematch | fighting | corner_time | finished */
  phase: string;
  paused: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef({ blue, red, ev, crowd, slowmo, phase, paused });
  propsRef.current = { blue, red, ev, crowd, slowmo, phase, paused };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const c = canvas.getContext("2d");
    if (!c) return;
    c.imageSmoothingEnabled = false;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let raf = 0;
    let last = performance.now();
    let t = 0;
    let excite = 0;
    let lastSeq = -1;
    let lastPhase = "";
    const labels: Label[] = [];
    const floats: FloatNum[] = [];

    // 現行デザインの選手状態そのまま（newFighter）: 位置はリング座標1つだけ。
    // サーバー位置は追わない。判定イベントだけを attack() と同じ形で反映する。
    interface Sim {
      x: number; y: number; tx: number; ty: number;
      pose: ArenaPose; poseT: number; moveT: number;
      combo: number; flash: number;
      // 固まり検知: 一定時間ほぼ動いていなければ目標を引き直す
      stillT: number; anchorX: number; anchorY: number;
    }
    const newSim = (x: number, y: number): Sim => ({
      x, y, tx: x, ty: y, pose: "idle", poseT: 0, moveT: 0, combo: 0, flash: 0,
      stillT: 0, anchorX: x, anchorY: y,
    });
    const sim: Record<"blue" | "red", Sim> = {
      blue: newSim(-0.42, 0.1),
      red: newSim(0.42, -0.1),
    };
    const resetSim = () => {
      sim.blue = newSim(-0.42, 0.1);
      sim.red = newSim(0.42, -0.1);
    };

    const screenOf = (side: "blue" | "red") => iso(sim[side].x, sim[side].y);

    // 表示ポーズ: ダウン／勝利（サーバー状態）が最優先、次に判定イベントの
    // ポーズ（現行デザインの poseT: 攻撃0.42・被弾0.4・ガード0.35秒で待機へ戻る）、
    // 最後に守り戦術のガード。App側の「900ms保持」には引きずられない。
    const effectivePose = (side: "blue" | "red"): ArenaPose => {
      const propPose = propsRef.current[side].pose;
      if (propPose === "down" || propPose === "victory") return propPose;
      if (sim[side].poseT > 0) return sim[side].pose;
      if (propPose === "guard") return "guard";
      return "idle";
    };

    // 現行デザインの attack() の反映部分: 攻撃ポーズ0.42秒、ガード0.35秒、
    // 被弾0.4秒＋フラッシュ0.18秒＋ノックバック0.09（位置そのものが
    // 少し後退して残り、その後のステップで戻る）。踏み込みの移動や
    // オフセット足し算は現行デザインにないので入れない。
    const onEvent = (e: ArenaEvent) => {
      const addLabel = (side: "blue" | "red", text: string, color: string) => {
        const p = screenOf(side);
        labels.push({ x: p.x, y: p.y - 104, text, color, t: 0, life: 0.95 });
        if (labels.length > 4) labels.shift();
      };
      const addFloat = (side: "blue" | "red", text: string, color: string) => {
        const p = screenOf(side);
        floats.push({ x: p.x + rand(-8, 8), y: p.y - 72, text, color, t: 0, life: 0.8 });
      };
      const sides = [
        { side: "blue" as const, punch: e.bluePunch, dmg: e.blueDamage, blocked: e.blueBlocked, miss: e.blueMiss, color: "#2b6fd4" },
        { side: "red" as const, punch: e.redPunch, dmg: e.redDamage, blocked: e.redBlocked, miss: e.redMiss, color: "#d43a2b" },
      ];
      for (const s of sides) {
        const foe = s.side === "blue" ? "red" : "blue";
        const att = sim[s.side];
        const def = sim[foe];
        if (s.punch) {
          att.pose = s.punch === "body" ? "body"
            : s.punch === "upper" || s.punch === "counter" || s.punch === "special" ? "upper" : "punch";
          att.poseT = s.punch === "special" ? 0.7 : 0.42;
          if (s.punch === "special") addLabel(s.side, "必殺！", "#f5b93f");
        }
        if (s.dmg > 0) {
          // 同時交換では自分の技の絵を被弾で潰さない（ノックバックと
          // フラッシュは出す）
          const foePunched = foe === "blue" ? e.bluePunch : e.redPunch;
          if (!foePunched) {
            def.pose = "hit";
            def.poseT = 0.4;
          }
          def.flash = 0.18;
          att.combo += 1;
          const dx = def.x - att.x;
          const dy = def.y - att.y;
          const d = Math.max(0.05, Math.sqrt(dx * dx + dy * dy));
          def.x = clamp(def.x + (dx / d) * 0.09, -0.85, 0.85);
          def.y = clamp(def.y + (dy / d) * 0.09, -0.85, 0.85);
          addFloat(foe, `-${s.dmg.toFixed(1)}`, s.side === "blue" ? "#ffd75e" : "#ff8a7a");
          if (att.combo >= 3) addLabel(s.side, `${att.combo}コンボ`, s.color);
          else if (s.punch === "body") addLabel(s.side, "ボディ！", s.color);
          else if (s.punch === "upper") addLabel(s.side, "アッパー！", s.color);
          else if (s.punch === "counter") addLabel(s.side, "カウンター！", s.color);
          excite = clamp(excite + 0.45, 0, 1);
        }
        // blocked は「この側がガードで受けた」という守った側基準のフラグ
        // （miss は攻撃側基準）。現行デザインではガードで位置は動かない。
        if (s.blocked) {
          sim[foe].combo = 0;
          sim[s.side].pose = "guard";
          sim[s.side].poseT = 0.35;
          addLabel(s.side, Math.random() < 0.4 ? "パーリング" : "ガード", "#3a6ea8");
          excite = clamp(excite + 0.25, 0, 1);
        } else if (s.miss && s.dmg <= 0) {
          att.combo = 0;
          // 回避: 現行デザインにない判定なので、衝撃ではなく通常ステップの
          // 目標点を斜め横へ置き換えて一歩逃げる形にする
          const dx = def.x - att.x;
          const dy = def.y - att.y;
          const d = Math.max(0.05, Math.sqrt(dx * dx + dy * dy));
          let pxn = -dy / d;
          let pyn = dx / d;
          if (pxn + pyn < 0) { pxn = -pxn; pyn = -pyn; }
          def.tx = clamp(def.x + pxn * 0.28 + (dx / d) * 0.08, -0.85, 0.85);
          def.ty = clamp(def.y + pyn * 0.28 + (dy / d) * 0.08, -0.85, 0.85);
          def.moveT = Math.max(def.moveT, 0.55);
          if (s.punch === "body") addLabel(s.side, "ボディ！", s.color);
          else if (s.punch === "upper") addLabel(s.side, "アッパー！", s.color);
        }
      }
    };

    // 現行デザインの stepFighter() の移動部分そのまま。戦術は目標半径の寄せ
    // だけに使い、引き直し間隔・角度の振れ・等速は現行デザインの数値を保つ。
    const stepFighter = (side: "blue" | "red", dt: number) => {
      const f = sim[side];
      const opp = sim[side === "blue" ? "red" : "blue"];
      const prop = propsRef.current[side];
      f.poseT -= dt;
      f.flash -= dt;
      if (f.poseT <= 0 && f.pose !== "down") f.pose = "idle";

      const phaseNow = propsRef.current.phase;
      if (phaseNow === "corner_time") {
        // コーナーへ歩いて戻る（青は左下ポスト、赤は右上ポスト側）。
        // 着いたら小刻みに動き回って、端で固まって見えないようにする。
        const cx0 = side === "blue" ? -0.74 : 0.74;
        const cy0 = side === "blue" ? 0.74 : -0.74;
        f.moveT -= dt;
        const targetFar = Math.hypot(f.tx - cx0, f.ty - cy0) > 0.25;
        if (targetFar || f.moveT <= 0) {
          f.moveT = rand(0.7, 1.3);
          const arrived = Math.hypot(f.x - cx0, f.y - cy0) < 0.22;
          f.tx = clamp(cx0 + (arrived ? rand(-0.09, 0.09) : 0), -0.85, 0.85);
          f.ty = clamp(cy0 + (arrived ? rand(-0.09, 0.09) : 0), -0.85, 0.85);
        }
      } else if (phaseNow === "fighting") {
        const dx = f.x - opp.x;
        const dy = f.y - opp.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        f.moveT -= dt;
        if (f.moveT <= 0) {
          f.moveT = rand(0.5, 1.1);
          const tactic = prop.tactic;
          const closing = tactic === "advance" || tactic === "body"
            || tactic === "upper" || tactic === "clinch";
          const keeping = tactic === "retreat" || tactic === "guard"
            || tactic === "counter" || tactic === "encourage";
          let want: number;
          if (closing) want = 0.4;
          else if (tactic === "retreat") want = rand(0.55, 0.72);
          else if (keeping) want = rand(0.45, 0.65);
          else if (tactic === "jab" || tactic === "straight") want = rand(0.38, 0.52);
          else if (tactic === "circle") want = rand(0.42, 0.62);
          else want = rand(0.38, 0.62);
          if (!keeping && d > 0.55) want = 0.4;
          // 離れすぎたら戦術によらず詰める（両端で睨み合って止まらない）。
          // 近すぎたら間合いを取り直す。
          if (d > 1.0) want = Math.min(want, tactic === "retreat" ? 0.5 : 0.42);
          if (d < 0.26) want = 0.44;
          const spread = tactic === "circle" ? 1.3 : d < 0.26 ? 0.35 : 0.9;
          const ang = Math.atan2(dy, dx) + rand(-spread, spread);
          f.tx = clamp(opp.x + Math.cos(ang) * want, -0.8, 0.8);
          f.ty = clamp(opp.y + Math.sin(ang) * want, -0.8, 0.8);
          // 端に寄った目標は少し中央へ引き戻す（ロープ際張り付き防止）
          if (Math.abs(f.tx) > 0.68) f.tx *= 0.9;
          if (Math.abs(f.ty) > 0.68) f.ty *= 0.9;
        }
      } else {
        return; // ロビー・作戦・終了後はその場で揺れるだけ（現行デザインの over と同じ）
      }
      const mx = f.tx - f.x;
      const my = f.ty - f.y;
      const md = Math.sqrt(mx * mx + my * my);
      const stamina = Number.isFinite(prop.stamina) ? clamp(prop.stamina, 0, 100) : 100;
      const speed = 0.55 * (0.6 + stamina / 160) * (reduced ? 0.5 : 1);
      if (md > 0.02 && effectivePose(side) !== "hit" && effectivePose(side) !== "down") {
        f.x += (mx / md) * Math.min(md, speed * dt);
        f.y += (my / md) * Math.min(md, speed * dt);
      }
      f.x = clamp(f.x, -0.84, 0.84);
      f.y = clamp(f.y, -0.84, 0.84);

      // 固まり保険: 対戦中に1.4秒ほぼ動いていなければ、中央寄りへ
      // 目標を引き直して必ず動き出す（ダウン・被弾中は除く）。
      f.stillT += dt;
      if (f.stillT >= 1.4) {
        const moved = Math.hypot(f.x - f.anchorX, f.y - f.anchorY);
        f.anchorX = f.x;
        f.anchorY = f.y;
        f.stillT = 0;
        const poseNow = effectivePose(side);
        if (phaseNow === "fighting" && moved < 0.05 && poseNow !== "down" && poseNow !== "hit") {
          const angC = Math.atan2(-f.y, -f.x) + rand(-0.8, 0.8);
          f.tx = clamp(f.x + Math.cos(angC) * rand(0.35, 0.55), -0.78, 0.78);
          f.ty = clamp(f.y + Math.sin(angC) * rand(0.35, 0.55), -0.78, 0.78);
          f.moveT = rand(0.8, 1.3);
        }
      }
    };

    // 選手が画面上で重なって片方がもう片方の陰に消えないよう、
    // 中心同士が近すぎたら画面の横方向へそっと押し分ける。
    // 位置が壊れた（NaN等）場合も初期位置へ戻して必ず見せる。
    const separateFighters = () => {
      for (const side of ["blue", "red"] as const) {
        const f = sim[side];
        if (!Number.isFinite(f.x) || !Number.isFinite(f.y)) {
          sim[side] = side === "blue" ? newSim(-0.42, 0.1) : newSim(0.42, -0.1);
        }
        sim[side].x = clamp(sim[side].x, -0.84, 0.84);
        sim[side].y = clamp(sim[side].y, -0.84, 0.84);
      }
      const b = screenOf("blue");
      const r = screenOf("red");
      const dx = r.x - b.x;
      const dy = r.y - b.y;
      if (Math.abs(dx) >= 58 || Math.abs(dy) >= 64) return;
      const dir = dx >= 0 ? 1 : -1;
      // 画面xは (x-y)*84。反対角へ a 動かすと画面xが 168a 動く。
      const a = ((58 - Math.abs(dx)) / 2) / 168;
      sim.blue.x = clamp(sim.blue.x - dir * a, -0.84, 0.84);
      sim.blue.y = clamp(sim.blue.y + dir * a, -0.84, 0.84);
      sim.red.x = clamp(sim.red.x + dir * a, -0.84, 0.84);
      sim.red.y = clamp(sim.red.y - dir * a, -0.84, 0.84);
    };

    const drawFighter = (side: "blue" | "red") => {
      const f = propsRef.current[side];
      const p = screenOf(side);
      // 向きはコーナーで固定: 青は右向き・赤は左向きで常に向かい合う。
      const dir = side === "blue" ? 1 : -1;
      const pose = effectivePose(side);
      c.fillStyle = "rgba(20,50,90,.35)";
      c.beginPath();
      c.ellipse(p.x, p.y + 3, pose === "down" ? 30 : 20, 6, 0, 0, Math.PI * 2);
      c.fill();
      if (f.buff) {
        c.fillStyle = `rgba(255,210,62,${0.18 + 0.1 * Math.sin(t * 8)})`;
        c.beginPath();
        c.ellipse(p.x, p.y - 34, 26, 38, 0, 0, Math.PI * 2);
        c.fill();
      }
      c.save();
      if (f.ghost) c.globalAlpha = 0.5;
      // 試合中は両選手とも描画ドットの小さいミニキャラ。登録済み
      // コーナーは登録画像から拾った色・耳・ロングヘアを描画ミニ
      // キャラに反映して誰か見分けられるようにし（画像そのものは
      // 貼らない）、未登録・画像がまだ読めていない間は
      // variant の描画ミニキャラで戦う。
      const look = f.imageUrl && f.variant !== "jolly"
        ? registeredLook(f.imageUrl)
        : null;
      if (look) {
        drawHuman(c, p.x, p.y, 2.05, dir, pose, reduced ? 0.4 : t, "balanced", side, undefined, false, look);
      } else if (f.variant === "jolly") {
        drawJollyFighter(c, p.x, p.y, 2.05, dir, pose, reduced ? 0.4 : t, undefined, false, side);
      } else {
        drawHuman(c, p.x, p.y, 2.05, dir, pose, reduced ? 0.4 : t, f.variant, side);
      }
      c.restore();
      if (sim[side].flash > 0) {
        c.fillStyle = "rgba(255,255,255,.45)";
        c.beginPath();
        c.ellipse(p.x, p.y - 34, 20, 30, 0, 0, Math.PI * 2);
        c.fill();
      }
    };

    // 静止レイヤー（観客席の木部・リング・ロープ）は一度だけ描いて
    // 使い回す。毎フレーム全描画するとスマホでカクつく。
    let bgCache: HTMLCanvasElement | null = null;
    let ringBackCache: HTMLCanvasElement | null = null;
    let ringFrontCache: HTMLCanvasElement | null = null;
    const makeLayer = (draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement => {
      const cv = document.createElement("canvas");
      cv.width = W;
      cv.height = H;
      const g = cv.getContext("2d");
      if (g) {
        g.imageSmoothingEnabled = false;
        draw(g);
      }
      return cv;
    };
    // リングの文字はドットフォント読み込み後に描き直す
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => { ringBackCache = null; });
    }
    // アプリを離れて戻ったとき、端末がキャンバスの裏側を破棄して
    // 静止レイヤーが空になっていることがある。復帰時は描き直す。
    const invalidateCaches = () => {
      bgCache = null;
      ringBackCache = null;
      ringFrontCache = null;
      last = performance.now();
    };
    document.addEventListener("visibilitychange", invalidateCaches);
    window.addEventListener("pageshow", invalidateCaches);

    // 現行デザインの frame() そのまま: realDt上限0.05、スローモーション中は
    // dt全体が0.45倍（ステップもポーズも跳ねも一緒に緩む）。
    const drawFrame = (now: number) => {
      const realDt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const props = propsRef.current;
      const dt = realDt * (props.slowmo ? 0.45 : 1);
      t += reduced ? dt * 0.3 : dt;

      // 試合開始（作戦／ロビー／終了 → 対戦）は現行デザインの初期配置（±0.42）へ。
      // コーナー明けはテレポートせず、コーナーから歩いて間合いへ戻る
      // （目標を引き直すので端に立ったままにはならない）。
      if (props.phase !== lastPhase) {
        if (props.phase === "fighting" && lastPhase !== "") {
          if (lastPhase === "corner_time") {
            for (const side of ["blue", "red"] as const) {
              sim[side].moveT = 0;
              sim[side].stillT = 0;
              sim[side].anchorX = sim[side].x;
              sim[side].anchorY = sim[side].y;
              sim[side].pose = "idle";
              sim[side].poseT = 0;
            }
          } else {
            resetSim();
          }
          // 場面転換前の最後のパンチを再発火させない
          if (props.ev) lastSeq = props.ev.seq;
        }
        lastPhase = props.phase;
      }
      if (props.ev && props.ev.seq !== lastSeq) {
        if (lastSeq !== -1) onEvent(props.ev);
        lastSeq = props.ev.seq;
      }
      if (!props.paused) {
        stepFighter("blue", dt);
        stepFighter("red", dt);
      }
      separateFighters();
      excite = clamp(excite - realDt * 0.35, 0, 1);
      const crowdValue = Number.isFinite(props.crowd) ? props.crowd : 50;
      const crowdExcite = clamp(Math.max(excite, (crowdValue - 45) / 90), 0, 1);
      for (let i = labels.length - 1; i >= 0; i--) {
        const l = labels[i];
        if (!l) continue;
        l.t += realDt;
        if (l.t >= l.life) labels.splice(i, 1);
      }
      for (let i = floats.length - 1; i >= 0; i--) {
        const fl = floats[i];
        if (!fl) continue;
        fl.t += realDt;
        if (fl.t >= fl.life) floats.splice(i, 1);
      }

      if (!bgCache) bgCache = makeLayer((g) => drawStandsStatic(g));
      if (!ringBackCache) {
        ringBackCache = makeLayer((g) => {
          drawRingBase(g);
          drawPosts(g, false);
          drawRopes(g, false);
        });
      }
      if (!ringFrontCache) {
        ringFrontCache = makeLayer((g) => {
          drawPosts(g, true);
          drawRopes(g, true);
        });
      }
      c.drawImage(bgCache, 0, 0);
      drawCrowd(c, t, reduced ? 0 : crowdExcite);
      c.drawImage(ringBackCache, 0, 0);
      const order = (["blue", "red"] as const)
        .map((side) => ({ side, sum: sim[side].x + sim[side].y }))
        .sort((a, b) => a.sum - b.sum);
      for (const o of order) drawFighter(o.side);
      c.drawImage(ringFrontCache, 0, 0);

      // 頭上ラベル（パーリング・コンボ・技名）
      for (const l of labels) {
        const k = l.t / l.life;
        const pop = l.t < 0.14 ? 0.6 + (l.t / 0.14) * 0.55 : 1.15 - Math.min(0.15, (l.t - 0.14) * 0.6);
        c.save();
        c.globalAlpha = k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1;
        c.translate(clamp(l.x, 52, W - 52), l.y - k * 10);
        c.scale(pop, pop);
        c.font = "17px sans-serif";
        const w = c.measureText(l.text).width + 18;
        c.fillStyle = l.color;
        c.beginPath();
        if (c.roundRect) c.roundRect(-w / 2, -14, w, 26, 6);
        else c.rect(-w / 2, -14, w, 26);
        c.fill();
        c.strokeStyle = "#fff";
        c.lineWidth = 2;
        c.stroke();
        c.fillStyle = "#fff";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(l.text, 0, 0);
        c.restore();
      }
      // ダメージ数字
      for (const fl of floats) {
        const k = fl.t / fl.life;
        c.save();
        c.globalAlpha = 1 - k;
        c.font = "16px sans-serif";
        c.textAlign = "center";
        c.lineWidth = 3;
        c.strokeStyle = "rgba(0,0,0,.65)";
        c.strokeText(fl.text, fl.x, fl.y - k * 26);
        c.fillStyle = fl.color;
        c.fillText(fl.text, fl.x, fl.y - k * 26);
        c.restore();
      }
    };
    // 描画で例外が出てもリングが空のまま固まらないよう、
    // キャッシュと選手位置を初期化して次のフレームで復旧する。
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      try {
        drawFrame(now);
      } catch {
        invalidateCaches();
        resetSim();
      }
    };
    // 初回は即描画して、空のリングが見える瞬間を作らない
    frame(performance.now());
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", invalidateCaches);
      window.removeEventListener("pageshow", invalidateCaches);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={W}
      height={H}
      className="pixel-sprite block h-auto w-full"
      role="img"
      aria-label={`斜め上から見たリング。観客席のJollyが見守る中、${blue.name}と${red.name}が戦っている`}
      data-arena="iso"
    />
  );
}

// ---------- 小さい絵（ロビーのVSカード・返事ウィンドウの顔・観客ノート） ----------
export function ChibiFigure({ variant, side, className, label, pose = "idle" }: {
  variant: ChibiVariant;
  side: "blue" | "red";
  className?: string;
  label: string;
  pose?: ArenaPose;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const c = canvas?.getContext("2d");
    if (!canvas || !c) return;
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, canvas.width, canvas.height);
    if (variant === "jolly") drawJollyFighter(c, 21, 52, 1.45, side === "blue" ? 1 : -1, pose, 0.4, undefined, false, side);
    else drawHuman(c, 21, 52, 1.45, side === "blue" ? 1 : -1, pose, 0.4, variant, side);
  }, [variant, side, pose]);
  return (
    <canvas
      ref={ref}
      width={42}
      height={52}
      className={className}
      style={{ width: 84, height: 104, imageRendering: "pixelated" }}
      role="img"
      aria-label={label}
    />
  );
}

export function ChibiFace({ variant, side, label }: {
  variant: ChibiVariant;
  side: "blue" | "red";
  label: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const c = canvas?.getContext("2d");
    if (!canvas || !c) return;
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, canvas.width, canvas.height);
    if (variant === "jolly") drawJollyFighter(c, 15, 34, 0.95, 1, "idle", 0.4, undefined, false, side);
    else drawHuman(c, 15, 34, 0.95, 1, "idle", 0.4, variant, side);
  }, [variant, side]);
  return (
    <canvas
      ref={ref}
      width={30}
      height={30}
      className="shrink-0"
      style={{ width: 30, height: 30, imageRendering: "pixelated" }}
      role="img"
      aria-label={label}
    />
  );
}

export function JollyFigure({ label }: { label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const c = canvas?.getContext("2d");
    if (!canvas || !c) return;
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, canvas.width, canvas.height);
    drawJolly(c, 0, 0, 1, "#f0e2c8", "bow", "#e56aa0");
  }, []);
  return (
    <canvas
      ref={ref}
      width={14}
      height={16}
      className="shrink-0"
      style={{ width: 26, height: 30, imageRendering: "pixelated" }}
      role="img"
      aria-label={label}
    />
  );
}

// 顔アップ（カットイン・リザルト用）。生成顔画像が無い
// 代役・生成中・失敗時の表示で、睨み／喜び／ボコボコの表情付き。
export function ChibiFaceLarge({ variant, side, expression, label, size = 148 }: {
  variant: ChibiVariant;
  side: "blue" | "red";
  expression: FaceExpression;
  label: string;
  size?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const c = canvas?.getContext("2d");
    if (!canvas || !c) return;
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, canvas.width, canvas.height);
    const pose: ArenaPose = expression === "win" ? "victory"
      : expression === "lose" ? "sad" : "guard";
    if (variant === "jolly") drawJollyFighter(c, 66, 196, 5, 1, pose, 0.4, expression, true, side);
    else drawHuman(c, 66, 192, 5, 1, pose, 0.4, variant, side, expression, true);
  }, [variant, side, expression]);
  return (
    <canvas
      ref={ref}
      width={132}
      height={132}
      className="mx-auto block select-none"
      style={{
        width: size, height: size, imageRendering: "pixelated",
        transform: side === "red" ? "scaleX(-1)" : undefined,
        filter: "drop-shadow(0 6px 0 rgba(0,0,0,0.4))",
      }}
      role="img"
      aria-label={label}
    />
  );
}
