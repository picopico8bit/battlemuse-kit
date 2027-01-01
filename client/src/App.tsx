import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, useSpaceViewer } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { ChibiFace, ChibiFaceLarge, ChibiFigure, IsoArena, JollyFigure, type ArenaFighter, type ArenaPose, type ChibiVariant } from "./iso-arena";

const FIELDS = actionFields<typeof Actions>();

type FullState = ApiResponse<typeof api, "getMatchState">;
type Corner = FullState["corners"]["blue"];
type Fighter = FullState["match"]["blue"];
type LogLine = FullState["logs"][number];
type Side = "blue" | "red";
type RoomSummary = ApiResponse<typeof api, "listRooms">["rooms"][number];

const PHASE_LABEL: Record<string, string> = {
  lobby: "ロビー", prematch: "作戦会議中", fighting: "試合中",
  corner_time: "コーナータイム", finished: "試合終了",
};
function cornerModeLabel(mode: string): string {
  switch (mode) {
    case "empty": return "空きコーナー";
    case "waiting": return "相手Muse待ち";
    case "ai_standin": return "AI代役";
    default: return "参加中";
  }
}
function cornerDisplayName(c: { mode: string; museName: string; registered: boolean }): string {
  if (c.mode === "empty") return "空き";
  if (c.mode === "waiting") return "相手待ち";
  return c.museName;
}



function recordText(c: Corner) {
  return `${c.wins}勝 ${c.losses}敗 ${c.draws}分 ・ KO ${c.kos}`;
}
const clamp100 = (v: number) => Math.max(0, Math.min(100, v));
// 対戦版の指示メーター（セコンドタイム）と弱いスローモーション。
// サーバー engine.ts の定数と一致させる。
const SECOND_TIME_MAX = 100;
const SLOWMO_RATE = 0.45;
const SECOND_TIME_DRAIN_PER_REAL_SEC = 8;
const SECOND_TIME_REGEN_PER_GAME_SEC = 1.6;
const clampSecondTime = (v: number) => Math.max(0, Math.min(SECOND_TIME_MAX, v));

// 斜めセグメント体力バー（左＝青、右＝赤は右寄せで減る）。
// 被弾残像: 実HPバーは即座に減り、背後の淡色バーが少し遅れて追いつく。
// コーナー回復などでHPが増えるときは残像も即座に追随し、実バーを下回らない。
function HpBar({ side, corner, fighter }: { side: Side; corner: Corner; fighter: Fighter }) {
  const isBlue = side === "blue";
  const hp = clamp100(fighter.hp);
  const [prevHp, setPrevHp] = useState(hp);
  const [healing, setHealing] = useState(false);
  if (hp !== prevHp) {
    setPrevHp(hp);
    setHealing(hp > prevHp);
  }
  return (
    <div className="min-w-0 flex-1">
      <p
        className={`truncate text-[15px] leading-[1.15] text-white ${isBlue ? "" : "text-right"}`}
        style={{ textShadow: "2px 2px 0 rgba(0,0,0,0.45)" }}
      >
        {corner.museName}
      </p>
      <p className={`text-[10px] leading-[1.1] text-white/85 ${isBlue ? "" : "text-right"}`}>
        {isBlue ? "青コーナー" : "赤コーナー"}
      </p>
      <div className="relative mt-1 h-[10px] overflow-hidden rounded-[5px] border-2 border-white bg-black/55">
        <div
          aria-hidden="true"
          data-hp-ghost={side}
          className={`arcade-segments absolute inset-y-0 ${isBlue ? "left-0" : "right-0"}`}
          style={{
            width: `${hp}%`,
            background: "#f2e3b3",
            transition: healing
              ? "width 120ms ease-out"
              : "width 750ms cubic-bezier(0.22,0.61,0.36,1) 450ms",
          }}
        />
        <div
          data-hp-real={side}
          className={`arcade-segments absolute inset-y-0 z-10 ${isBlue ? "left-0" : "right-0"}`}
          style={{
            width: `${hp}%`,
            // 遅延で複数打分のダメージがまとめて届いても跳ばずに減る
            transition: "width 320ms ease-out",
            background: fighter.hp <= 22
              ? "repeating-linear-gradient(90deg,#ff6b5e 0 6px,#e03a2b 6px 12px)"
              : fighter.hp <= 45
                ? "repeating-linear-gradient(90deg,#ffb03a 0 6px,#f08a1d 6px 12px)"
                : "repeating-linear-gradient(90deg,#7ee787 0 6px,#57c96b 6px 12px)",
          }}
        />
      </div>
    </div>
  );
}

// ステータスは数字ではなくセグメントメーターで見せる。
// 残量が少なくなると色が変わり、HP危機は点滅で分かる。減り・回復は
// 幅の遷移で滑らかに見える（遅延でまとめて届いても跳ばない）。
function StatMeter({ label, value, side, kind }: {
  label: string; value: number; side: Side; kind: "hp" | "stamina" | "mental";
}) {
  const v = clamp100(value);
  const danger = (kind === "hp" && v <= 22) || (kind === "stamina" && v <= 5);
  const background = kind === "hp"
    ? v <= 22
      ? "repeating-linear-gradient(90deg,#ff6b5e 0 6px,#e03a2b 6px 12px)"
      : v <= 45
        ? "repeating-linear-gradient(90deg,#ffb03a 0 6px,#f08a1d 6px 12px)"
        : "repeating-linear-gradient(90deg,#7ee787 0 6px,#57c96b 6px 12px)"
    : kind === "stamina"
      ? v <= 5
        ? "repeating-linear-gradient(90deg,#ff6b5e 0 6px,#e03a2b 6px 12px)"
        : v <= 18
          ? "repeating-linear-gradient(90deg,#ffb03a 0 6px,#f08a1d 6px 12px)"
          : "repeating-linear-gradient(90deg,#7fd4e8 0 6px,#2b8fd4 6px 12px)"
      : v <= 30
        ? "repeating-linear-gradient(90deg,#c9a86a 0 6px,#8c6a3a 6px 12px)"
        : "repeating-linear-gradient(90deg,#ff9ecb 0 6px,#e56aa0 6px 12px)";
  return (
    <div className={`flex items-center gap-1 ${side === "red" ? "flex-row-reverse" : ""}`}>
      <span className="w-[66px] shrink-0 whitespace-nowrap text-[11px] leading-none">{label}</span>
      <div
        className={`relative h-[9px] min-w-0 flex-1 overflow-hidden rounded-[4px] border border-white/70 bg-black/55 ${danger ? "animate-pulse" : ""}`}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(v)}
      >
        <div
          className={`arcade-segments absolute inset-y-0 ${side === "blue" ? "left-0" : "right-0"}`}
          style={{ width: `${v}%`, background, transition: "width 320ms ease-out" }}
        />
      </div>
    </div>
  );
}

// アバター未登録の選手はプレースホルダ表示になる。初期アバターは
// 同梱せず、各Museが自分のアバターを登録して初めて顔が出る。
function avatarSrc(_side: Side, corner: Corner): string | null {
  return corner.avatarUrl;
}

// リング内ファイターは iso-arena.tsx の斜め視点ちびキャラで描く。
// 性格ごとの汎用ちびキャラで、登録画像はロビー・リザルト等に出る。

function AvatarThumb({ side, corner, className, grayscale }: {
  side: Side; corner: Corner; className: string; grayscale?: boolean;
}) {
  const src = avatarSrc(side, corner);
  const border = side === "blue" ? "#3d7bff" : "#e63b2e";
  if (!src) {
    return (
      <div
        className={`flex shrink-0 items-center justify-center rounded-[10px] border-2 border-dashed bg-[#2b1c0e]/90 ${className}`}
        style={{ borderColor: border }}
        role="img"
        aria-label={`${corner.museName}のアバター未登録`}
      >
        <span className="poster text-[var(--dim)]">{corner.museName.trim().charAt(0) || "?"}</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={`${corner.museName}のアバター`}
      draggable={false}
      className={`shrink-0 select-none rounded-[10px] border-2 bg-white object-cover ${grayscale ? "avatar-down" : ""} ${className}`}
      style={{ borderColor: border }}
    />
  );
}

function logStyle(line: LogLine): string {
  if (line.kind === "commentary" || line.kind === "system" || line.kind === "result") {
    return "border-l-2 border-[var(--amber)] bg-[var(--amber)]/10 font-bold";
  }
  if (line.corner === "blue") return "border-l-2 border-[#3d7bff] bg-[#3d7bff]/10";
  if (line.corner === "red") return "border-l-2 border-[#e63b2e] bg-[#e63b2e]/10";
  return "bg-white/5";
}

// 顔・ちびキャラ画像は白背景で来ることがあるので、背景を透明にして
// リングに馴染ませる（内蔵生成・手動登録どちらも）。生成画像の「白」は
// 純白でなく薄灰色の質感が付くことが多く、単純なしきい値だと四角い
// 背景が残る。そこで四隅の平均色を背景色として読み取り、画像の縁から
// つながっている背景だけを flood fill で消す。ただし距離だけでたどると
// ヒゲ沿いに白い口元（クリーム色）まで漏れて半透明になり、青パネルが
// 透けて口元が青灰色に滲む。そこで背景と同程度に色味の薄いピクセル
// だけをたどり、色味のある毛色は壁にする。境界の半透明ピクセルは
// 背景色の混ざりを逆算して抜き、さらに半透明の縁を1px締めるので
// パネルの色が輪郭に滲まない。色背景（暗い・色味のある四隅）の
// 画像はそのまま使う。切替の瞬間に白いカードが見えないよう、事前に
// 処理してキャッシュする。
const poseChromaCache = new Map<string, string>();
const poseChromaPending = new Map<string, Promise<string | null>>();

function processPoseImage(src: string): Promise<string | null> {
  const cached = poseChromaCache.get(src);
  if (cached) return Promise.resolve(cached);
  const pending = poseChromaPending.get(src);
  if (pending) return pending;
  const task = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight));
        const W = Math.max(1, Math.round(img.naturalWidth * scale));
        const H = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        const g = canvas.getContext("2d");
        if (!g) { resolve(null); return; }
        g.imageSmoothingEnabled = false; // ピクセルアートのドットをぼやかさない
        g.drawImage(img, 0, 0, W, H);
        const data = g.getImageData(0, 0, W, H);
        const px = data.data;

        // すでに透過済み（縁の大半が透明）ならそのまま
        let borderTotal = 0;
        let borderClear = 0;
        for (let x = 0; x < W; x++) {
          for (const y of [0, H - 1]) {
            borderTotal++;
            if ((px[(y * W + x) * 4 + 3] ?? 0) < 16) borderClear++;
          }
        }
        for (let y = 0; y < H; y++) {
          for (const x of [0, W - 1]) {
            borderTotal++;
            if ((px[(y * W + x) * 4 + 3] ?? 0) < 16) borderClear++;
          }
        }
        if (borderClear > borderTotal * 0.6) {
          poseChromaCache.set(src, src);
          resolve(src);
          return;
        }

        // 四隅 8x8 の平均色＝背景色。明るく色味の薄い背景だけを対象にする
        // （睨み顔の紺背景・喜び顔の水色背景など色背景はそのまま）。
        const patchAvg = (x0: number, y0: number): [number, number, number] => {
          let r = 0, gg = 0, b = 0, n = 0;
          for (let y = y0; y < Math.min(H, y0 + 8); y++) {
            for (let x = x0; x < Math.min(W, x0 + 8); x++) {
              const i = (y * W + x) * 4;
              r += px[i] ?? 0; gg += px[i + 1] ?? 0; b += px[i + 2] ?? 0; n++;
            }
          }
          return n ? [r / n, gg / n, b / n] : [255, 255, 255];
        };
        const cornerAvgs = [
          patchAvg(0, 0), patchAvg(Math.max(0, W - 8), 0),
          patchAvg(0, Math.max(0, H - 8)), patchAvg(Math.max(0, W - 8), Math.max(0, H - 8)),
        ];
        const isLightNeutral = ([r, gg, b]: [number, number, number]) =>
          Math.min(r, gg, b) > 165 && Math.max(r, gg, b) - Math.min(r, gg, b) < 52;
        if (!cornerAvgs.every(isLightNeutral)) {
          poseChromaCache.set(src, src);
          resolve(src);
          return;
        }
        const bg: [number, number, number] = [
          cornerAvgs.reduce((s, c) => s + c[0], 0) / 4,
          cornerAvgs.reduce((s, c) => s + c[1], 0) / 4,
          cornerAvgs.reduce((s, c) => s + c[2], 0) / 4,
        ];
        const distAt = (p: number): number => {
          const i = p * 4;
          const dr = (px[i] ?? 0) - bg[0];
          const dg = (px[i + 1] ?? 0) - bg[1];
          const db = (px[i + 2] ?? 0) - bg[2];
          return Math.sqrt(dr * dr + dg * dg + db * db);
        };
        // 色味の強さ（最大チャンネル−最小チャンネル）。白背景はほぼ0、
        // クリーム色の口元は40前後あるので、ここで背景と毛色を分ける。
        const satAt = (p: number): number => {
          const i = p * 4;
          const r = px[i] ?? 0, gg = px[i + 1] ?? 0, b = px[i + 2] ?? 0;
          return Math.max(r, gg, b) - Math.min(r, gg, b);
        };
        const bgSat = Math.max(bg[0], bg[1], bg[2]) - Math.min(bg[0], bg[1], bg[2]);
        // 背景が色味を持つ場合（淡い青など）は、反対の色味（暖色の毛色）
        // へ漏れないよう色味の向きも見る
        const bgMean = (bg[0] + bg[1] + bg[2]) / 3;
        const bgTint: [number, number, number] = [bg[0] - bgMean, bg[1] - bgMean, bg[2] - bgMean];
        const bgTintLen = Math.sqrt(bgTint[0] ** 2 + bgTint[1] ** 2 + bgTint[2] ** 2);
        const hueCompatible = (p: number): boolean => {
          if (bgSat <= 20) return true;
          const i = p * 4;
          const r = px[i] ?? 0, gg = px[i + 1] ?? 0, b = px[i + 2] ?? 0;
          const mean = (r + gg + b) / 3;
          const tr = r - mean, tg = gg - mean, tb = b - mean;
          const dot = tr * bgTint[0] + tg * bgTint[1] + tb * bgTint[2];
          const len = Math.sqrt(tr * tr + tg * tg + tb * tb);
          return dot >= -0.25 * len * bgTintLen;
        };

        // 縁から背景だけをたどる。背景色そのもの（距離28未満）か、
        // 背景と同程度に色味が薄く明るいピクセルだけを通す。色味の
        // ある毛色・口元は壁になるので、ヒゲ沿いに内側へ漏れない。
        const PASS = 118;
        const passable = (p: number): boolean => {
          const d = distAt(p);
          if (d < 28) return true;
          if (d >= PASS) return false;
          const i = p * 4;
          const minChannel = Math.min(px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0);
          return satAt(p) <= bgSat + 16 && minChannel > 150 && hueCompatible(p);
        };
        const visited = new Uint8Array(W * H);
        const stack: number[] = [];
        const pushIfBg = (p: number) => {
          if (!visited[p] && passable(p)) {
            visited[p] = 1;
            stack.push(p);
          }
        };
        for (let x = 0; x < W; x++) { pushIfBg(x); pushIfBg((H - 1) * W + x); }
        for (let y = 0; y < H; y++) { pushIfBg(y * W); pushIfBg(y * W + W - 1); }
        while (stack.length > 0) {
          const p = stack.pop() ?? 0;
          const x = p % W;
          const y = (p - x) / W;
          if (x > 0) pushIfBg(p - 1);
          if (x < W - 1) pushIfBg(p + 1);
          if (y > 0) pushIfBg(p - W);
          if (y < H - 1) pushIfBg(p + W);
        }

        // 背景ピクセルの不透明度を決める。色味の薄いピクセル（背景の
        // 質感・白フチ）は距離が大きくても透明寄りに、色味のある
        // ピクセル（キャラの色）はすぐ不透明にする。半透明の境界は
        // 背景色の混ざりを抜いて色かぶりを消す。
        for (let p = 0; p < W * H; p++) {
          if (!visited[p]) continue;
          const i = p * 4;
          const d = distAt(p);
          const s = Math.max(0, Math.min(1, (satAt(p) - (bgSat + 8)) / 24));
          const lo = 64 - 54 * s;
          const span = 44 - 10 * s;
          const a = Math.max(0, Math.min(1, (d - lo) / span));
          if (a <= 0) {
            px[i + 3] = 0;
          } else if (a < 1) {
            px[i] = Math.max(0, Math.min(255, ((px[i] ?? 0) - (1 - a) * bg[0]) / a));
            px[i + 1] = Math.max(0, Math.min(255, ((px[i + 1] ?? 0) - (1 - a) * bg[1]) / a));
            px[i + 2] = Math.max(0, Math.min(255, ((px[i + 2] ?? 0) - (1 - a) * bg[2]) / a));
            px[i + 3] = Math.round(a * (px[i + 3] ?? 255));
          }
        }
        // 半透明の縁だけを1px締める（チョーク）。不透明なヒゲや輪郭は
        // 削らず、パネルの色が透ける半透明の滲みだけを落とす。
        const alphaBefore = new Uint8ClampedArray(W * H);
        for (let p = 0; p < W * H; p++) alphaBefore[p] = px[p * 4 + 3] ?? 255;
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const p = y * W + x;
            const a = alphaBefore[p] ?? 255;
            if (a >= 245) continue;
            let minNeighbor = a;
            if (x > 0) minNeighbor = Math.min(minNeighbor, alphaBefore[p - 1] ?? 255);
            if (x < W - 1) minNeighbor = Math.min(minNeighbor, alphaBefore[p + 1] ?? 255);
            if (y > 0) minNeighbor = Math.min(minNeighbor, alphaBefore[p - W] ?? 255);
            if (y < H - 1) minNeighbor = Math.min(minNeighbor, alphaBefore[p + W] ?? 255);
            px[p * 4 + 3] = minNeighbor;
          }
        }
        g.putImageData(data, 0, 0);

        // 透明な余白を切り落としてキャラを大きく見せる
        let minX = W, minY = H, maxX = -1, maxY = -1;
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            if ((px[(y * W + x) * 4 + 3] ?? 0) > 12) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        let url: string;
        if (maxX >= minX && maxY >= minY && (minX > 2 || minY > 2 || maxX < W - 3 || maxY < H - 3)) {
          const pad = 3;
          const cx = Math.max(0, minX - pad);
          const cy = Math.max(0, minY - pad);
          const cw = Math.min(W, maxX + pad + 1) - cx;
          const ch = Math.min(H, maxY + pad + 1) - cy;
          const trimmed = document.createElement("canvas");
          trimmed.width = cw;
          trimmed.height = ch;
          const tg = trimmed.getContext("2d");
          if (!tg) { resolve(null); return; }
          tg.imageSmoothingEnabled = false;
          tg.drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);
          url = trimmed.toDataURL("image/png");
        } else {
          url = canvas.toDataURL("image/png");
        }
        poseChromaCache.set(src, url);
        resolve(url);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
  poseChromaPending.set(src, task);
  return task;
}

// 顔アップ表示: 生成顔（睨み／喜び／ボコボコ）→アバター顔寄せ→
// 描画ちびキャラ顔（代役・生成中・失敗時）の順。カットイン・リザルトで
// 共用する。生成顔は右向きで作られるので、赤は反転して左向きにする
// （青=右向き・赤=左向きで常に向かい合う）。
type FaceMood = "glare" | "win" | "lose" | "draw";
function FaceImage({ side, corner, variant, mood, size }: {
  side: Side; corner: Corner; variant: ChibiVariant; mood: FaceMood; size: number;
}) {
  const usable = corner.mode !== "empty" && corner.mode !== "waiting";
  const generated = !usable ? null
    : mood === "win" ? corner.faceUrls.win
    : mood === "lose" ? corner.faceUrls.lose
    : corner.faceUrls.glare;
  const avatarFallback = usable
    ? corner.avatarUrl
    : null;
  const [imgSrc, setImgSrc] = useState<string | null>(null);
  const [isGenerated, setIsGenerated] = useState(false);
  useEffect(() => {
    let alive = true;
    if (generated) {
      // 白背景なら透過、色背景ならそのまま（processPoseImage が判定）
      void processPoseImage(generated).then((url) => {
        if (alive) { setImgSrc(url ?? generated); setIsGenerated(true); }
      });
    } else if (avatarFallback) {
      setImgSrc(avatarFallback);
      setIsGenerated(false);
    } else {
      setImgSrc(null);
      setIsGenerated(false);
    }
    return () => { alive = false; };
  }, [generated, avatarFallback, corner.poseSource]);
  const moodLabel = mood === "glare" ? "睨み顔" : mood === "win" ? "喜び顔" : mood === "lose" ? "ボコボコ顔" : "顔";
  if (imgSrc && isGenerated) {
    return (
      <img
        src={imgSrc}
        alt={`${corner.museName}の${moodLabel}`}
        draggable={false}
        className="pixel-sprite mx-auto block select-none object-contain drop-shadow-[0_6px_0_rgba(0,0,0,0.4)]"
        style={{
          height: size, width: "auto", maxWidth: size * 1.02,
          // 正面向きの顔でも相手側へ少し傾けて対峙感を出す
          // （赤は反転と合わせると左へ傾く）
          transform: `scaleX(${side === "red" ? -1 : 1}) rotate(3deg)`,
          transformOrigin: "50% 92%",
        }}
      />
    );
  }
  if (imgSrc) {
    // 生成前のアバターは顔寄せで大きく（上部中心に切り取る）
    return (
      <img
        src={imgSrc}
        alt={`${corner.museName}の顔`}
        draggable={false}
        className="mx-auto block select-none rounded-[14px] border-[3px] border-white/60 object-cover object-top shadow-[0_6px_0_rgba(0,0,0,0.4)]"
        style={{ height: size, width: size * 0.92 }}
      />
    );
  }
  return (
    <ChibiFaceLarge
      variant={variant}
      side={side}
      expression={mood}
      label={`${corner.museName}の${moodLabel}`}
      size={size}
    />
  );
}

// 電撃ライン（カットイン帯の上下を走る）。
function ElectricLine({ core, glow, className }: { core: string; glow: string; className: string }) {
  const pts = "0,13 26,7 50,15 76,5 102,12 130,6 156,14 184,7 212,13 240,5 268,12 296,6 324,14 352,7 390,11";
  const pts2 = "0,16 34,11 64,17 96,10 128,16 164,10 198,16 232,10 266,16 300,10 334,16 390,12";
  return (
    <svg
      viewBox="0 0 390 22"
      preserveAspectRatio="none"
      className={`pointer-events-none absolute left-0 right-0 h-[20px] w-full ${className}`}
      aria-hidden="true"
    >
      <polyline points={pts} fill="none" stroke={glow} strokeWidth="7" strokeLinejoin="round" opacity="0.55" />
      <polyline points={pts2} fill="none" stroke={glow} strokeWidth="4" strokeLinejoin="round" opacity="0.4" />
      <polyline points={pts} fill="none" stroke={core} strokeWidth="2.4" strokeLinejoin="round" className="cutin-electric" />
      <polyline points={pts2} fill="none" stroke="#ffffff" strokeWidth="1.2" strokeLinejoin="round" opacity="0.85" />
    </svg>
  );
}

