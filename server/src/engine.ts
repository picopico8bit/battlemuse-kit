// BATTLEMUSE 試合エンジン — セコンド指示システム のシステムを数値ごと移植。
//
// セコンド指示システム (旧エンジン) の実数値:
//   体力100 / スタミナ100 / メンタル70、コーナー30秒
//   ラウンド間回復 HP+6・スタミナ+12
//   1ラウンドは90秒×3（本物のMuseが考えてセリフ・指示を返す余裕を作る
//   ため60秒から延長）。長くなった分、通常パンチのダメージは約0.62倍に
//   落として決着ペースを維持する（シミュレーション300試合×2でKO約50%・
//   判定約50%・平均ダウン2.4回に調整）。必殺は10〜15と相対的に重く残す。
//   ダメージ表: ジャブ0.9〜1.65(命中72%) 右2.5〜4.0(58%) ボディ1.75〜3.0(64%,
//     相手スタミナ追加-6.5) アッパー2.0〜3.1(58%、通常攻撃としても出る)
//     カウンター・アッパー3.1〜5.0(82%)、ガード時×0.35。
//   技選択は重み配分（ジャブ/右中心、ボディ・アッパー各15〜20%）で、
//     セコンドが「ボディ」「アッパー」と叫んだ技は次のパンチで確実に出る。
//   手数: パンチ別クールダウン制 ジャブ1.15秒・右2.1秒・ボディ1.8秒・
//     カウンター2.2秒（各×rand0.85〜1.25、不発時は0.55〜1.25秒で再判断）
//   戦術の自律切り替え1.6〜3.2秒、戦術持続1.8〜3.6秒、
//     音声指示の戦術持続は指示の長さで2〜9秒、ラウンド間作戦は開始時9秒
//   セコンドタイム（ボイスメーター）: 対戦版向けに増量した資源プール型
//     0〜100・開始70。スローモーション中は実時間1秒あたり8消費、
//     常時回復+1.6/試合内秒。ボーナス: 回避/ガード成功+5、ダメージ5.2以上の
//     クリーンヒット+8、的確な指示が伝わると+12。叫ぶと全消費する型は廃止し、
//     喋った長さだけ減る。短い叫びを繰り返せるのがこのシステムの肝。
//   スローモーション: 対戦版では弱めの時間倍率0.45倍で試合時計が緩む。発動は
//     マイクが実際に聞き始めた時点から指示解釈中まで、ゲージ0で自動解除。
//     自由文の「叫ぶ」も短時間スローモーション＋長さに応じた消費。
//     どちらのセコンドが叫んでも同じ時計が緩む（両者共通の時間）。
//     相手側にも同じセコンドタイム資源を持たせ、代役は性格なりに
//     消費・回復する。
//   スタミナ: パンチ・移動・被弾で削れる。回復は通常時+0.65/秒と鈍く、
//     守りの戦術（ガード・クリンチ・後退・鼓舞）で最大+5/秒だが、
//     スタミナ15未満では息が戻りにくく下限付近に留まりやすい。
//     ガス欠（スタミナ5以下）で命中を受けると技・ダメージに応じた
//     確率でHPが残っていてもダウンする。ダウンはリアル10カウントで、
//     カウント中はラウンド時計・攻防・メーター消費を止め、ダウン側
//     セコンドの声かけでメンタルが上がって立ち上がりやすくなる。
//   判定: スコア差 + (HP差×0.35)、絶対値2.5未満ドロー。
//
// このモジュールは SDK に依存しない純粋な状態遷移で、actions.ts が
// DB 行との変換・ログ保存・戦績記録を担う。シミュレーション検証も
// このファイルを直接 import して回せる。

export type Side = "blue" | "red";
export type Tactic =
  | "jab" | "straight" | "body" | "upper" | "guard" | "retreat" | "advance"
  | "circle" | "clinch" | "counter" | "encourage" | "none";
export type PunchKind = "jab" | "straight" | "body" | "upper" | "counter" | "special";

/** 必殺技名（性格ごと）。相手Muse登録時も性格から決まる。 */
export const SPECIAL_NAMES: Record<string, string> = {
  partner: "全開ラッシュ",
  calculator: "計算完了の一撃",
  berserker: "猪突猛進・爆裂拳",
  trickster: "幻影ステップ裏拳",
  craftsman: "一打入魂・職人拳",
  balanced: "渾身の一撃",
};
export function specialNameOf(personalityKey: string): string {
  return SPECIAL_NAMES[personalityKey] ?? "渾身の一撃";
}

export const TOTAL_ROUNDS = 3;
// 応援フレーズバフ: 次に当たる一撃が1.35倍。連呼が最適解にならないよう、
// 一度発動したら試合内時間20秒は再発動しない（クールダウン中・
// バフ保持中の応援フレーズはメンタル+2の励ましだけ）。両コーナー共通。
export const CATCHPHRASE_BUFF_MULT = 1.35;
export const CATCHPHRASE_COOLDOWN_MS = 20_000;
export const ROUND_MS = 90_000;
export const CORNER_MS = 30_000;
export const SLOWMO_RATE = 0.45;
export const SECOND_TIME_MAX = 100;
export const SECOND_TIME_START = 70;
export const SECOND_TIME_DRAIN_PER_REAL_SEC = 8;
export const SECOND_TIME_REGEN_PER_GAME_SEC = 1.6;
export const BONUS_AVOID = 5;
export const BONUS_CLEAN_HIT = 8;
export const BONUS_APT_ORDER = 12;
export const DOWN_COUNT_MS = 10_000;
// 立ち上がり判定が判明する残り時間の範囲（実時間ms）。ダウンごとに
// この範囲から引き、カウント8〜10あたりで「立った／まだ立てない」が
// 分かる。立てない場合はそのまま10まで数えてKO。
export const DOWN_DECIDE_LEFT_MIN_MS = 600;
export const DOWN_DECIDE_LEFT_MAX_MS = 2_800;
export const DOWN_SUPPORT_MENTAL_CAP = 18;
export const DOWN_SUPPORT_MAX_SHOUTS = 3;
// ガス欠の閾値。5以下で命中を受けると確率ダウン（下限の駆け引き用）
export const STAMINA_EXHAUSTED_AT = 5;

export const TACTIC_LABEL: Record<Tactic, string> = {
  jab: "ジャブ", straight: "右ストレート", body: "ボディ", upper: "アッパー", guard: "ガード",
  retreat: "後退", advance: "前進", circle: "回り込み", clinch: "クリンチ",
  counter: "カウンター待ち", encourage: "鼓舞", none: "自律",
};

// ---------- 性格プリセット ----------
export interface Personality {
  key: string;
  label: string;
  tone: string;
  power: number; // 攻撃倍率
  guardMul: number; // 被ダメ倍率（小さいほど硬い）
  heart: number; // ダウンから立ち上がる粘り
  shoutChance: number; // AIセコンド代役の叫び頻度（高いほど間隔が短い）
  drift: Partial<Record<Tactic, { to: Tactic; chance: number }>>;
  aiWeights: Partial<Record<Tactic, number>>;
  lines: { interpret: string[]; taunt: string[]; hurt: string[]; win: string[]; lose: string[] };
}

export const PERSONALITIES: Record<string, Personality> = {
  partner: {
    key: "partner", label: "熱血相棒", tone: "フランクで熱い。応援フレーズで燃える",
    power: 1.05, guardMul: 1.0, heart: 0.75, shoutChance: 0.6,
    drift: { guard: { to: "advance", chance: 0.22 }, retreat: { to: "advance", chance: 0.15 } },
    aiWeights: { advance: 4, straight: 3, body: 2, upper: 2, jab: 2, counter: 1, guard: 1, circle: 1 },
    lines: {
      interpret: ["了解！届いてる！", "任せろ！", "よし、行くぞ！"],
      taunt: ["どうした、その程度か！", "声がある間は負けねえ！", "もっと来い！"],
      hurt: ["効いてねえ！", "まだ立ってる！"],
      win: ["やったぞ相棒！"],
      lose: ["すまねえ…次は返す！"],
    },
  },
  calculator: {
    key: "calculator", label: "鉄壁の計算屋", tone: "冷静沈着。数字で試合を読む",
    power: 0.98, guardMul: 0.9, heart: 0.55, shoutChance: 0.45,
    drift: { advance: { to: "counter", chance: 0.2 }, straight: { to: "counter", chance: 0.15 } },
    aiWeights: { jab: 4, straight: 2, body: 2, upper: 1, counter: 2, guard: 1, circle: 2 },
    lines: {
      interpret: ["計算通り。", "悪くない手だ。", "最適解でいく。"],
      taunt: ["3手前から読めてた。", "計算は負けない。"],
      hurt: ["想定内だ。", "誤差だ、まだ誤差。"],
      win: ["証明完了。"],
      lose: ["計算が狂った…。"],
    },
  },
  berserker: {
    key: "berserker", label: "猪突猛進", tone: "考える前に殴る。守りを知らない",
    power: 1.12, guardMul: 1.08, heart: 0.85, shoutChance: 0.85,
    drift: { guard: { to: "advance", chance: 0.45 }, retreat: { to: "advance", chance: 0.35 }, counter: { to: "advance", chance: 0.3 } },
    aiWeights: { advance: 6, body: 3, upper: 2, straight: 3, counter: 1, jab: 1 },
    lines: {
      interpret: ["うおおお！行く行く行く！", "守り？知らん！殴る！", "指示？聞こえた！たぶん！"],
      taunt: ["逃げるなあああ！", "拳で語れ！拳で！"],
      hurt: ["痛え！でも楽しい！", "もっと殴れ！まだ足りん！"],
      win: ["勝った！殴り勝った！"],
      lose: ["まだ…殴り足りて…ない…。"],
    },
  },
  trickster: {
    key: "trickster", label: "トリックスター", tone: "飄々と舞う。指示の裏をかくのが好き",
    power: 0.98, guardMul: 0.95, heart: 0.6, shoutChance: 0.55,
    drift: { straight: { to: "circle", chance: 0.25 }, guard: { to: "counter", chance: 0.25 }, body: { to: "straight", chance: 0.2 } },
    aiWeights: { jab: 4, circle: 2, straight: 2, counter: 1, body: 1, upper: 2, guard: 1 },
    lines: {
      interpret: ["ふふ、その手ね。", "舞ってみせるよ。", "乗った。"],
      taunt: ["あれ？どこ殴ってるの？", "ねえ、今の見えた？"],
      hurt: ["おっと、これは予想外。", "いたっ…やるじゃない。"],
      win: ["勝ちは勝ち。"],
      lose: ["あらら、捕まっちゃった。"],
    },
  },
  craftsman: {
    key: "craftsman", label: "静かな職人", tone: "無口で正確。ボディをコツコツ刻む",
    power: 1.0, guardMul: 0.94, heart: 0.7, shoutChance: 0.3,
    drift: { encourage: { to: "body", chance: 0.2 } },
    aiWeights: { body: 4, jab: 3, straight: 2, upper: 1, guard: 1, counter: 1, circle: 1 },
    lines: {
      interpret: ["…ああ。", "仕事を始める。", "承知。"],
      taunt: ["…次で崩れる。", "呼吸が、乱れてきたな。"],
      hurt: ["…まだ、削れる。", "問題ない。"],
      win: ["仕事、終わり。"],
      lose: ["…腕が、足りなかった。"],
    },
  },
  balanced: {
    key: "balanced", label: "バランス型", tone: "素直に指示を聞く万能型",
    power: 1.0, guardMul: 1.0, heart: 0.65, shoutChance: 0.5,
    drift: {},
    aiWeights: { jab: 3, advance: 2, straight: 2, body: 2, upper: 2, counter: 1, guard: 1, circle: 1 },
    lines: {
      interpret: ["了解！", "その通りにいく！"],
      taunt: ["まだまだここからだ！"],
      hurt: ["大丈夫、まだ立てる！"],
      win: ["勝てた！"],
      lose: ["負けた…次は返す。"],
    },
  },
};

