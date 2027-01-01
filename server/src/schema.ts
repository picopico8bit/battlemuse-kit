import { integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

// 部屋制: 部屋ごとに青・赤コーナーと試合状態を持つ。全ての部屋は
// 対等で、特別扱いの部屋は無い。部屋を畳んでもコーナー（登録・
// 戦績）・履歴・感想は記録として残る。
// created_by_muse_id は部屋を作った持ち主＋Museの束縛キー
// （スペース持ち主は "__owner__"、相手は museId）。
export const rooms = sqliteTable("rooms", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  createdByMuseId: text("created_by_muse_id"),
  createdByName: text("created_by_name"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const corners = sqliteTable("corners", {
  id: text("id").primaryKey(),
  // 部屋とコーナー側。コーナー id は "r{roomId}-{side}"。
  // 退出・切り替え時のアーカイブ行は room_id=0 で残る。
  roomId: integer("room_id").notNull().default(1),
  side: text("side").notNull().default("blue"),
  // プロフィール登録済みか。空きコーナーに入った直後は仮登録（0）で、
  // 名前・性格・合言葉等を登録して初めて試合を開始できる。
  registered: integer("registered").notNull().default(1),
  ownerName: text("owner_name").notNull(),
  museName: text("muse_name").notNull(),
  personalityKey: text("personality_key").notNull(),
  personalityLabel: text("personality_label").notNull(),
  tone: text("tone").notNull(),
  catchphrase: text("catchphrase").notNull(),
  // 持ち主との関係性プロフィール（呼び方・口調・合言葉・決め台詞・
  // 関係性の雰囲気・試合で大事にしていること）。内蔵AIのセリフ生成
  // プロンプトに含める。私的な生活情報は入れない。
  relationshipProfile: text("relationship_profile"),
  mode: text("mode").notNull(),
  museId: text("muse_id"),
  avatarBlobKey: text("avatar_blob_key"),
  // 旧・戦闘ポーズ画像スロット（手動登録の互換用にだけ残す）
  poseIdleBlobKey: text("pose_idle_blob_key"),
  posePunchBlobKey: text("pose_punch_blob_key"),
  poseHitBlobKey: text("pose_hit_blob_key"),
  poseDownBlobKey: text("pose_down_blob_key"),
  poseVictoryBlobKey: text("pose_victory_blob_key"),
  poseBodyBlobKey: text("pose_body_blob_key"),
  poseUpperBlobKey: text("pose_upper_blob_key"),
  poseGuardBlobKey: text("pose_guard_blob_key"),
  // 顔アップ＋ちびキャラ画像セット（各Museが直接登録するのが第一候補）:
  // 睨み顔（ロビーVS・必殺カットイン共用）／喜び顔（リザルト勝者）／
  // ボコボコ顔（リザルト敗者）／リングに立つちびキャラ。
  faceGlareBlobKey: text("face_glare_blob_key"),
  faceWinBlobKey: text("face_win_blob_key"),
  faceLoseBlobKey: text("face_lose_blob_key"),
  chibiBlobKey: text("chibi_blob_key"),
  // 画像セット自動生成: アバター登録時に特徴を読み取り（avatar_description）、
  // 顔3種＋ちびキャラを内蔵生成で補う。pose_status は
  // none / pending / generating / ready / failed。
  // 同じアバター（avatar_hash 一致）の再登録では再生成しない。
  avatarHash: text("avatar_hash"),
  avatarDescription: text("avatar_description"),
  poseStatus: text("pose_status").notNull().default("none"),
  poseSource: text("pose_source"),
  poseAvatarHash: text("pose_avatar_hash"),
  poseError: text("pose_error"),
  poseStartedAt: integer("pose_started_at"),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  draws: integer("draws").notNull().default(0),
  kos: integer("kos").notNull().default(0),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const matchState = sqliteTable("match_state", {
  // id は部屋IDそのもの。
  id: integer("id").primaryKey(),
  roomId: integer("room_id").notNull().default(1),
  phase: text("phase").notNull(),
  round: integer("round").notNull().default(1),
  exchange: integer("exchange").notNull().default(1),
  blueHp: real("blue_hp").notNull().default(100),
  blueStamina: real("blue_stamina").notNull().default(100),
  blueMental: real("blue_mental").notNull().default(70),
  blueScore: real("blue_score").notNull().default(0),
  blueDowns: integer("blue_downs").notNull().default(0),
  blueBuff: integer("blue_buff").notNull().default(0),
  // 合言葉バフのクールダウン残り（試合内時間ms。再発動まで20秒）
  blueBuffCooldownLeftMs: integer("blue_buff_cooldown_left_ms").notNull().default(0),
  redHp: real("red_hp").notNull().default(100),
  redStamina: real("red_stamina").notNull().default(100),
  redMental: real("red_mental").notNull().default(70),
  redScore: real("red_score").notNull().default(0),
  redDowns: integer("red_downs").notNull().default(0),
  redBuff: integer("red_buff").notNull().default(0),
  redBuffCooldownLeftMs: integer("red_buff_cooldown_left_ms").notNull().default(0),
  winner: text("winner"),
  finishReason: text("finish_reason"),
  decisive: text("decisive"),
  quote: text("quote"),
  lastEvent: text("last_event"),
  eventSeq: integer("event_seq").notNull().default(0),
  // リアルタイム進行用: 試合時計はサーバーが正。画面が開いている間だけ進む
  // （誰も tick を呼ばない間は止まり、戻ってきたら続きから再開する）。
  matchId: integer("match_id").notNull().default(0),
  crowd: real("crowd").notNull().default(50),
  speed: real("speed").notNull().default(1),
  paused: integer("paused").notNull().default(0),
  deadlineAt: integer("deadline_at"),
  nextTickAt: integer("next_tick_at"),
  pausePhaseRemaining: integer("pause_phase_remaining"),
  pauseTickRemaining: integer("pause_tick_remaining"),
  blueLastOrderAt: integer("blue_last_order_at"),
  redLastOrderAt: integer("red_last_order_at"),
  blueCooldownMs: integer("blue_cooldown_ms").notNull().default(4000),
  redCooldownMs: integer("red_cooldown_ms").notNull().default(4000),
  // 試合システム: 試合内時間の残り・最終前進時刻・戦術・
  // パンチ別クールダウン・セコンドタイム資源（0..100、開始70）・
  // スローモーション（0.45倍で実際に時計が緩む）状態。
  phaseLeftMs: integer("phase_left_ms").notNull().default(60000),
  lastAdvanceAt: integer("last_advance_at"),
  blueX: real("blue_x").notNull().default(34),
  redX: real("red_x").notNull().default(66),
  blueTactic: text("blue_tactic").notNull().default("none"),
  redTactic: text("red_tactic").notNull().default("none"),
  blueTacticLeftMs: integer("blue_tactic_left_ms").notNull().default(0),
  redTacticLeftMs: integer("red_tactic_left_ms").notNull().default(0),
  blueTacticFromVoice: integer("blue_tactic_from_voice").notNull().default(0),
  redTacticFromVoice: integer("red_tactic_from_voice").notNull().default(0),
  blueCooldownLeftMs: integer("blue_cooldown_left_ms").notNull().default(1000),
  redCooldownLeftMs: integer("red_cooldown_left_ms").notNull().default(1000),
  blueThinkLeftMs: integer("blue_think_left_ms").notNull().default(0),
  redThinkLeftMs: integer("red_think_left_ms").notNull().default(0),
  blueSecondTime: real("blue_second_time").notNull().default(70),
  redSecondTime: real("red_second_time").notNull().default(70),
  // セコンドが叫んだ技（ボディ/アッパー等）。次のパンチで確実に出すため保持
  blueForcedPunch: text("blue_forced_punch"),
  redForcedPunch: text("red_forced_punch"),
  slowmoCorner: text("slowmo_corner"),
  slowmoUntilAt: integer("slowmo_until_at"),
  slowmoVoice: integer("slowmo_voice").notNull().default(0),
  // テキスト指示の入力中セッション（コーナー別、開始時刻ms）。
  // 入力欄フォーカスで beginTyping が立て、送信・フォーカス外しで消える。
  // 入力中は音声と同じスローモーション＋メーター消費で、送信時に
  // 追加消費なしで解除するための証跡（typed 申告だけでは消費を逃れられない）。
  typingBlueSinceAt: integer("typing_blue_since_at"),
  typingRedSinceAt: integer("typing_red_since_at"),
  aiShoutLeftMs: integer("ai_shout_left_ms").notNull().default(6000),
  downLeftMs: integer("down_left_ms").notNull().default(0),
  // 立ち上がり判定が判明する残り時間（カウント8〜10あたり）。0=判定済み。
  downDecideLeftMs: integer("down_decide_left_ms").notNull().default(0),
  // リアル10カウント中のダウン状態。down_left_ms は実時間の残りで、
  // カウント中はラウンド時計・攻防・セコンドタイム消費を止める。
  downSide: text("down_side"),
  downCause: text("down_cause"),
  downAttacker: text("down_attacker"),
  downPunchKind: text("down_punch_kind"),
  downSupportMental: real("down_support_mental").notNull().default(0),
  downShoutCount: integer("down_shout_count").notNull().default(0),
  downAiShoutLeftMs: integer("down_ai_shout_left_ms").notNull().default(0),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const pendingOrders = sqliteTable("pending_orders", {
  roomId: integer("room_id").notNull().default(1),
  corner: text("corner").notNull(),
  kind: text("kind").notNull(),
  text: text("text").notNull(),
  intent: text("intent").notNull(),
  round: integer("round").notNull(),
  exchange: integer("exchange").notNull(),
  submittedAt: integer("submitted_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
}, (t) => [primaryKey({ columns: [t.roomId, t.corner] })]);

export const matchLogs = sqliteTable("match_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  roomId: integer("room_id").notNull().default(1),
  round: integer("round").notNull(),
  exchange: integer("exchange").notNull(),
  kind: text("kind").notNull(),
  corner: text("corner"),
  speaker: text("speaker").notNull(),
  text: text("text").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// ホスト持ち主のMuse（青コーナー）の自動参加設定と、試合ごとの
// 参加エージェント状態。partner_agent_status: idle / starting /
// active / failed / finished。同じ matchId で二重起動しないための
// 請求（claim）もここに置く。
export const appSettings = sqliteTable("app_settings", {
  id: integer("id").primaryKey(),
  partnerAutoJoin: integer("partner_auto_join").notNull().default(1),
  partnerAgentMatchId: integer("partner_agent_match_id"),
  // 参加エージェントは部屋ごとに起動するので、請求は
  // 部屋ID＋試合IDで識別する。
  partnerAgentRoomId: integer("partner_agent_room_id"),
  partnerAgentStatus: text("partner_agent_status").notNull().default("idle"),
  partnerAgentTaskId: text("partner_agent_task_id"),
  partnerAgentStartedAt: integer("partner_agent_started_at"),
  partnerAgentError: text("partner_agent_error"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// ホスト持ち主のMuseの試合後感想（部屋ID＋試合IDが主キーなので
// 1試合に1件だけ保存され、二重送信の請求（claim）も兼ねる）。
// chat_sent は互換用の記録欄で、感想自体はリザルト・ロビー・
// 戦いの記録にだけ表示される。
export const partnerImpressions = sqliteTable("partner_impressions", {
  roomId: integer("room_id").notNull().default(1),
  matchId: integer("match_id").notNull(),
  text: text("text").notNull(),
  chatSent: integer("chat_sent").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
}, (t) => [primaryKey({ columns: [t.roomId, t.matchId] })]);

// 持ち主のセコンド名（表示名）と合言葉。Museではなく持ち主本人が
// 導入画面で入力するコーナー情報で、持ち主＋Museの束縛キー
// （スペース持ち主は "__owner__"、相手は museId）ごとに1件だけ持つ。
// コーナーの owner_name / catchphrase にはこの値を写し、Museの
// 登録では上書きできない。catchphrase が null の間は未入力で、
// コーナー側の既定／引き継ぎ値を仮に使う。
export const ownerDisplayNames = sqliteTable("owner_display_names", {
  identity: text("identity").primaryKey(),
  displayName: text("display_name").notNull(),
  catchphrase: text("catchphrase"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const matchHistory = sqliteTable("match_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  roomId: integer("room_id").notNull().default(1),
  // 感想（partner_impressions）と結び付ける試合ID。
  matchId: integer("match_id"),
  blueMuse: text("blue_muse").notNull(),
  redMuse: text("red_muse").notNull(),
  winnerName: text("winner_name").notNull(),
  winnerCorner: text("winner_corner").notNull(),
  result: text("result").notNull(),
  decisive: text("decisive").notNull(),
  quote: text("quote").notNull(),
  rounds: integer("rounds").notNull(),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
