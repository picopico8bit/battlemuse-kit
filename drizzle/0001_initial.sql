CREATE TABLE rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_by_muse_id TEXT,
  created_by_name TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE corners (
  id TEXT PRIMARY KEY,
  room_id INTEGER NOT NULL DEFAULT 1,
  side TEXT NOT NULL DEFAULT 'blue',
  registered INTEGER NOT NULL DEFAULT 1,
  owner_name TEXT NOT NULL,
  muse_name TEXT NOT NULL,
  personality_key TEXT NOT NULL,
  personality_label TEXT NOT NULL,
  tone TEXT NOT NULL,
  catchphrase TEXT NOT NULL,
  relationship_profile TEXT,
  mode TEXT NOT NULL,
  muse_id TEXT,
  avatar_blob_key TEXT,
  pose_idle_blob_key TEXT,
  pose_punch_blob_key TEXT,
  pose_hit_blob_key TEXT,
  pose_down_blob_key TEXT,
  pose_victory_blob_key TEXT,
  pose_body_blob_key TEXT,
  pose_upper_blob_key TEXT,
  pose_guard_blob_key TEXT,
  face_glare_blob_key TEXT,
  face_win_blob_key TEXT,
  face_lose_blob_key TEXT,
  chibi_blob_key TEXT,
  avatar_hash TEXT,
  avatar_description TEXT,
  pose_status TEXT NOT NULL DEFAULT 'none',
  pose_source TEXT,
  pose_avatar_hash TEXT,
  pose_error TEXT,
  pose_started_at INTEGER,
  pose_token_hash TEXT,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  kos INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX corners_room_idx ON corners (room_id, side);
--> statement-breakpoint
CREATE TABLE match_state (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL DEFAULT 1,
  phase TEXT NOT NULL,
  round INTEGER NOT NULL DEFAULT 1,
  exchange INTEGER NOT NULL DEFAULT 1,
  blue_hp REAL NOT NULL DEFAULT 100,
  blue_stamina REAL NOT NULL DEFAULT 100,
  blue_mental REAL NOT NULL DEFAULT 70,
  blue_score REAL NOT NULL DEFAULT 0,
  blue_downs INTEGER NOT NULL DEFAULT 0,
  blue_buff INTEGER NOT NULL DEFAULT 0,
  blue_buff_cooldown_left_ms INTEGER NOT NULL DEFAULT 0,
  red_hp REAL NOT NULL DEFAULT 100,
  red_stamina REAL NOT NULL DEFAULT 100,
  red_mental REAL NOT NULL DEFAULT 70,
  red_score REAL NOT NULL DEFAULT 0,
  red_downs INTEGER NOT NULL DEFAULT 0,
  red_buff INTEGER NOT NULL DEFAULT 0,
  red_buff_cooldown_left_ms INTEGER NOT NULL DEFAULT 0,
  winner TEXT,
  finish_reason TEXT,
  decisive TEXT,
  quote TEXT,
  last_event TEXT,
  event_seq INTEGER NOT NULL DEFAULT 0,
  match_id INTEGER NOT NULL DEFAULT 0,
  crowd REAL NOT NULL DEFAULT 50,
  speed REAL NOT NULL DEFAULT 1,
  paused INTEGER NOT NULL DEFAULT 0,
  deadline_at INTEGER,
  next_tick_at INTEGER,
  pause_phase_remaining INTEGER,
  pause_tick_remaining INTEGER,
  blue_last_order_at INTEGER,
  red_last_order_at INTEGER,
  blue_cooldown_ms INTEGER NOT NULL DEFAULT 4000,
  red_cooldown_ms INTEGER NOT NULL DEFAULT 4000,
  phase_left_ms INTEGER NOT NULL DEFAULT 60000,
  last_advance_at INTEGER,
  blue_x REAL NOT NULL DEFAULT 34,
  red_x REAL NOT NULL DEFAULT 66,
  blue_tactic TEXT NOT NULL DEFAULT 'none',
  red_tactic TEXT NOT NULL DEFAULT 'none',
  blue_tactic_left_ms INTEGER NOT NULL DEFAULT 0,
  red_tactic_left_ms INTEGER NOT NULL DEFAULT 0,
  blue_tactic_from_voice INTEGER NOT NULL DEFAULT 0,
  red_tactic_from_voice INTEGER NOT NULL DEFAULT 0,
  blue_cooldown_left_ms INTEGER NOT NULL DEFAULT 1000,
  red_cooldown_left_ms INTEGER NOT NULL DEFAULT 1000,
  blue_think_left_ms INTEGER NOT NULL DEFAULT 0,
  red_think_left_ms INTEGER NOT NULL DEFAULT 0,
  blue_second_time REAL NOT NULL DEFAULT 70,
  red_second_time REAL NOT NULL DEFAULT 70,
  blue_forced_punch TEXT,
  red_forced_punch TEXT,
  slowmo_corner TEXT,
  slowmo_until_at INTEGER,
  slowmo_voice INTEGER NOT NULL DEFAULT 0,
  typing_blue_since_at INTEGER,
  typing_red_since_at INTEGER,
  ai_shout_left_ms INTEGER NOT NULL DEFAULT 6000,
  down_left_ms INTEGER NOT NULL DEFAULT 0,
  down_decide_left_ms INTEGER NOT NULL DEFAULT 0,
  down_side TEXT,
  down_cause TEXT,
  down_attacker TEXT,
  down_punch_kind TEXT,
  down_support_mental REAL NOT NULL DEFAULT 0,
  down_shout_count INTEGER NOT NULL DEFAULT 0,
  down_ai_shout_left_ms INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE pending_orders (
  room_id INTEGER NOT NULL DEFAULT 1,
  corner TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  intent TEXT NOT NULL,
  round INTEGER NOT NULL,
  exchange INTEGER NOT NULL,
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, corner)
);
--> statement-breakpoint
CREATE TABLE match_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL DEFAULT 1,
  round INTEGER NOT NULL,
  exchange INTEGER NOT NULL,
  kind TEXT NOT NULL,
  corner TEXT,
  speaker TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX match_logs_room_idx ON match_logs (room_id, id);
--> statement-breakpoint
CREATE TABLE app_settings (
  id INTEGER PRIMARY KEY,
  partner_auto_join INTEGER NOT NULL DEFAULT 1,
  partner_agent_match_id INTEGER,
  partner_agent_room_id INTEGER,
  partner_agent_status TEXT NOT NULL DEFAULT 'idle',
  partner_agent_task_id TEXT,
  partner_agent_started_at INTEGER,
  partner_agent_error TEXT,
  partner_agent_token_hash TEXT,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE partner_impressions (
  room_id INTEGER NOT NULL DEFAULT 1,
  match_id INTEGER NOT NULL,
  corner TEXT NOT NULL DEFAULT 'blue',
  muse_name TEXT,
  text TEXT NOT NULL,
  chat_sent INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, match_id, corner)
);
--> statement-breakpoint
CREATE TABLE owner_display_names (
  identity TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  catchphrase TEXT,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE match_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL DEFAULT 1,
  match_id INTEGER,
  blue_muse TEXT NOT NULL,
  red_muse TEXT NOT NULL,
  winner_name TEXT NOT NULL,
  winner_corner TEXT NOT NULL,
  result TEXT NOT NULL,
  decisive TEXT NOT NULL,
  quote TEXT NOT NULL,
  rounds INTEGER NOT NULL,
  finished_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX match_history_room_idx ON match_history (room_id, id);