export function personalityOf(key: string): Personality {
  return PERSONALITIES[key] ?? PERSONALITIES.balanced!;
}

// ---------- 状態 ----------
export interface FighterState {
  x: number; // 6..94 リング位置（間合い計算用）
  hp: number;
  stamina: number;
  mental: number;
  score: number;
  downs: number;
  buff: boolean;
  buffCooldownLeftMs: number; // 応援フレーズバフの再発動まで（試合内時間）
  tactic: Tactic;
  tacticLeftMs: number;
  tacticFromVoice: boolean;
  cooldownLeftMs: number; // 次のパンチ判断まで（試合内時間）
  thinkLeftMs: number; // 次の自律戦術切り替えまで
  guarding: boolean;
  // セコンドが叫んだ技（ボディ/アッパー等）。次のパンチで確実に出す。
  // 出すまで保持し、別の指示が来たら上書き／解除される。
  forcedPunch: PunchKind | null;
  secondTime: number; // セコンドタイム資源 0..100
}

export interface CornerConfig {
  ownerName: string;
  museName: string;
  catchphrase: string;
  personalityKey: string;
  mode: string; // blue: owner / red: ai_standin | waiting | connected
}

export interface EngineState {
  phase: string; // lobby | fighting | corner_time | finished
  round: number;
  phaseLeftMs: number; // 試合内時間の残り
  blue: FighterState;
  red: FighterState;
  crowd: number;
  speed: number;
  slowmoCorner: Side | null;
  slowmoUntilRealMs: number | null; // 実時間の期限
  slowmoVoice: boolean; // マイク聞き取りセッション中か
  aiShoutLeftMs: number; // AI代役の次の叫びまで（試合内時間）
  downLeftMs: number; // リアル10カウントの残り（実時間）
  downDecideLeftMs: number; // 立ち上がり判定が判明する残り時間。0=判定済み（立てない）
  downSide: Side | null;
  downCause: "hp" | "stamina" | null;
  downAttacker: Side | null;
  downPunchKind: PunchKind | null;
  downSupportMental: number; // このカウントで声かけにより上がったメンタル合計
  downShoutCount: number;
  downAiShoutLeftMs: number; // 代役セコンドの次の声かけまで（実時間）
  exchange: number; // パンチ総数カウンタ
  winner: Side | "draw" | null;
  finishReason: string | null;
  decisive: string | null;
}

export interface EngineEvent {
  kind: string; // order | interpret | commentary | taunt | system | result
  corner: Side | null;
  speaker: string;
  text: string;
}

/** パンチ1打分の判定。通信が遅れて複数打まとめて届いても、
 * クライアントが1打ずつ順に再生できるよう順序付きで返す。 */
export interface PunchEvent {
  side: Side;
  kind: PunchKind;
  damage: number;
  blocked: boolean;
  miss: boolean;
  down: boolean;
}

export interface PunchSummary {
  bluePunch: PunchKind | null;
  redPunch: PunchKind | null;
  blueDamage: number; // 青が与えたダメージ合計（この前進分）
  redDamage: number;
  blueDown: boolean;
  redDown: boolean;
  blueDrifted: boolean;
  redDrifted: boolean;
  blueMiss: boolean; // 青のパンチが空振りした
  redMiss: boolean;
  blueBlocked: boolean; // 青がガードで受けた
  redBlocked: boolean;
  blueSpecial: boolean; // 青が必殺技を放った
  redSpecial: boolean;
  punches: number;
  blueCounts: Record<PunchKind, number>; // 技別使用回数（頻度検証用）
  redCounts: Record<PunchKind, number>;
}

export function emptyPunchCounts(): Record<PunchKind, number> {
  return { jab: 0, straight: 0, body: 0, upper: 0, counter: 0, special: 0 };
}

export function emptyPunchSummary(): PunchSummary {
  return {
    bluePunch: null, redPunch: null, blueDamage: 0, redDamage: 0,
    blueDown: false, redDown: false, blueDrifted: false, redDrifted: false,
    blueMiss: false, redMiss: false, blueBlocked: false, redBlocked: false,
    blueSpecial: false, redSpecial: false,
    punches: 0,
    blueCounts: emptyPunchCounts(), redCounts: emptyPunchCounts(),
  };
}

export function mergeSummary(into: PunchSummary, from: PunchSummary): void {
  into.bluePunch = from.bluePunch ?? into.bluePunch;
  into.redPunch = from.redPunch ?? into.redPunch;
  into.blueDamage += from.blueDamage;
  into.redDamage += from.redDamage;
  into.blueDown = into.blueDown || from.blueDown;
  into.redDown = into.redDown || from.redDown;
  into.blueDrifted = into.blueDrifted || from.blueDrifted;
  into.redDrifted = into.redDrifted || from.redDrifted;
  into.blueMiss = into.blueMiss || from.blueMiss;
  into.redMiss = into.redMiss || from.redMiss;
  into.blueBlocked = into.blueBlocked || from.blueBlocked;
  into.redBlocked = into.redBlocked || from.redBlocked;
  into.blueSpecial = into.blueSpecial || from.blueSpecial;
  into.redSpecial = into.redSpecial || from.redSpecial;
  into.punches += from.punches;
  for (const k of ["jab", "straight", "body", "upper", "counter", "special"] as PunchKind[]) {
    into.blueCounts[k] += from.blueCounts[k];
    into.redCounts[k] += from.redCounts[k];
  }
}

export function makeFighter(x: number): FighterState {
  return {
    x, hp: 100, stamina: 100, mental: 70, score: 0, downs: 0, buff: false,
    buffCooldownLeftMs: 0,
    tactic: "none", tacticLeftMs: 0, tacticFromVoice: false,
    cooldownLeftMs: 1000, thinkLeftMs: 0, guarding: false, forcedPunch: null,
    secondTime: SECOND_TIME_START,
  };
}

export function newEngineState(): EngineState {
  return {
    phase: "lobby", round: 1, phaseLeftMs: ROUND_MS,
    blue: makeFighter(34), red: makeFighter(66),
    crowd: 55, speed: 1,
    slowmoCorner: null, slowmoUntilRealMs: null, slowmoVoice: false,
    aiShoutLeftMs: 6000, downLeftMs: 0, downDecideLeftMs: 0, downSide: null, downCause: null,
    downAttacker: null, downPunchKind: null, downSupportMental: 0,
    downShoutCount: 0, downAiShoutLeftMs: 0, exchange: 0,
    winner: null, finishReason: null, decisive: null,
  };
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}
function rand(lo: number, hi: number): number {
  return lo + Math.random() * (hi - lo);
}
export function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)] ?? arr[0]!;
}
export function other(side: Side): Side {
  return side === "blue" ? "red" : "blue";
}
export function gapOf(s: EngineState): number {
  return Math.abs(s.red.x - s.blue.x);
}

/** 現在の時計倍率（試合内秒 / 実秒）。 */
export function clockRate(s: EngineState, nowRealMs: number): number {
  if (s.downSide !== null && s.downLeftMs > 0) return 0;
  const slow = s.slowmoCorner !== null
    && s[s.slowmoCorner].secondTime > 0
    && (s.slowmoUntilRealMs === null || nowRealMs < s.slowmoUntilRealMs);
  return s.speed * (slow ? SLOWMO_RATE : 1);
}
export function slowmoActive(s: EngineState, nowRealMs: number): boolean {
  if (s.downSide !== null && s.downLeftMs > 0) return false;
  return s.slowmoCorner !== null
    && s[s.slowmoCorner].secondTime > 0
    && (s.slowmoUntilRealMs === null || nowRealMs < s.slowmoUntilRealMs);
}

// ---------- 指示の解釈 ----------
export function parseTactic(text: string): Tactic {
  const t = text.trim();
  if (/カウンター|合わせ|返せ|返し|誘/.test(t)) return "counter";
  if (/クリンチ|抱え|組め|しがみ/.test(t)) return "clinch";
  if (/アッパー|顎|あご|突き上げ|下から/.test(t)) return "upper";
  if (/ボディ|腹|脇腹|肝臓|下を/.test(t)) return "body";
  if (/ジャブ|左で|左を|左！|左!/.test(t)) return "jab";
  if (/回れ|回り|足を使|ステップ|サークル/.test(t)) return "circle";
  if (/下が|離れ|逃げ|距離を取|距離をあけ/.test(t)) return "retreat";
  if (/守|ガード|耐え|固め|受け|ブロック/.test(t)) return "guard";
  if (/休|回復|息を整|整え|温存|落ち着/.test(t)) return "retreat";
  if (/頑張|大丈夫|信じ|気合|燃え|行ける/.test(t)) return "encourage";
  if (/右|ストレート|ぶち込|一発/.test(t)) return "straight";
  return "advance";
}

/** 指示の長さで戦術持続 2〜9秒（セコンド指示システム）。 */
export function tacticDurationSec(text: string): number {
  return clamp(2 + text.trim().length * 0.3, 2, 9);
}

/** 自由文の叫びのスローモーション実時間（長さに応じた消費）。 */
export function shoutSlowmoMs(text: string): number {
  return Math.round(clamp(420 + text.trim().length * 45, 500, 2400));
}