// 必殺技カットイン: 画面中央に帯が走り、帯の上下に電撃ラインが走る。
// 帯の中に睨み顔アップと技名。青は青系、赤は赤系の帯。
function SpecialCutIn({ side, corner, variant }: {
  side: Side; corner: Corner; variant: ChibiVariant;
}) {
  const isBlue = side === "blue";
  return (
    <div
      className="cutin-dim pointer-events-none absolute inset-0 z-50 overflow-hidden bg-black/25"
      role="status"
      aria-label={`${corner.museName}の必殺技 ${corner.specialName}`}
      data-cutin={side}
    >
      <div
        className={`cutin-band absolute left-0 right-0 top-1/2 flex h-[48%] items-center gap-1 px-2 ${isBlue ? "" : "flex-row-reverse"}`}
        style={{
          background: isBlue
            ? "linear-gradient(180deg, #0d2c5c 0%, #2b6fd4 38%, #3d8bff 55%, #174a96 100%)"
            : "linear-gradient(180deg, #5c0d02 0%, #d43a2b 38%, #ff6b4a 55%, #96200f 100%)",
          boxShadow: isBlue
            ? "0 0 34px rgba(61,139,255,0.85), inset 0 0 44px rgba(13,44,92,0.8)"
            : "0 0 34px rgba(255,107,74,0.85), inset 0 0 44px rgba(92,13,2,0.8)",
        }}
      >
        <div className="cutin-lines pointer-events-none absolute inset-0 opacity-50" aria-hidden="true" />
        <ElectricLine
          core={isBlue ? "#bdf3ff" : "#ffe9a8"}
          glow={isBlue ? "#19c8ff" : "#ff8a1d"}
          className="-top-[10px]"
        />
        <ElectricLine
          core={isBlue ? "#bdf3ff" : "#ffe9a8"}
          glow={isBlue ? "#19c8ff" : "#ff8a1d"}
          className="-bottom-[10px] -scale-y-100"
        />
        <div className="relative shrink-0" aria-hidden="true">
          <FaceImage side={side} corner={corner} variant={variant} mood="glare" size={112} />
        </div>
        <div className={`relative min-w-0 flex-1 ${isBlue ? "text-left" : "text-right"}`}>
          <span className="block text-[12px] font-black tracking-[0.35em] text-[#ffd75e]" style={{ textShadow: "2px 2px 0 #000" }}>
            必殺技
          </span>
          <span
            className="cutin-name font-display block text-[27px] leading-[1.12] text-white"
            style={{ textShadow: "3px 3px 0 #7a4305, -1px -1px 0 #000", transformOrigin: isBlue ? "left center" : "right center" }}
          >
            {corner.specialName}
          </span>
          <span className="mt-0.5 block truncate text-sm font-black text-white/90" style={{ textShadow: "2px 2px 0 #000" }}>
            {corner.museName}
          </span>
        </div>
      </div>
    </div>
  );
}

