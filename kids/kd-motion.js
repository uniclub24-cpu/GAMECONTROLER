// 아이 그림 캐릭터 움직임 (미리보기용 JS). 안드로이드 앱(Kotlin)도 같은 규칙으로 움직인다.
//
// 상태
//  enter  : 화면 밖 가장자리에서 걸어 들어옴
//  wander : 아무 곳이나 천천히 돌아다니다 잠깐 멈춤 (통통 튀는 걸음)
//  hide   : 숨바꼭질. 화면 가장자리로 가서 몸의 대부분을 숨기고 빼꼼 내다봄
//  leave  : 다른 테이블로 놀러 가거나 시간이 다 돼서 화면 밖으로 나감
// 전체 모드
//  calm   : 평소
//  shy    : 누군가 화면을 만지는 중 → 모두 가장자리로 비켜서 흐려짐, 8초간 안 만지면 다시 놂
//  order  : 장바구니·결제 화면 → 거의 다 숨고 아주 흐리게
(function (root) {
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  class Stage {
    constructor(w, h) { this.chars = new Map(); this.mode = 'calm'; this.lastTouch = -1e9; this.resize(w, h); this.time = 0; }
    resize(w, h) { this.w = w; this.h = h; this.unit = Math.min(w, h); }

    // 서버에서 받은 "지금 이 테이블에 있는 캐릭터" 목록과 맞추기
    sync(list, getImage) {
      const ids = new Set(list.map(c => String(c.id)));
      for (const [id, ch] of this.chars) if (!ids.has(id) && ch.state !== 'leave') ch.leave(this);
      for (const c of list) {
        const id = String(c.id);
        if (this.chars.has(id)) { const ch = this.chars.get(id); if (ch.state === 'leave') ch.enter(this); ch.info = c; continue; }
        const img = getImage(c); if (!img) continue;
        const ch = new Char(id, img, c, this); this.chars.set(id, ch);
      }
    }
    touch() { this.lastTouch = this.time; if (this.mode === 'calm') this.setMode('shy'); }
    setMode(m) {
      if (m === this.mode) return;
      this.mode = m;
      for (const ch of this.chars.values()) if (ch.state !== 'leave' && ch.state !== 'enter') (m === 'calm' ? ch.wander(this) : ch.hide(this, true));
    }
    step(dt) {
      this.time += dt;
      if (this.mode === 'shy' && this.time - this.lastTouch > 8) this.setMode('calm');
      for (const [id, ch] of this.chars) { ch.step(this, dt); if (ch.gone) this.chars.delete(id); }
    }
    draw(g) { for (const ch of [...this.chars.values()].sort((a, b) => a.y - b.y)) ch.draw(g, this); }
  }

  class Char {
    constructor(id, img, info, st) {
      this.id = id; this.img = img; this.info = info;
      const s = st.unit * 0.22 / Math.max(img.width, img.height);
      this.w = img.width * s; this.h = img.height * s;
      this.phase = Math.random(); this.facing = 1; this.face = 1; this.alpha = 0; this.tilt = 0;
      this.vx = 0; this.vy = 0;
      this.nextHide = st.time + rand(20, 40);
      this.enter(st);
    }
    // 화면 밖 시작점
    offscreen(st) {
      const side = Math.floor(Math.random() * 4), m = Math.max(this.w, this.h);
      if (side === 0) return [-m, rand(0.2, 0.8) * st.h];
      if (side === 1) return [st.w + m, rand(0.2, 0.8) * st.h];
      if (side === 2) return [rand(0.2, 0.8) * st.w, st.h + m];
      return [rand(0.2, 0.8) * st.w, -m];
    }
    randomSpot(st) { return [rand(this.w * 0.6, st.w - this.w * 0.6), rand(this.h * 0.6, st.h - this.h * 0.7)]; }
    // 가장자리 숨는 자리: show = 화면에 보이는 비율
    edgeSpot(st, show) {
      const cands = [
        [-this.w / 2 + this.w * show, this.y, 'L'], [st.w + this.w / 2 - this.w * show, this.y, 'R'],
        [this.x, st.h + this.h / 2 - this.h * show, 'B'],
      ];
      // 가까운 가장자리 위주로, 가끔은 다른 곳
      cands.sort((a, b) => Math.hypot(a[0] - this.x, a[1] - this.y) - Math.hypot(b[0] - this.x, b[1] - this.y));
      const c = Math.random() < 0.75 ? cands[0] : cands[1];
      if (c[2] === 'B') c[0] = clamp(c[0], this.w, st.w - this.w); else c[1] = clamp(c[1], this.h, st.h - this.h);
      return c;
    }
    enter(st) {
      if (this.state !== 'leave') [this.x, this.y] = this.offscreen(st);
      this.state = 'enter'; this.target = this.randomSpot(st); this.speed = 0.35; this.gone = false;
    }
    wander(st) { this.state = 'wander'; this.target = this.randomSpot(st); this.speed = rand(0.12, 0.2); this.pause = 0; }
    hide(st, urgent) {
      const show = st.mode === 'order' ? 0.18 : st.mode === 'shy' ? 0.3 : 0.38;
      const e = this.edgeSpot(st, show);
      this.state = 'hide'; this.target = [e[0], e[1]]; this.edge = e[2];
      this.speed = urgent ? 0.9 : 0.3; this.hideUntil = st.time + rand(6, 12); this.peekAt = st.time + rand(2, 4);
    }
    leave(st) { const [x, y] = this.offscreen(st); this.state = 'leave'; this.target = [x, y]; this.speed = 0.4; }

    step(st, dt) {
      this.phase += dt;
      // 목표 알파: 평소 1, 비켜설 때 흐리게 (실제 앱은 창 전체 투명도 0.8이 추가로 곱해짐)
      const ta = st.mode === 'order' ? 0.25 : st.mode === 'shy' ? 0.4 : 1;
      this.alpha += (ta - this.alpha) * Math.min(1, dt * 4);

      const [tx, ty] = this.target, dx = tx - this.x, dy = ty - this.y, d = Math.hypot(dx, dy);
      const vmax = this.speed * st.unit; // 초당 이동량
      let arrived = d < st.unit * 0.01;
      if (this.pause > 0) { this.pause -= dt; this.vx *= 0.8; this.vy *= 0.8; }
      else if (!arrived) {
        const sp = Math.min(vmax, d * 2.2);
        this.vx += (dx / d * sp - this.vx) * Math.min(1, dt * 5);
        this.vy += (dy / d * sp - this.vy) * Math.min(1, dt * 5);
      } else { this.vx *= 0.7; this.vy *= 0.7; }
      this.x += this.vx * dt; this.y += this.vy * dt;
      if (Math.abs(this.vx) > st.unit * 0.02) this.facing = Math.sign(this.vx);
      this.face += (this.facing - this.face) * Math.min(1, dt * 6);
      this.tilt += (clamp(this.vx / (st.unit * 0.3), -1, 1) * 0.14 - this.tilt) * Math.min(1, dt * 5);

      if (this.state === 'enter' && arrived) this.wander(st);
      else if (this.state === 'wander') {
        if (arrived && this.pause <= 0) { this.pause = rand(1, 3.5); this.target = this.randomSpot(st); }
        if (st.mode === 'calm' && st.time > this.nextHide) this.hide(st, false);
      } else if (this.state === 'hide') {
        if (st.mode !== 'calm') this.hideUntil = st.time + 1;
        // 빼꼼: 잠깐 몸을 더 내밀었다가 다시 숨기
        if (st.mode === 'calm' && st.time > this.peekAt) {
          const k = this.edge === 'L' ? 1 : this.edge === 'R' ? -1 : 0;
          const out = this.w * 0.25;
          this.target = [this.target[0] + k * (this.peekOut ? -out : out), this.target[1] + (this.edge === 'B' ? (this.peekOut ? this.h * 0.25 : -this.h * 0.25) : 0)];
          this.peekOut = !this.peekOut; this.peekAt = st.time + (this.peekOut ? rand(0.8, 1.5) : rand(2, 4));
        }
        if (st.time > this.hideUntil) { this.peekOut = false; this.nextHide = st.time + rand(25, 45); this.wander(st); }
      } else if (this.state === 'leave' && arrived) this.gone = true;
    }

    draw(g, st) {
      const moving = Math.hypot(this.vx, this.vy) / st.unit;
      const t = this.phase;
      const hop = moving > 0.03 ? Math.abs(Math.sin(t * 7)) * this.h * 0.08 : Math.sin(t * 2.2) * this.h * 0.02;
      const squash = moving > 0.03 ? Math.sin(t * 14) * 0.05 : Math.sin(t * 2.2) * 0.03;
      const wob = Math.sin(t * 3.1) * 0.04;
      g.save();
      g.globalAlpha = clamp(this.alpha, 0, 1);
      // 그림자
      g.fillStyle = 'rgba(0,0,0,0.12)';
      g.beginPath(); g.ellipse(this.x, this.y + this.h * 0.48, this.w * 0.32 * (1 - hop / this.h), this.h * 0.05, 0, 0, Math.PI * 2); g.fill();
      g.translate(this.x, this.y + this.h * 0.5 - hop);
      g.rotate(this.tilt + wob);
      g.scale(this.face * (1 - squash), 1 + squash);
      g.drawImage(this.img, -this.w / 2, -this.h, this.w, this.h);
      g.restore();
      // 이름표
      const label = this.info.visiting ? `${this.info.name || '친구'} · ${this.info.home}번 테이블에서 놀러 왔어요` : (this.info.name || '');
      if (label && this.state !== 'hide' && this.alpha > 0.6) {
        g.save(); g.globalAlpha = clamp(this.alpha, 0, 1) * 0.9;
        const fs = Math.max(12, st.unit * 0.022); g.font = `600 ${fs}px system-ui, sans-serif`;
        const tw = g.measureText(label).width, px = fs * 0.6, bx = this.x - tw / 2 - px, by = this.y + this.h * 0.56;
        g.fillStyle = 'rgba(255,255,255,0.92)'; roundRect(g, bx, by, tw + px * 2, fs * 1.7, fs * 0.85); g.fill();
        g.fillStyle = '#3a2c20'; g.textBaseline = 'middle'; g.fillText(label, bx + px, by + fs * 0.85);
        g.restore();
      }
    }
  }
  function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

  root.KDMotion = { Stage };
})(window);