function driftTactic(tactic: Tactic, p: Personality, mental: number): { tactic: Tactic; drifted: boolean } {
  const d = p.drift[tactic];
  if (!d) return { tactic, drifted: false };
  const chance = d.chance * (mental < 40 ? 1.6 : mental > 80 ? 0.5 : 1);
  if (Math.random() < chance) return { tactic: d.to, drifted: true };
  return { tactic, drifted: false };
}

/**
 * 叫ばれた指示を相棒へ適用する。的確な指示（状況に合った手）が
 * 伝わるとセコンドタイム+12（対戦版向けに増量）。
 */
/** 戦術がそのまま技になるもの（叫んだら次のパンチで確実に出る）。 */
export function punchKindOfTactic(tactic: Tactic): PunchKind | null {
  return tactic === "jab" || tactic === "straight" || tactic === "body" || tactic === "upper"
    ? tactic : null;
}

export type BuffState = "activated" | "active" | "cooldown" | null;

/**
 * 応援フレーズバフの発動判定。バフ保持中は上書き・延長せず、クールダウン中は
 * 再発動しない。どちらも励ましとしてメンタルは少しだけ上がる。
 */
export function tryCatchphraseBuff(
  f: FighterState, mentalGain = 8,
): { state: Exclude<BuffState, null>; cooldownLeftMs: number } {
  if (f.buff) {
    f.mental = clamp(f.mental + Math.min(2, mentalGain), 0, 100);
    return { state: "active", cooldownLeftMs: Math.max(0, f.buffCooldownLeftMs) };
  }
  if (f.buffCooldownLeftMs > 0) {
    f.mental = clamp(f.mental + Math.min(2, mentalGain), 0, 100);
    return { state: "cooldown", cooldownLeftMs: f.buffCooldownLeftMs };
  }
  f.buff = true;
  f.buffCooldownLeftMs = CATCHPHRASE_COOLDOWN_MS;
  f.mental = clamp(f.mental + mentalGain, 0, 100);
  return { state: "activated", cooldownLeftMs: f.buffCooldownLeftMs };
}

export function applyOrder(
  s: EngineState, side: Side, tactic: Tactic, durationSec: number,
  catchphraseShout: boolean, cfg: Record<Side, CornerConfig>,
): { applied: Tactic; drifted: boolean; apt: boolean; buffState: BuffState; buffCooldownLeftMs: number } {
  const f = s[side];
  const foe = s[other(side)];
  if (s.downSide !== null) {
    // カウント中の戦術指示は効かない。ダウン側は applyDownSupport が正。
    return {
      applied: f.tactic, drifted: false, apt: false,
      buffState: null, buffCooldownLeftMs: Math.max(0, f.buffCooldownLeftMs),
    };
  }
  const p = personalityOf(cfg[side].personalityKey);
  const d = driftTactic(tactic, p, f.mental);
  f.tactic = d.tactic;
  f.tacticLeftMs = clamp(durationSec, 2, 9) * 1000;
  f.tacticFromVoice = true;
  // 「ボディ！」「アッパー！」と叫んだ技は次のパンチで確実に出す。
  // 性格でずれた場合はずれた先の技（返事で分かる）。守りの指示は解除。
  f.forcedPunch = punchKindOfTactic(d.tactic);
  f.cooldownLeftMs = Math.min(f.cooldownLeftMs, 250);
  let buffState: BuffState = null;
  let buffCooldownLeftMs = Math.max(0, f.buffCooldownLeftMs);
  if (catchphraseShout) {
    const buff = tryCatchphraseBuff(f, 8);
    buffState = buff.state;
    buffCooldownLeftMs = buff.cooldownLeftMs;
  }
  const foeAttacking = foe.tactic === "advance" || foe.tactic === "straight"
    || foe.tactic === "body" || foe.tactic === "upper";
  let apt = false;
  if ((tactic === "guard" || tactic === "retreat" || tactic === "clinch" || tactic === "counter") && foeAttacking) apt = true;
  if ((tactic === "straight" || tactic === "body" || tactic === "upper" || tactic === "advance") && foe.hp < 40) apt = true;
  if ((tactic === "body" || tactic === "upper") && foe.guarding) apt = true;
  if (tactic === "clinch" && (f.stamina < 35 || f.hp < 40)) apt = true;
  if (tactic === "encourage" && f.mental < 45) apt = true;
  if (tactic === "jab" && gapOf(s) > 20) apt = true;
  if (apt && !d.drifted) {
    f.secondTime = clamp(f.secondTime + BONUS_APT_ORDER, 0, SECOND_TIME_MAX);
    f.mental = clamp(f.mental + 1, 0, 100);
  }
  return {
    applied: d.tactic, drifted: d.drifted, apt: apt && !d.drifted,
    buffState, buffCooldownLeftMs,
  };
}

/**
 * スローモーション開始。ゲージが空なら始まらない（叫び自体は通る）。
 * どちらのセコンドが叫んでも同じ時計が緩み、消費は叫んだ側の資源から。
 */
export function startSlowmo(s: EngineState, side: Side, untilRealMs: number, voice: boolean): boolean {
  if (s.phase !== "fighting" || s.downSide !== null) return false;
  if (s[side].secondTime <= 0) return false;
  s.slowmoCorner = side;
  s.slowmoUntilRealMs = untilRealMs;
  s.slowmoVoice = voice;
  return true;
}
export function endSlowmo(s: EngineState): void {
  s.slowmoCorner = null;
  s.slowmoUntilRealMs = null;
  s.slowmoVoice = false;
}

// ---------- 自律戦術 ----------
function pickWeighted(weights: Partial<Record<Tactic, number>>): Tactic {
  const entries = Object.entries(weights).filter(([, w]) => (w ?? 0) > 0) as [Tactic, number][];
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  if (total <= 0) return "advance";
  let roll = Math.random() * total;
  for (const [k, w] of entries) { roll -= w; if (roll <= 0) return k; }
  return "advance";
}

function autonomousThink(s: EngineState, side: Side, cfg: Record<Side, CornerConfig>, dtSec: number): void {
  const f = s[side];
  f.thinkLeftMs -= dtSec * 1000;
  if (f.thinkLeftMs > 0 || f.tacticLeftMs > 0) return;
  f.thinkLeftMs = rand(1600, 3200);
  const p = personalityOf(cfg[side].personalityKey);
  const foe = s[other(side)];
  const roll = Math.random();
  if (f.hp < 32 && roll < (p.key === "berserker" ? 0.15 : 0.38)) {
    f.tactic = Math.random() < 0.5 ? "guard" : "retreat";
  } else if (f.stamina < 18 && roll < 0.58) {
    f.tactic = pickWeighted({ retreat: 3, guard: 3, clinch: 2, circle: 1 });
  } else if (foe.stamina <= STAMINA_EXHAUSTED_AT && roll < 0.5) {
    // 相手がガス欠なら畳みかける。ダウン確率が一番高い局面。
    f.tactic = pickWeighted({ advance: 3, body: 2, upper: 2, straight: 2 });
  } else if (foe.hp < 35 && roll < 0.45) {
    f.tactic = pickWeighted({ advance: 3, straight: 2, body: 1, upper: 2 });
  } else {
    f.tactic = pickWeighted(p.aiWeights);
  }
  f.tacticLeftMs = rand(1800, 3600);
  f.tacticFromVoice = false;
}

// AIセコンド代役の叫び。青の指示は一切見ない。
function aiShout(s: EngineState, cfg: Record<Side, CornerConfig>, side: Side = "red"): { text: string; tactic: Tactic } {
  const me = cfg[side];
  const foe = other(side);
  const p = personalityOf(me.personalityKey);
  const weights = { ...p.aiWeights };
  if (s[side].hp < 35) { weights.guard = (weights.guard ?? 0) + 3; weights.retreat = (weights.retreat ?? 0) + 2; }
  if (s[foe].hp < 35) { weights.advance = (weights.advance ?? 0) + 4; weights.straight = (weights.straight ?? 0) + 2; }
  if (s[side].stamina < 30) { weights.retreat = (weights.retreat ?? 0) + 3; weights.clinch = (weights.clinch ?? 0) + 2; }
  if (s[foe].stamina <= STAMINA_EXHAUSTED_AT) { weights.advance = (weights.advance ?? 0) + 4; weights.body = (weights.body ?? 0) + 2; weights.upper = (weights.upper ?? 0) + 2; }
  if (s.round === TOTAL_ROUNDS && s[side].score < s[foe].score) {
    weights.advance = (weights.advance ?? 0) + 3;
    weights.straight = (weights.straight ?? 0) + 2;
  }
  const tactic = pickWeighted(weights);
  const shouts: Record<string, string[]> = {
    jab: ["左だ、左で距離を作れ！", "ジャブを刻め！"],
    straight: ["右だ！ぶち込め！", "今だ、右ストレート！"],
    body: ["ボディだ、下を削れ！", "腹を狙え！"],
    upper: ["アッパーだ、顎を突き上げろ！", "下からアッパー！"],
    guard: ["固めろ、無理するな！", "ガードだ、受け止めろ！"],
    retreat: ["下がれ、距離を取れ！", "息を整えろ、まだ長い！"],
    advance: ["行け！畳みかけろ！", "前へ出ろ、圧をかけろ！"],
    circle: ["足を使え、回れ回れ！", "回り込め、正面に立つな！"],
    clinch: ["クリンチだ、抱えて休め！"],
    counter: ["誘って返せ！", "来るぞ、合わせろ！"],
    encourage: [me.catchphrase ? `「${me.catchphrase}」！` : "行くぞ！", "大丈夫だ、信じろ！"],
    none: ["行け！"],
  };
  return { text: pick(shouts[tactic] ?? shouts.none!), tactic };
}

export function aiCornerAdvice(s: EngineState, cfg: Record<Side, CornerConfig>, side: Side = "red"): string {
  if (s[side].hp < 45) return "深呼吸しろ。ガードを固めて、次はカウンターで返せ。";
  if (s[side].mental < 45) return cfg[side].catchphrase ? `大丈夫だ。「${cfg[side].catchphrase}」、忘れるな。` : "大丈夫だ。信じて行け。";
  return Math.random() < 0.5
    ? "次は作戦を変えるぞ。ボディから崩せ。"
    : "次はアッパーだ。顎を突き上げて主導権を取れ。";
}

// ---------- 試合前の作戦会議（prematch） ----------
/**
 * 作戦会議の言葉を解釈する。戦術キーワードが無い鼓舞だけの言葉は
 * 戦術を強制せず encourage（メンタルだけ）に寄せる。性格による
 * ずれ（反発）もここで決めて、返事とゴング時の適用を一致させる。
 */