// ロビーVS画面の選手: ちびキャラ全身を大きく向き合わせる（睨み顔は
// カットイン用）。生成ちびは右向き寄りで作られるので青はそのまま、
// 赤は反転して左向きにする。中央にはVSバッジ専用の帯を確保してある
// ので、選手は帯へ寄せず自分の列の中で相手側へ少し傾けるだけにする
// （VSが選手に被らない）。生成前・代役は描画ちび全身。
function VsFigure({ side, corner, variant }: {
  side: Side; corner: Corner; variant: ChibiVariant;
}) {
  const usable = corner.mode !== "empty" && corner.mode !== "waiting";
  const chibiUrl = usable ? corner.chibiUrl : null;
  const [imgSrc, setImgSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (chibiUrl) {
      void processPoseImage(chibiUrl).then((url) => {
        if (alive) setImgSrc(url ?? chibiUrl);
      });
    } else {
      setImgSrc(null);
    }
    return () => { alive = false; };
  }, [chibiUrl, corner.poseSource]);
  const towardCenter = side === "blue" ? 1 : -1;
  return (
    <div className="relative flex h-[158px] items-end justify-center">
      <div
        className="pointer-events-none absolute bottom-1 left-1/2 h-3 w-24 -translate-x-1/2 rounded-[50%] bg-black/35"
        aria-hidden="true"
      />
      <div className="boxer-idle relative">
        <div
          style={{
            // 傾けても頭が中央のVS帯へ入らないよう、少し外側へ逃がす
            transform: `translateX(${-towardCenter * 6}px) rotate(${towardCenter * 3}deg)`,
            transformOrigin: "50% 96%",
          }}
        >
          {imgSrc ? (
            <img
              src={imgSrc}
              alt={`${corner.museName}のちびキャラ`}
              draggable={false}
              className="pixel-sprite block select-none object-contain drop-shadow-[0_6px_0_rgba(0,0,0,0.4)]"
              style={{
                height: 154, width: "auto", maxWidth: 128,
                transform: side === "red" ? "scaleX(-1)" : undefined,
              }}
            />
          ) : (
            <div style={{ transform: "scale(1.45)", transformOrigin: "50% 100%" }}>
              <ChibiFigure variant={variant} side={side} label={`${corner.museName}のちびキャラ`} pose="guard" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// リザルトの選手: 勝者は喜び顔アップ、敗者はボコボコ顔アップ。
function ResultFigure({ side, corner, variant, mood }: {
  side: Side; corner: Corner; variant: ChibiVariant; mood: "win" | "lose" | "draw";
}) {
  return (
    <div className="relative">
      <div
        className={mood === "win" ? "boxer-win" : mood === "lose" ? "loser-sag" : undefined}
        style={mood === "lose" ? { filter: "saturate(0.85) brightness(0.94)" } : undefined}
      >
        <div className="flex h-[118px] items-center justify-center">
          <FaceImage side={side} corner={corner} variant={variant} mood={mood} size={118} />
        </div>
      </div>
      {mood === "lose" && (
        <>
          <span className="sweat-drop" style={{ left: "26%", top: "12%" }} aria-hidden="true" />
          <span className="sweat-drop" style={{ right: "24%", top: "20%", animationDelay: "0.55s" }} aria-hidden="true" />
        </>
      )}
      {mood === "win" && (
        <span
          className="font-display absolute -top-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border-2 border-[#ffe1a0] bg-[#f5b93f] px-2.5 py-0.5 text-[12px] text-[#3a1e02] shadow-[0_3px_0_#7a4305]"
          aria-hidden="true"
        >
          WIN!
        </span>
      )}
    </div>
  );
}

type ImageKind = "glare" | "win" | "lose" | "chibi";
const IMAGE_LABELS: Record<ImageKind, string> = {
  glare: "睨み顔", win: "喜び顔", lose: "ボコボコ顔", chibi: "ちびキャラ",
};
function imageUrlOf(corner: Corner, kind: ImageKind): string | null {
  return kind === "chibi" ? corner.chibiUrl : corner.faceUrls[kind];
}

function poseStatusText(corner: Corner): string {
  switch (corner.poseStatus) {
    case "ready":
      return corner.poseSource === "manual"
        ? "顔・ちびキャラ登録済み（手動）"
        : "顔3種＋ちびキャラ、生成済み";
    case "generating":
      return "画像生成中…（数分）その間は今の表示で戦う";
    case "pending":
      return "画像生成待ち。自動で始まる";
    case "failed":
      return `画像生成に失敗。${corner.poseError ?? ""}`;
    default:
      return corner.avatarUrl
        ? "アバター登録済み。顔・ちびキャラを自動生成できる"
        : "アバター登録で顔3種＋ちびキャラが自動生成される";
  }
}

// セコンド名（表示名）と合言葉は持ち主本人が導入画面で入力する
// （Museは書けない）。それ以外のコーナー情報（Muse名・性格・顔画像）は閲覧のみで、
// Muse本人がアクション経由で登録する。関係性プロフィールは本文を
// 誰にも表示せず、登録有無だけ見せる（サーバーからも本文は返らない）。
function displayNameInitial(ownerName: string): string | null {
  const v = ownerName.trim();
  if (!v || v === "表示名未入力" || v === "未参加" || v === "持ち主"
    || v === "AIセコンド（代役）") return null;
  return v;
}

function DisplayNameEditor({ initial }: { initial: string | null }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(initial ?? "");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (displayName: string) => api.setOwnerDisplayName({ displayName }),
    onSuccess: (d) => {
      queryClient.setQueryData(["rooms"], d);
      void queryClient.invalidateQueries({ queryKey: ["match"] });
      setError("");
      setSaved(true);
    },
    onError: (e) => {
      setSaved(false);
      setError(e instanceof Error ? e.message : "保存できなかった。もう一度試してね");
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = draft.trim();
    if (!name) {
      setSaved(false);
      setError("セコンド名を入力してね");
      return;
    }
    save.mutate(name);
  };
  return (
    <form onSubmit={submit} className="space-y-1.5">
      <label className="block text-xs text-[var(--dim)]">
        セコンド名（あなたが入力）
        <span className="mt-1 flex gap-2">
          <input
            aria-label="セコンド名"
            className="arcade-input min-w-0 flex-1 px-3 py-1.5 text-sm"
            placeholder="例: あだ名・表示名"
            value={draft}
            {...FIELDS.setOwnerDisplayName.displayName}
            onChange={(e) => { setDraft(e.target.value); setSaved(false); }}
          />
          <button
            type="submit"
            disabled={save.isPending}
            className="arcade-btn shrink-0 px-3 py-1.5 text-sm disabled:opacity-40"
          >
            {save.isPending ? "保存中…" : "保存"}
          </button>
        </span>
      </label>
      <p className="text-[11px] leading-snug text-[var(--dim)]">
        相手に見える名前。本名じゃなくてOK。Museは入れられないので、自分で入れてね。
      </p>
      {error && <p role="alert" className="text-xs font-bold text-[#ffb3ab]">{error}</p>}
      {saved && !error && <p role="status" className="text-xs font-bold text-[#ffd75e]">保存したよ</p>}
    </form>
  );
}

// コーナー情報は、セコンド名と合言葉だけ持ち主本人が入力でき、それ以外は閲覧のみ。
function CornerProfileView({ title, side, corner }: {
  title: string; side: Side; corner: Corner;
}) {
  const src = avatarSrc(side, corner);
  const row = (label: string, value: string) => (
    <div className="flex gap-2 text-sm leading-relaxed">
      <span className="w-[5.5em] shrink-0 text-xs leading-[1.9] text-[var(--dim)]">{label}</span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{value}</span>
    </div>
  );
  return (
    <div className="space-y-2 rounded-[12px] bg-black/25 p-3" aria-label={`${title}の登録内容（閲覧のみ）`}>
      <div className="flex items-center gap-3">
        {src ? (
          <img src={src} alt={`${title}のアバター`} className="h-16 w-16 shrink-0 rounded-[10px] border-2 bg-white object-cover" style={{ borderColor: side === "blue" ? "#3d7bff" : "#e63b2e" }} />
        ) : (
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[10px] border-2 border-dashed bg-[#2b1c0e] text-[10px] font-bold text-[var(--dim)]" style={{ borderColor: side === "blue" ? "#3d7bff" : "#e63b2e" }}>
            未登録
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold">{title}</div>
          <p className="mt-0.5 text-[11px] leading-snug text-[var(--dim)]">
            {corner.registered ? "登録済み" : "登録待ち"}・{corner.mine
              ? "セコンド名と合言葉はあなたが入力、他はMuse本人が書きます"
              : "閲覧のみ（Muse本人が書きます）"}
          </p>
        </div>
      </div>
      {corner.mine ? (
        <DisplayNameEditor
          key={displayNameInitial(corner.ownerName) ?? ""}
          initial={displayNameInitial(corner.ownerName)}
        />
      ) : row("セコンド名", corner.ownerName)}
      {row("Muse", corner.museName)}
      {row("性格・口調", `${corner.personalityLabel}／${corner.tone}`)}
      {corner.catchphrase ? row(corner.mine ? "合言葉（あなたが入力）" : "合言葉", corner.catchphrase) : null}
      {row("持ち主との関係性", corner.relationshipRegistered
        ? "登録済み（本文は非表示）"
        : "未登録（Muse本人が書きます）")}
      <div className="space-y-1.5 rounded-[10px] bg-black/25 p-2.5">
        <p className="text-xs font-bold">顔・ちびキャラ</p>
        <p className="text-[11px] leading-snug text-[var(--dim)]" role="status">
          {poseStatusText(corner)}
        </p>
        <div className="grid grid-cols-4 gap-1.5">
          {(Object.keys(IMAGE_LABELS) as ImageKind[]).map((kind) => {
            const url = imageUrlOf(corner, kind);
            return (
              <div
                key={kind}
                className={`px-1 py-1.5 text-center text-[11px] font-black ${url ? "bg-[#274bdb]/80 text-white" : "bg-white/10 text-[var(--dim)]"}`}
              >
                {url && (
                  <img src={url} alt={`${corner.museName}の${IMAGE_LABELS[kind]}`} className="mx-auto mb-1 h-12 w-12 rounded-[6px] bg-white object-cover" />
                )}
                {IMAGE_LABELS[kind]}
                <span className="block text-[9px] font-bold opacity-80">
                  {url ? "登録済み" : "未登録"}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------- 導入画面（部屋作成・入室時） ----------
// セコンド名と合言葉は持ち主本人がここで入力する（Museは書けない）。
// 自分のMuseのアバター（顔・ちび全身）もここで読み込んで確認できる。
// 入力済みの人は初期値が入った確認画面になり、そのまま進める。
function IntroScreen({ roomId, side, corner, intro, onSaved }: {
  roomId: number;
  side: Side;
  corner: Corner;
  intro: { displayName: string | null; catchphrase: string | null };
  onSaved: (state: FullState) => void;
}) {
  const initialName = intro.displayName ?? displayNameInitial(corner.ownerName) ?? "";
  // 合言葉が未入力の間は、今のコーナーの値を初期値として見せて
  // そのまま確認・保存できるようにする。
  const initialCatchphrase = intro.catchphrase ?? corner.catchphrase ?? "";
  const [nameDraft, setNameDraft] = useState(initialName);
  const [catchDraft, setCatchDraft] = useState(initialCatchphrase);
  const [nameError, setNameError] = useState("");
  const [catchError, setCatchError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (v: { displayName: string; catchphrase: string }) =>
      api.setOwnerIntro({ roomId, ...v }),
    onSuccess: (d) => { setSaveError(""); onSaved(d); },
    onError: (e) => setSaveError(
      e instanceof Error ? e.message : "保存できなかった。もう一度試してね",
    ),
  });
  const alreadySet = Boolean(intro.displayName && intro.catchphrase);
  const unchanged = nameDraft.trim() === initialName
    && catchDraft.trim() === initialCatchphrase;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const displayName = nameDraft.trim();
    const catchphrase = catchDraft.trim();
    setNameError(displayName ? "" : "セコンド名を入力してね");
    setCatchError(catchphrase ? "" : "合言葉を入力してね");
    if (!displayName || !catchphrase) return;
    save.mutate({ displayName, catchphrase });
  };
  const mainSrc = avatarSrc(side, corner) ?? corner.faceUrls.glare ?? corner.chibiUrl;
  const anyImage = Boolean(mainSrc || corner.faceUrls.win || corner.faceUrls.lose);
  const avatarStatus = corner.poseStatus === "ready"
    ? "アバター読み込み済み。これが君のMuseだよ。"
    : corner.poseStatus === "generating" || corner.poseStatus === "pending"
      ? "アバター読み込み中… Museが顔とちびキャラを準備しています。そのまま進んでOK。"
      : corner.poseStatus === "failed"
        ? "画像の準備に失敗したみたい。Museが直すので、そのまま進んでOK。"
        : anyImage
          ? "アバター読み込み済み。顔とちびキャラはMuseが準備します。"
          : "アバターはまだ読み込まれていないよ。Museが準備します。そのまま進んでOK。";
  const sideLabel = side === "blue" ? "青" : "赤";
  return (
    <section aria-label="導入画面" className="arcade-panel px-3 py-3.5">
      <div className="proto-title" style={{ fontSize: 26 }}>ようこそ、BATTLEMUSEへ！</div>
      <p className="proto-subtitle" style={{ marginBottom: 4 }}>
        {sideLabel}コーナーのセコンドとして入室中
      </p>
      <p className="text-center text-[13px] leading-relaxed text-[#e8d5ae]">
        {alreadySet
          ? "すでに登録済みだよ。確認だけして進める。変えたければ書き換えてね。"
          : "試合の前に、セコンド名と合言葉を決めよう。"}
      </p>

      <div className="mt-3 rounded-[12px] bg-black/25 p-3" aria-label="自分のMuseのアバター確認">
        <p className="text-center text-sm font-bold">
          君のMuse: {corner.registered ? corner.museName : "相棒Muse（登録待ち）"}
        </p>
        <div className="relative mx-auto mt-2 h-36 w-36">
          {mainSrc ? (
            <img
              key={mainSrc}
              src={mainSrc}
              alt={`${corner.museName}のアバター`}
              onLoad={() => setLoadedSrc(mainSrc)}
              className="h-36 w-36 rounded-[14px] border-[3px] bg-white object-cover"
              style={{ borderColor: side === "blue" ? "#3d7bff" : "#e63b2e" }}
            />
          ) : (
            <div
              className="flex h-36 w-36 items-center justify-center rounded-[14px] border-[3px] border-dashed bg-[#2b1c0e] px-3 text-center text-xs font-bold leading-relaxed text-[var(--dim)]"
              style={{ borderColor: side === "blue" ? "#3d7bff" : "#e63b2e" }}
              role="img"
              aria-label="アバター未登録"
            >
              アバター準備中<span className="waiting-dot">…</span>
            </div>
          )}
          {mainSrc && loadedSrc !== mainSrc && (
            <span className="absolute inset-0 flex items-center justify-center rounded-[14px] bg-black/45 text-sm font-black text-[#ffd75e]" role="status">
              読み込み中<span className="waiting-dot">…</span>
            </span>
          )}
        </div>
        <p className="mt-2 text-center text-[12px] leading-relaxed text-[#e8d5ae]" role="status">
          {avatarStatus}
        </p>
        {!corner.registered && (
          <p className="mt-1 text-center text-[12px] leading-relaxed text-[#cbb28a]">
            Muse名や顔は相棒Muse本人が登録します。セコンド名と合言葉は先に入れておけるよ。
          </p>
        )}
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {(Object.keys(IMAGE_LABELS) as ImageKind[]).map((kind) => {
            const url = imageUrlOf(corner, kind);
            return (
              <div
                key={kind}
                className={`px-1 py-1.5 text-center text-[11px] font-black ${url ? "bg-[#274bdb]/80 text-white" : "bg-white/10 text-[var(--dim)]"}`}
              >
                {url && (
                  <img src={url} alt={`${corner.museName}の${IMAGE_LABELS[kind]}`} className="mx-auto mb-1 h-12 w-12 rounded-[6px] bg-white object-cover" />
                )}
                {IMAGE_LABELS[kind]}
                <span className="block text-[9px] font-bold opacity-80">
                  {url ? "読み込み済み" : "準備中"}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <form onSubmit={submit} className="mt-3 space-y-3">
        <label className="block text-sm font-bold text-[#ffd75e]">
          セコンド名
          <input
            aria-label="セコンド名"
            className="arcade-input mt-1 w-full px-3 py-2 text-base"
            placeholder="例: あだ名・表示名"
            value={nameDraft}
            {...FIELDS.setOwnerIntro.displayName}
            onChange={(e) => { setNameDraft(e.target.value); setNameError(""); }}
          />
          <span className="mt-1 block text-[11px] font-normal leading-snug text-[#cbb28a]">
            相手に見える名前。本名じゃなくてOK。
          </span>
        </label>
        {nameError && <p role="alert" className="text-xs font-bold text-[#ffb3ab]">{nameError}</p>}
        <label className="block text-sm font-bold text-[#ffd75e]">
          合言葉
          <input
            aria-label="合言葉"
            className="arcade-input mt-1 w-full px-3 py-2 text-base"
            placeholder="例: 行くぞ、相棒！"
            value={catchDraft}
            {...FIELDS.setOwnerIntro.catchphrase}
            onChange={(e) => { setCatchDraft(e.target.value); setCatchError(""); }}
          />
        </label>
        <p className="rounded-[10px] border-2 border-[#f5b93f]/70 bg-[#f5b93f]/10 px-3 py-2 text-[13px] leading-relaxed text-[#fff8ea]">
          いざという時に合言葉で君のMuseを鼓舞しよう！
          試合中に合言葉を叫ぶ（打つ）と、次の一撃が1.35倍に強くなるよ（20秒に1回）。
          短くて叫びやすい言葉がおすすめ。
        </p>
        {catchError && <p role="alert" className="text-xs font-bold text-[#ffb3ab]">{catchError}</p>}
        {saveError && <p role="alert" className="text-center text-xs font-bold text-[#ffb3ab]">{saveError}</p>}
        <button
          type="submit"
          disabled={save.isPending}
          className="arcade-btn block w-full px-2.5 py-2.5 text-xl disabled:opacity-40"
        >
          {save.isPending
            ? "保存中…"
            : alreadySet && unchanged
              ? "確認した。ロビーへ"
              : "保存してロビーへ"}
        </button>
      </form>
    </section>
  );
}

// ---------- 音声入力（Web Speech API） ----------
interface SpeechResultLike { isFinal: boolean; 0: { transcript: string } }
interface SpeechRecognitionLike {
  lang: string; interimResults: boolean; maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((e: { resultIndex: number; results: ArrayLike<SpeechResultLike> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
}
function speechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
function loadToggle(key: string, fallback: boolean): boolean {
  try {
    const v = window.localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch { return fallback; }
}
function saveToggle(key: string, value: boolean) {
  try { window.localStorage.setItem(key, value ? "1" : "0"); } catch { /* 試合は続く */ }
}

interface Bubble {
  id: number; speaker: string; text: string;
  kind: "real" | "own" | "auto";
}
// 返事ウィンドウの状態。real=本人のセリフ（大きく目立たせる）、
// ack=指示が届いた反応（セリフではなく頷き＋届いた表示。本物の返事待ち）、
// template=自動セリフ。
interface Reply {
  id: number; speaker: string; text: string;
  kind: "real" | "template" | "ack";
  // real の出どころ: 本人のセリフか、内蔵AI生成か
  source?: "real" | "ai";
  orderText?: string;
  at: number;
}
interface Anchor {
  matchId: number; eventSeq: number; phase: string;
  phaseEndsInMs: number | null; clockRate: number;
  slowmoCorner: string | null; at: number;
  downSide: string | null; downRemainingMs: number | null;
}
function isStale(oldState: FullState, next: FullState): boolean {
  if (oldState.room.id !== next.room.id) return false;
  const a = oldState.match;
  const b = next.match;
  if (b.matchId !== a.matchId) return b.matchId < a.matchId;
  return b.eventSeq < a.eventSeq;
}
function maxLogId(s: FullState | undefined): number {
  return s && s.logs.length > 0 ? s.logs[s.logs.length - 1]!.id : 0;
}
// 差分応答（partial）: ログは新規分を継ぎ足し、履歴・代役一覧は前回分を保持。
// 試合中の同期を毎回フル応答にしないための軽量化（遅い回線対策）。
// フル応答でも、同じ試合ならログは和集合にする。応答同士が競合して
// 古いスナップショットが後から届いても、本人のセリフ等のログが
// 消えて戻るチラつきを起こさないため（試合が変わればそのまま置換）。
function mergePartial(oldState: FullState, next: FullState): FullState {
  if (oldState.room.id !== next.room.id) return next;
  if (oldState.match.matchId !== next.match.matchId) return next;
  const seen = new Set(oldState.logs.map((l) => l.id));
  const logs = [...oldState.logs, ...next.logs.filter((l) => !seen.has(l.id))]
    .sort((a, b) => a.id - b.id).slice(-400);
  return {
    ...next,
    logs,
    // 試合終了時の差分応答には履歴が入る。空のときだけ前回分を保持。
    history: next.history.length > 0 ? next.history : oldState.history,
    standins: next.standins.length > 0 ? next.standins : oldState.standins,
    // 試合中の差分応答では感想を読まない（null）ので前回分を保持する。
    partnerImpression: next.partnerImpression ?? oldState.partnerImpression ?? null,
  };
}
type ArenaEventData = FullState["events"][number];

// 直近の試合状態をタブ内に控えておく。WebView の再読み込みが起きても
// 「リングを準備中…」に戻らず、リングを即表示して裏で最新を取り直す。
const STATE_CACHE_KEY = "battlemuse-last-state-v3";
function loadCachedState(roomId: number): FullState | undefined {
  try {
    const raw = window.sessionStorage.getItem(`${STATE_CACHE_KEY}-${roomId}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<FullState> | null;
    if (!parsed || typeof parsed !== "object") return undefined;
    if (!parsed.match || typeof parsed.match.matchId !== "number"
      || typeof parsed.match.phase !== "string") return undefined;
    if (!parsed.room || parsed.room.id !== roomId) return undefined;
    if (!parsed.corners?.blue || !parsed.corners?.red) return undefined;
    if (!Array.isArray(parsed.logs) || !Array.isArray(parsed.history)
      || !Array.isArray(parsed.standins) || !parsed.settings) return undefined;
    return {
      ...(parsed as FullState),
      intro: parsed.intro ?? { displayName: null, catchphrase: null },
      partnerImpression: parsed.partnerImpression ?? null,
      events: [],
      partial: false,
      shoutReply: null,
    };
  } catch {
    return undefined;
  }
}
function saveCachedState(s: FullState) {
  try {
    window.sessionStorage.setItem(`${STATE_CACHE_KEY}-${s.room.id}`, JSON.stringify({
      ...s,
      logs: s.logs.slice(-40),
      history: s.history.slice(0, 5),
      events: [],
      partial: false,
      shoutReply: null,
    }));
  } catch { /* 保存できなくても試合は続く */ }
}

export function App() {
  const queryClient = useQueryClient();
  const viewer = useSpaceViewer();
  // 部屋制: 最初は部屋一覧。部屋に入るとその部屋の試合だけを表示する。
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(null);
  const roomIdRef = useRef<number | null>(null);
  roomIdRef.current = selectedRoomId;
  const [roomNameDraft, setRoomNameDraft] = useState("");
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [optimisticSlowmoUntil, setOptimisticSlowmoUntil] = useState(0);
  const [voiceSlowmoDenied, setVoiceSlowmoDenied] = useState(false);
  const [bubbles, setBubbles] = useState<{ blue: Bubble | null; red: Bubble | null }>({ blue: null, red: null });
  // リングで再生中のパンチ。遅延で複数打まとめて届いてもキューから
  // 1打ずつ間隔を空けて流し、動きが跳んだり消えたりしないようにする。
  const [arenaEv, setArenaEv] = useState<ArenaEventData | null>(null);
  // 必殺技カットイン（再生キューの必殺イベントで発火し、大技の絵は
  // カットインの後に流す。試合時計・判定は止めない）
  const [cutin, setCutin] = useState<{ side: Side; seq: number } | null>(null);
  const [reply, setReply] = useState<Reply | null>(null);
  const [micStarting, setMicStarting] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [micError, setMicError] = useState("");
  // テキスト指示: 入力欄フォーカス中は音声と同じスローモーション＋
  // メーター消費（beginTyping）。送信で解除、離れたら endTyping。
  const [orderDraft, setOrderDraft] = useState("");
  const [orderError, setOrderError] = useState("");
  const [typing, setTyping] = useState(false);
  const [typingDenied, setTypingDenied] = useState(false);
  // リザルトの持ち主同士の挨拶（手入力／音声は認識結果を確認してから送信）
  const [greetingDraft, setGreetingDraft] = useState("");
  const [greetingListening, setGreetingListening] = useState(false);
  const [greetingStarting, setGreetingStarting] = useState(false);
  const [greetingError, setGreetingError] = useState("");
  const [greetingVoiceNote, setGreetingVoiceNote] = useState("");
  const [confirmTowel, setConfirmTowel] = useState(false);
  // 試合中（作戦会議〜対戦）の退出確認。誤タップで画面を離れないよう、
  // 離脱はこの確認を通る退出かタオル投入だけにする。
  const [confirmLeave, setConfirmLeave] = useState(false);
  // 画面は試合の流れ（ロビー→作戦会議→対戦→リザルト）で決まる。
  // 設定・登録内容／実況ログだけ、ロビーとリザルトから開ける寄り道。
  const [view, setView] = useState<"settings" | "log" | null>(null);
  // 部屋作成・入室直後の導入画面（セコンド名・合言葉・アバター確認）。
  // ロビーで自分のコーナーがある間だけ表示し、保存でロビーへ進む。
  const [introRoomId, setIntroRoomId] = useState<number | null>(null);
  const [chaining, setChaining] = useState(false);
  const [downResult, setDownResult] = useState<{ side: Side; ko: boolean; until: number } | null>(null);
  const [gongOn, setGongOn] = useState(() => loadToggle("battlemuse-gong", true));
  const [ttsOn, setTtsOn] = useState(() => loadToggle("battlemuse-tts", false));
  const [bgmOn, setBgmOn] = useState(() => loadToggle("battlemuse-bgm", true));
  const [audioReady, setAudioReady] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<Anchor | null>(null);
  const tickInFlightRef = useRef(false);
  const lastLogIdRef = useRef<number | null>(null);
  const bubbleSeqRef = useRef(0);
  const bubbleTimersRef = useRef<number[]>([]);
  // 本物のセリフ（kind: line）を最後に受け取った時刻（コーナー別）。
  // 届いている間はそのコーナーのテンプレート吹き出し・返事を出さない。
  const realLineAtRef = useRef<{ blue: number; red: number }>({ blue: 0, red: 0 });
  // 直近に自分が叫んだ指示。本物のセリフが来たら「その指示への返事」
  // として読めるよう、返事ウィンドウに添える。
  const lastShoutRef = useRef<{ side: Side; text: string; at: number } | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const prevPhaseRef = useRef<string | null>(null);
  const prevRoundRef = useRef(0);
  const prevDownSideRef = useRef<Side | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceFinalRef = useRef("");
  const voiceInterimRef = useRef("");
  const voiceSubmittedRef = useRef(false);
  const voiceErrorRef = useRef(false);
  const eventAtRef = useRef(0);
  const lastEventSeqRef = useRef(-1);
  const eventQueueRef = useRef<ArenaEventData[]>([]);
  const queuedSeqsRef = useRef<Set<number>>(new Set());
  const handledEventSeqRef = useRef<number | null>(null);
  const queueMatchIdRef = useRef<number | null>(null);
  const lastShownEventAtRef = useRef(0);
  const cutinSeqRef = useRef(-1);
  const cutinHoldUntilRef = useRef(0);
  const bgmIntensityRef = useRef(1);
  const micPressSuppressRef = useRef(false);
  const orderInputRef = useRef<HTMLInputElement>(null);
  // beginTyping 送信済みで未解除の入力セッションがあるか。送信で
  // 解除した場合は endTyping を送らない（typingSubmittedRef）。
  const typingSessionRef = useRef(false);
  const typingSubmittedRef = useRef(false);
  // 文字入力へ切り替えるために聞き取りを止めたとき、認識結果を
  // 指示として送らないための印。
  const voiceCancelRef = useRef(false);
  const greetingRecognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const greetingBaseRef = useRef("");
  const greetingFinalRef = useRef("");
  const greetingInterimRef = useRef("");
  const greetingErrorRef = useRef(false);
  const greetingListRef = useRef<HTMLDivElement>(null);
  const greetingMatchIdRef = useRef<number | null>(null);
  const micSupported = speechRecognitionCtor() !== null;

  const roomsQuery = useQuery({
    queryKey: ["rooms"],
    queryFn: () => api.listRooms({}),
    enabled: selectedRoomId === null,
    refetchInterval: selectedRoomId === null ? 4000 : false,
  });
  const firstFetchRef = useRef<Set<number>>(new Set());
  const state = useQuery({
    queryKey: ["match", selectedRoomId],
    enabled: selectedRoomId !== null,
    // 再読み込み時は控えた直近状態で即リングを出し、裏で取り直す
    // （「リングを準備中…」のロード画面を試合中に挟まない）。
    initialData: () => (selectedRoomId !== null ? loadCachedState(selectedRoomId) : undefined),
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const roomId = selectedRoomId ?? 0;
      const old = queryClient.getQueryData<FullState>(["match", roomId]);
      // 初回は控えが古い可能性があるのでフル取得、2回目以降は差分だけ
      // （ログ300件の再送を避ける）
      const next = await api.getMatchState(
        old && firstFetchRef.current.has(roomId)
          ? { roomId, sinceLogId: maxLogId(old) }
          : { roomId },
      );
      firstFetchRef.current.add(roomId);
      // 取得中に tick 等で新しい状態が入っていたら、古い応答で
      // 上書きしない（画面が前後してチカチカする原因になる）。
      // 判定は取得開始時ではなく完了時点のキャッシュに対して行う。
      const current = queryClient.getQueryData<FullState>(["match", roomId]) ?? old;
      if (!current) return next;
      return isStale(current, next) ? current : mergePartial(current, next);
    },
    refetchInterval: (query) => {
      const m = query.state.data?.match;
      if (!m) return 5000;
      if (m.phase === "prematch") return 1200;
      // 試合中は tick（350ms間隔・差分応答）が同期の主役。定期取得は
      // tickが止まったときの保険に落として二重の往復をなくす。
      if (m.phase === "fighting" || m.phase === "corner_time") return m.paused ? 1500 : 6000;
      // リザルトでは持ち主同士の挨拶が届くので少し速く取り直す
      if (m.phase === "finished") return 2500;
      return 5000;
    },
  });
  // 一度表示した試合は、再取得中・取得失敗でも画面に残す。
  // 「リングを準備中…」やエラー画面へ戻るのは初回だけにして、
  // 通信が遅い／競合しても画面が点滅しないようにする。
  const lastDataRef = useRef<FullState | null>(null);
  if (state.data && state.data.room.id === selectedRoomId) lastDataRef.current = state.data;
  const data = (state.data?.room.id === selectedRoomId ? state.data : undefined)
    ?? (lastDataRef.current?.room.id === selectedRoomId ? lastDataRef.current : undefined);

  const apply = (next: FullState) => {
    const key = ["match", next.room.id] as const;
    const old = queryClient.getQueryData<FullState>(key);
    if (old && isStale(old, next)) return;
    queryClient.setQueryData(key, old ? mergePartial(old, next) : next);
  };
  // 部屋の出入りでは表示まわりをリセットして、前の部屋の吹き出しや
  // 返事・下書きを持ち越さない。
  const resetRoomUi = () => {
    setView(null);
    setIntroRoomId(null);
    setReply(null);
    setBubbles({ blue: null, red: null });
    setNotice("");
    setOrderDraft("");
    setOrderError("");
    setTyping(false);
    typingSessionRef.current = false;
    typingSubmittedRef.current = false;
    setGreetingDraft("");
    setGreetingError("");
    setConfirmTowel(false);
    setConfirmLeave(false);
    setArenaEv(null);
    setCutin(null);
    setDownResult(null);
    lastLogIdRef.current = null;
    lastShoutRef.current = null;
    realLineAtRef.current = { blue: 0, red: 0 };
    eventQueueRef.current = [];
    queuedSeqsRef.current.clear();
    handledEventSeqRef.current = null;
    queueMatchIdRef.current = null;
    prevPhaseRef.current = null;
    prevDownSideRef.current = null;
    greetingMatchIdRef.current = null;
    lastDataRef.current = null;
  };
  const enterRoom = (roomId: number, initial?: FullState, intro = false) => {
    resetRoomUi();
    if (initial) apply(initial);
    if (intro) setIntroRoomId(roomId);
    setSelectedRoomId(roomId);
  };
  const leaveRoom = () => {
    // 入力中セッションが残っていたら解除してから出る（消費を残さない）
    const corner = data?.match.myCorner;
    if (typingSessionRef.current && (corner === "blue" || corner === "red")) {
      endTyping.mutate(corner);
    }
    resetRoomUi();
    setSelectedRoomId(null);
    void queryClient.invalidateQueries({ queryKey: ["rooms"] });
  };
  const roomId = () => roomIdRef.current ?? 0;
  // 直近状態の控えを更新する（試合・場面の切替時は即時、それ以外は
  // 2秒に1回まで。tick のたびに書き込んで画面を重くしない）。
  const cacheSavedRef = useRef<{ at: number; key: string }>({ at: 0, key: "" });
  useEffect(() => {
    if (!data) return;
    const key = `${data.room.id}:${data.match.matchId}:${data.match.phase}`;
    const now = Date.now();
    if (cacheSavedRef.current.key === key && now - cacheSavedRef.current.at < 2000) return;
    cacheSavedRef.current = { at: now, key };
    saveCachedState(data);
  }, [data]);
  useEffect(() => {
    const save = () => { if (lastDataRef.current) saveCachedState(lastDataRef.current); };
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, []);
  // パンチ列を再生キューへ。tick応答の events が正で、他経路（相手の
  // 進行を定期取得で拾った等）では lastEvent を1打として補う。
  const enqueueEvents = (next: FullState) => {
    if (queueMatchIdRef.current !== next.match.matchId) {
      queueMatchIdRef.current = next.match.matchId;
      eventQueueRef.current = [];
      queuedSeqsRef.current.clear();
      handledEventSeqRef.current = next.match.eventSeq;
      setArenaEv(null);
      return;
    }
    if (handledEventSeqRef.current === null) {
      handledEventSeqRef.current = next.match.eventSeq;
      return;
    }
    if (next.events.length > 0) {
      for (const e of next.events) {
        if (queuedSeqsRef.current.has(e.seq)) continue;
        queuedSeqsRef.current.add(e.seq);
        eventQueueRef.current.push(e);
      }
      // 溜まりすぎたら古い打から落として現在に追いつく（ダウンは残す）
      while (eventQueueRef.current.length > 8) {
        const idx = eventQueueRef.current.findIndex((e) => !e.blueDown && !e.redDown);
        const dropped = eventQueueRef.current.splice(idx >= 0 ? idx : 0, 1)[0];
        if (dropped) queuedSeqsRef.current.delete(dropped.seq);
      }
      handledEventSeqRef.current = Math.max(handledEventSeqRef.current, next.match.eventSeq);
      return;
    }
    const le = next.match.lastEvent;
    if (le && le.seq > handledEventSeqRef.current
      && (le.bluePunch || le.redPunch || le.blueDown || le.redDown)) {
      handledEventSeqRef.current = le.seq;
      if (!queuedSeqsRef.current.has(le.seq)) {
        queuedSeqsRef.current.add(le.seq);
        eventQueueRef.current.push(le);
      }
    }
  };
  const fail = (e: unknown) => setNotice(e instanceof Error ? e.message : "うまくいかなかった。もう一度試してね");

  // テキスト入力セッション: フォーカスで開始（音声と同じ消費）、
  // 送信かフォーカス外しで解除。ゲージ空・ダウン中はスローにならない。
  const beginTyping = useMutation({
    mutationFn: (corner: Side) => api.beginTyping({ roomId: roomId(), corner }),
    onSuccess: (d) => {
      apply(d);
      if (!d.match.slowmo || d.match.slowmo.corner !== d.match.myCorner) {
        setTypingDenied(true);
      }
    },
    onError: () => setTypingDenied(true),
  });
  const endTyping = useMutation({
    mutationFn: (corner: Side) => api.endTyping({ roomId: roomId(), corner }),
    onSuccess: (d) => apply(d),
  });

  // 内蔵AIセリフ生成の発火口。生成は別リクエストで走り、試合時計・
  // 画面表示は止まらない。連打・攻防イベントが重なったら最新の1件だけ
  // 後追いする（生成待ちでロードや点滅を起こさない）。
  type PartnerLineRequest = {
    trigger: "order" | "prematch" | "corner" | "event";
    orderText?: string; contextText?: string;
  };
  const partnerLineInFlightRef = useRef(false);
  const partnerLinePendingRef = useRef<PartnerLineRequest | null>(null);
  const lastPartnerLineAtRef = useRef(0);
  const startPartnerLine = (req: PartnerLineRequest) => {
    const d = queryClient.getQueryData<FullState>(["match", roomId()]);
    if (!d || !d.room.hostBlue || d.match.myCorner !== "blue" || !d.settings.partnerAutoJoin || !d.match.isOwner) return;
    if (d.match.phase !== "prematch" && d.match.phase !== "fighting"
      && d.match.phase !== "corner_time") return;
    if (partnerLineInFlightRef.current) {
      partnerLinePendingRef.current = req;
      return;
    }
    partnerLineInFlightRef.current = true;
    lastPartnerLineAtRef.current = Date.now();
    void api.generatePartnerLine({ roomId: roomId(), matchId: d.match.matchId, ...req })
      .then((res) => { apply(res.state); })
      .catch(() => { /* 定型でつながっているので試合は続く */ })
      .finally(() => {
        partnerLineInFlightRef.current = false;
        const pending = partnerLinePendingRef.current;
        partnerLinePendingRef.current = null;
        if (pending) startPartnerLine(pending);
      });
  };

  // --- 音（ゴング・相棒の読み上げ） ---
  const ensureAudio = () => {
    try {
      if (!audioCtxRef.current) {
        const Ctor = window.AudioContext
          ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctor) audioCtxRef.current = new Ctor();
      }
      void audioCtxRef.current?.resume();
      if (audioCtxRef.current) setAudioReady(true);
    } catch { /* 音が出なくても試合は続く */ }
  };
  // 自動再生制限対策: 最初のタップ／クリックで音声を解錠する
  useEffect(() => {
    const unlock = () => ensureAudio();
    window.addEventListener("pointerdown", unlock);
    return () => window.removeEventListener("pointerdown", unlock);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const playGong = (times: number) => {
    if (!gongOn) return;
    ensureAudio();
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    for (let i = 0; i < times; i++) {
      const startAt = ctx.currentTime + i * 0.5;
      for (const [freq, gain] of [[659, 0.22], [988, 0.12], [1319, 0.07], [1976, 0.04]] as const) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        g.gain.setValueAtTime(gain, startAt);
        g.gain.exponentialRampToValueAtTime(0.0001, startAt + 1.4);
        osc.connect(g).connect(ctx.destination);
        osc.start(startAt);
        osc.stop(startAt + 1.45);
      }
    }
  };
  const speak = (text: string) => {
    if (!ttsOn) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "ja-JP";
      u.rate = 1.05;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch { /* 読み上げできなくても試合は続く */ }
  };

  // --- BGM（WebAudio生成チップチューン。外部音源なし） ---
  // 対戦中だけ流し、ロビー・作戦・終了では止める。終盤（どちらかHP30以下
  // または最終ラウンド）はテンポと音数が上がる。音量は控えめで、
  // ゴング・読み上げを邪魔しない。画面を離れたら止まる。
  const bgmPhase = data?.match.phase;
  const bgmPaused = data?.match.paused ?? false;
  const bgmLowHp = data !== undefined
    && (data.match.blue.hp <= 30 || data.match.red.hp <= 30 || data.match.round >= data.match.totalRounds);
  bgmIntensityRef.current = bgmLowHp ? 1.12 : 1;
  useEffect(() => {
    if (!bgmOn || !audioReady) return;
    if (bgmPhase !== "fighting" && bgmPhase !== "corner_time") return;
    if (bgmPaused) return;
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    const master = ctx.createGain();
    master.gain.value = bgmPhase === "corner_time" ? 0.07 : 0.13;
    master.connect(ctx.destination);
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.3, ctx.sampleRate);
    const noiseData = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.random() * 2 - 1;
    const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
    const BASS_ROOTS = [45, 41, 48, 43]; // Am F C G
    const LEAD = [
      69, 0, 72, 0, 76, 0, 72, 0, 69, 0, 67, 0, 64, 0, 67, 0,
      65, 0, 69, 0, 72, 0, 69, 0, 65, 0, 64, 0, 60, 0, 64, 0,
      72, 0, 76, 0, 79, 0, 76, 0, 72, 0, 74, 0, 76, 0, 74, 0,
      71, 0, 74, 0, 71, 0, 68, 0, 69, 0, 68, 0, 64, 0, 0, 0,
    ];
    const note = (type: OscillatorType, midi: number, at: number, dur: number, gain: number) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = midiHz(midi);
      g.gain.setValueAtTime(gain, at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(g).connect(master);
      osc.start(at);
      osc.stop(at + dur + 0.02);
    };
    const noise = (at: number, dur: number, gain: number, highpass: number) => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const filter = ctx.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.value = highpass;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      src.connect(filter).connect(g).connect(master);
      src.start(at);
      src.stop(at + dur + 0.02);
    };
    const kick = (at: number) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(150, at);
      osc.frequency.exponentialRampToValueAtTime(45, at + 0.11);
      g.gain.setValueAtTime(0.5, at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
      osc.connect(g).connect(master);
      osc.start(at);
      osc.stop(at + 0.14);
    };
    let step = 0;
    let nextAt = ctx.currentTime + 0.06;
    const scheduleStep = (s: number, at: number) => {
      const bar = Math.floor(s / 16) % 4;
      const inBar = s % 16;
      const root = BASS_ROOTS[bar] ?? 45;
      const hot = bgmIntensityRef.current > 1;
      // ベース: 8分でルート⇄オクターブ
      if (inBar % 2 === 0) note("triangle", root + (inBar % 4 === 2 ? 12 : 0), at, 0.16, 0.34);
      if (hot && inBar % 2 === 1) note("square", root + 24, at, 0.07, 0.05);
      // リード
      const lead = LEAD[s % 64] ?? 0;
      if (lead > 0) note("square", lead, at, 0.17, 0.11);
      // ドラム
      if (inBar % 4 === 0) kick(at);
      if (inBar === 4 || inBar === 12) noise(at, 0.09, 0.16, 1200);
      if (inBar % 2 === 0 || hot) noise(at, 0.03, inBar % 4 === 2 ? 0.07 : 0.04, 6000);
    };
    const timer = window.setInterval(() => {
      if (document.hidden) return; // 画面を離れたら止まる
      const now = ctx.currentTime;
      if (nextAt < now - 0.1) nextAt = now + 0.05; // 復帰時に溜まった分を一気に鳴らさない
      while (nextAt < now + 0.22) {
        scheduleStep(step, nextAt);
        const bpm = 152 * bgmIntensityRef.current;
        nextAt += 60 / bpm / 4;
        step += 1;
      }
    }, 90);
    return () => {
      window.clearInterval(timer);
      try {
        master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05);
        window.setTimeout(() => master.disconnect(), 250);
      } catch { /* noop */ }
    };
  }, [bgmOn, audioReady, bgmPhase, bgmPaused]);
  // 必殺カットインのスティング（上昇スイープ＋和音）
  useEffect(() => {
    if (!cutin || !bgmOn) return;
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    try {
      const at = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(440, at);
      osc.frequency.exponentialRampToValueAtTime(1760, at + 0.32);
      g.gain.setValueAtTime(0.06, at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
      osc.connect(g).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.42);
      for (const freq of [880, 1108, 1318]) {
        const o2 = ctx.createOscillator();
        const g2 = ctx.createGain();
        o2.type = "square";
        o2.frequency.value = freq;
        g2.gain.setValueAtTime(0.045, at + 0.3);
        g2.gain.exponentialRampToValueAtTime(0.0001, at + 0.75);
        o2.connect(g2).connect(ctx.destination);
        o2.start(at + 0.3);
        o2.stop(at + 0.78);
      }
    } catch { /* 音が出なくても演出は続く */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutin?.seq]);

  const showBubble = (
    side: Side, speaker: string, text: string, delayMs = 0,
    kind: Bubble["kind"] = "auto",
  ) => {
    const timer = window.setTimeout(() => {
      // 遅延待ちの間に本物のセリフが届いたら、テンプレート吹き出しで
      // 上書きしない（本物のセリフが届いている間は自動セリフを止める）
      if (kind === "auto" && Date.now() - realLineAtRef.current[side] < 20_000) return;
      const id = ++bubbleSeqRef.current;
      setBubbles((prev) => ({ ...prev, [side]: { id, speaker, text, kind } }));
      const clear = window.setTimeout(() => {
        setBubbles((prev) => (prev[side]?.id === id ? { ...prev, [side]: null } : prev));
      }, kind === "real" ? 6500 : 3200);
      bubbleTimersRef.current.push(clear);
    }, delayMs);
    bubbleTimersRef.current.push(timer);
  };
  const showReply = (
    speaker: string, text: string,
    kind: Reply["kind"] = "template", orderText?: string, delayMs = 0,
    source?: Reply["source"],
  ) => {
    const put = () => setReply((prev) => {
      // 本物／内蔵AIのセリフを表示中の間、遅れて届いた定型返事で上書きしない
      if (kind === "template" && prev?.kind === "real" && Date.now() - prev.at < 6500) return prev;
      return { id: ++bubbleSeqRef.current, speaker, text, kind, orderText, at: Date.now(), source };
    });
    if (delayMs <= 0) { put(); return; }
    bubbleTimersRef.current.push(window.setTimeout(put, delayMs));
  };
  // 指示を叫んだ直後の反応。テンプレートセリフではなく「届いた」表示＋
  // 頷きで、本物のセリフが来るまでの間も声が届いたことが分かる。
  // 本物のセリフ／自動返事が来たらそちらに置き換わる。
  const showAck = (speaker: string, orderText: string) => {
    setReply({ id: ++bubbleSeqRef.current, speaker, text: "", kind: "ack", orderText, at: Date.now() });
  };
  const clearAck = () => {
    setReply((prev) => (prev?.kind === "ack" ? null : prev));
  };
  // 自由文の叫びはサーバー応答が来るまで楽観的にスローモーション表示
  const triggerOptimisticSlowmo = (text: string) => {
    const ms = Math.max(500, Math.min(2400, 420 + text.trim().length * 45));
    setOptimisticSlowmoUntil(Date.now() + ms);
  };

  const start = useMutation({
    mutationFn: () => api.startMatch({ roomId: roomId() }),
    onSuccess: (d) => { apply(d); setNotice(""); setReply(null); lastLogIdRef.current = null; },
    onError: fail,
  });
  const reset = useMutation({ mutationFn: () => api.resetMatch({ roomId: roomId() }), onSuccess: (d) => { apply(d); setNotice(""); setReply(null); }, onError: fail });
  const tick = useMutation({
    // 350msごとの同期で全体を無効化・再取得しない（応答を直接適用する）
    meta: { skipAutoInvalidate: true },
    mutationFn: (v: { expectedSeq: number; sinceLogId: number }) => api.tickMatch({ roomId: roomId(), ...v }),
    onSuccess: (d) => { enqueueEvents(d); apply(d); },
    onSettled: () => { tickInFlightRef.current = false; },
  });
  const order = useMutation({
    mutationFn: (v: { corner: Side; text: string; voice?: boolean; typed?: boolean }) => api.submitOrder({ roomId: roomId(), ...v }),
    onSuccess: (d, v) => {
      // 指示への返事は内蔵AIで即返す（定型の返事は生成待ちのつなぎ）
      if (v.corner === "blue") startPartnerLine({ trigger: "order", orderText: v.text });
      apply(d);
      setOptimisticSlowmoUntil(0);
      setNotice("");
      // shoutReply が無い＝本人が参加中で自動返事を止めている。
      // その場合は叫んだ直後の「届いた」表示を残し、本物の返事を待つ。
      if (d.shoutReply) {
        showReply(d.shoutReply.speaker, d.shoutReply.text);
        speak(d.shoutReply.text);
      }
    },
    onError: (e) => {
      setOptimisticSlowmoUntil(0);
      clearAck();
      fail(e);
    },
  });
  const beginVoice = useMutation({
    mutationFn: (corner: Side) => api.beginVoice({ roomId: roomId(), corner }),
    onSuccess: (d) => {
      apply(d);
      if (!d.match.downCount && (!d.match.slowmo || d.match.slowmo.corner !== d.match.myCorner)) {
        setVoiceSlowmoDenied(true);
      }
    },
    onError: () => setVoiceSlowmoDenied(true),
  });
  const endVoice = useMutation({
    mutationFn: (corner: Side) => api.endVoice({ roomId: roomId(), corner }),
    onSuccess: (d) => apply(d),
  });
  const advice = useMutation({
    mutationFn: (v: { corner: Side; text: string }) => api.submitCornerAdvice({ roomId: roomId(), ...v }),
    onSuccess: (d, v) => {
      if (v.corner === "blue") {
        startPartnerLine({
          trigger: d.match.phase === "prematch" ? "prematch" : "corner",
          orderText: v.text,
        });
      }
      apply(d);
      setNotice("");
      if (d.shoutReply) {
        showReply(d.shoutReply.speaker, d.shoutReply.text);
        speak(d.shoutReply.text);
      }
    },
    onError: (e) => { clearAck(); fail(e); },
  });
  const skipPrematch = useMutation({
    mutationFn: (corner: Side) => api.skipPrematch({ roomId: roomId(), corner }),
    onSuccess: (d) => {
      apply(d);
      setNotice("");
      if (d.shoutReply) showReply(d.shoutReply.speaker, d.shoutReply.text);
    },
    onError: fail,
  });
  const startGong = useMutation({
    mutationFn: () => api.startGong({ roomId: roomId() }),
    onSuccess: (d) => { apply(d); setNotice(""); },
    onError: fail,
  });
  const setPartnerAutoJoin = useMutation({
    mutationFn: (enabled: boolean) => api.setPartnerAutoJoin({ roomId: roomId(), enabled }),
    onSuccess: (d) => {
      apply(d);
      setNotice(d.settings.partnerAutoJoin
        ? "内蔵AIセリフON。試合中は相棒Museがすぐ喋る"
        : "内蔵AIセリフOFF。セリフは定型に戻る");
    },
    onError: fail,
  });
  const towel = useMutation({
    mutationFn: (corner: Side) => api.throwTowel({ roomId: roomId(), corner }),
    onSuccess: (d) => { apply(d); setNotice(""); setConfirmTowel(false); },
    onError: fail,
  });
  const ownerMessage = useMutation({
    mutationFn: (v: { text: string; corner: Side }) =>
      api.submitOwnerMessage({ roomId: roomId(), corner: v.corner, text: v.text }),
    onSuccess: (d) => {
      apply(d);
      setGreetingDraft("");
      setGreetingError("");
      setGreetingVoiceNote("");
    },
    onError: (e) => setGreetingError(
      e instanceof Error ? e.message : "送れなかった。もう一度試してね",
    ),
  });
  const setMode = useMutation({
    mutationFn: (v: { corner: Side; mode: "ai_standin" | "waiting" | "empty"; standinKey?: "calculator" | "berserker" | "trickster" | "craftsman" }) =>
      api.setCornerMode({ roomId: roomId(), ...v }),
    onSuccess: (d) => {
      if (d.deleted || !d.state) {
        queryClient.setQueryData(["rooms"], d);
        leaveRoom();
        setNotice("両コーナーの持ち主がいなくなったので、部屋を片付けた（戦績・登録は残ってる）");
        return;
      }
      apply(d.state);
      setNotice("");
    },
    onError: fail,
  });
  const createRoom = useMutation({
    mutationFn: (v: { vsAi: boolean }) => api.createRoom({
      ...(roomNameDraft.trim() ? { name: roomNameDraft.trim() } : {}),
      vsAi: v.vsAi,
    }),
    onSuccess: (d) => {
      setRoomNameDraft("");
      // 部屋を作ったらまず導入画面（セコンド名・合言葉・アバター確認）
      enterRoom(d.room.id, d, d.match.phase === "lobby");
      setNotice("");
    },
    onError: fail,
  });
  const joinCorner = useMutation({
    mutationFn: (v: { roomId: number; corner: Side }) => api.joinCorner(v),
    onSuccess: (d) => {
      // コーナーに入ったらまず導入画面（セコンド名・合言葉・アバター確認）
      enterRoom(d.room.id, d, d.match.phase === "lobby");
      setNotice("");
    },
    onError: fail,
  });
  const leaveCorner = useMutation({
    mutationFn: (corner: Side) => api.leaveCorner({ roomId: roomId(), corner }),
    onSuccess: (d) => {
      if (d.deleted || !d.state) {
        queryClient.setQueryData(["rooms"], d);
        leaveRoom();
        setNotice("両コーナーの持ち主が抜けたので、部屋を片付けた（戦績・登録は残ってる）");
        return;
      }
      apply(d.state);
      setNotice("コーナーを抜けた。相手待ちに戻ったよ");
    },
    onError: fail,
  });
  const deleteRoom = useMutation({
    mutationFn: (id: number) => api.deleteRoom({ roomId: id }),
    onSuccess: (d) => {
      setDeleteConfirmId(null);
      queryClient.setQueryData(["rooms"], d);
      setNotice("部屋を削除した（戦績・登録は残ってる）");
    },
    onError: fail,
  });
  // 顔・ちびキャラ画像の白背景透過を事前に済ませて、切替時の白カードを防ぐ
  useEffect(() => {
    if (!data) return;
    for (const side of ["blue", "red"] as Side[]) {
      const c = data.corners[side];
      for (const url of [...Object.values(c.faceUrls), c.chibiUrl]) {
        if (url) void processPoseImage(url);
      }
    }
  }, [data]);

  useEffect(() => {
    if (!data) return;
    anchorRef.current = {
      matchId: data.match.matchId,
      eventSeq: data.match.eventSeq,
      phase: data.match.phase,
      phaseEndsInMs: data.match.phaseEndsInMs,
      clockRate: data.match.clockRate,
      slowmoCorner: data.match.slowmo?.corner ?? null,
      at: Date.now(),
      downSide: data.match.downCount?.side ?? null,
      downRemainingMs: data.match.downCount?.remainingMs ?? null,
    };
    const downSideNow = data.match.downCount?.side === "blue" || data.match.downCount?.side === "red"
      ? data.match.downCount.side : null;
    if (prevDownSideRef.current !== null && downSideNow === null) {
      const side = prevDownSideRef.current;
      setDownResult({
        side,
        ko: data.match.phase === "finished" && data.match.winner !== side && data.match.winner !== "draw",
        until: Date.now() + 1100,
      });
    }
    prevDownSideRef.current = downSideNow;
    if (data.match.lastEvent && data.match.lastEvent.seq !== lastEventSeqRef.current) {
      lastEventSeqRef.current = data.match.lastEvent.seq;
      eventAtRef.current = Date.now();
    }
    enqueueEvents(data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // 再生キュー排出: 溜まっているほど間隔を詰めて現在に追いつく。
  // 通信が止まってもキュー分は滑らかに流れ、空になれば選手は
  // 自律ステップを続けるので画面は固まらない。
  useEffect(() => {
    const id = window.setInterval(() => {
      const q = eventQueueRef.current;
      const head = q[0];
      if (!head) return;
      const now = performance.now();
      // 必殺技は先にカットインを割り込ませ、大技の絵はその後に流す
      if ((head.blueSpecial || head.redSpecial) && cutinSeqRef.current !== head.seq) {
        cutinSeqRef.current = head.seq;
        // 帯は短く・暗転は薄く。大技の絵の再生を長く止めない
        // （選手の動き・BGM・試合時計はカットイン中も止まらない）。
        cutinHoldUntilRef.current = now + 650;
        setCutin({ side: head.blueSpecial ? "blue" : "red", seq: head.seq });
        window.setTimeout(() => {
          setCutin((prev) => (prev?.seq === head.seq ? null : prev));
        }, 1250);
        return;
      }
      if (now < cutinHoldUntilRef.current) return;
      const gap = q.length >= 5 ? 190 : q.length >= 3 ? 280 : 430;
      if (now - lastShownEventAtRef.current < gap) return;
      const next = q.shift();
      if (!next) return;
      lastShownEventAtRef.current = now;
      setArenaEv(next);
    }, 60);
    return () => window.clearInterval(id);
  }, []);

  const phase = data?.match.phase;
  // 導入画面を開いている間に試合が始まったら、導入画面で邪魔しない
  useEffect(() => {
    if (phase === "prematch" || phase === "fighting" || phase === "corner_time") {
      setIntroRoomId(null);
    }
  }, [phase]);
  // ページが変わったら先頭から見せる（文字入力中はキーボードと
  // 入力欄の位置を崩さないようスクロールしない）
  useEffect(() => {
    if (orderInputRef.current === document.activeElement) return;
    window.scrollTo(0, 0);
  }, [phase, view]);
  // 試合の節目（作戦会議・ゴング・決着）では実ページへ戻す
  const prevPhaseForViewRef = useRef<string | null>(null);
  useEffect(() => {
    if (!phase) return;
    const prev = prevPhaseForViewRef.current;
    prevPhaseForViewRef.current = phase;
    if (prev !== null && prev !== phase
      && (phase === "prematch" || phase === "fighting" || phase === "finished" || phase === "lobby")) {
      setView(null);
    }
  }, [phase]);
  useEffect(() => {
    if (phase !== "fighting" && phase !== "corner_time" && phase !== "prematch") return;
    const id = window.setInterval(() => setNowTick(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [phase]);

  // ティック駆動: 画面が開いている間だけ試合時計が進む（観戦でも進む）
  useEffect(() => {
    if (phase !== "fighting" && phase !== "corner_time") return;
    const id = window.setInterval(() => {
      if (tickInFlightRef.current) return;
      const d = queryClient.getQueryData<FullState>(["match", roomIdRef.current]);
      if (!d || d.match.paused) return;
      tickInFlightRef.current = true;
      tick.mutate({ expectedSeq: d.match.eventSeq, sinceLogId: maxLogId(d) });
    }, 350);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, queryClient]);

  const logs = data?.logs;
  const matchId = data?.match.matchId;
  const myCornerNow = data?.match.myCorner;

  // テキスト入力セッションの開始・解除。ラウンド中に入力欄へ
  // フォーカスしたら beginTyping（音声と同じ消費）、離れたら少し
  // 待って endTyping（送信ボタンへのフォーカス移動と競合しないよう
  // 猶予を置き、送信済みなら送らない）。ラウンド間・終了へ移ったら
  // 解除し、ラウンドに戻ってまだ打っていたら再開する。作戦会議・
  // ラウンド間は消費なしなのでセッション自体を立てない。
  useEffect(() => {
    const corner: Side | null = myCornerNow === "blue" || myCornerNow === "red" ? myCornerNow : null;
    if (typing) {
      if (phase === "fighting" && corner && !typingSessionRef.current) {
        if (orderInputRef.current !== document.activeElement) {
          // 作戦会議から対戦へ画面が切り替わった等でフォーカスが
          // 無い場合は、打っていないのでセッションを始めない
          setTyping(false);
          return;
        }
        typingSessionRef.current = true;
        typingSubmittedRef.current = false;
        setTypingDenied(false);
        beginTyping.mutate(corner);
      } else if (phase !== "fighting" && typingSessionRef.current) {
        typingSessionRef.current = false;
        if (corner) endTyping.mutate(corner);
      }
      return;
    }
    if (!typingSessionRef.current) {
      typingSubmittedRef.current = false;
      return;
    }
    const id = window.setTimeout(() => {
      if (!typingSubmittedRef.current && corner) endTyping.mutate(corner);
      typingSessionRef.current = false;
      typingSubmittedRef.current = false;
    }, 300);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typing, phase, myCornerNow]);

  // 入力中にゲージが尽きたらスローモーションは強制解除（サーバー側も
  // 解除済み）。入力・送信は等速のまま続けられる。
  const myPoolNow = data && (myCornerNow === "blue" || myCornerNow === "red")
    ? data.match[myCornerNow].secondTime : null;
  const slowmoCornerNow = data?.match.slowmo?.corner ?? null;
  useEffect(() => {
    if (typing && phase === "fighting" && myPoolNow !== null && myPoolNow <= 0.01
      && slowmoCornerNow !== myCornerNow) {
      setTypingDenied(true);
    }
  }, [typing, phase, myPoolNow, slowmoCornerNow, myCornerNow]);
  // 攻防が続いてしばらくセリフが無いときも、内蔵AIが一言置く
  useEffect(() => {
    if (phase !== "fighting") return;
    const id = window.setInterval(() => {
      if (Date.now() - lastPartnerLineAtRef.current < 25_000) return;
      startPartnerLine({ trigger: "event", contextText: "攻防が続いている" });
    }, 5000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // 試合後の最後のセリフと感想: 青コーナーのMuse本人のエージェントが間に合えば本物、
  // 間に合わなければ内蔵AIが補う（リザルト表示のみ）。
  const postmatchAgentStatus = data?.settings.partnerAgentStatus;
  const postmatchSettingsOn = data?.settings.partnerAutoJoin ?? false;
  const hasBluePostmatch = (data?.logs ?? []).some(
    (l) => l.kind === "postmatch" && l.corner === "blue",
  );
  const hasImpression = data?.partnerImpression?.matchId === matchId;
  useEffect(() => {
    if (phase !== "finished" || matchId === undefined || matchId < 1) return;
    if (selectedRoomId === null || !postmatchSettingsOn || myCornerNow !== "blue") return;
    if (hasBluePostmatch && hasImpression) return;
    const delayMs = postmatchAgentStatus === "active" || postmatchAgentStatus === "starting"
      ? 12_000
      : 800;
    const id = window.setTimeout(() => {
      void api.generatePartnerPostmatch({ roomId: selectedRoomId, matchId })
        .then((res) => { apply(res.state); })
        .catch(() => { /* 感想待ち表示のまま。試合は終わっている */ });
    }, delayMs);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, matchId, postmatchSettingsOn, postmatchAgentStatus, hasBluePostmatch, hasImpression, myCornerNow]);

  // ログ新着: 相手側の叫び・返しはリング内吹き出し、自分側の解釈は返事ウィンドウへ
  useEffect(() => {
    if (!logs) return;
    const maxId = logs.length > 0 ? logs[logs.length - 1]!.id : 0;
    if (lastLogIdRef.current === null) {
      lastLogIdRef.current = maxId;
      // 開き直した直後でも、直近の本人のセリフが返事ウィンドウに
      // 残っているようにする（届いていたのに見えない状態を作らない）。
      const mySide: Side = myCornerNow === "red" ? "red" : "blue";
      const recent = logs.slice(-12);
      const lastReal = [...recent].reverse()
        .find((l) => (l.kind === "line" || l.kind === "ai_line") && l.corner === mySide);
      if (lastReal && (phase === "fighting" || phase === "corner_time" || phase === "prematch")) {
        realLineAtRef.current[mySide] = Date.now();
        showReply(
          lastReal.speaker, lastReal.text, "real", undefined, 0,
          lastReal.kind === "ai_line" ? "ai" : "real",
        );
      }
      return;
    }
    const fresh = logs.filter((l) => l.id > (lastLogIdRef.current ?? 0));
    lastLogIdRef.current = maxId;
    const foeSide: Side = myCornerNow === "red" ? "blue" : "red";
    // 本物のセリフの到着を先に記録する。同じ便にテンプレートが混ざって
    // いても、本物のセリフが届いているコーナーの自動セリフは出さない。
    const now = Date.now();
    for (const l of fresh) {
      if ((l.kind === "line" || l.kind === "ai_line")
        && (l.corner === "blue" || l.corner === "red")) {
        realLineAtRef.current[l.corner] = now;
      }
    }
    // 攻防の節目では内蔵AIに反応させる（ダウン・必殺・クリーンヒット・
    // ラウンドの区切り・作戦会議入り）。生成は別リクエストで、試合は止まらない。
    if (myCornerNow === "blue"
      && (phase === "fighting" || phase === "corner_time" || phase === "prematch")) {
      const notable = [...fresh].reverse().find((l) =>
        (l.kind === "commentary" || l.kind === "system")
        && /ダウン！|立ち上がった|必殺「|クリーンヒット|ラウンド開始|ラウンド終了|作戦会議だ|ガス欠/.test(l.text));
      if (notable) startPartnerLine({ trigger: "event", contextText: notable.text });
    }
    const quiet = (side: Side) => now - realLineAtRef.current[side] < 20_000;
    const spokenAll = fresh.filter(
      (l) => (l.kind === "order" || l.kind === "interpret" || l.kind === "taunt" || l.kind === "corner" || l.kind === "prematch_reply" || l.kind === "prematch" || l.kind === "line" || l.kind === "ai_line")
        && (l.corner === "blue" || l.corner === "red"),
    );
    // 本物／内蔵AIのセリフは件数制限で落とさない（定型だけ直近分に絞る）
    const isRealLine = (l: LogLine) => l.kind === "line" || l.kind === "ai_line";
    const autoSpoken = spokenAll.filter((l) => !isRealLine(l)).slice(-3);
    const spoken = spokenAll.filter((l) => isRealLine(l) || autoSpoken.includes(l));
    let delay = 0;
    let realDelay = 0;
    for (const l of spoken) {
      const side = l.corner as Side;
      if (l.kind === "line" || l.kind === "ai_line") {
        // 本物／内蔵AIのセリフ: 自分の選手は返事ウィンドウだけに
        // 大きく出し、リング上の吹き出しは出さない。相手選手は従来どおり
        // 吹き出し（長め・金色）。直前に叫んだ指示があればその返事と
        // して読める形にする。試合時計・動き・BGMには触らない。
        const mySide: Side = myCornerNow === "red" ? "red" : "blue";
        if (side !== mySide) showBubble(side, l.speaker, l.text, realDelay, "real");
        if (side === mySide) {
          const shout = lastShoutRef.current;
          const orderText = shout && shout.side === side && now - shout.at < 45_000
            ? shout.text : undefined;
          showReply(
            l.speaker, l.text, "real", orderText, realDelay,
            l.kind === "ai_line" ? "ai" : "real",
          );
          if (realDelay > 0) {
            bubbleTimersRef.current.push(window.setTimeout(() => speak(l.text), realDelay));
          } else {
            speak(l.text);
          }
        }
        realDelay += 2600;
      } else if (l.kind === "taunt" || l.kind === "interpret" || l.kind === "prematch_reply") {
        // テンプレートセリフ: 本物のセリフが届いている間は出さない
        if (quiet(side)) continue;
        if (side === foeSide) {
          showBubble(foeSide, l.speaker, l.text, delay);
          delay += 900;
        } else {
          showReply(l.speaker, l.text);
        }
      } else if (side === foeSide) {
        // 相手セコンドの指示・一言。本物のセリフと同じ便なら選手の声を優先
        if (quiet(side)) continue;
        showBubble(foeSide, l.speaker, l.text, delay);
        delay += 900;
      } else if (l.kind === "corner") {
        showReply(l.speaker, l.text);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logs, matchId, myCornerNow]);

  // フェーズ遷移でゴング（開始・終了1打、試合終了3打）
  useEffect(() => {
    if (!data) return;
    const prev = prevPhaseRef.current;
    const cur = data.match.phase;
    if (prev !== null && prev !== cur) {
      if (cur === "fighting" || cur === "corner_time") playGong(1);
      else if (cur === "finished") playGong(3);
      // 試合の流れが進んだら、設定・ログの寄り道から自動で戻る
      // （作戦会議・対戦・リザルトを逃さない）。
      if (cur === "prematch" || cur === "fighting" || cur === "corner_time" || cur === "finished") {
        setView(null);
      }
      if (cur === "finished" || cur === "lobby") setConfirmLeave(false);
    } else if (cur === "fighting" && prev === "fighting" && data.match.round !== prevRoundRef.current && prevRoundRef.current !== 0) {
      playGong(1);
    }
    prevPhaseRef.current = cur;
    prevRoundRef.current = data.match.round;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.match.phase, data?.match.round]);

  const ev = data?.match.lastEvent ?? null;
  // ダウンカウントはサーバーの downCount（リアル10カウント）が正。
  // 表示側で勝手に数えず、残り時間だけ実時間で外挿する。
  const logCount = logs?.length ?? 0;
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logCount]);
  // 再戦したら挨拶欄は新しい試合の分になる（下書きも持ち越さない）
  useEffect(() => {
    if (matchId === undefined) return;
    if (greetingMatchIdRef.current !== null && greetingMatchIdRef.current !== matchId) {
      greetingRecognitionRef.current?.abort();
      setGreetingDraft("");
      setGreetingError("");
      setGreetingVoiceNote("");
      setGreetingListening(false);
      setGreetingStarting(false);
    }
    greetingMatchIdRef.current = matchId;
  }, [matchId]);
  const ownerChatCount = data?.logs.filter((l) => l.kind === "owner_chat").length ?? 0;
  useEffect(() => {
    const el = greetingListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [ownerChatCount]);

  useEffect(() => () => {
    bubbleTimersRef.current.forEach((t) => window.clearTimeout(t));
    recognitionRef.current?.abort();
    greetingRecognitionRef.current?.abort();
  }, []);

  // --- 部屋一覧（最初の画面） ---
  if (selectedRoomId === null) {
    const rooms = roomsQuery.data?.rooms ?? [];
    const myRecord = roomsQuery.data?.myRecord;
    const myDisplayName = roomsQuery.data?.myDisplayName ?? null;
    const canWrite = roomsQuery.data?.canWrite ?? false;
    const joinable = (r: RoomSummary, side: Side) => {
      const c = r[side];
      const other = r[side === "blue" ? "red" : "blue"];
      if (!canWrite || c.mine) return false;
      if (other.mine && c.mode === "ai_standin") return false;
      if (other.mine && !roomsQuery.data?.isOwner) return false;
      if (r.phase === "prematch" || r.phase === "fighting" || r.phase === "corner_time") return false;
      return c.mode === "empty" || c.mode === "waiting" || c.mode === "ai_standin";
    };
    return (
      <div className="arcade-bg min-h-[100dvh] text-[#fff8ea]">
        <SafeAreaTopScrim backgroundColor="#171008" />
        <main className="mx-auto w-full max-w-[520px] px-[10px] pb-safe pt-2">
          <div className="pb-28">
            <section aria-label="部屋一覧" className="arcade-panel px-3 py-2.5">
              <div className="proto-title">BATTLEMUSE</div>
              <p className="proto-subtitle">声か文字で叫んで、相棒を勝たせよう</p>
              <p className="text-center text-[13px] leading-relaxed text-[#e8d5ae]">
                部屋を作ると青コーナーに入って相手待ち。まず導入画面でセコンド名と合言葉を入れて、相棒のアバターを確認しよう。
              </p>
              <label className="mt-2 block text-xs text-[#cbb28a]">部屋の名前（空欄でもOK）
                <input
                  aria-label="部屋の名前"
                  className="arcade-input mt-1 w-full px-3 py-1.5 text-sm"
                  placeholder="例: 週末の対戦部屋"
                  value={roomNameDraft}
                  {...FIELDS.createRoom.name}
                  onChange={(e) => setRoomNameDraft(e.target.value)}
                />
              </label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!canWrite || createRoom.isPending}
                  onClick={() => createRoom.mutate({ vsAi: false })}
                  className="arcade-btn px-2 py-2 text-[15px] disabled:opacity-40"
                >
                  部屋を作って待つ
                </button>
                <button
                  type="button"
                  disabled={!canWrite || createRoom.isPending}
                  onClick={() => createRoom.mutate({ vsAi: true })}
                  className="arcade-btn-sub px-2 py-2 text-[15px] disabled:opacity-40"
                >
                  AI代役と遊ぶ
                </button>
              </div>
              {!canWrite && roomsQuery.data && (
                <p className="mt-2 text-center text-xs text-[#e8d5ae]">観戦のみの立場。部屋には入って見られるよ</p>
              )}
              <p className="mt-2 text-center text-[11px] leading-relaxed text-[#cbb28a]">
                放置部屋は自動で片付きます（相手待ち7日／試合終了後30日）。両コーナーの持ち主が抜けたらその場で消えます。戦績・登録は残ります。
              </p>
              {notice && (
                <p role="status" className="mt-2 rounded-[10px] bg-[#f5b93f]/15 px-3 py-2 text-center text-sm font-bold text-[#ffd75e]">{notice}</p>
              )}
            </section>

            {roomsQuery.isPending ? (
              <p className="mt-4 text-center text-sm text-[#cbb28a]">部屋を読み込み中…</p>
            ) : roomsQuery.isError ? (
              <div className="mt-4 text-center">
                <p className="text-sm font-bold">部屋一覧を読み込めなかった</p>
                <button type="button" onClick={() => roomsQuery.refetch()} className="arcade-btn-gold mt-2 px-4 py-2 font-black text-[#241a00]">もう一度読み込む</button>
              </div>
            ) : (
              <ul className="mt-2 space-y-2" aria-label="部屋のリスト">
                {rooms.map((r) => (
                  <li key={r.id} className="arcade-panel px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="min-w-0 truncate text-[17px] text-[#ffd75e]">
                        {r.name}
                      </h2>
                      <span className="shrink-0 rounded-full border border-[#6b4a26] bg-[#2b1c0e] px-2 py-0.5 text-[11px] font-bold text-[#e8d5ae]">
                        {PHASE_LABEL[r.phase] ?? r.phase}
                      </span>
                    </div>
                    <p className="mt-1 text-[12px] leading-snug text-[#cbb28a]">
                      作った人: {r.createdByName ?? (r.creatorMine ? "あなた" : "不明")}
                      {r.creatorMine && r.createdByName ? "（あなた）" : ""}
                      {" ・ "}
                      {(() => {
                        const open = (["blue", "red"] as Side[]).filter(
                          (s) => r[s].mode === "empty" || r[s].mode === "waiting",
                        );
                        if (open.length === 2) return "両コーナー空き";
                        if (open.length === 1) return `${open[0] === "blue" ? "青" : "赤"}コーナーが空いている`;
                        if (r.blue.mode === "ai_standin" || r.red.mode === "ai_standin") return "AI代役が相手";
                        return "両コーナー参加中";
                      })()}
                    </p>
                    <div className="mt-1.5 grid grid-cols-2 gap-2 text-[13px]">
                      {(["blue", "red"] as Side[]).map((side) => (
                        <div
                          key={side}
                          className={`rounded-[10px] border-2 border-white/40 px-2 py-1.5 text-white ${side === "blue" ? "bg-[#174a96]/90" : "bg-[#96200f]/90"}`}
                        >
                          <span className="block text-[10px] opacity-85">{side === "blue" ? "青コーナー" : "赤コーナー"}{r[side].mine ? "・あなた" : ""}</span>
                          <span className="block truncate font-black">{cornerDisplayName(r[side])}</span>
                          <span className="block truncate text-[11px] opacity-85">
                            {r[side].mode === "empty" || r[side].mode === "waiting"
                              ? "入って戦える（募集中）"
                              : r[side].mode === "ai_standin"
                                ? "代役セコンド"
                                : `セコンド ${r[side].ownerName}${r[side].registered ? "" : "・登録待ち"}`}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={joinCorner.isPending}
                        onClick={() => {
                          // 仮登録のままの自分のコーナーは、入る操作で
                          // 登録済みの姿を引き継いでから部屋へ入る（救済）
                          const rescueSide = r.blue.mine && !r.blue.registered ? "blue"
                            : r.red.mine && !r.red.registered ? "red" : null;
                          if (rescueSide) joinCorner.mutate({ roomId: r.id, corner: rescueSide });
                          // 自分の部屋へ入るときは導入画面で確認してから
                          // ロビーへ（観戦では出さない）
                          else enterRoom(r.id, undefined,
                            (r.blue.mine || r.red.mine) && r.phase === "lobby");
                        }}
                        className="arcade-btn flex-1 px-2 py-2 text-[14px] disabled:opacity-40"
                      >
                        {r.blue.mine || r.red.mine
                          ? (r.blue.mine && !r.blue.registered) || (r.red.mine && !r.red.registered)
                            ? "入って登録を引き継ぐ"
                            : "入る"
                          : "観戦する"}
                      </button>
                      {(["blue", "red"] as Side[]).map((side) => joinable(r, side) ? (
                        <button
                          key={side}
                          type="button"
                          disabled={joinCorner.isPending}
                          onClick={() => joinCorner.mutate({ roomId: r.id, corner: side })}
                          className="arcade-btn-sub flex-1 px-2 py-2 text-[14px] disabled:opacity-40"
                        >
                          {side === "blue" ? "青コーナーに入る" : "赤コーナーに入る"}
                        </button>
                      ) : null)}
                      {r.canManage && (
                        deleteConfirmId === r.id ? (
                          <>
                            <button
                              type="button"
                              disabled={deleteRoom.isPending}
                              onClick={() => deleteRoom.mutate(r.id)}
                              className="arcade-btn px-3 py-2 text-[14px] disabled:opacity-40"
                            >
                              本当に削除
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteConfirmId(null)}
                              className="arcade-btn-sub px-3 py-2 text-[14px]"
                            >
                              やめる
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmId(r.id)}
                            className="arcade-btn-sub px-3 py-2 text-[14px]"
                            aria-label={`${r.name}を削除`}
                          >
                            削除
                          </button>
                        )
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {!roomsQuery.isPending && !roomsQuery.isError && rooms.length === 0 && (
              <p className="arcade-panel mt-2 px-3 py-3 text-center text-sm text-[#e8d5ae]">
                今ある部屋はないよ。部屋を作って相手を待とう。
              </p>
            )}
            {myRecord && (canWrite || myRecord.hasRecord || myRecord.museName) && (
              <section aria-label={myRecord.museName ? `${myRecord.museName}の戦績` : "あなたの戦績"} className="arcade-panel mt-3 px-3 py-2.5">
                {canWrite && (
                  <DisplayNameEditor key={myDisplayName ?? ""} initial={myDisplayName} />
                )}
                <h2 className="mt-3 text-center text-[17px] text-[#ffd75e]">
                  {myRecord.museName ? `${myRecord.museName}の戦績` : "あなたの戦績"}
                </h2>
                {myRecord.hasRecord ? (
                  <p className="mt-1 text-center text-[15px] font-black text-[#fff8ea]">
                    {myRecord.wins}勝{myRecord.losses}敗
                    {myRecord.draws > 0 ? `${myRecord.draws}分` : ""}
                    ・KO{myRecord.kos}
                  </p>
                ) : (
                  <>
                    <p className="mt-1 text-center text-[15px] font-black text-[#fff8ea]">
                      まだ試合記録なし
                    </p>
                    <p className="mt-1 text-center text-[12px] leading-relaxed text-[#cbb28a]">
                      部屋を作って試合すると、ここにあなたの戦績が残るよ。
                    </p>
                  </>
                )}
                {myRecord.latestImpression && (
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[#e8d5ae]">
                    <span className="text-[#ffd75e]">最新の感想: </span>
                    {myRecord.latestImpression}
                  </p>
                )}
                {myRecord.history.length > 0 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-center text-[13px] font-bold text-[#ffd75e]">
                      戦いの記録（{myRecord.history.length}件）
                    </summary>
                    <ul className="mt-2 space-y-2">
                      {myRecord.history.map((h) => (
                        <li key={h.id} className="rounded-[10px] border border-[#6b4a26] bg-[#2b1c0e] px-2.5 py-2 text-[13px]">
                          <span className="font-black">{h.blueMuse} vs {h.redMuse}</span>
                          <span className="ml-2 font-bold text-[#ffd75e]">{h.winnerName} {h.result}勝ち</span>
                          <span className="mt-0.5 block text-xs text-[#cbb28a]">{h.decisive} ・ 「{h.quote}」</span>
                          {h.impression && myRecord.museName && (
                            <span className="mt-1 block leading-relaxed text-[#e8d5ae]">
                              {myRecord.museName}の感想: {h.impression}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>
            )}
            <div className="crowdnote">
              <JollyFigure label="観客のJolly" />
              <span>観客はみんなJolly。声援ももふもふ。</span>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (!data && state.isPending) {
    return <div className="arcade-bg flex min-h-[100dvh] items-center justify-center text-[var(--dim)]">リングを準備中…</div>;
  }
  if (!data) {
    return (
      <div className="arcade-bg flex min-h-[100dvh] flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="font-bold">試合データを読み込めなかった</p>
        <button type="button" onClick={() => state.refetch()} className="arcade-btn-gold px-4 py-2 font-black text-[#241a00]">もう一度読み込む</button>
      </div>
    );
  }

  const { corners, match, history, standins } = data;
  const myCorner: Side | null = match.myCorner === "blue" || match.myCorner === "red" ? match.myCorner : null;
  const foeCorner: Side = myCorner === "red" ? "blue" : "red";
  const isOwner = match.isOwner;
  const myCorners = match.myCorners.filter((c): c is Side => c === "blue" || c === "red");
  const isHostBlueRoom = data.room.hostBlue; // 青コーナーがホスト持ち主側のMuseの部屋
  const live = match.phase === "fighting" || match.phase === "corner_time";
  const prematch = match.phase === "prematch";
  const cornerTime = match.phase === "corner_time";
  const nowMs = Math.max(nowTick, Date.now());
  const downCount = match.downCount;
  const downSide: Side | null = downCount?.side === "blue" || downCount?.side === "red"
    ? downCount.side : null;
  const anchor = anchorRef.current;
  const anchorFresh = anchor !== null && anchor.matchId === match.matchId;
  const elapsedSinceAnchor = anchorFresh ? nowMs - anchor.at : 0;
  // スローモーションはサーバー状態が正。音声は聞き取り開始、文字は
  // 入力フォーカスの楽観表示、自由文は応答までの楽観表示を重ねる
  // （ゲージ空なら緩まない）。
  const myPool = match[myCorner ?? "blue"].secondTime;
  const serverSlowmo = match.slowmo !== null
    && elapsedSinceAnchor < (match.slowmo?.remainingMs ?? 0) + 400;
  const typingSlowmo = typing && match.phase === "fighting" && myPool > 0 && !typingDenied;
  const slowmo = live && !match.paused && !downCount && (serverSlowmo
    || (listening && myPool > 0 && !voiceSlowmoDenied)
    || typingSlowmo
    || nowMs < optimisticSlowmoUntil);
  const slowmoByMe = slowmo && (match.slowmo?.corner === myCorner
    || listening || typingSlowmo || nowMs < optimisticSlowmoUntil);
  const clockRateNow = match.paused || downCount ? 0
    : slowmo ? match.speed * SLOWMO_RATE
    : anchorFresh ? anchor.clockRate : match.clockRate;
  const phaseRemainingMs = match.phaseEndsInMs === null
    ? null
    : Math.max(0, (anchorFresh && anchor.phaseEndsInMs !== null
      ? anchor.phaseEndsInMs - elapsedSinceAnchor * (match.paused ? 0 : anchor.clockRate)
      : match.phaseEndsInMs));
  const timerSec = phaseRemainingMs === null
    ? (live ? (cornerTime ? 30 : 60) : null)
    : Math.max(0, Math.ceil(phaseRemainingMs / 1000));
  const timerDanger = match.phase === "fighting" && timerSec !== null && timerSec <= 10 && !match.paused;
  // リング表示用のフェーズ: 残り時間が尽きたらサーバー応答を待たずに
  // 次の場面へ進める。遅延でコーナーに立ったまま固まる／ラウンドが
  // 終わったのに殴り続ける見た目を防ぐ（判定そのものはサーバーが正）。
  const arenaPhase = live && !match.paused && !downCount && phaseRemainingMs !== null && phaseRemainingMs <= 0
    ? match.phase === "corner_time"
      ? "fighting"
      : match.round >= match.totalRounds ? "finished" : "corner_time"
    : match.phase;

  // セコンドタイム資源（0..100、開始70）: スローモーション中は実時間
  // 8/秒消費、常時回復+1.6/試合内秒。表示はアンカーから外挿する。
  const gameElapsedSec = (elapsedSinceAnchor * clockRateNow) / 1000;
  const secondTimeValue = clampSecondTime(
    myPool
    + (live && !match.paused && !downCount ? SECOND_TIME_REGEN_PER_GAME_SEC * gameElapsedSec : 0)
    - (slowmoByMe ? SECOND_TIME_DRAIN_PER_REAL_SEC * (elapsedSinceAnchor / 1000) : 0),
  );
  const canShout = match.phase === "fighting" && myCorner !== null && !order.isPending;
  // 合言葉バフの状態（次の一撃1.35倍・再発動まで試合内時間20秒）
  const buffStatusText = (side: Side): string => {
    const f = match[side];
    if (f.buff) return "次の一撃1.35倍！";
    const leftMs = Math.max(0, f.buffCooldownLeftMs - gameElapsedSec * 1000);
    return leftMs > 0 ? `あと${Math.ceil(leftMs / 1000)}秒` : "準備OK";
  };
  const downRemainingMs = downCount === null
    ? null
    : Math.max(0, (anchorFresh && anchor.downSide === downCount.side && anchor.downRemainingMs !== null
      ? anchor.downRemainingMs - elapsedSinceAnchor
      : downCount.remainingMs));
  const downCountValue = downRemainingMs === null
    ? null
    : Math.max(1, Math.min(10, 11 - Math.ceil(downRemainingMs / 1000)));
  const downResultActive = downResult !== null && nowMs < downResult.until && !downCount;
  const myFighterDown = downSide !== null && downSide === myCorner;
  const supportLeft = downCount
    ? Math.max(0, downCount.maxShouts - downCount.shoutCount) : 0;
  const supportCapped = downCount !== null
    && (supportLeft <= 0 || downCount.supportMental >= downCount.supportCap);
  const busy = order.isPending || advice.isPending || start.isPending || skipPrematch.isPending || startGong.isPending;
  const canAct = myCorner !== null && (cornerTime || prematch ? !busy : canShout);
  const mySubmitted = myCorner === "blue" ? match.pending.blueSubmitted : myCorner === "red" ? match.pending.redSubmitted : false;
  const foeSubmitted = myCorner === "blue" ? match.pending.redSubmitted : match.pending.blueSubmitted;
  const telop = [...data.logs].reverse().find((l) => l.kind === "commentary" || l.kind === "system" || l.kind === "result");
  // 直近イベントのパンチ・被弾ポーズ表示時間（スローモーション中は長め）
  // ポーズは目で追える時間出す（次の攻防イベントで上書きされる）
  const poseActive = ev !== null && nowMs - eventAtRef.current < (slowmo ? 1250 : 900);

  const isDown = (side: Side): boolean => {
    if (downSide === side) return true;
    if (downResultActive && downResult.side === side && downResult.ko) return true;
    return match.phase === "finished" && match.winner !== side && match.winner !== "draw"
      && (match.finishReason === "KO" || match.finishReason === "両者KO");
  };
  // 攻防判定と連動するポーズ: ボディ攻撃→ボディ、アッパー（通常攻撃・カウンター）→アッパー、
  // ジャブ/ストレート→パンチ、ガード成功・守り戦術→ガード、被弾→被弾、ダウン→ダウン。
  const poseFor = (side: Side): ArenaPose => {
    if (match.phase === "finished" && match.winner === side) return "victory";
    if (isDown(side)) return "down";
    if (ev && poseActive && match.phase !== "lobby") {
      const taken = side === "blue" ? ev.redDamage : ev.blueDamage;
      const punch = side === "blue" ? ev.bluePunch : ev.redPunch;
      const blocked = side === "blue" ? ev.blueBlocked : ev.redBlocked;
      // 同時交換でも自分の技を見せる（被弾絵でボディ/アッパーを潰さない）
      if (punch === "body") return "body";
      if (punch === "upper" || punch === "counter" || punch === "special") return "upper";
      if (blocked) return "guard";
      if (punch) return "punch";
      if (taken > 0) return "hit";
    }
    const tactic = match[side].tactic;
    if (match.phase === "fighting" && (tactic === "guard" || tactic === "counter")) return "guard";
    return "idle";
  };

  // 指示は声か文字の自由文。文字は打っている間だけ音声と同じ
  // スローモーション＋メーター消費がかかり、送信で解除される。
  // 定型文ボタンはない。必殺ボタンだけ例外で残す。
  // セコンドタイムは資源プール型: 叫んでも全消費せず、喋った／
  // 打った長さだけ減る。
  const shout = (text: string, voice = false, typed = false) => {
    if (!myCorner) return;
    ensureAudio();
    // 自分の叫びもリング上の吹き出しには出さない。返事ウィンドウの
    // 「届いた」表示に叫んだ文がそのまま出る。
    // 叫んだ瞬間に返事ウィンドウで「届いた」反応（頷き）を出す。
    // 本人が参加中で自動返事が止まっていても、声が届いたことが
    // その場で分かる。本物のセリフが来たら返事として置き換わる。
    const react = () => {
      lastShoutRef.current = { side: myCorner, text, at: Date.now() };
      showAck(corners[myCorner].museName, text);
    };
    if (cornerTime || prematch) {
      react();
      advice.mutate({ corner: myCorner, text });
      return;
    }
    if (!canShout) return;
    react();
    if (typed) {
      // 打っている間に消費済み。送信で解除（楽観表示も消す）
      setOptimisticSlowmoUntil(0);
    } else if (!voice && myPool > 0 && !downCount) {
      triggerOptimisticSlowmo(text);
    }
    order.mutate({ corner: myCorner, text, voice, typed });
  };
  // --- 音声入力 ---
  // マイクを押した瞬間ではなく、認識が実際に始まった時点で
  // スローモーション開始＋セコンドタイム消費開始。
  const submitVoiceText = (raw: string) => {
    if (!myCorner) return;
    const text = raw.trim();
    if (!text) {
      if (myCorner && !cornerTime && !prematch) endVoice.mutate(myCorner);
      setMicError("声が聞こえなかった。もう一度叫んで");
      return;
    }
    setNotice("");
    shout(text, true);
  };
  const startListening = () => {
    if (!myCorner || listening || micStarting) return;
    if (!canAct) {
      setNotice("今は声を出せる場面じゃないよ");
      return;
    }
    // 文字入力中なら先に離れて入力セッションを解除する
    if (typing) orderInputRef.current?.blur();
    const Ctor = speechRecognitionCtor();
    if (!Ctor) {
      setMicError("この環境ではマイクが使えないよ");
      return;
    }
    ensureAudio();
    setMicError("");
    setNotice("");
    setInterim("");
    voiceFinalRef.current = "";
    voiceInterimRef.current = "";
    voiceSubmittedRef.current = false;
    voiceErrorRef.current = false;
    voiceCancelRef.current = false;
    const rec = new Ctor();
    rec.lang = "ja-JP";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onstart = () => {
      if (voiceCancelRef.current) {
        // 起動待ちの間に文字入力へ切り替えたら聞き取りを始めない
        rec.stop();
        return;
      }
      setMicStarting(false);
      setListening(true);
      setVoiceSlowmoDenied(false);
      // 聞き始めたこの時点でサーバーの時計が緩み、ゲージ消費が始まる
      if (!cornerTime && !prematch && myCorner) beginVoice.mutate(myCorner);
    };
    rec.onresult = (e) => {
      let interimText = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (!r) continue;
        if (r.isFinal) voiceFinalRef.current += r[0].transcript;
        else interimText += r[0].transcript;
      }
      voiceInterimRef.current = interimText;
      setInterim(voiceFinalRef.current + interimText);
      if (voiceFinalRef.current && !voiceSubmittedRef.current && !voiceCancelRef.current) {
        voiceSubmittedRef.current = true;
        submitVoiceText(voiceFinalRef.current);
        rec.stop();
      }
    };
    rec.onerror = (e) => {
      voiceErrorRef.current = true;
      setMicStarting(false);
      setListening(false);
      if (voiceCancelRef.current) return;
      if (!voiceSubmittedRef.current && myCorner && !cornerTime && !prematch) endVoice.mutate(myCorner);
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        setMicError("マイク許可なし。ブラウザの設定を確認して");
      } else if (e.error === "no-speech") {
        setMicError("声が聞こえなかった。もう一度叫んで");
      } else if (e.error !== "aborted") {
        setMicError("音声認識エラー。もう一度試して");
      }
    };
    rec.onend = () => {
      setMicStarting(false);
      setListening(false);
      setInterim("");
      if (voiceCancelRef.current) {
        // 文字入力へ切り替えたので認識結果は送らず、音声セッション
        // だけ解除する
        voiceCancelRef.current = false;
        if (!voiceSubmittedRef.current && myCorner && !cornerTime && !prematch) {
          endVoice.mutate(myCorner);
        }
      } else if (!voiceSubmittedRef.current && !voiceErrorRef.current) {
        voiceSubmittedRef.current = true;
        submitVoiceText(voiceFinalRef.current || voiceInterimRef.current);
      }
      recognitionRef.current = null;
    };
    recognitionRef.current = rec;
    setMicStarting(true);
    try {
      rec.start();
    } catch {
      setMicStarting(false);
      setMicError("マイク起動失敗。もう一度試して");
      recognitionRef.current = null;
    }
  };
  const stopListening = () => { recognitionRef.current?.stop(); };
  const toggleMic = () => {
    if (listening || micStarting) stopListening();
    else startListening();
  };

  // --- リザルト挨拶の音声入力 ---
  // 試合中の指示と違い、認識結果はそのまま送らず入力欄に入れる。
  // 確認・編集してから「送る」を押すまで送信されない（誤認識防止）。
  const startGreetingListening = () => {
    if (!myCorner || greetingListening || greetingStarting) return;
    const Ctor = speechRecognitionCtor();
    if (!Ctor) {
      setGreetingError("この環境ではマイクが使えないよ。手入力で送ってね");
      return;
    }
    ensureAudio();
    setGreetingError("");
    setGreetingVoiceNote("");
    greetingBaseRef.current = greetingDraft;
    greetingFinalRef.current = "";
    greetingInterimRef.current = "";
    greetingErrorRef.current = false;
    const compose = () => {
      const spoken = greetingFinalRef.current + greetingInterimRef.current;
      const base = greetingBaseRef.current;
      return base && spoken ? `${base}${spoken}` : base || spoken;
    };
    const rec = new Ctor();
    rec.lang = "ja-JP";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onstart = () => {
      setGreetingStarting(false);
      setGreetingListening(true);
    };
    rec.onresult = (e) => {
      let interimText = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (!r) continue;
        if (r.isFinal) greetingFinalRef.current += r[0].transcript;
        else interimText += r[0].transcript;
      }
      greetingInterimRef.current = interimText;
      setGreetingDraft(compose());
    };
    rec.onerror = (e) => {
      greetingErrorRef.current = true;
      setGreetingStarting(false);
      setGreetingListening(false);
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        setGreetingError("マイク許可なし。ブラウザの設定を確認して。手入力でも送れるよ");
      } else if (e.error === "no-speech") {
        setGreetingError("声が聞こえなかった。もう一度話すか、手入力で送ってね");
      } else if (e.error !== "aborted") {
        setGreetingError("音声認識エラー。もう一度試すか、手入力で送ってね");
      }
    };
    rec.onend = () => {
      setGreetingStarting(false);
      setGreetingListening(false);
      setGreetingDraft(compose());
      if (!greetingErrorRef.current
        && (greetingFinalRef.current || greetingInterimRef.current)) {
        setGreetingVoiceNote("認識結果を確認・編集してから「送る」を押してね");
      }
      greetingRecognitionRef.current = null;
    };
    greetingRecognitionRef.current = rec;
    setGreetingStarting(true);
    try {
      rec.start();
    } catch {
      setGreetingStarting(false);
      setGreetingError("マイク起動失敗。もう一度試すか、手入力で送ってね");
      greetingRecognitionRef.current = null;
    }
  };
  const toggleGreetingMic = () => {
    if (greetingListening || greetingStarting) greetingRecognitionRef.current?.stop();
    else startGreetingListening();
  };
  const submitGreeting = (e: FormEvent) => {
    e.preventDefault();
    if (greetingListening || greetingStarting) {
      setGreetingError("聞き取りを止めて、認識結果を確認してから送ってね");
      return;
    }
    const text = greetingDraft.trim();
    if (!text) {
      setGreetingError("メッセージを入れてね");
      return;
    }
    if (!myCorner) {
      setGreetingError("観戦中は送れないよ");
      return;
    }
    setGreetingError("");
    ownerMessage.mutate({ text, corner: myCorner });
  };

  const foeBubble = bubbles[foeCorner];
  const replySpeaker = reply?.speaker ?? corners[myCorner ?? "blue"].museName;
  const replyText = reply?.text
    ?? (prematch && match.prematch.myReply
      ? match.prematch.myReply
      : prematch
        ? "相棒、入り方どうする？最初の9秒の作戦をくれ。"
        : cornerTime
          ? "一言くれ。次で取り返す。"
          : match.phase === "lobby"
            ? "いくよ。声か文字、届けて"
            : "いくよ。声か文字、届けて");

  const statusText = micError
    ? micError
    : micStarting
      ? "マイク準備中…"
      : listening
        ? interim ? `「${interim}」` : "聞いてる…"
        : notice
          ? notice
          : !micSupported
            ? "マイクが使えない環境。文字で指示してね"
            : prematch
              ? match.prematch.mySubmitted
                ? match.prematch.canGong
                  ? "作戦OK。ゴング開始へ"
                  : `相手の作戦待ち…あと${Math.ceil(match.prematch.gongWaitRemainingMs / 1000)}秒でゴング可`
                : match.prematch.foeSubmitted
                  ? "相手は作戦OK。こっちの入り方を"
                  : "作戦会議中。入り方を伝えて"
              : cornerTime
              ? mySubmitted
                ? `伝えた: ${match.pending.myText}（出し直し可）`
                : foeSubmitted ? "相手は一言OK。こっちも一言を" : "30秒で次の方針を伝えろ"
              : downCount && myFighterDown
                ? downCount.decided
                  ? "まだ立てない…！カウントは進む！"
                  : supportCapped
                    ? "声は届いた！あとは立つだけ！"
                    : `立て！声か文字で励ませ！メンタル+（あと${supportLeft}回・消費なし）`
                : downCount
                  ? `${corners[downSide ?? foeCorner].museName}ダウン！10カウント…`
                  : secondTimeValue >= SECOND_TIME_MAX
                ? "メーター満タン！「必殺」だ！"
                : secondTimeValue <= 0
                ? "ゲージ空。指示できるが時間は緩まない"
                : foeSubmitted
                  ? "相手セコンドが指示を構えている"
                  : "声か文字が武器だ。短い指示なら何度でも";

  // リング: 斜め上視点ドット絵アリーナ（観客・ちび選手）。
  // 試合中は両選手ともドットの小さいミニキャラで戦う。登録ちび全身
  // イラストはロビーVS専用で、リングには出さない。
  const variantFor = (side: Side): ChibiVariant => {
    const key = corners[side].personalityKey;
    return key === "partner" || key === "berserker" || key === "calculator"
      || key === "trickster" || key === "craftsman"
      ? key
      : "balanced";
  };

  const arenaFighter = (side: Side): ArenaFighter => {
    const corner = corners[side];
    const fighter = match[side];
    const pose = poseFor(side);
    const variant = variantFor(side);
    // リング内は全員ドットミニキャラ（青／赤はトランクス・グローブの
    // コーナー色と名前表示で見分ける）。空き・相手待ちは半透明。
    const vacant = corner.mode === "empty" || corner.mode === "waiting";
    return {
      name: corner.museName,
      tactic: fighter.tactic,
      pose,
      hp: fighter.hp,
      stamina: fighter.stamina,
      buff: fighter.buff,
      ghost: vacant,
      variant,
    };
  };

  const statPanel = (side: Side) => {
    const fighter = match[side];
    return (
      <div
        aria-label={`${corners[side].museName}のステータス`}
        className={`pointer-events-none absolute bottom-1.5 z-30 flex w-[146px] flex-col gap-[5px] rounded-[9px] border-2 border-white/60 px-2 py-1.5 text-white ${
          side === "blue" ? "left-1.5 bg-[#174a96]/90" : "right-1.5 bg-[#96200f]/90"
        }`}
        style={{ textShadow: "1px 1px 0 rgba(0,0,0,0.5)" }}
      >
        <StatMeter label="❤ HP" value={fighter.hp} side={side} kind="hp" />
        <StatMeter label={fighter.stamina <= 5 ? "💨 ガス欠！" : "💪 スタミナ"} value={fighter.stamina} side={side} kind="stamina" />
        <StatMeter label="🔥 メンタル" value={fighter.mental} side={side} kind="mental" />
      </div>
    );
  };

  // リング内吹き出し。本人のセリフだけ金色・大きめ・「本人の声」札付きで
  // 自動セリフ／セコンドの叫びと見分けがつくようにする。
  const bubbleEl = (bubble: Bubble, side: Side) => (
    <div
      key={bubble.id}
      className={`shout-pop absolute top-2 z-40 min-w-0 rounded-[10px] px-3 py-2 font-black leading-snug text-[#241a00] [overflow-wrap:anywhere] ${
        side === "red" ? "right-2" : "left-2"
      } ${bubble.kind === "real"
        ? "real-bubble max-w-[80%] border-[3px] border-white bg-[#ffd75e] text-[16px]"
        : bubble.kind === "own"
          ? "max-w-[72%] bg-white text-[13px]"
          : "max-w-[72%] bg-[#ffb020] text-[13px]"}`}
      role="status"
      data-bubble-side={side}
      data-bubble-kind={bubble.kind}
    >
      {bubble.kind === "real" && (
        <span className="mr-1.5 inline-block rounded bg-[#3a2405] px-1.5 py-px align-middle text-[10px] tracking-wider text-[#ffd75e]">
          本人の声
        </span>
      )}
      {bubble.speaker}「{bubble.text}」
    </div>
  );

  const ring = (
    <div
      className={`arcade-ring relative mx-auto w-full overflow-hidden bg-[#241407] ${slowmo && live ? "slowmo-glow" : ""}`}
      data-slowmo-glow={slowmo && live ? "on" : "off"}
      aria-label="リング"
    >
      <IsoArena
        blue={arenaFighter("blue")}
        red={arenaFighter("red")}
        ev={match.phase !== "lobby" ? arenaEv : null}
        crowd={match.crowd}
        slowmo={slowmo && live}
        phase={arenaPhase}
        paused={match.paused}
      />
      {match.phase === "fighting" && statPanel("blue")}
      {match.phase === "fighting" && statPanel("red")}
      {downCount && downSide && downCountValue !== null && (
        <div
          className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center bg-black/25"
          role="status"
          aria-label={`ダウンカウント ${downCountValue}`}
          data-down-count={downCountValue}
          data-down-side={downSide}
        >
          <div className="font-display text-2xl tracking-widest text-[#ff2015]" style={{ textShadow: "2px 2px 0 #000000" }}>DOWN!</div>
          <div key={downCountValue} className="count-pop font-display text-7xl leading-none text-white drop-shadow-[0_5px_0_rgba(0,0,0,0.8)]">{downCountValue}</div>
          <div className="mt-1 rounded-md bg-black/55 px-2 py-0.5 text-center text-xs font-black tracking-widest text-[var(--amber)]">
            {corners[downSide].museName} {downCount.cause === "stamina" ? "ガス欠ダウン！" : "ダウン！"}
            {downCount.supportMental > 0 && ` 声援メンタル+${downCount.supportMental.toFixed(1)}`}
          </div>
          {myFighterDown && (
            <div className="mt-1 rounded-md bg-[#f5b93f] px-2 py-0.5 text-center text-xs font-black text-[#3a2405]">
              {downCount.decided ? "まだ立てない…！" : supportCapped ? "声は届いた！あとは立つだけ！" : "声か文字で励ませ！メンタル+"}
            </div>
          )}
        </div>
      )}
      {downResultActive && (
        <div className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center" role="status">
          <div className="font-display text-4xl text-white drop-shadow-[0_4px_0_rgba(0,0,0,0.8)]">
            {downResult.ko ? "立てない！" : "立ち上がった！"}
          </div>
          <div className="mt-1 text-xs font-black tracking-widest text-[var(--amber)]">
            {corners[downResult.side].museName}
          </div>
        </div>
      )}
      {match.phase === "finished" && (match.finishReason === "KO" || match.finishReason === "TKO" || match.finishReason === "両者KO") && !downCount && !downResultActive && (
        <div key={`ko-${match.matchId}`} className="ko-stamp font-display pointer-events-none absolute inset-0 z-40 flex items-center justify-center text-6xl text-[var(--amber)] drop-shadow-[0_5px_0_rgba(0,0,0,0.8)]" aria-hidden="true">
          {match.finishReason === "両者KO" ? "DOUBLE KO" : match.finishReason}
        </div>
      )}
      {foeBubble && (live || prematch) && bubbleEl(foeBubble, foeCorner)}
      {slowmo && live && (
        <div className="pointer-events-none absolute inset-0 z-40 shadow-[inset_0_0_50px_rgba(255,176,32,0.35)]" aria-hidden="true" />
      )}
      {match.paused && live && (
        <div className="absolute bottom-2 left-1/2 z-40 -translate-x-1/2 bg-[var(--amber)] px-2 py-0.5 text-[11px] font-black text-[#241a00]">一時停止中</div>
      )}
      {cutin && (
        <SpecialCutIn
          key={cutin.seq}
          side={cutin.side}
          corner={corners[cutin.side]}
          variant={variantFor(cutin.side)}
        />
      )}
    </div>
  );

  const toggles = (
    <div className="flex flex-wrap gap-1.5">
      <button
        type="button"
        aria-pressed={bgmOn}
        onClick={() => { const v = !bgmOn; setBgmOn(v); saveToggle("battlemuse-bgm", v); if (v) ensureAudio(); }}
        className={`arcade-toggle px-2.5 py-1 text-[11px] font-black ${bgmOn ? "arcade-toggle-on" : "text-[var(--dim)]"}`}
      >
        BGM {bgmOn ? "ON" : "OFF"}
      </button>
      <button
        type="button"
        aria-pressed={ttsOn}
        onClick={() => { const v = !ttsOn; setTtsOn(v); saveToggle("battlemuse-tts", v); if (!v) { try { window.speechSynthesis.cancel(); } catch { /* noop */ } } }}
        className={`arcade-toggle px-2.5 py-1 text-[11px] font-black ${ttsOn ? "arcade-toggle-on" : "text-[var(--dim)]"}`}
      >
        相棒の声 {ttsOn ? "ON" : "OFF"}
      </button>
      <button
        type="button"
        aria-pressed={gongOn}
        onClick={() => { const v = !gongOn; setGongOn(v); saveToggle("battlemuse-gong", v); if (v) ensureAudio(); }}
        className={`arcade-toggle px-2.5 py-1 text-[11px] font-black ${gongOn ? "arcade-toggle-on" : "text-[var(--dim)]"}`}
      >
        ゴング {gongOn ? "ON" : "OFF"}
      </button>
    </div>
  );

  const hud = (
    <div className="flex items-stretch gap-1.5" aria-label="体力">
      <div className="min-w-0 flex-1 rounded-[10px] border-2 border-white/55 bg-gradient-to-b from-[#2b6fd4] to-[#174a96] px-2 pb-1.5 pt-[5px]">
        <HpBar side="blue" corner={corners.blue} fighter={match.blue} />
      </div>
      <div className="arcade-timer flex w-[104px] shrink-0 flex-col items-center justify-center px-0.5 py-1">
        <span className="whitespace-nowrap text-[13px] leading-[1.15] text-[#ffd75e]">
          {prematch ? "作戦会議" : cornerTime ? "コーナー" : `ラウンド ${match.round}`}
        </span>
        <span
          className={`arcade-num text-2xl leading-[1.05] ${timerDanger ? "timer-danger text-[#ff6b5e]" : "text-[#b6ff9e]"}`}
          style={{ textShadow: "0 0 6px rgba(120,255,120,0.55)" }}
          aria-label={timerSec === null ? "残り時間なし" : `残り ${timerSec} 秒`}
        >
          {timerSec === null ? "--" : `${Math.floor(timerSec / 60)}:${String(timerSec % 60).padStart(2, "0")}`}
        </span>
      </div>
      <div className="min-w-0 flex-1 rounded-[10px] border-2 border-white/55 bg-gradient-to-b from-[#d43a2b] to-[#96200f] px-2 pb-1.5 pt-[5px]">
        <HpBar side="red" corner={corners.red} fighter={match.red} />
      </div>
    </div>
  );

  // 相棒の返事ウィンドウ（顔＋名前「返事」）
  const mySide: Side = myCorner ?? "blue";
  const replyFace = !corners[mySide].avatarUrl
    ? <ChibiFace variant={variantFor(mySide)} side={mySide} label={`${corners[mySide].museName}の顔`} />
    : <AvatarThumb side={mySide} corner={corners[mySide]} className="h-[30px] w-[30px] text-xs" />;
  // 内蔵AIセリフが有効か（返事ウィンドウの札で常に見せる）
  const partnerAgentIn = isHostBlueRoom && mySide === "blue"
    && data.settings.partnerAutoJoin
    && match.phase !== "lobby" && match.phase !== "finished";
  const replyWindow = (
    <div
      className={`arcade-window mt-2 flex min-h-[54px] min-w-0 items-center gap-2 px-2.5 py-1.5 ${
        reply?.kind === "real" ? "reply-real" : reply?.kind === "ack" ? "reply-ack" : ""
      }`}
      data-reply-kind={reply?.kind ?? "default"}
    >
      <div className={`shrink-0 ${reply?.kind === "ack" ? "face-nod" : reply?.kind === "real" ? "face-pop" : ""}`}>
        {replyFace}
      </div>
      <div key={reply?.id ?? replyText} className="min-w-0 flex-1" aria-live="polite">
        {(reply?.kind === "real" || partnerAgentIn) && (
          <p className="mb-0.5 flex flex-wrap gap-1">
            {reply?.kind === "real" && (
              <span className="rounded bg-[#3a2405] px-1.5 py-px text-[10px] font-black tracking-wider text-[#ffd75e]">
                {reply.source === "ai" ? "内蔵AI" : "本人の声"}
              </span>
            )}
            {partnerAgentIn && reply?.source !== "ai" && (
              <span className="rounded bg-[#174a96] px-1.5 py-px text-[10px] font-black tracking-wider text-white">
                ● 内蔵AIセリフON
              </span>
            )}
          </p>
        )}
        {reply?.kind === "ack" ? (
          <>
            <p className="text-base font-black leading-[1.3] [overflow-wrap:anywhere]">
              ✓ 指示「{reply.orderText}」届いた！{replySpeaker}が頷いてる
              <span className="ack-dots" aria-hidden="true">…</span>
            </p>
            <p className="text-[11px] leading-tight opacity-75">
              {partnerAgentIn ? "内蔵AIの返事待ち…" : "返事待ち…"}
            </p>
          </>
        ) : reply?.kind === "real" ? (
          <>
            {reply.orderText && (
              <p className="truncate text-[11px] leading-tight opacity-75">
                セコンド「{reply.orderText}」への返事
              </p>
            )}
            <p className="text-[18px] font-black leading-[1.3] [overflow-wrap:anywhere]">
              {replySpeaker}「{replyText}」
            </p>
          </>
        ) : (
          <p className="text-base leading-[1.35] [overflow-wrap:anywhere]">
            {replySpeaker}「{replyText}」
          </p>
        )}
      </div>
    </div>
  );

  // 操作部: マイクとテキスト入力を並置。文字は打つ間だけ消費する。
  const micButton = myCorner ? (
    <button
      type="button"
      data-mic-state={listening ? "active" : micStarting ? "starting" : "idle"}
      aria-label={listening ? "音声入力を終了する" : micStarting ? "マイクの起動をキャンセルする" : "マイクで話す"}
      aria-pressed={listening || micStarting}
      disabled={!canAct && !listening && !micStarting}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        micPressSuppressRef.current = true;
        toggleMic();
      }}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if (micPressSuppressRef.current && e.detail > 0) {
          micPressSuppressRef.current = false;
          return;
        }
        toggleMic();
      }}
      className={`arcade-mic flex h-[68px] w-[68px] shrink-0 touch-manipulation select-none items-center justify-center text-white [-webkit-touch-callout:none] disabled:opacity-40 ${
        listening ? "mic-live" : micStarting ? "mic-preparing" : ""
      }`}
    >
      {/* ドット絵風マイク（16x16グリッドの矩形だけで描く）。文字ラベルは付けない */}
      <svg viewBox="0 0 16 16" className="h-[32px] w-[32px]" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
        <rect x="6" y="1" width="4" height="7" />
        <rect x="5" y="2" width="1" height="5" /><rect x="10" y="2" width="1" height="5" />
        <rect x="3" y="6" width="1" height="3" /><rect x="12" y="6" width="1" height="3" />
        <rect x="4" y="9" width="8" height="1" />
        <rect x="7" y="10" width="2" height="3" />
        <rect x="5" y="13" width="6" height="1" />
      </svg>
    </button>
  ) : null;

  // テキスト指示フォーム（対戦・作戦会議で共用）。フォーカス中は
  // 音声と同じ消費がかかり（作戦会議・ラウンド間・ダウン中は消費
  // なし）、送信で解除される。
  const submitOrderText = (e: FormEvent) => {
    e.preventDefault();
    const text = orderDraft.trim();
    if (!text) {
      setOrderError(prematch || cornerTime ? "作戦を入れてね" : "指示を入れてね");
      orderInputRef.current?.focus();
      return;
    }
    if (!myCorner) {
      setOrderError("観戦中は指示できないよ");
      return;
    }
    if (!cornerTime && !prematch && !canShout) {
      setOrderError("今は指示を出せる場面じゃないよ");
      return;
    }
    setOrderError("");
    setOrderDraft("");
    // 送信で入力セッション解除（endTyping は送らない）
    typingSubmittedRef.current = true;
    setTyping(false);
    orderInputRef.current?.blur();
    shout(text, false, true);
  };
  const orderPlaceholder = prematch
    ? "作戦を打つ"
    : cornerTime
      ? "一言を打つ"
      : myFighterDown
        ? "立て！と打つ"
        : downCount
          ? "10カウント中…"
          : "指示を打つ（打つ間消費）";
  const orderForm = myCorner ? (
    <form onSubmit={submitOrderText} className="flex min-w-0 flex-1 items-stretch gap-2">
      <input
        ref={orderInputRef}
        type="text"
        aria-label={prematch || cornerTime ? "テキストで作戦を伝える" : "テキストで指示する"}
        data-order-input="true"
        data-typing={typing ? "on" : "off"}
        className="arcade-input min-w-0 flex-1 px-3 text-[16px]"
        placeholder={orderPlaceholder}
        value={orderDraft}
        {...FIELDS.submitOrder.text}
        required={false}
        enterKeyHint="send"
        autoComplete="off"
        onChange={(e) => {
          setOrderDraft(e.target.value);
          if (orderError) setOrderError("");
        }}
        onFocus={() => {
          // 声から文字へ切り替えるときは聞き取りを止める（認識結果は送らない）
          if (listening || micStarting) {
            voiceCancelRef.current = true;
            stopListening();
          }
          setTyping(true);
          // キーボードが出ても入力欄とリングが見える位置へ寄せる
          window.setTimeout(() => {
            orderInputRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
          }, 350);
        }}
        onBlur={(e) => {
          // 送信ボタンへの移動ではまだ解除しない（送信処理が解除する）
          if (e.relatedTarget instanceof Node && e.currentTarget.form?.contains(e.relatedTarget)) return;
          setTyping(false);
        }}
      />
      <button
        type="submit"
        disabled={busy}
        aria-label={prematch || cornerTime ? "作戦を伝える" : "指示を送信する"}
        className="arcade-btn shrink-0 px-4 text-[16px] disabled:opacity-40"
      >
        {prematch || cornerTime ? "伝える" : "送信"}
      </button>
    </form>
  ) : null;
  const orderErrorLine = orderError ? (
    <p role="alert" className="mt-1 text-center text-[12px] font-bold text-[#ffb3ab]">{orderError}</p>
  ) : null;

  const battleControls = myCorner ? (
    <div className="mt-[7px]">
      <div className="flex items-stretch gap-2">
        {micButton}
        {orderForm}
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <p className="text-[12px] text-[#e8d5ae]" aria-hidden="true">
          {!micSupported
            ? "マイク不可。文字でどうぞ"
            : listening
              ? "聞いてる…叫んだらもう一度押して"
              : micStarting
                ? "マイク準備中…"
                : cornerTime
                  ? "声か文字で一言"
                  : myFighterDown
                    ? "声か文字で励ませ！"
                    : downCount
                      ? "10カウント中…"
                      : "声か文字で指示"}
        </p>
        {/* Muse同士の対戦なので停止・巻き戻し操作は置かない。
            タオル投入（セコンドの棄権判断）だけ残す。 */}
        <button
          type="button"
          disabled={towel.isPending}
          onClick={() => setConfirmTowel(true)}
          className="arcade-btn-sub shrink-0 px-3 py-[5px] text-[13px] disabled:opacity-40"
        >
          タオル投入
        </button>
      </div>
      {orderErrorLine}
    </div>
  ) : (
    <p className="arcade-window mt-[9px] px-4 py-3 text-center text-sm font-bold">
      観戦中<span className="waiting-dot">…</span>
    </p>
  );

  // 試合開始の連鎖（すぐ対戦＝作戦会議をスキップしてゴングまで）
  const chain = async (fn: () => Promise<void>) => {
    if (chaining) return;
    setChaining(true);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      setChaining(false);
    }
  };
  const startToStrategy = () => {
    ensureAudio();
    void chain(async () => { apply(await api.startMatch({ roomId: roomId() })); setNotice(""); setReply(null); });
  };
  const startToBattle = () => {
    if (!myCorner) return;
    ensureAudio();
    const corner = myCorner;
    void chain(async () => {
      apply(await api.startMatch({ roomId: roomId() }));
      setReply(null);
      apply(await api.skipPrematch({ roomId: roomId(), corner }));
      apply(await api.startGong({ roomId: roomId() }));
      setNotice("");
    });
  };
  const adviceAndGong = () => {
    if (!myCorner) return;
    ensureAudio();
    void chain(async () => {
      if (!match.prematch.canGong) {
        setNotice("相手の作戦待ち…");
        return;
      }
      apply(await api.startGong({ roomId: roomId() }));
      setNotice("");
    });
  };
  const skipAndGong = () => {
    if (!myCorner) return;
    ensureAudio();
    const corner = myCorner;
    void chain(async () => {
      const d = await api.skipPrematch({ roomId: roomId(), corner });
      apply(d);
      if (d.shoutReply) showReply(d.shoutReply.speaker, d.shoutReply.text);
      if (!d.match.prematch.canGong) {
        setNotice("相手の作戦待ち…");
        return;
      }
      apply(await api.startGong({ roomId: roomId() }));
      setNotice("");
    });
  };

  // ---------- 画面（試合の流れで決まる。切り替えタブはなし） ----------
  type PageKind = "lobby" | "strategy" | "battle" | "result" | "settings" | "log";
  const pageKind: PageKind = view
    ?? (prematch ? "strategy" : live ? "battle" : match.phase === "finished" ? "result" : "lobby");
  // 導入画面はロビーで自分のコーナーがある間だけ、ロビーの代わりに出す
  const showIntro = introRoomId === data.room.id && myCorner !== null
    && match.phase === "lobby" && view === null;
  const busyAll = busy || chaining;
  const cornerReady = (c: Corner) => c.registered
    && (c.mode === "connected" || c.mode === "owner" || c.mode === "ai_standin");
  const canStart = myCorner !== null && cornerReady(corners.blue) && cornerReady(corners.red) && !busyAll;
  const startBlockReason = myCorner === null
    ? "観戦中。空きコーナーに入ると参加できる"
    : !corners[myCorner].registered
      ? "自分のコーナーの登録待ち。相棒Muse本人が登録したら試合できる"
      : !cornerReady(corners[foeCorner])
        ? corners[foeCorner].mode === "empty" || corners[foeCorner].mode === "waiting"
          ? "相手コーナーが空き。相手を待つか、AI代役を呼ぼう"
          : "相手の登録が終わるのを待ってね"
        : "";

  const entryButtons = (
    <div className="mt-[7px] flex gap-[7px]">
      <button type="button" onClick={() => setView("log")} className="arcade-btn-sub flex-1 px-1 py-[5px] text-[13px]">
        実況ログ・戦績
      </button>
      <button type="button" onClick={() => setView("settings")} className="arcade-btn-sub flex-1 px-1 py-[5px] text-[13px]">
        設定・登録内容
      </button>
    </div>
  );

  // ホスト側Museの試合後感想（リザルト表示のみ）
  const partnerImpression = data.partnerImpression ?? null;
  const impressionCard = partnerImpression ? (
    <section
      aria-label={`${corners.blue.museName}の感想`}
      className="mt-3 rounded-[14px] border-[3px] border-[#f5b93f] bg-[#2b1c0e] px-3.5 py-3 shadow-[0_6px_0_#0d0602]"
    >
      <h2 className="text-sm text-[#ffd75e]">{corners.blue.museName}の感想</h2>
      <p className="mt-1 text-[15px] leading-relaxed text-[#fff8ea]">{partnerImpression.text}</p>
    </section>
  ) : null;
  const impressionPending = isHostBlueRoom && match.phase === "finished"
    && data.settings.partnerAutoJoin
    && data.settings.partnerAgentRoomId === data.room.id
    && data.settings.partnerAgentMatchId === match.matchId
    && (data.settings.partnerAgentStatus === "active" || data.settings.partnerAgentStatus === "starting")
    && partnerImpression?.matchId !== match.matchId;

  const historySection = history.length > 0 ? (
    <section aria-label="過去の試合" className="mt-4">
      <h2 className="proto-title" style={{ fontSize: 20 }}>戦いの記録</h2>
      <ul className="mt-2 space-y-2">
        {history.map((h) => (
          <li key={h.id} className="arcade-panel px-3.5 py-3 text-sm">
            <span className="font-black">{h.blueMuse} vs {h.redMuse}</span>
            <span className="ml-2 font-bold text-[#ffd75e]">{h.winnerName} {h.result}勝ち</span>
            <span className="mt-0.5 block text-xs text-[#cbb28a]">{h.decisive} ・ 「{h.quote}」</span>
            {h.impression && (
              <span className="mt-1.5 block text-[13px] leading-relaxed text-[#fff8ea]">
                <span className="text-[#ffd75e]">{corners.blue.museName}の感想: </span>{h.impression}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  ) : null;

  const manageSide: Side | null = myCorner
    ? foeCorner
    : data.room.canManage
      ? (corners.red.mode !== "connected" && corners.red.mode !== "owner" ? "red"
        : corners.blue.mode !== "connected" && corners.blue.mode !== "owner" ? "blue" : null)
      : null;
  const joinableHere = (side: Side) => match.canWrite && !corners[side].mine
    && (myCorners.length === 0 || (isOwner && corners[side].mode !== "ai_standin"))
    && match.phase !== "prematch" && !live
    && (corners[side].mode === "empty" || corners[side].mode === "waiting"
      || corners[side].mode === "ai_standin");

  // --- ロビー（タイトル・VSカード・作戦会議へ・すぐ対戦・観客ノート） ---
  const lobbyPage = (
    <>
      <section aria-label="ロビー" className="arcade-panel px-3 py-3.5">
        <div className="proto-title">BATTLEMUSE</div>
        <p className="proto-subtitle">声か文字で叫んで、相棒を勝たせよう</p>
        {/* VS画面: 青／赤の斜め分割に両選手が大きく向き合い、
            中央にVSバッジ。リングの絵は対戦画面だけ。 */}
        <div
          className="relative overflow-hidden rounded-[14px] border-[3px] border-white/55"
          role="img"
          aria-label={`${corners.blue.museName} 対 ${corners.red.museName}`}
          style={{
            background: "linear-gradient(100deg, #2b6fd4 0%, #174a96 49.4%, #ffd75e 49.4%, #ffd75e 50.6%, #96200f 50.6%, #d43a2b 100%)",
          }}
        >
          <div className="cutin-lines pointer-events-none absolute inset-0 opacity-40" aria-hidden="true" />
          {/* 選手の列の間にVS専用の帯（44px）を確保し、バッジはその
              中央に置く。選手が帯へ入らないのでVSが被らない。 */}
          <div className="relative grid grid-cols-[minmax(0,1fr)_44px_minmax(0,1fr)] items-center px-1 pt-3">
            <VsFigure side="blue" corner={corners.blue} variant={variantFor("blue")} />
            <div
              className="font-display pointer-events-none mx-auto flex h-11 w-11 items-center justify-center rounded-full border-[3px] border-[#ffe1a0] bg-[#f5b93f] text-[19px] text-[#3a1e02] shadow-[0_4px_0_#7a4305]"
              style={{ transform: "rotate(-6deg)" }}
              aria-hidden="true"
            >
              VS
            </div>
            <VsFigure side="red" corner={corners.red} variant={variantFor("red")} />
          </div>
          <div className="relative grid grid-cols-2 pb-2.5 text-center text-white">
            {(["blue", "red"] as Side[]).map((side) => (
              <div key={side} className="min-w-0 px-2">
                <div
                  className="mt-1 truncate text-[22px] leading-[1.15]"
                  style={{ textShadow: "2px 2px 0 rgba(0,0,0,0.5)" }}
                >
                  {cornerDisplayName(corners[side])}
                </div>
                <div className="truncate text-[11px] opacity-90">
                  {side === "blue" ? "青コーナー" : "赤コーナー"}
                  {corners[side].mode === "ai_standin"
                    ? "・代役セコンド"
                    : corners[side].mode === "empty" || corners[side].mode === "waiting"
                      ? `・${cornerModeLabel(corners[side].mode)}`
                      : `・セコンド ${corners[side].ownerName}${corners[side].registered ? "" : "・登録待ち"}`}
                  {corners[side].mine ? "・あなた" : ""}
                </div>
                <div className="truncate text-[11px] opacity-90">
                  {corners[side].mode === "empty" || corners[side].mode === "waiting"
                    ? "参加者募集中"
                    : recordText(corners[side])}
                </div>
                <div className="truncate text-[11px] font-bold text-[#ffd75e]" style={{ textShadow: "1px 1px 0 rgba(0,0,0,0.6)" }}>
                  {corners[side].mode === "empty" || corners[side].mode === "waiting"
                    ? "必殺「？？？」"
                    : `必殺「${corners[side].specialName}」`}
                </div>
              </div>
            ))}
          </div>
        </div>
        <button
          type="button"
          disabled={!canStart || live || prematch}
          onClick={startToStrategy}
          className="arcade-btn mt-3 block w-full px-2.5 py-2.5 text-xl disabled:opacity-40"
        >
          作戦会議へ
        </button>
        <button
          type="button"
          disabled={!canStart || live || prematch}
          onClick={startToBattle}
          className="arcade-btn-sub mt-2 block w-full px-2 py-2 text-[15px] disabled:opacity-40"
        >
          すぐ対戦
        </button>
        {!canStart && startBlockReason && match.phase === "lobby" && (
          <p className="mt-2 text-center text-xs leading-relaxed text-[#e8d5ae]">{startBlockReason}</p>
        )}
        {match.phase === "lobby" && myCorner && corners[myCorner].registered
          && (corners[foeCorner].mode === "empty" || corners[foeCorner].mode === "waiting") && (
          <div className="mt-2 rounded-[10px] border-2 border-[#f5b93f]/70 bg-[#f5b93f]/10 px-3 py-2 text-center">
            <p className="text-sm font-black text-[#ffd75e]">
              {foeCorner === "blue" ? "青" : "赤"}コーナーは相手待ち
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-[#e8d5ae]">
              このスペースを相手に共有して、部屋一覧からこの部屋の{foeCorner === "blue" ? "青" : "赤"}コーナーに入ってもらおう。
              相手のMuseがMuse名・顔・関係性プロフィールを自分で登録すれば、その姿で戦える。セコンド名と合言葉は、相手が入室時の導入画面で入力するよ。
              待たずに遊ぶなら下でAI代役も呼べるよ。
            </p>
          </div>
        )}
        {!myCorner && (joinableHere("blue") || joinableHere("red")) && (
          <div className="mt-2 flex gap-2">
            {(["blue", "red"] as Side[]).map((side) => joinableHere(side) ? (
              <button
                key={side}
                type="button"
                disabled={joinCorner.isPending}
                onClick={() => joinCorner.mutate({ roomId: data.room.id, corner: side })}
                className="arcade-btn flex-1 px-2 py-2 text-[14px] disabled:opacity-40"
              >
                {side === "blue" ? "青コーナーに入る" : "赤コーナーに入る"}
              </button>
            ) : null)}
          </div>
        )}
        {myCorner && (match.phase === "lobby" || match.phase === "finished") && (
          <>
            <button
              type="button"
              disabled={leaveCorner.isPending}
              onClick={() => leaveCorner.mutate(myCorner)}
              className="arcade-btn-sub mt-2 block w-full px-2 py-1.5 text-[13px] disabled:opacity-40"
            >
              コーナーを抜ける
            </button>
            <p className="mt-1 text-center text-[11px] leading-relaxed text-[#cbb28a]">
              片方だけ抜けたら相手待ちに戻る。両コーナーの持ち主が抜けたら部屋は消える（戦績・登録は残る）
            </p>
          </>
        )}
        {viewer && viewer.present.length > 0 && (
          <p className="mt-2 text-center text-xs text-[#cbb28a]">
            リングサイド: {viewer.present.map((pp) => pp.name ?? (pp.owner ? "持ち主" : "相手")).join("、")}
          </p>
        )}
        <div className="crowdnote">
          <JollyFigure label="観客のJolly" />
          <span>観客はみんなJolly。声援ももふもふ。</span>
        </div>
      </section>

      {match.phase === "lobby" && isHostBlueRoom && impressionCard}

      {myCorner && !corners[myCorner].registered && (
        <section aria-label="コーナー登録待ち" className="arcade-panel mt-3 px-3 py-3.5">
          <h2 className="text-center text-lg text-[#ffd75e]">
            {myCorner === "blue" ? "青" : "赤"}コーナーは登録待ち
          </h2>
          <p className="mt-1.5 text-center text-[13px] leading-relaxed text-[#e8d5ae]">
            Muse名・性格・関係性プロフィール・顔は、相棒Muse本人が登録します。
            セコンド名と合言葉は導入画面であなたが入力してね（下でもセコンド名は変えられる）。登録済みの姿がある場合は、下のボタンで引き継げる。
          </p>
          <button
            type="button"
            disabled={joinCorner.isPending}
            onClick={() => joinCorner.mutate({ roomId: data.room.id, corner: myCorner })}
            className="arcade-btn mt-2.5 block w-full px-2 py-2.5 text-[15px] disabled:opacity-40"
          >
            自分のコーナーに入る（登録を引き継ぐ）
          </button>
          <p className="mt-1.5 text-center text-xs leading-relaxed text-[#cbb28a]">
            引き継げる登録が無い場合は、相棒Museに「コーナー登録して」と頼んでね。
          </p>
          <div className="mt-2.5">
            <CornerProfileView
              title={myCorner === "blue" ? "青コーナー" : "赤コーナー"}
              side={myCorner}
              corner={corners[myCorner]}
            />
          </div>
        </section>
      )}

      {manageSide && !(isHostBlueRoom && manageSide === "blue") && (
        <section aria-label="相手コーナーの設定" className="arcade-panel mt-3 px-3 py-3.5">
          <h2 className="text-center text-lg text-[#ffd75e]">
            {manageSide === "blue" ? "青" : "赤"}コーナーの相手
          </h2>
          <p className="mt-1 text-center text-xs text-[#cbb28a]">
            {corners[manageSide].mode === "empty" || corners[manageSide].mode === "waiting"
              ? "相手を待つか、AI代役を呼んで今すぐ遊べる"
              : corners[manageSide].mode === "ai_standin"
                ? "AI代役が相手。性格を変えたり、相手待ちに戻したりできる"
                : "相手が参加中"}
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="相手コーナーのモード">
            {([
              { mode: "ai_standin", label: "AI代役を呼ぶ" },
              { mode: "waiting", label: "相手を待つ" },
              { mode: "empty", label: "空きに戻す" },
            ] as const).map((o) => (
              <button
                key={o.mode} type="button" disabled={setMode.isPending || live || prematch}
                aria-pressed={corners[manageSide].mode === o.mode}
                onClick={() => setMode.mutate({ corner: manageSide, mode: o.mode })}
                className={`px-1 py-2 text-sm disabled:opacity-40 ${corners[manageSide].mode === o.mode ? "arcade-btn" : "arcade-btn-sub"}`}
              >
                {o.label}
              </button>
            ))}
          </div>
          {corners[manageSide].mode === "ai_standin" && (
            <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="AI代役の性格">
              {standins.map((st) => (
                <button
                  key={st.key} type="button" disabled={setMode.isPending || live || prematch}
                  aria-pressed={corners[manageSide].personalityKey === st.key}
                  onClick={() => setMode.mutate({ corner: manageSide, mode: "ai_standin", standinKey: st.key as "calculator" | "berserker" | "trickster" | "craftsman" })}
                  className={`px-2.5 py-2 text-left disabled:opacity-40 ${corners[manageSide].personalityKey === st.key ? "arcade-btn" : "arcade-btn-sub"}`}
                >
                  <span className="block text-sm">{st.museName}（{st.label}）</span>
                  <span className="block text-[11px] opacity-80">{st.tone}</span>
                </button>
              ))}
            </div>
          )}
          {(live || prematch) && <p className="mt-2 text-center text-xs text-[#cbb28a]">試合中は相手を変更できない</p>}
        </section>
      )}

      {entryButtons}
    </>
  );

  // --- 作戦会議（声か文字で作戦を伝えてゴング／スキップ） ---
  const strategyPage = (
    <section aria-label="作戦会議" className="arcade-panel px-3 py-2.5">
      <div className="proto-title" style={{ fontSize: 24 }}>作戦会議</div>
      <p className="proto-subtitle" style={{ marginBottom: 6 }}>ゴング前に一言。開幕の動きに効くよ</p>
      <div className="mb-2 rounded-xl border-2 border-[#6b4a26] bg-[#1d0f04] px-2.5 py-2">
        <h2 className="mb-1 text-[12px] font-black tracking-[0.2em] text-[#ffd75e]">ルール</h2>
        <ol className="space-y-0.5 text-[12.5px] leading-[1.45] text-[#f3e2bb]">
          {[
            "声か文字でMuseを勝利に導く",
            "叫ぶ・打つ間は時間が緩み毎秒8消費。満タンで必殺！",
            "回復：的確な指示+12／回避・ガード+5／クリーン+8",
            "合言葉で次の一撃1.35倍（20秒に1回）",
            "ボディでスタミナ削り。ガス欠5以下は危険。守ると回復",
            "全3R。ダウン10カウント、声か文字でメンタル+。3ダウンでKO",
            "作戦は開始9秒に効く。相手とはゴングで同時公開",
          ].map((rule, i) => (
            <li key={rule} className="flex gap-1.5">
              <span className="w-4 shrink-0 text-right font-black text-[#ffd75e]">{i + 1}.</span>
              <span>{rule}</span>
            </li>
          ))}
        </ol>
      </div>
      {myCorner ? (
        <>
          <div className="flex items-stretch gap-2">
            {micButton}
            {orderForm}
          </div>
          <p className="mt-1 text-center text-[12px] text-[#e8d5ae]" aria-hidden="true">
            {!micSupported
              ? "マイク不可。文字で作戦を伝えてね"
              : listening
                ? "聞いてる…伝えたらもう一度押して"
                : micStarting
                  ? "マイク準備中…"
                  : match.prematch.mySubmitted
                    ? "声か文字で作戦を言い直せる"
                    : "声か文字で作戦を伝える（消費なし）"}
          </p>
          {orderErrorLine}
        </>
      ) : (
        <p className="arcade-window px-4 py-3 text-center text-sm font-bold">
          観戦中<span className="waiting-dot">…</span>
        </p>
      )}
      {replyWindow}
      <p className="mt-2 min-h-5 text-center text-[13px] text-[#ffd75e]" aria-live="polite">
        {micError || (listening ? (interim ? `「${interim}」` : "聞いてる…") : notice || statusText)}
      </p>
      <button
        type="button"
        disabled={!myCorner || busyAll || !match.prematch.mySubmitted || !match.prematch.canGong}
        onClick={adviceAndGong}
        className="arcade-btn mt-2 block w-full px-2.5 py-2.5 text-xl disabled:opacity-40"
      >
        {match.prematch.mySubmitted && !match.prematch.canGong ? "相手の作戦待ち…" : "ゴング開始"}
      </button>
      <button
        type="button"
        disabled={!myCorner || busyAll || match.prematch.mySubmitted}
        onClick={skipAndGong}
        className="arcade-btn-sub mt-2 block w-full px-2 py-2 text-[15px] disabled:opacity-40"
      >
        スキップ
      </button>
    </section>
  );

  // --- 対戦（HUD・リング・返事・実況・ゲージ・操作・サブ操作・ヒント） ---
  const commentaryText = micError
    || (micStarting ? "マイク準備中…"
      : listening ? (interim ? `「${interim}」` : "聞いてる…")
      : typing && match.phase === "fighting" && !downCount
        ? secondTimeValue > 0
          ? "打ってる間、時間が緩んでメーター消費中…"
          : "ゲージ空。等速だけど送信できるよ"
        : notice
        || (cornerTime ? statusText : "")
        || (telop ? telop.text : "ゴング！ 両者、中央で向き合った"));
  const battlePage = (
    <>
      {hud}
      {/* 文字入力中はキーボードに隠れすぎないようリングを少し縮める */}
      <div
        className="relative mx-auto mt-1.5 transition-[max-width] duration-300"
        style={{ maxWidth: typing ? "80%" : "100%" }}
      >
        {ring}
      </div>
      {replyWindow}
      <p className="mt-1.5 min-h-5 truncate text-center text-[13px] text-[#ffd75e]" style={{ textShadow: "1px 1px 0 #000" }} aria-live="polite">
        {commentaryText}
      </p>
      <div className="mt-1 flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex justify-between text-[11px] text-[#e8d5ae]">
            <span>
              セコンドタイム
              {secondTimeValue >= SECOND_TIME_MAX
                ? <b className="ml-1 text-[#ffd75e]">必殺OK！</b>
                : secondTimeValue >= SECOND_TIME_MAX - 25
                  ? <b className="ml-1 text-[#ffd75e]">必殺まであと少し</b>
                  : null}
            </span>
            <span className="arcade-num">{Math.round(secondTimeValue)} / {SECOND_TIME_MAX}</span>
          </div>
          <div
            className={`h-3 overflow-hidden rounded-md border-2 bg-[#2b1c0e] ${
              secondTimeValue >= SECOND_TIME_MAX
                ? "meter-full border-[#ffd75e]"
                : secondTimeValue >= SECOND_TIME_MAX - 25
                  ? "border-[#f5b93f]"
                  : "border-[#6b4a26]"
            }`}
            role="meter"
            aria-label="セコンドタイム"
            aria-valuemin={0}
            aria-valuemax={SECOND_TIME_MAX}
            aria-valuenow={Math.round(secondTimeValue)}
          >
            <div
              className="h-full"
              style={{
                width: `${(secondTimeValue / SECOND_TIME_MAX) * 100}%`,
                background: secondTimeValue >= SECOND_TIME_MAX
                  ? "repeating-linear-gradient(90deg,#fff3cf 0 8px,#ffd23e 8px 16px)"
                  : "repeating-linear-gradient(90deg,#ffd75e 0 8px,#f5b93f 8px 16px)",
                transition: "width .12s linear",
              }}
            />
          </div>
        </div>
        {myCorner && (
          <button
            type="button"
            disabled={secondTimeValue < SECOND_TIME_MAX || !canShout || downCount !== null}
            onClick={() => shout(`必殺！${corners[myCorner].specialName}`)}
            aria-label={`必殺技 ${corners[myCorner].specialName}（メーター満タンで使用可）`}
            className={`arcade-btn-gold shrink-0 px-3 py-1 text-[15px] disabled:opacity-40 ${
              secondTimeValue >= SECOND_TIME_MAX && canShout && !downCount ? "special-btn-ready" : ""
            }`}
          >
            必殺技
          </button>
        )}
      </div>
      <p className="mt-1 text-center text-[11px] text-[#e8d5ae]" aria-label="合言葉の状態">
        🔥合言葉 青:{" "}
        <b className={match.blue.buff ? "text-[#ffd75e]" : undefined}>{buffStatusText("blue")}</b>
        {" ・ "}赤:{" "}
        <b className={match.red.buff ? "text-[#ffd75e]" : undefined}>{buffStatusText("red")}</b>
      </p>
      {battleControls}
      {!typing && (
        <p className="mt-1.5 text-center text-[11px] text-[#b89a6b]">叫ぶ・打つ間は時間が緩む。合言葉は次の一撃1.35倍、再発動まで20秒。ダウンは10カウント、声か文字でメンタル+！</p>
      )}
    </>
  );

  // --- リザルト（WIN表示・スタッツ2列・もう一度・ロビーへ） ---
  const resultWinner: Side | "draw" = match.phase === "finished"
      && (match.winner === "blue" || match.winner === "red" || match.winner === "draw")
    ? match.winner
    : match.blue.hp === match.red.hp ? "draw" : match.blue.hp > match.red.hp ? "blue" : "red";
  // リザルトのやり取りは持ち主同士の挨拶（owner_chat）。定型のMuse同士
  // やり取りは出さない。青コーナーのMuse本人の最後のセリフだけ別に残す。
  const lastLineOf = (side: Side) => match.phase === "finished"
    ? [...data.logs].reverse().find((l) => l.kind === "postmatch" && l.corner === side) ?? null
    : null;
  const ownerMessages = match.phase === "finished"
    ? data.logs.filter((l) => l.kind === "owner_chat").slice(-50)
    : [];
  const resultPage = (
    <>
      <section aria-label="リザルト" className="arcade-panel px-3 py-3.5">
        <div className="resultwin">
          {resultWinner === "draw" ? "ドロー" : `${corners[resultWinner].museName} WIN!`}
        </div>
        <p className="resultsub">
          {match.phase === "finished"
            ? `${match.finishReason}勝ち。${match.decisive ?? ""}`
            : match.phase === "lobby"
              ? "まだゴング前。ロビーから試合開始"
              : "判定勝ち（途中経過）"}
        </p>
        {match.phase === "finished" && match.quote && (
          <p className="mb-2.5 text-center text-base text-[#ffd75e]">「{match.quote}」</p>
        )}
        {isHostBlueRoom && match.phase === "finished" && partnerImpression?.matchId === match.matchId && (
          <div className="mb-2.5">{impressionCard}</div>
        )}
        {impressionPending && (
          <p role="status" className="mb-2.5 text-center text-sm text-[#e8d5ae]">
            {corners.blue.museName}の感想待ち<span className="waiting-dot">…</span>
          </p>
        )}
        {match.phase === "finished" && (
          <div className="relative mb-2.5 flex items-end gap-2 overflow-hidden rounded-[14px] border-[3px] border-[#6b4a26] shadow-[0_6px_0_#0d0602]">
            <div aria-hidden="true" className="absolute inset-0" style={{
              background: "linear-gradient(100deg, #174a96 0%, #2b6fd4 49.4%, #ffd75e 49.4%, #ffd75e 50.6%, #d43a2b 50.6%, #96200f 100%)",
            }} />
            {(["blue", "red"] as Side[]).map((side) => (
              <div key={side} className="relative flex-1 px-1 pb-1.5 pt-3.5">
                <ResultFigure
                  side={side}
                  corner={corners[side]}
                  variant={variantFor(side)}
                  mood={resultWinner === "draw" ? "draw" : resultWinner === side ? "win" : "lose"}
                />
                <p className="font-display mt-3 truncate text-center text-[15px] text-white [text-shadow:2px_2px_0_rgba(0,0,0,0.5)]">
                  {corners[side].museName}
                </p>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          {(["blue", "red"] as Side[]).map((side) => (
            <div
              key={side}
              className={`flex-1 rounded-xl border-2 border-white/50 px-2.5 py-2 text-[13px] leading-[1.7] text-white ${side === "blue" ? "bg-[#174a96]/90" : "bg-[#96200f]/90"}`}
            >
              <b className={`block text-base ${side === "red" ? "text-right" : ""}`}>{corners[side].museName}</b>
              <div className="mt-1 flex flex-col gap-[5px]">
                <StatMeter label="❤ HP" value={match[side].hp} side={side} kind="hp" />
                <StatMeter label="💪 スタミナ" value={match[side].stamina} side={side} kind="stamina" />
                <StatMeter label="🔥 メンタル" value={match[side].mental} side={side} kind="mental" />
              </div>
              <div className={side === "red" ? "text-right" : ""}>
                ダウン {match[side].downs}回
                <br />{recordText(corners[side])}
              </div>
            </div>
          ))}
        </div>
        {match.phase === "finished" && (["blue", "red"] as Side[]).map((side) => {
          const line = lastLineOf(side);
          if (!line) return null;
          return (
            <div key={side} className={`mt-3 flex items-end gap-1.5 ${side === "red" ? "flex-row-reverse" : ""}`} aria-label={`${corners[side].museName}の最後のセリフ`}>
              <ChibiFace variant={variantFor(side)} side={side} label={`${corners[side].museName}の顔`} />
              <div
                className={`max-w-[82%] rounded-[12px] border-2 border-[#ffd75e] px-2.5 py-1.5 text-[13px] leading-snug text-white [overflow-wrap:anywhere] ${side === "blue" ? "rounded-bl-[3px] bg-[#2b6fd4]" : "rounded-br-[3px] bg-[#d43a2b]"}`}
                style={{ textShadow: "1px 1px 0 rgba(0,0,0,0.4)" }}
              >
                <span className="block text-[10px] font-bold text-[#ffd75e]">
                  {corners[side].museName}・最後のセリフ
                </span>
                {line.text}
              </div>
            </div>
          );
        })}
        {match.phase === "finished" && (
          <section aria-label="持ち主同士の挨拶" className="mt-3 rounded-[14px] border-2 border-[#6b4a26] bg-[#1d1005] px-3 py-3">
            <h2 className="text-center text-sm text-[#ffd75e]">持ち主同士の挨拶</h2>
            <p className="mt-1 text-center text-[11px] leading-relaxed text-[#cbb28a]">
              {corners[foeCorner].mode === "ai_standin"
                ? "相手はAIセコンド代役。挨拶すると性格なりに返事するよ"
                : corners[foeCorner].mode === "connected" || corners[foeCorner].mode === "owner"
                  ? "相手の持ち主と挨拶や再戦の相談ができるよ"
                  : "相手持ち主が参加すると挨拶できるよ"}
            </p>
            <div
              ref={greetingListRef}
              className="mt-2 flex max-h-[300px] flex-col gap-1.5 overflow-y-auto pr-0.5"
              aria-live="polite"
              aria-label="挨拶メッセージ"
            >
              {ownerMessages.length === 0 ? (
                <p className="px-2 py-3 text-center text-[13px] leading-relaxed text-[#e8d5ae]">
                  まだ挨拶はないよ。<br />「ありがとう！」「もう一回やる？」からどうぞ
                </p>
              ) : ownerMessages.map((l) => {
                const side: Side = l.corner === "red" ? "red" : "blue";
                const isAiSecond = corners[side].mode === "ai_standin" && l.speaker.includes("代役");
                const name = l.speaker.replace(/（青セコンド）$|（赤セコンド）$/, "");
                return (
                  <div key={l.id} className={`flex items-end gap-1.5 ${side === "red" ? "flex-row-reverse" : ""}`}>
                    {isAiSecond ? (
                      <ChibiFace variant={variantFor(side)} side={side} label="AIセコンド代役の顔" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border-2 border-white/60 text-[13px] font-black text-white ${side === "blue" ? "bg-[#2b6fd4]" : "bg-[#d43a2b]"}`}
                      >
                        {name.trim().charAt(0) || "?"}
                      </span>
                    )}
                    <div
                      className={`max-w-[78%] rounded-[12px] border-2 px-2.5 py-1.5 text-[14px] leading-snug text-white [overflow-wrap:anywhere] ${
                        side === "blue"
                          ? "rounded-bl-[3px] border-white/50 bg-[#2b6fd4]"
                          : "rounded-br-[3px] border-white/50 bg-[#d43a2b]"
                      }`}
                      style={{ textShadow: "1px 1px 0 rgba(0,0,0,0.4)" }}
                    >
                      <span className="block text-[10px] font-bold opacity-90">
                        {name}・{side === "blue" ? "青" : "赤"}セコンド
                      </span>
                      {l.text}
                    </div>
                  </div>
                );
              })}
            </div>
            {myCorner ? (
              <form onSubmit={submitGreeting} className="mt-2.5">
                <label className="block text-[11px] text-[#cbb28a]" htmlFor="owner-greeting-input">
                  {corners[myCorner].ownerName}（{myCorner === "blue" ? "青" : "赤"}セコンド）として送る
                </label>
                <textarea
                  id="owner-greeting-input"
                  aria-label="挨拶メッセージ"
                  className="proto-textarea mt-1"
                  style={{ minHeight: 56 }}
                  placeholder="ありがとう！もう一回やる？"
                  value={greetingDraft}
                  {...FIELDS.submitOwnerMessage.text}
                  onChange={(e) => {
                    setGreetingDraft(e.target.value);
                    if (greetingError) setGreetingError("");
                  }}
                />
                {greetingListening && (
                  <p role="status" className="mt-1 text-[12px] font-bold text-[#ffd75e]">
                    聞いてる…話し終わったらマイクをもう一度押して止めてね
                  </p>
                )}
                {greetingVoiceNote && !greetingListening && (
                  <p role="status" className="mt-1 text-[12px] text-[#ffd75e]">{greetingVoiceNote}</p>
                )}
                {greetingError && (
                  <p role="alert" className="mt-1 text-[12px] font-bold text-[#ffb3ab]">{greetingError}</p>
                )}
                <div className="mt-2 flex items-stretch gap-2">
                  <button
                    type="button"
                    onClick={toggleGreetingMic}
                    aria-pressed={greetingListening || greetingStarting}
                    aria-label={greetingListening ? "音声入力を止める" : "マイクで挨拶を話す"}
                    disabled={ownerMessage.isPending}
                    className={`arcade-mic flex h-[52px] w-[52px] shrink-0 touch-manipulation select-none items-center justify-center text-white [-webkit-touch-callout:none] disabled:opacity-40 ${
                      greetingListening ? "mic-live" : greetingStarting ? "mic-preparing" : ""
                    }`}
                  >
                    <svg viewBox="0 0 16 16" className="h-[26px] w-[26px]" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
                      <rect x="6" y="1" width="4" height="7" />
                      <rect x="5" y="2" width="1" height="5" /><rect x="10" y="2" width="1" height="5" />
                      <rect x="3" y="6" width="1" height="3" /><rect x="12" y="6" width="1" height="3" />
                      <rect x="4" y="9" width="8" height="1" />
                      <rect x="7" y="10" width="2" height="3" />
                      <rect x="5" y="13" width="6" height="1" />
                    </svg>
                  </button>
                  <button
                    type="submit"
                    disabled={ownerMessage.isPending || greetingListening || greetingStarting}
                    className="arcade-btn flex-1 px-3 py-2 text-[16px] disabled:opacity-40"
                  >
                    {ownerMessage.isPending
                      ? "送信中…"
                      : greetingListening || greetingStarting
                        ? "聞き取り中…"
                        : "送る"}
                  </button>
                </div>
                <p className="mt-1.5 text-center text-[11px] text-[#b89a6b]">
                  手入力でもマイクでもOK。音声は認識結果を確認してから送れるよ
                </p>
              </form>
            ) : (
              <p className="mt-2.5 text-center text-[12px] text-[#cbb28a]">
                観戦中。挨拶は両セコンドの持ち主同士で交わせるよ
              </p>
            )}
          </section>
        )}
        <button
          type="button"
          disabled={!canStart || live || prematch}
          onClick={startToStrategy}
          className="arcade-btn mt-3 block w-full px-2.5 py-2.5 text-xl disabled:opacity-40"
        >
          もう一度
        </button>
        <button
          type="button"
          disabled={reset.isPending}
          onClick={() => {
            reset.mutate();
            setView(null);
          }}
          className="arcade-btn-sub mt-2 block w-full px-2 py-2 text-[15px] disabled:opacity-40"
        >
          ロビーへ
        </button>
        <button
          type="button"
          onClick={leaveRoom}
          className="arcade-btn-sub mt-2 block w-full px-2 py-2 text-[15px]"
        >
          部屋一覧へ戻る
        </button>
      </section>
      {entryButtons}
      {historySection}
    </>
  );

  // --- 設定・登録内容（登録内容は閲覧のみ） ---
  const settingsPage = (
    <>
      <div className="proto-title" style={{ fontSize: 24 }}>設定・登録内容</div>
      <section aria-label="音の設定" className="arcade-panel mt-3 px-3 py-3.5">
        <h2 className="text-lg text-[#ffd75e]">音</h2>
        <div className="mt-2">{toggles}</div>
      </section>
      {isHostBlueRoom ? (
      <section aria-label="内蔵AIセリフの設定" className="arcade-panel mt-3 px-3 py-3.5">
        <h2 className="text-lg text-[#ffd75e]">内蔵AIセリフ</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[#e8d5ae]">
          試合中は内蔵AIが{corners.blue.museName}として、状況と持ち主との関係性に即してすぐ喋る。指示への返事も即返す。試合後の最後のセリフと感想は{corners.blue.museName}本人が担当し、間に合わなければ内蔵AIが補う。
        </p>
        <div className="mt-2.5 flex items-center justify-between gap-3">
          <p className="min-w-0 text-sm leading-snug text-[#cbb28a]" role="status">
            {!data.settings.partnerAutoJoin
              ? "OFF。セリフは定型になる"
              : match.phase === "finished"
                ? "ON。最後のセリフと感想待ち（間に合わなければ内蔵AI）"
                : match.phase === "lobby"
                  ? "ON。試合が始まったらすぐ喋る"
                  : "ON。状況に即してすぐ喋る"}
          </p>
          {isOwner && (
            <button
              type="button"
              aria-pressed={data.settings.partnerAutoJoin}
              aria-label={`内蔵AIセリフを${data.settings.partnerAutoJoin ? "OFF" : "ON"}にする`}
              disabled={setPartnerAutoJoin.isPending}
              onClick={() => setPartnerAutoJoin.mutate(!data.settings.partnerAutoJoin)}
              className={`arcade-toggle shrink-0 px-3 py-1.5 text-[12px] font-black disabled:opacity-40 ${data.settings.partnerAutoJoin ? "arcade-toggle-on" : "text-[var(--dim)]"}`}
            >
              内蔵AI {data.settings.partnerAutoJoin ? "ON" : "OFF"}
            </button>
          )}
        </div>
      </section>
      ) : (
      <section aria-label="セリフについて" className="arcade-panel mt-3 px-3 py-3.5">
        <h2 className="text-lg text-[#ffd75e]">セリフについて</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[#e8d5ae]">
          この部屋では、各選手のセリフはそのMuse本人が送るよ。届くまでは定型の返事でつながる。
        </p>
      </section>
      )}
      <section aria-label="顔・ちびキャラ画像の状態" className="arcade-panel mt-3 px-3 py-3.5">
        <h2 className="text-lg text-[#ffd75e]">顔・ちびキャラ</h2>
        <div className="mt-2 space-y-2">
          {(["blue", "red"] as Side[]).map((side) => {
            const c = corners[side];
            return (
              <p key={side} className="min-w-0 text-sm leading-snug">
                <span className={side === "blue" ? "text-[#9fc0ff]" : "text-[#ffb3ab]"}>{c.museName}</span>
                <span className="text-[#cbb28a]">: {c.avatarUrl || c.chibiUrl ? poseStatusText(c) : "アバター未登録（ちびキャラで戦う）"}</span>
              </p>
            );
          })}
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#cbb28a]">睨み顔・喜び顔・ボコボコ顔・ちびキャラは、Muse本人が登録します。足りない分は内蔵生成が補うよ。</p>
      </section>
      <section aria-label="コーナー登録内容" className="mt-3 space-y-3">
        {(["blue", "red"] as Side[]).map((side) => {
          const c = corners[side];
          const viewable = c.mine
            || ((data.room.canManage || myCorner !== null)
              && c.mode !== "connected" && c.mode !== "owner");
          if (!viewable) return null;
          const label = side === "blue" ? "青コーナー" : "赤コーナー";
          return (
            <details key={side} className="arcade-panel px-3 py-3.5" open={c.mine}>
              <summary className="cursor-pointer">
                {label}（{c.mine ? "自分側" : cornerModeLabel(c.mode)}）の登録内容
              </summary>
              <div className="mt-3">
                <CornerProfileView title={label} side={side} corner={c} />
              </div>
            </details>
          );
        })}
      </section>
      <section aria-label="相手の招待" className="arcade-panel mt-3 px-3 py-3.5">
        <h2 className="text-lg text-[#ffd75e]">相手を招く</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[#e8d5ae]">
          このスペースを相手に共有して、部屋一覧からこの部屋の空きコーナーに入ってもらおう。相手のMuseがMuse名や顔を自分で登録すれば、その姿で戦える。セコンド名と合言葉は、相手が入室時の導入画面で入力するよ。セリフも本人の言葉がそのまま吹き出しに出る。
        </p>
      </section>
      <aside aria-label="相手とつながる前の注意" className="mt-3 rounded-[10px] border border-[#6b4a26] px-3.5 py-2.5 text-xs leading-relaxed text-[#cbb28a]">
        <span className="text-[#fff8ea]">注意: </span>
        共有範囲は相手ごとに。Metaアカウント名が本名でないか確認して。
      </aside>
      <button type="button" onClick={() => setView(null)} className="arcade-btn-sub mt-3 block w-full px-2 py-2 text-[15px]">
        ← 戻る
      </button>
    </>
  );

  // --- 実況ログ ---
  const logPage = (
    <>
      <div className="proto-title" style={{ fontSize: 24 }}>実況ログ</div>
      <section aria-label="掛け合いログ" className="arcade-panel mt-3 space-y-1.5 p-2.5">
        {data.logs.length === 0 && <p className="px-2 py-6 text-center text-sm text-[#cbb28a]">ゴングで実況が流れる</p>}
        {data.logs.filter((line) => line.kind !== "postmatch_template").slice(-80).map((line) => (
          <div key={line.id} className={`log-line px-3 py-2 text-sm leading-snug ${logStyle(line)}`}>
            <span className="mr-1.5 text-[10px] tracking-wide text-[#cbb28a]">R{line.round}</span>
            <span className="font-bold">{line.speaker}: </span>
            <span>{line.text}</span>
          </div>
        ))}
      </section>
      {historySection}
      <button type="button" onClick={() => setView(null)} className="arcade-btn-sub mt-3 block w-full px-2 py-2 text-[15px]">
        ← 戻る
      </button>
    </>
  );

  return (
    <div className="arcade-bg min-h-[100dvh] text-[#fff8ea]">
      <SafeAreaTopScrim backgroundColor="#171008" />
      <main className="mx-auto w-full max-w-[520px] px-[10px] pb-safe pt-2">
        <div className="pb-28">
          <div className="mb-1.5 flex items-center gap-2">
            {/* 作戦会議〜対戦中は誤タップ防止のため、直接は出られない。
                離脱は確認を通る「退出」か、タオル投入だけ。 */}
            {live || prematch ? (
              <button
                type="button"
                onClick={() => setConfirmLeave(true)}
                className="arcade-btn-sub shrink-0 px-2.5 py-1 text-[13px]"
              >
                退出
              </button>
            ) : (
              <button
                type="button"
                onClick={leaveRoom}
                className="arcade-btn-sub shrink-0 px-2.5 py-1 text-[13px]"
              >
                ← 部屋一覧
              </button>
            )}
            <span className="min-w-0 flex-1 truncate text-[15px] font-black text-[#ffd75e]">
              {data.room.name}
            </span>
            <span className="shrink-0 rounded-full border border-[#6b4a26] bg-[#2b1c0e] px-2 py-0.5 text-[11px] font-bold text-[#e8d5ae]">
              {myCorner ? `${myCorner === "blue" ? "青" : "赤"}コーナー` : "観戦中"}
              ・{PHASE_LABEL[match.phase] ?? match.phase}
            </span>
          </div>
          {notice && pageKind !== "battle" && pageKind !== "strategy" && (
            <p role="status" className="mb-2 rounded-[10px] bg-[#f5b93f]/15 px-3 py-2 text-center text-sm font-bold text-[#ffd75e]">{notice}</p>
          )}
          {showIntro && myCorner ? (
            <IntroScreen
              key={`${data.room.id}-${myCorner}`}
              roomId={data.room.id}
              side={myCorner}
              corner={corners[myCorner]}
              intro={data.intro ?? { displayName: null, catchphrase: null }}
              onSaved={(d) => {
                apply(d);
                setIntroRoomId(null);
                setNotice("セコンド名と合言葉を保存した。ロビーへ！");
                void queryClient.invalidateQueries({ queryKey: ["rooms"] });
              }}
            />
          ) : pageKind === "lobby" ? lobbyPage
            : pageKind === "strategy" ? strategyPage
            : pageKind === "battle" ? battlePage
            : pageKind === "result" ? resultPage
            : pageKind === "settings" ? settingsPage
            : logPage}
        </div>
      </main>

      {confirmLeave && (live || prematch) && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 pb-safe" role="dialog" aria-modal="true" aria-label="退出の確認">
          <div className="arcade-panel w-full max-w-md px-4 py-4">
            <p className="text-center text-xl text-[#ffd75e]">部屋を出るか？</p>
            <p className="mt-2 text-center text-sm leading-relaxed text-[#e8d5ae]">
              試合はそのまま進むよ。部屋一覧からこの部屋に戻れる。
              {myCorner && live ? "棄権するならタオル投入を使ってね。" : ""}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirmLeave(false)} className="arcade-btn-sub px-3 py-2.5">
                試合に戻る
              </button>
              <button type="button" onClick={leaveRoom} className="arcade-btn px-3 py-2.5">
                退出する
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmTowel && myCorner && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 pb-safe" role="dialog" aria-modal="true" aria-label="タオル投入の確認">
          <div className="arcade-panel w-full max-w-md px-4 py-4">
            <p className="text-center text-xl text-[#ffd75e]">タオルを投げるか？</p>
            <p className="mt-2 text-center text-sm leading-relaxed text-[#e8d5ae]">
              負けになる。{corners[myCorner].museName}の体力は今 {Math.round(match[myCorner].hp)}。
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirmTowel(false)} className="arcade-btn-sub px-3 py-2.5">
                まだ信じる
              </button>
              <button type="button" disabled={towel.isPending} onClick={() => towel.mutate(myCorner)} className="arcade-btn px-3 py-2.5 disabled:opacity-50">
                投げる
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
