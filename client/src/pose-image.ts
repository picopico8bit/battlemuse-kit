// 登録画像（顔・ちび全身・アバター）の表示前処理。ロビーVS・
// カットイン・リザルト（App）と試合中ドットミニキャラ（iso-arena）で共用する。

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

export function processPoseImage(src: string): Promise<string | null> {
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