export function interpretPlan(
  text: string, personalityKey: string,
): { requested: Tactic; applied: Tactic; drifted: boolean } {
  let requested = parseTactic(text);
  if (requested === "advance"
    && !/前へ|前進|行け|攻め|圧を|畳み|出ろ|踏み込/.test(text)) {
    requested = "encourage";
  }
  if (requested === "encourage" || requested === "none") {
    return { requested, applied: requested, drifted: false };
  }
  const d = driftTactic(requested, personalityOf(personalityKey), 70);
  return { requested, applied: d.tactic, drifted: d.drifted };
}

/** AIセコンド代役の試合前作戦。青の作戦は一切見ずに性格で決める。 */
export function aiPrematchPlan(cfg: Record<Side, CornerConfig>, side: Side = "red"): { text: string; tactic: Tactic } {
  const p = personalityOf(cfg[side].personalityKey);
  const tactic = pickWeighted(p.aiWeights);
  const plans: Record<string, string[]> = {
    jab: ["最初は左だ。ジャブで距離を測ってから入るぞ。"],
    straight: ["入り方？右ストレートを一発、最初にぶち込む。"],
    body: ["ボディから崩す。最初から下を削れ。"],
    upper: ["アッパーを狙え。顎が上がった瞬間に突き上げろ。"],
    guard: ["最初はガードを固めろ。相手の出方を見る。"],
    retreat: ["下がって距離を取れ。焦るな、様子見だ。"],
    advance: ["最初から前へ出ろ。圧をかけて主導権を取れ。"],
    circle: ["足を使って回れ。正面に立たず角度を作れ。"],
    clinch: ["近づいたらクリンチだ。リズムを壊せ。"],
    counter: ["誘って返せ。最初の一発をカウンターで取る。"],
    encourage: [cfg[side].catchphrase ? `大丈夫だ。「${cfg[side].catchphrase}」。信じて行け。` : "大丈夫だ。信じて行け。"],
    none: ["行け。"],
  };
  return { text: pick(plans[tactic] ?? plans.none!), tactic };
}

// ---------- パンチ ----------
const PUNCH: Record<PunchKind, { range: number; damage: [number, number]; stamina: number; cooldown: number; hit: number }> = {
  jab: { range: 20, damage: [0.9, 1.65], stamina: 1.6, cooldown: 1.15, hit: 0.72 },
  straight: { range: 18, damage: [2.5, 4.0], stamina: 4.0, cooldown: 2.1, hit: 0.58 },
  body: { range: 15, damage: [1.75, 3.0], stamina: 3.4, cooldown: 1.8, hit: 0.64 },
  // アッパー: カウンター成功時だけでなく通常の攻撃選択肢としても出る。
  // 威力はボディと右の間、射程は短め・命中は右並み。消費は重い一撃
  // らしく5（右4.0より重く、必殺7より軽い）。カウンター・アッパーも
  // 同じアッパー系で威力・命中とも上なので、安くせず同じ5に揃える
  // （発生は相手の空振り時などに限られ頻度は低い）。
  upper: { range: 16, damage: [2.0, 3.1], stamina: 5.0, cooldown: 2.2, hit: 0.58 },
  counter: { range: 19, damage: [3.1, 5.0], stamina: 5.0, cooldown: 2.2, hit: 0.82 },
  // 必殺技: メーター満タン（100）全消費。威力10〜15はカウンター（3.1〜5.0）の
  // 約3倍でダウンを奪えるが、命中0.78・ガードで命中-0.25＆威力35%・
  // 後退/回り込みで命中-0.16と、相手の状態で回避・軽減され得る。
  special: { range: 26, damage: [10, 15], stamina: 7, cooldown: 2.4, hit: 0.78 },
};
const PUNCH_NAME: Record<PunchKind, string> = {
  jab: "左ジャブ", straight: "右ストレート", body: "ボディ", upper: "アッパー",
  counter: "カウンター・アッパー", special: "必殺技",
};

interface StepCtx {
  cfg: Record<Side, CornerConfig>;
  events: EngineEvent[];
  summary: PunchSummary;
  punchEvents: PunchEvent[];
}

/**
 * ガス欠（スタミナ5以下）で命中を受けたときのダウン確率。
 * 軽いジャブは低く、重い一撃・必殺ほど高い。ガード越しは大きく下がる。
 * スタミナ0で未ガードなら目安: ジャブ約11% / ボディ約22% /
 * 右約26% / アッパー約29% / カウンター約37% / 必殺約69%。
 * スタミナ5ちょうどではその約55%（exhaustion係数0.55）で、ガス欠に
 * 入った瞬間から十分危ない。5以下に追い込んだ側が畳みかける価値を作る。
 * （アッパー消費5化で両者ともガス欠に入りやすくなる分と合わせて、
 * 上げ幅はこの水準に抑えた。シミュレーションは DATA-PLAN 参照。）
 */
export function staminaDownChance(
  kind: PunchKind, damage: number, defenderStamina: number, guarding: boolean,
): number {
  if (defenderStamina > STAMINA_EXHAUSTED_AT || damage <= 0) return 0;
  const base: Record<PunchKind, number> = {
    jab: 0.09, body: 0.18, straight: 0.21, upper: 0.25, counter: 0.31, special: 0.50,
  };
  const exhaustion = Math.max(0.55, 1 - Math.max(0, defenderStamina) * 0.09);
  const chance = (base[kind] + damage * 0.015) * exhaustion * (guarding ? 0.45 : 1);
  return clamp(chance, 0, 0.82);
}

/** カウント8〜10あたりで確定する立ち上がり確率（3回目のダウンは無条件KO）。 */
export function getUpChance(s: EngineState, cfg: Record<Side, CornerConfig>): number {
  if (s.downSide === null) return 0;
  const f = s[s.downSide];
  if (f.downs >= 3) return 0;
  const p = personalityOf(cfg[s.downSide].personalityKey);
  return clamp(p.heart * 0.95 + f.mental / 300 + s.downSupportMental / 700, 0.05, 0.97);
}

export function downCountValue(s: EngineState): number | null {
  if (s.downSide === null || s.downLeftMs <= 0) return null;
  return clamp(11 - Math.ceil(s.downLeftMs / 1000), 1, 10);
}

function startDown(
  s: EngineState, ctx: StepCtx, attackerSide: Side, defenderSide: Side,
  kind: PunchKind, cause: "hp" | "stamina",
): void {
  const attacker = s[attackerSide];
  const defender = s[defenderSide];
  defender.downs += 1;
  attacker.score += 4;
  if (defenderSide === "blue") ctx.summary.blueDown = true; else ctx.summary.redDown = true;
  s.crowd = 100;
  s.downSide = defenderSide;
  s.downCause = cause;
  s.downAttacker = attackerSide;
  s.downPunchKind = kind;
  s.downLeftMs = DOWN_COUNT_MS;
  s.downDecideLeftMs = rand(DOWN_DECIDE_LEFT_MIN_MS, DOWN_DECIDE_LEFT_MAX_MS);
  s.downSupportMental = 0;
  s.downShoutCount = 0;
  // 代役セコンドはカウント中に2回まで声をかける。接続済み相手は本人が叫ぶ。
  s.downAiShoutLeftMs = ctx.cfg[defenderSide].mode === "ai_standin"
    ? rand(1000, 1800) : 0;
  s.blue.forcedPunch = null;
  s.red.forcedPunch = null;
  attacker.tactic = "none";
  attacker.tacticLeftMs = 0;
  attacker.tacticFromVoice = false;
  defender.tactic = "guard";
  defender.tacticLeftMs = 2500;
  defender.tacticFromVoice = false;
  endSlowmo(s);
  const dn = ctx.cfg[defenderSide].museName;
  ctx.events.push({
    kind: "commentary", corner: null, speaker: "実況",
    text: cause === "stamina"
      ? `${dn}ダウン！ガス欠のところへ${PUNCH_NAME[kind]}が入った！レフェリー、10カウント！`
      : `${dn}ダウン！レフェリー、10カウント！`,
  });
  ctx.events.push({
    kind: "commentary", corner: null, speaker: "実況",
    text: `${defenderSide === "blue" ? "青" : "赤"}セコンド、声をかけろ！声がメンタルを押し上げる！`,
  });
}

function clearDown(s: EngineState): void {
  s.downSide = null;
  s.downCause = null;
  s.downAttacker = null;
  s.downPunchKind = null;
  s.downLeftMs = 0;
  s.downDecideLeftMs = 0;
  s.downSupportMental = 0;
  s.downShoutCount = 0;
  s.downAiShoutLeftMs = 0;
}

/** 立ち上がり（カウント8〜10）／KO（10まで数え切った瞬間）を確定する。 */
function resolveDown(s: EngineState, ctx: StepCtx, getsUp: boolean): boolean {
  if (s.downSide === null) return false;
  const defenderSide = s.downSide;
  const attackerSide = s.downAttacker ?? other(defenderSide);
  const cause = s.downCause ?? "hp";
  const kind = s.downPunchKind ?? "straight";
  const support = s.downSupportMental;
  const defender = s[defenderSide];
  const dp = personalityOf(ctx.cfg[defenderSide].personalityKey);
  const dn = ctx.cfg[defenderSide].museName;
  const an = ctx.cfg[attackerSide].museName;
  clearDown(s);
  if (getsUp) {
    if (cause === "hp") defender.hp = 22;
    // スタミナダウンはHPを戻さない。カウントの休息で息だけ整う。
    defender.stamina = Math.max(defender.stamina, 20);
    defender.mental = clamp(defender.mental - (cause === "hp" ? 12 : 8), 0, 100);
    defender.tactic = "guard";
    defender.tacticLeftMs = 2500;
    defender.tacticFromVoice = false;
    defender.cooldownLeftMs = Math.min(defender.cooldownLeftMs, 700);
    s[attackerSide].cooldownLeftMs = Math.max(s[attackerSide].cooldownLeftMs, 700);
    ctx.events.push({
      kind: "commentary", corner: null, speaker: "実況",
      text: support > 0
        ? `${dn}、セコンドの声に引かれて立ち上がった！`
        : `${dn}、カウント10の前に立ち上がった！`,
    });
    ctx.events.push({ kind: "taunt", corner: defenderSide, speaker: dn, text: pick(dp.lines.hurt) });
    return false;
  }
  s.phase = "finished";
  s.winner = attackerSide;
  s.finishReason = "KO";
  s.decisive = cause === "stamina"
    ? `${an}の${PUNCH_NAME[kind]}でガス欠ダウン、10カウントKO`
    : `${an}の${PUNCH_NAME[kind]}でダウン、10カウントKO`;
  endSlowmo(s);
  ctx.events.push({
    kind: "commentary", corner: null, speaker: "実況",
    text: `${dn}、10カウントで立てない！KO！`,
  });
  return true;
}

