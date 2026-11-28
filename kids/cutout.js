// 종이 그림 사진에서 "종이(배경)"를 지우고 그림만 남기는 함수.
// 브라우저(스캔 화면)와 Node(테스트) 둘 다에서 쓸 수 있게 순수 함수로 작성.
//
// 비유: 하얀 종이 위 낙서만 가위로 오려내는 일.
//  1) 종이 색 추정: 사진을 작은 칸으로 나눠 칸마다 "가장 밝은 쪽 색"을 종이 색으로 본다
//     (그림자 때문에 종이 밝기가 위치마다 달라도 버틴다).
//  2) 종이 색과 많이 다른 픽셀 = 그림.
//  3) 색연필 결 사이 빈틈을 메우고, 테두리 안쪽 빈 곳(색칠 안 한 몸통)도 채운다.
//  4) 너무 작은 점과 사진 가장자리에 붙은 것(책상, 종이 끝)은 버린다.
//  5) 흰 스티커 테두리를 둘러서 어떤 화면 위에서도 잘 보이게 한다.
(function (root) {
  function cutout(src, opts) {
    opts = opts || {};
    const W = src.width, H = src.height, px = src.data;
    const N = W * H;
    const strength = opts.strength == null ? 1 : opts.strength; // 0.5(약하게) ~ 1.5(세게)

    // 1) 종이 색 추정 (칸 크기 B)
    const B = Math.max(8, Math.round(Math.max(W, H) / 28));
    const gw = Math.ceil(W / B), gh = Math.ceil(H / B);
    const bg = new Float32Array(gw * gh * 3);
    const lum = new Float32Array(N);
    for (let i = 0; i < N; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      const xs = gx * B, ys = gy * B, xe = Math.min(W, xs + B), ye = Math.min(H, ys + B);
      const ls = [];
      for (let y = ys; y < ye; y++) for (let x = xs; x < xe; x++) ls.push(y * W + x);
      ls.sort((a, b) => lum[a] - lum[b]);
      // 밝은 쪽 상위 15% 평균
      const from = Math.floor(ls.length * 0.85);
      let r = 0, g = 0, b = 0, n = 0;
      for (let k = from; k < ls.length; k++) { const i = ls[k]; r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; n++; }
      const o = (gy * gw + gx) * 3; bg[o] = r / n; bg[o + 1] = g / n; bg[o + 2] = b / n;
    }
    // 칸 전체가 그림으로 덮인 경우를 대비해 주변 칸과 비교해 밝은 값으로 보정 (3x3 최대값)
    const bg2 = new Float32Array(bg.length);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      let best = -1, bo = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = gx + dx, y = gy + dy; if (x < 0 || y < 0 || x >= gw || y >= gh) continue;
        const o = (y * gw + x) * 3, l = bg[o] + bg[o + 1] + bg[o + 2];
        if (l > best) { best = l; bo = o; }
      }
      const o = (gy * gw + gx) * 3;
      bg2[o] = bg[bo]; bg2[o + 1] = bg[bo + 1]; bg2[o + 2] = bg[bo + 2];
    }

    // 1-1) 종이 확인 (얼굴 사진 등 종이가 아닌 사진 거르기)
    //  종이 그림이라면 사진의 대부분 칸에서 "밝고 색이 거의 없는" 종이 바탕이 보여야 한다.
    //  얼굴·사람·풍경 사진은 이 조건을 통과하지 못한다.
    if (!opts.skipPaperCheck) {
      let paper = 0;
      for (let k = 0; k < gw * gh; k++) {
        const r = bg2[k * 3], g = bg2[k * 3 + 1], b = bg2[k * 3 + 2];
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        if (l > 125 && Math.max(r, g, b) - Math.min(r, g, b) < 50) paper++;
      }
      const paperRatio = paper / (gw * gh);
      if (paperRatio < 0.6) return { ok: false, notPaper: true, paperRatio, reason: '종이 그림만 올릴 수 있어요. 흰 종이가 화면에 꽉 차게 그림만 찍어 주세요.' };
    }

    // 2) 종이와의 차이 계산 (칸 사이는 부드럽게 보간)
    const diff = new Float32Array(N);
    for (let y = 0; y < H; y++) {
      const fy = Math.min(gh - 1, Math.max(0, y / B - 0.5)), y0 = Math.floor(fy), y1 = Math.min(gh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < W; x++) {
        const fx = Math.min(gw - 1, Math.max(0, x / B - 0.5)), x0 = Math.floor(fx), x1 = Math.min(gw - 1, x0 + 1), tx = fx - x0;
        const i = y * W + x;
        let dd = 0, dc = 0;
        const c = [0, 0, 0];
        for (let ch = 0; ch < 3; ch++) {
          const a = bg2[(y0 * gw + x0) * 3 + ch] * (1 - tx) + bg2[(y0 * gw + x1) * 3 + ch] * tx;
          const b = bg2[(y1 * gw + x0) * 3 + ch] * (1 - tx) + bg2[(y1 * gw + x1) * 3 + ch] * tx;
          c[ch] = a * (1 - ty) + b * ty;
        }
        const bl = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
        dd = Math.max(0, bl - lum[i]); // 종이보다 어두운 정도
        // 색 차이(종이 밝기로 정규화한 색상 차이) → 연한 노랑/하늘색도 잡는다
        const k = bl > 1 ? lum[i] / bl : 1;
        for (let ch = 0; ch < 3; ch++) dc = Math.max(dc, Math.abs(px[i * 4 + ch] - c[ch] * k));
        diff[i] = dd + dc * 1.2;
      }
    }

    // 문턱값: 차이 분포를 보고 자동으로 (오츠 방법), 강도로 조절
    const hist = new Uint32Array(256);
    for (let i = 0; i < N; i++) hist[Math.min(255, diff[i] | 0)]++;
    let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sB = 0, wB = 0, best = 0, thr = 40;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue; const wF = N - wB; if (!wF) break;
      sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; thr = t; }
    }
    thr = Math.max(22, Math.min(90, thr)) / strength;
    let mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) mask[i] = diff[i] > thr ? 1 : 0;

    // 3) 빈틈 메우기 (닫기 연산) + 구멍 채우기
    const R = Math.max(2, Math.round(Math.max(W, H) / 220));
    mask = erode(dilate(mask, W, H, R), W, H, R);
    fillHoles(mask, W, H);

    // 4) 덩어리 정리
    const lab = new Int32Array(N).fill(-1);
    const comps = [];
    const stack = new Int32Array(N);
    for (let s = 0; s < N; s++) {
      if (!mask[s] || lab[s] >= 0) continue;
      const id = comps.length; let sp = 0; stack[sp++] = s; lab[s] = id;
      let area = 0, minx = W, miny = H, maxx = 0, maxy = 0;
      while (sp) {
        const i = stack[--sp]; area++;
        const x = i % W, y = (i / W) | 0;
        if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
        if (x > 0 && mask[i - 1] && lab[i - 1] < 0) { lab[i - 1] = id; stack[sp++] = i - 1; }
        if (x < W - 1 && mask[i + 1] && lab[i + 1] < 0) { lab[i + 1] = id; stack[sp++] = i + 1; }
        if (y > 0 && mask[i - W] && lab[i - W] < 0) { lab[i - W] = id; stack[sp++] = i - W; }
        if (y < H - 1 && mask[i + W] && lab[i + W] < 0) { lab[i + W] = id; stack[sp++] = i + W; }
      }
      const sides = (minx <= 1) + (miny <= 1) + (maxx >= W - 2) + (maxy >= H - 2);
      comps.push({ area, minx, miny, maxx, maxy, sides });
    }
    // 사진 가장자리 두 변 이상에 닿는 덩어리 = 책상/종이 끝일 가능성 → 제외
    const ok = comps.map(c => c.sides < 2 && !(c.sides >= 1 && (c.maxx - c.minx > W * 0.9 || c.maxy - c.miny > H * 0.9)));
    let maxArea = 0; comps.forEach((c, k) => { if (ok[k] && c.area > maxArea) maxArea = c.area; });
    const keep = comps.map((c, k) => ok[k] && c.area >= Math.max(maxArea * 0.03, N * 0.0004));
    // 사람 사진은 몸(어깨·옷)이 사진 가장자리에 걸리는 경우가 대부분이다.
    // 종이 그림은 종이 전체가 보이게 찍으면 가장자리에 닿지 않는다 → 닿으면 다시 찍게 한다.
    if (!opts.skipPaperCheck) {
      const big = comps.find((c, k) => ok[k] === false && c.area >= maxArea * 0.5 && c.sides === 1) ||
                  comps.find((c, k) => keep[k] && c.sides >= 1 && c.area >= maxArea * 0.5);
      if (big) return { ok: false, notPaper: true, edge: true, reason: '그림이 사진 끝에 걸려 있어요. 종이 전체가 보이게 조금 멀리서 찍어 주세요.' };
    }
    let minx = W, miny = H, maxx = -1, maxy = -1, kept = 0;
    for (let i = 0; i < N; i++) {
      if (mask[i] && keep[lab[i]]) {
        kept++;
        const x = i % W, y = (i / W) | 0;
        if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      } else mask[i] = 0;
    }
    // 1-2) 실제 피부 검사: 그림 영역 중 "피부색이면서 매끈한" 픽셀이 많으면 사람 사진으로 본다.
    //  색연필로 칠한 살색은 결이 거칠어 매끈하지 않으므로 걸리지 않는다.
    if (!opts.skipPaperCheck && kept > 0) {
      let skinSmooth = 0;
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x; if (!mask[i]) continue;
        const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        if (cb < 77 || cb > 127 || cr < 135 || cr > 173 || lum[i] < 60) continue;
        const gx = Math.abs(lum[i + 1] - lum[i - 1]), gy = Math.abs(lum[i + W] - lum[i - W]);
        const gx2 = Math.abs(lum[i + 1] - lum[i]), gy2 = Math.abs(lum[i + W] - lum[i]);
        if (gx + gy < 10 && gx2 + gy2 < 8) skinSmooth++;
      }
      if (skinSmooth > kept * 0.5) return { ok: false, notPaper: true, skin: skinSmooth / kept, reason: '사람 사진은 올릴 수 없어요. 종이에 그린 그림만 찍어 주세요.' };
    }
    if (kept > N * 0.75 && !opts.skipPaperCheck) return { ok: false, notPaper: true, reason: '종이 그림만 올릴 수 있어요. 흰 종이가 화면에 꽉 차게 그림만 찍어 주세요.' };
    if (kept < N * 0.002) return { ok: false, reason: '그림을 찾지 못했어요. 종이가 화면에 꽉 차게 다시 찍어 주세요.' };

    // 5) 스티커 테두리 + 잘라내기
    const O = Math.max(3, Math.round(Math.max(maxx - minx, maxy - miny) / 60)); // 테두리 두께
    const outline = dilate(mask, W, H, O);
    const pad = O + 2;
    const cx0 = Math.max(0, minx - pad), cy0 = Math.max(0, miny - pad);
    const cx1 = Math.min(W - 1, maxx + pad), cy1 = Math.min(H - 1, maxy + pad);
    const cw = cx1 - cx0 + 1, chh = cy1 - cy0 + 1;
    const out = new Uint8ClampedArray(cw * chh * 4);
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
      const si = (y + cy0) * W + (x + cx0), o = (y * cw + x) * 4;
      if (mask[si]) {
        out[o] = px[si * 4]; out[o + 1] = px[si * 4 + 1]; out[o + 2] = px[si * 4 + 2]; out[o + 3] = 255;
      } else if (outline[si]) {
        out[o] = 255; out[o + 1] = 255; out[o + 2] = 255; out[o + 3] = 255;
      }
    }
    // 가장자리 살짝 부드럽게 (바깥 1픽셀 반투명)
    const a0 = new Uint8Array(cw * chh); for (let i = 0; i < cw * chh; i++) a0[i] = out[i * 4 + 3];
    for (let y = 1; y < chh - 1; y++) for (let x = 1; x < cw - 1; x++) {
      const i = y * cw + x; if (!a0[i]) continue;
      const n = (a0[i - 1] > 0) + (a0[i + 1] > 0) + (a0[i - cw] > 0) + (a0[i + cw] > 0);
      if (n < 4) out[i * 4 + 3] = 160 + n * 20;
    }
    return { ok: true, width: cw, height: chh, data: out, coverage: kept / N, threshold: thr };
  }

  function dilate(m, W, H, r) { return morph(m, W, H, r, 1); }
  function erode(m, W, H, r) { return morph(m, W, H, r, 0); }
  // 가로/세로로 나눠 처리하는 사각형 모폴로지 (빠름)
  function morph(m, W, H, r, isDilate) {
    const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H);
    const pass = (inp, outp, len, count, idx) => {
      for (let line = 0; line < count; line++) {
        let run = 0; // 창 안의 1 개수
        const at = k => inp[idx(line, k)];
        for (let k = 0; k < Math.min(r, len); k++) run += at(k);
        for (let k = 0; k < len; k++) {
          if (k + r < len) run += at(k + r);
          if (k - r - 1 >= 0) run -= at(k - r - 1);
          const win = Math.min(len - 1, k + r) - Math.max(0, k - r) + 1;
          outp[idx(line, k)] = isDilate ? (run > 0 ? 1 : 0) : (run === win ? 1 : 0);
        }
      }
    };
    pass(m, tmp, W, H, (y, x) => y * W + x);
    pass(tmp, out, H, W, (x, y) => y * W + x);
    return out;
  }
  function fillHoles(m, W, H) {
    const N = W * H, seen = new Uint8Array(N), st = new Int32Array(N); let sp = 0;
    const push = i => { if (!m[i] && !seen[i]) { seen[i] = 1; st[sp++] = i; } };
    for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
    while (sp) {
      const i = st[--sp], x = i % W, y = (i / W) | 0;
      if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (y > 0) push(i - W); if (y < H - 1) push(i + W);
    }
    for (let i = 0; i < N; i++) if (!m[i] && !seen[i]) m[i] = 1;
  }

  root.KidsCutout = { cutout };
  if (typeof module !== 'undefined') module.exports = { cutout };
})(typeof window !== 'undefined' ? window : globalThis);