/**
 * ダウン中の声かけ。ダウン側セコンドだけが効き、メーター消費・
 * スローモーションなし。1回でメンタル約6〜12、合計上限+18・3回まで。
 * 応援フレーズと励ましの言葉は強く効く。
 */
export function applyDownSupport(
  s: EngineState, side: Side, text: string, cfg: Record<Side, CornerConfig>,
): { ok: boolean; mentalGain: number; totalSupport: number; shoutCount: number; capped: boolean } {
  if (s.phase !== "fighting" || s.downSide !== side || s.downLeftMs <= 0) {
    return { ok: false, mentalGain: 0, totalSupport: s.downSupportMental, shoutCount: s.downShoutCount, capped: false };
  }
  if (s.downDecideLeftMs <= 0) {
    // 立ち上がり判定が済んで「立てない」と分かった後。声は届くが
    // メンタルはもう上がらない（10まで数えてKO）。
    return { ok: true, mentalGain: 0, totalSupport: s.downSupportMental, shoutCount: s.downShoutCount, capped: true };
  }
  if (s.downShoutCount >= DOWN_SUPPORT_MAX_SHOUTS || s.downSupportMental >= DOWN_SUPPORT_MENTAL_CAP) {
    return { ok: true, mentalGain: 0, totalSupport: s.downSupportMental, shoutCount: s.downShoutCount, capped: true };
  }
  const t = text.trim();
  let gain = 5 + Math.min(4, t.length * 0.22);
  if ((cfg[side].catchphrase && t.includes(cfg[side].catchphrase)) || /応援フレーズ/.test(t)) gain += 4;
  if (/立て|立てる|大丈夫|信じ|行ける|頑張|燃え|気合|まだ|起き/.test(t)) gain += 2.5;
  gain = Math.min(12, gain, DOWN_SUPPORT_MENTAL_CAP - s.downSupportMental);
  gain = Math.round(gain * 10) / 10;
  s[side].mental = clamp(s[side].mental + gain, 0, 100);
  s.downSupportMental = Math.round((s.downSupportMental + gain) * 10) / 10;
  s.downShoutCount += 1;
  return {
    ok: true, mentalGain: gain, totalSupport: s.downSupportMental,
    shoutCount: s.downShoutCount,
    capped: s.downSupportMental >= DOWN_SUPPORT_MENTAL_CAP || s.downShoutCount >= DOWN_SUPPORT_MAX_SHOUTS,
  };
}

function throwPunch(s: EngineState, ctx: StepCtx, side: Side, kind: PunchKind, isCounterReply = false): void {
  const attacker = s[side];
  const defenderSide = other(side);
  const defender = s[defenderSide];
  const spec = PUNCH[kind];
  const ap = personalityOf(ctx.cfg[side].personalityKey);
  const dp = personalityOf(ctx.cfg[defenderSide].personalityKey);
  const attackerStaminaBefore = attacker.stamina;
  const defenderStaminaBefore = defender.stamina;
  const defenderGuarding = defender.guarding;
  // 疲れているほど次の手が遅い（スタミナ0で約1.33倍）。
  attacker.cooldownLeftMs = spec.cooldown * rand(0.85, 1.25)
    * (1 + Math.max(0, 20 - attackerStaminaBefore) / 60) * 1000;
  attacker.stamina = clamp(attacker.stamina - spec.stamina, 0, 100);
  s.exchange += 1;
  ctx.summary.punches += 1;
  if (side === "blue") { ctx.summary.bluePunch = kind; ctx.summary.blueCounts[kind] += 1; }
  else { ctx.summary.redPunch = kind; ctx.summary.redCounts[kind] += 1; }
  if (kind === "special") {
    if (side === "blue") ctx.summary.blueSpecial = true;
    else ctx.summary.redSpecial = true;
  }
  if (attacker.forcedPunch === kind) attacker.forcedPunch = null;
  const an = ctx.cfg[side].museName;
  const dn = ctx.cfg[defenderSide].museName;
  const g = gapOf(s);
  if (g > spec.range) {
    // 重い技の空振りは余分に息が上がる。
    if (kind !== "jab") attacker.stamina = clamp(attacker.stamina - 1.5, 0, 100);
    ctx.punchEvents.push({ side, kind, damage: 0, blocked: false, miss: true, down: false });
    if (side === "blue") ctx.summary.blueMiss = true; else ctx.summary.redMiss = true;
    if (kind !== "jab" && Math.random() < 0.6) {
      ctx.events.push({ kind: "commentary", corner: null, speaker: "実況", text: `${an}の${PUNCH_NAME[kind]}が空を切った。距離が遠い。` });
    }
    return;
  }
  let hitChance = spec.hit;
  if (defender.guarding) {
    hitChance -= kind === "body" ? 0.18 : kind === "upper" ? 0.30 : kind === "special" ? 0.25 : 0.42;
  }
  if (defender.tactic === "retreat" || defender.tactic === "circle") hitChance -= 0.16;
  if (defender.tactic === "clinch" && g < 11) hitChance -= 0.35;
  if (attackerStaminaBefore < 25) {
    hitChance -= ((25 - attackerStaminaBefore) / 25) * 0.20;
  }
  // ガス欠の選手は足が止まり、かわしにくい。
  if (defenderStaminaBefore <= STAMINA_EXHAUSTED_AT) {
    hitChance += 0.10 * (1 - Math.max(0, defenderStaminaBefore) / (STAMINA_EXHAUSTED_AT + 1));
  }
  hitChance += (attacker.mental - 60) / 400;
  const landed = Math.random() < hitChance;
  if (!landed) {
    ctx.punchEvents.push({
      side, kind, damage: 0, blocked: defender.guarding, miss: !defender.guarding, down: false,
    });
    if (defender.guarding) {
      if (defenderSide === "blue") ctx.summary.blueBlocked = true; else ctx.summary.redBlocked = true;
    } else if (side === "blue") ctx.summary.blueMiss = true; else ctx.summary.redMiss = true;
    // 回避/ガード成功: 守った側のセコンドタイムが少し戻る
    defender.secondTime = clamp(defender.secondTime + BONUS_AVOID, 0, SECOND_TIME_MAX);
    if (defender.tacticFromVoice && (defender.tactic === "guard" || defender.tactic === "counter" || defender.tactic === "retreat")) {
      defender.mental = clamp(defender.mental + 0.6, 0, 100);
    }
    if (!isCounterReply && defender.tactic === "counter" && s.phase === "fighting"
      && Math.random() < 0.55) {
      throwPunch(s, ctx, defenderSide, "counter", true);
      return;
    }
    if (kind === "special" || Math.random() < (kind === "body" || kind === "upper" || kind === "counter" ? 0.75 : 0.3)) {
      ctx.events.push({
        kind: "commentary", corner: null, speaker: "実況",
        text: kind === "special"
          ? defender.guarding
            ? `${dn}、必殺「${specialNameOf(ctx.cfg[side].personalityKey)}」をガードで凌いだ！`
            : `必殺「${specialNameOf(ctx.cfg[side].personalityKey)}」、${dn}がかわした！`
          : defender.guarding
            ? `${dn}、${an}の${PUNCH_NAME[kind]}をガードで受けた！`
            : `${an}の${PUNCH_NAME[kind]}、${dn}がかわした！`,
      });
    }
    return;
  }
  const guardMitigation = defenderGuarding ? 0.35 : 1;
  // 疲れた拳は軽くなる（スタミナ0で0.80倍、30以上で通常）。
  const staminaPower = 0.80 + 0.20 * Math.min(1, attackerStaminaBefore / 30);
  let damage = rand(spec.damage[0], spec.damage[1]) * guardMitigation
    * ap.power * dp.guardMul * staminaPower;
  if (attacker.buff) { damage *= CATCHPHRASE_BUFF_MULT; attacker.buff = false; }
  damage = Math.round(damage * 10) / 10;
  defender.hp = clamp(defender.hp - damage, 0, 100);
  defender.mental = clamp(defender.mental - damage * 0.55, 0, 100);
  attacker.score += damage;
  attacker.mental = clamp(attacker.mental + damage * 0.3, 0, 100);
  // 被弾でも息が上がる。ボディは特にスタミナを削る。
  defender.stamina = clamp(
    defender.stamina - damage * 0.34 - (kind === "body" ? 6.5 : 0), 0, 100,
  );
  if (side === "blue") ctx.summary.blueDamage += damage; else ctx.summary.redDamage += damage;
  s.crowd = clamp(s.crowd + damage * 2.2, 5, 100);
  if (kind === "special") {
    // 必殺は全消費した直後なのでクリーンヒット回復は付けない
    ctx.events.push({
      kind: "commentary", corner: null, speaker: "実況",
      text: defender.guarding
        ? `必殺「${specialNameOf(ctx.cfg[side].personalityKey)}」がガード越しに響く！${dn}、${damage.toFixed(1)}ダメージ！`
        : `必殺「${specialNameOf(ctx.cfg[side].personalityKey)}」炸裂！！${dn}に${damage.toFixed(1)}ダメージ！`,
    });
    if (defender.hp > 0 && Math.random() < 0.6) {
      ctx.events.push({ kind: "taunt", corner: defenderSide, speaker: dn, text: pick(dp.lines.hurt) });
    }
  } else if (damage >= 5.2) {
    attacker.secondTime = clamp(attacker.secondTime + BONUS_CLEAN_HIT, 0, SECOND_TIME_MAX);
    ctx.events.push({
      kind: "commentary", corner: null, speaker: "実況",
      text: `${an}の${PUNCH_NAME[kind]}がクリーンヒット！${dn}が揺れた！`,
    });
    if (defender.hp > 0 && Math.random() < 0.6) {
      ctx.events.push({ kind: "taunt", corner: defenderSide, speaker: dn, text: pick(dp.lines.hurt) });
    }
  } else if (kind === "body" || kind === "upper" || kind === "counter") {
    ctx.events.push({
      kind: "commentary", corner: null, speaker: "実況",
      text: kind === "body" ? `${an}のボディが入った！`
        : kind === "upper" ? `${an}のアッパーが入った！`
          : `${an}のカウンター・アッパーが入った！`,
    });
  } else if (Math.random() < 0.35) {
    ctx.events.push({
      kind: "commentary", corner: null, speaker: "実況",
      text: `${an}の${PUNCH_NAME[kind]}が当たった。`,
    });
  }
  let downed = false;
  if (s.phase === "fighting" && s.downSide === null) {
    const hpDown = defender.hp <= 0;
    const staminaChance = hpDown ? 0 : staminaDownChance(
      kind, damage, defenderStaminaBefore, defenderGuarding,
    );
    if (hpDown || Math.random() < staminaChance) {
      downed = true;
      startDown(s, ctx, side, defenderSide, kind, hpDown ? "hp" : "stamina");
    }
  }
  ctx.punchEvents.push({ side, kind, damage, blocked: false, miss: false, down: downed });
}

export interface SpecialResult {
  ok: boolean;
  name: string;
  damage: number;
  hit: boolean;
  blocked: boolean;
  down: boolean;
  events: EngineEvent[];
  summary: PunchSummary;
  punchEvents: PunchEvent[];
}

/**
 * 必殺技: セコンドタイム満タン（100）のときだけ発動でき、全消費する。
 * 判定は通常パンチと同じ throwPunch を通すので、ガード・後退・
 * 回り込み・クリンチ・スタミナで回避/軽減され得る。バフ（次の一撃
 * 1.35倍）は必殺には乗せず温存する。
 */
export function applySpecial(
  s: EngineState, cfg: Record<Side, CornerConfig>, side: Side,
): SpecialResult {
  const name = specialNameOf(cfg[side].personalityKey);
  const ctx: StepCtx = { cfg, events: [], summary: emptyPunchSummary(), punchEvents: [] };
  const attacker = s[side];
  if (s.phase !== "fighting" || s.downSide !== null || attacker.secondTime < SECOND_TIME_MAX) {
    return {
      ok: false, name, damage: 0, hit: false, blocked: false, down: false,
      events: [], summary: ctx.summary, punchEvents: [],
    };
  }
  attacker.secondTime = 0;
  attacker.mental = clamp(attacker.mental + 6, 0, 100);
  s.crowd = clamp(s.crowd + 25, 5, 100);
  const buff = attacker.buff;
  attacker.buff = false;
  throwPunch(s, ctx, side, "special");
  attacker.buff = buff;
  const first = ctx.punchEvents[0];
  return {
    ok: true,
    name,
    damage: first?.damage ?? 0,
    hit: (first?.damage ?? 0) > 0,
    blocked: first?.blocked ?? false,
    down: first?.down ?? false,
    events: ctx.events,
    summary: ctx.summary,
    punchEvents: ctx.punchEvents,
  };
}

function desiredGap(tactic: Tactic, f: FighterState): number {
  switch (tactic) {
    case "jab": case "circle": return 17;
    case "straight": case "counter": return 14;
    case "body": case "upper": case "advance": return 11;
    case "clinch": return 8;
    case "retreat": return 26;
    case "guard": case "encourage": return 20;
    default: return f.hp < 35 ? 22 : 16;
  }
}

function moveFighter(s: EngineState, side: Side, dtSec: number): void {
  const f = s[side];
  const foe = s[other(side)];
  const dir = side === "blue" ? 1 : -1;
  const g = gapOf(s);
  let want = desiredGap(f.tactic, f);
  if (f.forcedPunch) want = Math.min(want, PUNCH[f.forcedPunch].range - 3);
  const speed = 11 * (side === "blue" ? 1 : 0.95) * (0.55 + f.stamina / 160);
  const beforeX = f.x;
  if (g > want + 1) f.x += dir * speed * dtSec;
  else if (g < want - 1) f.x -= dir * speed * 0.85 * dtSec;
  f.x = clamp(f.x, 8, 92);
  const minSep = 7;
  if (Math.abs(foe.x - f.x) < minSep) {
    f.x = clamp(foe.x - dir * minSep, 8, 92);
  }
  // 足を使った分だけ息が上がる。回り込み・前進は特に消耗する。
  const moved = Math.abs(f.x - beforeX);
  const moveCost = moved * (f.tactic === "circle" || f.tactic === "advance" ? 0.05 : 0.036);
  f.stamina = clamp(f.stamina - moveCost, 0, 100);
}

/**
 * 自律の技選択。ジャブ／右中心は維持しつつ、ボディとアッパーが
 * それぞれ攻撃の15〜20%程度出るよう重みを配分する。戦術は重みを
 * 寄せるだけで固定しない（ボディ戦術でも毎回ボディにはならない）。
 * 射程外の技は候補から外し、届く技の中で選び直す。
 */
function choosePunchKind(f: FighterState, foe: FighterState, gap: number): PunchKind | null {
  const w: Record<PunchKind, number> = { jab: 35, straight: 26, body: 20, upper: 18, counter: 0, special: 0 };
  switch (f.tactic) {
    case "jab": w.jab += 26; break;
    case "straight": w.straight += 26; break;
    case "body": w.body += 34; break;
    case "upper": w.upper += 34; break;
    case "advance": w.straight += 8; w.body += 4; w.upper += 4; break;
    case "circle": w.jab += 14; w.upper += 4; break;
    case "counter": w.jab += 30; break;
    default: break;
  }
  // ガードを固める相手には下（ボディ）と顎（アッパー）で崩しにいく
  if (foe.guarding) { w.body += 10; w.upper += 6; w.jab = Math.max(4, w.jab - 6); }
  if (foe.hp < 35) { w.straight += 8; w.upper += 8; }
  if (f.stamina < 25) { w.jab += 12; w.straight = Math.max(4, w.straight - 8); w.upper = Math.max(4, w.upper - 6); }
  const kinds = (Object.keys(w) as PunchKind[])
    .filter((k) => w[k] > 0 && gap <= PUNCH[k].range + 2);
  const total = kinds.reduce((sum, k) => sum + w[k], 0);
  if (total <= 0) return null;
  let roll = Math.random() * total;
  for (const k of kinds) { roll -= w[k]; if (roll <= 0) return k; }
  return kinds[kinds.length - 1] ?? null;
}

function fighterAct(s: EngineState, ctx: StepCtx, side: Side, dtSec: number): void {
  const f = s[side];
  const foe = s[other(side)];
  f.cooldownLeftMs -= dtSec * 1000;
  f.tacticLeftMs -= dtSec * 1000;
  f.buffCooldownLeftMs = Math.max(0, f.buffCooldownLeftMs - dtSec * 1000);
  if (f.tacticLeftMs <= 0 && f.tactic !== "none") {
    f.tactic = "none";
    f.tacticFromVoice = false;
  }
  f.guarding = f.tactic === "guard" || f.tactic === "counter"
    || (f.tactic === "retreat" && Math.random() < 0.5);

  const recovering = f.tactic === "guard" || f.tactic === "clinch" || f.tactic === "retreat" || f.tactic === "encourage";
  // 通常時の回復は鈍く、守りの戦術でしっかり息が戻る。ただし
  // スタミナ15未満では回復が鈍り（0で+2.25/秒、5で約+3.2/秒）、
  // ガス欠付近から一瞬で逃げ切れない。立て直しには守りの時間が要る。
  const staminaRate = recovering
    ? 5.0 * (0.45 + 0.55 * Math.min(1, f.stamina / 15))
    : 0.65;
  f.stamina = clamp(f.stamina + staminaRate * dtSec, 0, 100);
  if (f.tactic === "clinch" && gapOf(s) < 12) {
    f.mental = clamp(f.mental + 3.2 * dtSec, 0, 100);
    foe.stamina = clamp(foe.stamina - 1.6 * dtSec, 0, 100);
  }
  if (f.tactic === "encourage") f.mental = clamp(f.mental + 6 * dtSec, 0, 100);
  const baseline = 35 + f.hp * 0.45;
  f.mental = clamp(f.mental + (baseline - f.mental) * dtSec * 0.05, 0, 100);

  moveFighter(s, side, dtSec);

  if (s.phase !== "fighting" || s.downSide !== null || f.cooldownLeftMs > 0) return;
  const punchesBefore = ctx.summary.punches;
  const g = gapOf(s);
  const aggression = 0.5 + f.mental / 160;

  // セコンドが叫んだ技は次のパンチで確実に出す。射程に入るまでは
  // 詰めながら短い間隔で再判断し、空振りで消費しない。
  if (f.forcedPunch) {
    if (g <= PUNCH[f.forcedPunch].range) {
      throwPunch(s, ctx, side, f.forcedPunch);
    } else {
      f.cooldownLeftMs = 200;
    }
    return;
  }

  // 守りの戦術では打たない（カウンター待ちは相手の空振りにアッパーで返す）
  if (f.tactic === "guard" || f.tactic === "retreat"
    || f.tactic === "clinch" || f.tactic === "encourage") {
    f.cooldownLeftMs = rand(550, 1250);
    return;
  }
  if (f.tactic === "none" && f.hp < 30 && Math.random() < 0.3) {
    f.tactic = Math.random() < 0.5 ? "guard" : "retreat";
    f.tacticLeftMs = rand(1500, 3000);
    f.cooldownLeftMs = rand(550, 1250);
    return;
  }

  // 判断点ごとに打つかどうか。頻度は従来並み（手数を崩さない）。
  const attemptChance = f.tactic === "jab" || f.tactic === "straight"
    || f.tactic === "body" || f.tactic === "upper" ? 0.9
    : f.tactic === "advance" ? 0.82
      : f.tactic === "circle" ? 0.55
        : f.tactic === "counter" ? 0.1
          : 0.62 * aggression; // none（自律の合間）
  const staminaAttempt = 0.80 + 0.20 * Math.min(1, f.stamina / 25);
  if (Math.random() < attemptChance * staminaAttempt) {
    const kind = choosePunchKind(f, foe, g);
    if (kind) throwPunch(s, ctx, side, kind);
  }
  if (ctx.summary.punches === punchesBefore && f.cooldownLeftMs <= 0) {
    // パンチを出さなかった判断点。次回判断まで 0.55〜1.25秒
    f.cooldownLeftMs = rand(550, 1250);
  }
}

// ---------- 前進 ----------
export type Transition = "roundEnd" | "cornerEnd" | "finished" | null;

export interface AdvanceResult {
  events: EngineEvent[];
  summary: PunchSummary;
  /** この前進で起きたパンチを起きた順に（表示再生用） */
  punchEvents: PunchEvent[];
  transition: Transition;
  consumedRealMs: number;
}

/**
 * 実時間 dtRealMs 分だけ試合を進める。スローモーション中は時計倍率
 * 0.45倍で試合内時間が流れ、叫んだ側のセコンドタイムが実時間
 * 8/秒で減る。フェーズ遷移（ラウンド終了・コーナー終了・試合終了）
 * に当たったらそこで止めて transition を返す（残りは呼び出し側が
 * 遷移処理をしてから再度呼ぶ）。
 */
export function advance(
  s: EngineState, cfg: Record<Side, CornerConfig>,
  dtRealMs: number, startRealMs: number,
): AdvanceResult {
  const ctx: StepCtx = { cfg, events: [], summary: emptyPunchSummary(), punchEvents: [] };
  let remainingRealMs = dtRealMs;
  let nowRealMs = startRealMs;
  let transition: Transition = null;

  while (remainingRealMs > 0 && (s.phase === "fighting" || s.phase === "corner_time")) {
    // リアル10カウント: 実時間で数え、ラウンド時計・攻防・
    // セコンドタイム回復／消費は止める。立ち上がり判定は
    // カウント8〜10あたりで判明し、立てなければ10でKO。
    if (s.phase === "fighting" && s.downSide !== null) {
      endSlowmo(s);
      const chunkRealMs = Math.min(remainingRealMs, 100, Math.max(s.downLeftMs, 0.001));
      s.downLeftMs = Math.max(0, s.downLeftMs - chunkRealMs);
      if (s.downSide !== null && cfg[s.downSide].mode === "ai_standin" && s.downLeftMs > 0) {
        const aiSide = s.downSide;
        s.downAiShoutLeftMs -= chunkRealMs;
        if (s.downAiShoutLeftMs <= 0 && s.downShoutCount < 2) {
          const text = s.downShoutCount === 0
            ? (cfg[aiSide].catchphrase ? `立て！「${cfg[aiSide].catchphrase}」！まだ終わってない！` : "立て！まだ終わってない！")
            : "大丈夫だ、信じろ！起き上がれ！";
          const support = applyDownSupport(s, aiSide, text, cfg);
          s.downAiShoutLeftMs = rand(2600, 3600);
          if (support.mentalGain > 0) {
            ctx.events.push({
              kind: "order", corner: aiSide,
              speaker: `${cfg[aiSide].ownerName}（${aiSide === "blue" ? "青" : "赤"}セコンド）`, text,
            });
            ctx.events.push({
              kind: "interpret", corner: aiSide, speaker: cfg[aiSide].museName,
              text: s.downShoutCount === 1 ? "…聞こえてる！" : "まだ立てる…！",
            });
            ctx.events.push({
              kind: "commentary", corner: null, speaker: "実況",
              text: `${aiSide === "blue" ? "青" : "赤"}セコンドの声で${cfg[aiSide].museName}のメンタル+${support.mentalGain.toFixed(1)}！`,
            });
          }
        }
      }
      remainingRealMs -= chunkRealMs;
      nowRealMs += chunkRealMs;
      if (s.downLeftMs <= 0) {
        // 10まで数え切った。判定済みで立てないことが分かっている
        // 場合も、ここで初めてKOが確定する。
        const finished = resolveDown(s, ctx, false);
        if (finished) {
          transition = "finished";
          break;
        }
      } else if (s.downDecideLeftMs > 0 && s.downLeftMs <= s.downDecideLeftMs) {
        // カウント8〜10あたり: 立ち上がり判定がここで判明する。
        // 声かけで上がったメンタルはこの時点まで効く。
        if (Math.random() < getUpChance(s, ctx.cfg)) {
          resolveDown(s, ctx, true);
        } else {
          s.downDecideLeftMs = 0;
          ctx.events.push({
            kind: "commentary", corner: null, speaker: "実況",
            text: `${ctx.cfg[s.downSide].museName}、まだ立てない…！カウントは進む！`,
          });
        }
      }
      continue;
    }
    // スローモーション期限切れ・ゲージ切れの解除
    if (s.slowmoCorner !== null
      && (s[s.slowmoCorner].secondTime <= 0
        || (s.slowmoUntilRealMs !== null && nowRealMs >= s.slowmoUntilRealMs))) {
      endSlowmo(s);
    }
    const slow = slowmoActive(s, nowRealMs);
    const rate = s.speed * (slow ? SLOWMO_RATE : 1);
    // 刻み: 実時間100ms以下、かつゲージ切れ・スローモーション期限・
    // フェーズ終了を跨がない
    let chunkRealMs = Math.min(remainingRealMs, 100);
    if (slow && s.slowmoCorner !== null) {
      const poolMs = (s[s.slowmoCorner].secondTime / SECOND_TIME_DRAIN_PER_REAL_SEC) * 1000;
      chunkRealMs = Math.min(chunkRealMs, Math.max(poolMs, 0.001));
      if (s.slowmoUntilRealMs !== null) {
        chunkRealMs = Math.min(chunkRealMs, Math.max(s.slowmoUntilRealMs - nowRealMs, 0.001));
      }
    }
    const phaseRealMs = s.phaseLeftMs / rate;
    let hitsPhaseEnd = false;
    if (chunkRealMs >= phaseRealMs) {
      chunkRealMs = Math.max(phaseRealMs, 0.001);
      hitsPhaseEnd = true;
    }
    const gameDtSec = (chunkRealMs * rate) / 1000;

    // 常時回復 +1.6/試合内秒（両コーナー）
    s.blue.secondTime = clamp(s.blue.secondTime + SECOND_TIME_REGEN_PER_GAME_SEC * gameDtSec, 0, SECOND_TIME_MAX);
    s.red.secondTime = clamp(s.red.secondTime + SECOND_TIME_REGEN_PER_GAME_SEC * gameDtSec, 0, SECOND_TIME_MAX);
    if (slow && s.slowmoCorner !== null) {
      const f = s[s.slowmoCorner];
      f.secondTime = clamp(f.secondTime - SECOND_TIME_DRAIN_PER_REAL_SEC * (chunkRealMs / 1000), 0, SECOND_TIME_MAX);
      // ゲージが尽きたら自動解除（回復で微量に戻って再点火しない）
      if (f.secondTime <= 0.01) {
        f.secondTime = 0;
        endSlowmo(s);
      }
    }
    s.phaseLeftMs = Math.max(0, s.phaseLeftMs - gameDtSec * 1000);
    s.crowd = clamp(s.crowd + (50 - s.crowd) * 0.03 * gameDtSec * 10 * 0.1, 5, 100);

    if (s.phase === "fighting") {
      autonomousThink(s, "blue", cfg, gameDtSec);
      autonomousThink(s, "red", cfg, gameDtSec);
      fighterAct(s, ctx, "blue", gameDtSec);
      if (s.phase === "fighting") fighterAct(s, ctx, "red", gameDtSec);

      // AIセコンド代役の叫び（性格なりの間隔。叫ぶと代役側の資源で
      // スローモーションがかかり、同じ時計が緩む）。部屋制では
      // 青・赤どちらが代役でも動く（両方代役なら交互に近い形で抽選）。
      const aiSides = (["blue", "red"] as Side[]).filter((side) => cfg[side].mode === "ai_standin");
      if (s.phase === "fighting" && aiSides.length > 0 && s.downSide === null) {
        s.aiShoutLeftMs -= gameDtSec * 1000;
        // 代役もメーター満タンで必殺技を使う。相手が弱っているときは
        // 叫びの間隔を待たずに狙ってくる。
        const eagerSide = aiSides.find(
          (side) => s[side].secondTime >= SECOND_TIME_MAX
            && s[other(side)].hp < 35 && Math.random() < gameDtSec * 0.3,
        );
        if (s.aiShoutLeftMs <= 0 || eagerSide !== undefined) {
          const aiSide = eagerSide ?? aiSides[Math.floor(Math.random() * aiSides.length)]!;
          const aiLabel = aiSide === "blue" ? "青" : "赤";
          const rp = personalityOf(cfg[aiSide].personalityKey);
          s.aiShoutLeftMs = rand(6000, 11000) / (0.6 + rp.shoutChance)
            / (aiSides.length > 1 ? 1.6 : 1);
          if (s[aiSide].secondTime >= SECOND_TIME_MAX) {
            const spec = applySpecial(s, cfg, aiSide);
            if (spec.ok) {
              mergeSummary(ctx.summary, spec.summary);
              ctx.punchEvents.push(...spec.punchEvents);
              ctx.events.push({
                kind: "order", corner: aiSide,
                speaker: `${cfg[aiSide].ownerName}（${aiLabel}セコンド）`, text: `必殺！${spec.name}`,
              });
              ctx.events.push({
                kind: "interpret", corner: aiSide, speaker: cfg[aiSide].museName,
                text: `必殺「${spec.name}」！`,
              });
              ctx.events.push(...spec.events);
            }
          } else {
            const shout = aiShout(s, cfg, aiSide);
            const catchphraseShout = Boolean(cfg[aiSide].catchphrase) && shout.text.includes(cfg[aiSide].catchphrase);
            const res = applyOrder(s, aiSide, shout.tactic, tacticDurationSec(shout.text), catchphraseShout, cfg);
            if (res.drifted) {
              if (aiSide === "blue") ctx.summary.blueDrifted = true;
              else ctx.summary.redDrifted = true;
            }
            ctx.events.push({
              kind: "order", corner: aiSide,
              speaker: `${cfg[aiSide].ownerName}（${aiLabel}セコンド）`, text: shout.text,
            });
            ctx.events.push({
              kind: "interpret", corner: aiSide, speaker: cfg[aiSide].museName,
              text: res.drifted ? `指示は聞いた。でも今は${TACTIC_LABEL[res.applied]}だ。` : pick(rp.lines.interpret),
            });
            if (res.apt) {
              ctx.events.push({ kind: "commentary", corner: null, speaker: "実況", text: `的確な指示だ。${aiLabel}セコンドタイムが戻った。` });
            }
            if (res.buffState === "activated") {
              ctx.events.push({
                kind: "commentary", corner: null, speaker: "実況",
                text: `${aiLabel}セコンドの応援フレーズ！${cfg[aiSide].museName}の次の一撃が1.35倍！`,
              });
            }
            // 既に相手の声でスローモーション中なら上書きしない（先の声が優先）
            if (s.slowmoCorner === null) {
              startSlowmo(s, aiSide, nowRealMs + chunkRealMs + shoutSlowmoMs(shout.text), false);
            }
          }
        }
      }
      if ((s.phase as string) === "finished") {
        transition = "finished";
        remainingRealMs -= chunkRealMs;
        nowRealMs += chunkRealMs;
        break;
      }
    }

    remainingRealMs -= chunkRealMs;
    nowRealMs += chunkRealMs;

    if (hitsPhaseEnd || s.phaseLeftMs <= 0) {
      if (s.phase === "fighting") {
        if (s.round >= TOTAL_ROUNDS) {
          const diff = (s.blue.score - s.red.score) + (s.blue.hp - s.red.hp) * 0.35;
          s.phase = "finished";
          s.winner = Math.abs(diff) < 2.5 ? "draw" : diff > 0 ? "blue" : "red";
          s.finishReason = "判定";
          s.decisive = `スコア ${Math.round(s.blue.score)} - ${Math.round(s.red.score)} の判定`;
          endSlowmo(s);
          transition = "finished";
        } else {
          s.phase = "corner_time";
          s.phaseLeftMs = CORNER_MS;
          s.blue.forcedPunch = null;
          s.red.forcedPunch = null;
          s.blue.x = 22; s.red.x = 78;
          s.blue.stamina = clamp(s.blue.stamina + 12, 0, 100);
          s.red.stamina = clamp(s.red.stamina + 12, 0, 100);
          s.blue.hp = clamp(s.blue.hp + 6, 0, 100);
          s.red.hp = clamp(s.red.hp + 6, 0, 100);
          endSlowmo(s);
          ctx.events.push({
            kind: "system", corner: null, speaker: "実況",
            text: `ゴング！第${s.round}ラウンド終了。セコンドタイム30秒、短い一言で相棒を立て直せ。`,
          });
          transition = "roundEnd";
        }
        break;
      }
      if (s.phase === "corner_time") {
        transition = "cornerEnd";
        break;
      }
    }
  }

  ctx.summary.blueDamage = Math.round(ctx.summary.blueDamage * 10) / 10;
  ctx.summary.redDamage = Math.round(ctx.summary.redDamage * 10) / 10;
  return {
    events: ctx.events,
    summary: ctx.summary,
    punchEvents: ctx.punchEvents,
    transition,
    consumedRealMs: dtRealMs - remainingRealMs,
  };
}

/** コーナー終了後、次のラウンドを開始する（作戦は9秒持続）。 */
export function startNextRound(
  s: EngineState, cfg: Record<Side, CornerConfig>,
  nextTactics: Partial<Record<Side, Tactic | null>>,
  events: EngineEvent[],
): void {
  clearDown(s);
  s.round += 1;
  s.phase = "fighting";
  s.phaseLeftMs = ROUND_MS;
  s.blue.x = 34; s.red.x = 66;
  s.blue.cooldownLeftMs = Math.min(s.blue.cooldownLeftMs, 1000);
  s.red.cooldownLeftMs = Math.min(s.red.cooldownLeftMs, 1000);
  s.aiShoutLeftMs = rand(5000, 9000);
  for (const side of ["blue", "red"] as Side[]) {
    const t = nextTactics[side];
    if (t && t !== "none") {
      s[side].tactic = t;
      s[side].tacticLeftMs = 9000;
      s[side].tacticFromVoice = true;
      s[side].forcedPunch = punchKindOfTactic(t);
    }
  }
  events.push({
    kind: "system", corner: null, speaker: "実況",
    text: `第${s.round}ラウンド開始！ゴング！`,
  });
  void cfg;
}

// ---------- リザルトのセコンド同士の挨拶（AIセコンド代役の返事） ----------
// リザルトのやり取りはMuse同士ではなくセコンド同士。赤が本物の相手接続時は
// 相手セコンドが自分の画面から送る。赤がAI代役のときだけ、AIセコンド代役が
// 性格に合った短い返事を返す（再戦を聞かれたら応じる等）。定型のMuse同士
// やり取りはもう生成しない。
type GreetingIntent = "rematch" | "thanks" | "greeting" | "praise" | "goodbye" | "question" | "default";

const AI_SECOND_REPLIES: Record<string, Record<GreetingIntent, string[]>> = {
  calculator: {
    rematch: ["もちろん。再戦の計算はもう終わってる。『もう一度』を押してくれ", "いいだろう。次は誤差ごと潰す。もう一度いこう"],
    thanks: ["こちらこそ。いいデータが取れた", "礼を言うのはこちらだ。いい試合だった"],
    greeting: ["お疲れさま。数字以上に熱い試合だった", "ああ、お疲れさま。次もよろしく"],
    praise: ["認めよう、そっちも強かった", "計算を狂わせる強さだった。見事だ"],
    goodbye: ["ああ、またな。次は勝率を逆転させる", "了解。またリングで会おう"],
    question: ["答えはリングの上だ。もう一度確かめるか？", "いい質問だ。次の一戦で証明しよう"],
    default: ["ああ、いい試合だった。次もよろしく", "受け取った。次に会うときはもっと仕上げてくる"],
  },
  berserker: {
    rematch: ["おう！まだ殴り足りねえ。『もう一度』押せ！", "もちろん！逃げるなよ、もう一回だ！"],
    thanks: ["おう、こちらこそだ！熱かったぜ", "礼なんかいい。拳で語り合えたな！"],
    greeting: ["お疲れ！いい拳だったぜ", "おう！身体は大丈夫か？次も全力だ"],
    praise: ["へへ、そっちこそ強かったぜ！", "認める。次はもっと前に出る！"],
    goodbye: ["おう、またな！次も逃げるなよ", "ああ！また殴り合おうぜ"],
    question: ["考えるより殴る！もう一回やれば分かる", "答えは拳だ。次で見せてやる"],
    default: ["おう！いい試合だったな", "ああ、次も真正面から来い！"],
  },
  trickster: {
    rematch: ["もちろん。次は新しい手品を用意するよ。『もう一度』どうぞ", "いいよ。次はもっと驚かせる"],
    thanks: ["こちらこそ。楽しかったよ", "ふふ、ありがとう。いい踊りだったね"],
    greeting: ["お疲れさま。楽しめた？", "やあ、お疲れさま。次もよろしくね"],
    praise: ["ありがとう。そっちの読みも鋭かったよ", "ふふ、認めてくれるんだ。次は裏をかくよ"],
    goodbye: ["またね。次は見えない一手で", "バイバイ。次に会うのが楽しみだよ"],
    question: ["答えはリングで見せよう", "ふふ、いい質問。リングで答えるよ"],
    default: ["うん、いい試合だったね", "受け取ったよ。次も楽しもう"],
  },
  craftsman: {
    rematch: ["もちろん。腕を磨いて戻る。『もう一度』を押してくれ", "いいだろう。次こそ仕上げる"],
    thanks: ["こちらこそ。いい仕事ができた", "礼を言う。いい試合だった"],
    greeting: ["お疲れさま。いい一戦だった", "ああ、お疲れさま。次もよろしく"],
    praise: ["ありがたい。そっちの腕も確かだった", "認めよう。次はもっと仕上げてくる"],
    goodbye: ["ああ、またな。腕を磨いて待つ", "了解。またリングで"],
    question: ["答えは次の一打で示そう。もう一度やるか", "いい問いだ。仕上げて答える"],
    default: ["ああ、いい試合だった", "受け取った。次もよろしく"],
  },
  balanced: {
    rematch: ["もちろん！『もう一度』を押してくれ", "いいよ、もう一回やろう"],
    thanks: ["こちらこそ、ありがとう。いい試合だった", "ありがとう！楽しかったよ"],
    greeting: ["お疲れさま！いい試合だったね", "お疲れさま。次もよろしく"],
    praise: ["ありがとう。そっちも強かったよ", "うれしいな。次もいい試合にしよう"],
    goodbye: ["またね！次もよろしく", "ああ、またリングで会おう"],
    question: ["うーん、もう一回やれば分かるかも？", "いい質問だね。次で確かめよう"],
    default: ["うん、いい試合だったね", "受け取ったよ。次もよろしく"],
  },
};

export function aiSecondGreetingReply(
  personalityKey: string, text: string, replyIndex: number,
): string {
  const intent: GreetingIntent = /まだやる|もう一回|もう一度|もう1回|再戦|リベンジ|やるか|やろう|続けよう/.test(text)
    ? "rematch"
    : /ありがとう|サンキュー|感謝/.test(text)
      ? "thanks"
      : /またね|じゃあね|バイバイ|さようなら|おやすみ|また今度/.test(text)
        ? "goodbye"
        : /強かった|すご|凄|いい試合|ナイス|上手|うまかった|見事|楽しかった/.test(text)
          ? "praise"
          : /おつかれ|お疲れ|こんにちは|こんばんは|よろしく|はじめまして|どうも/.test(text)
            ? "greeting"
            : /[？?]|ですか|どう思う/.test(text)
              ? "question"
              : "default";
  const table = AI_SECOND_REPLIES[personalityKey] ?? AI_SECOND_REPLIES.balanced!;
  const options = table[intent];
  return options[Math.abs(replyIndex) % options.length] ?? options[0]!;
}

// ---------- 古い部屋の自動掃除（判定だけ。DB操作は actions.ts） ----------
// サーバーはホストのスペースなので、放置部屋が無限に溜まらない
// ようにする。相手待ちのまま7日、試合終了後（および両コーナー参加中の
// まま未開始のロビー）30日動きがなければ掃除対象。試合中・作戦会議中は
// 絶対に対象外（例外の部屋は無い）。
// 部屋数は上限50で、上限時は古い放置部屋から
// 掃除して新規作成を許可する（actions.ts の createRoom）。
export const ROOM_LIMIT = 50;
export const WAITING_ROOM_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const FINISHED_ROOM_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface RoomCleanupInput {
  phase: string;
  cornerModes: string[];
  lastActivityAt: number;
}

/** 掃除までの猶予。null は「絶対に消さない」（試合中・不明フェーズ）。 */
export function roomCleanupTtlMs(input: RoomCleanupInput): number | null {
  if (input.phase === "prematch" || input.phase === "fighting"
    || input.phase === "corner_time") return null;
  if (input.phase === "finished") return FINISHED_ROOM_TTL_MS;
  if (input.phase === "lobby") {
    const waiting = input.cornerModes.some(
      (mode) => mode === "empty" || mode === "waiting",
    );
    return waiting ? WAITING_ROOM_TTL_MS : FINISHED_ROOM_TTL_MS;
  }
  return null;
}

export function isRoomExpired(input: RoomCleanupInput, now: number): boolean {
  const ttl = roomCleanupTtlMs(input);
  return ttl !== null && now - input.lastActivityAt >= ttl;
}

/** 上限到達時に古い順で掃除してよい部屋か（期限前でも可。試合中は不可）。 */
export function isRoomSweepable(input: RoomCleanupInput): boolean {
  return roomCleanupTtlMs(input) !== null;
}
