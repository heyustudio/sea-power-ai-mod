import { KIND, KIND_NAMES } from '/acmi-viewer/src/parser/acmi.js';

const METRES = 111319.4907932736;
const NM = 1852;
const RAD = Math.PI / 180;
const COLOURS = { Allies: '#71dacb', Enemies: '#f4a792', Neutrals: '#ded4a9', Blue: '#71dacb', Red: '#f4a792', Green: '#ded4a9' };
const AIR = new Set([KIND.PLANE, KIND.HELI]);
const WEAPONS = new Set([KIND.MISSILE, KIND.BOMB, KIND.SHELL, KIND.FLARE, KIND.CHAFF, KIND.DEBRIS]);
const wrap = (lon) => ((lon + 540) % 360 + 360) % 360 - 180;
const stepSize = (target) => {
  const scale = 10 ** Math.floor(Math.log10(target));
  return ([1, 2, 5, 10].find(n => n * scale >= target) ?? 10) * scale;
};

export class Chart {
  constructor(canvas, onSelect, onChange) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onSelect = onSelect;
    this.onChange = onChange;
    this.mode = 'Units';
    this.trails = true;
    this.selected = null;
    this.land = [];
    this.points = [];
    this.hover = null;
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(canvas);
    canvas.addEventListener('wheel', (event) => {
      if (!this.replay) return;
      event.preventDefault();
      this.zoom(Math.exp(-Math.max(-200, Math.min(200, event.deltaY)) / 250), event.offsetX, event.offsetY);
    }, { passive: false });
    canvas.addEventListener('pointerdown', (event) => {
      if (!this.replay || event.button !== 0) return;
      this.drag = { x: event.offsetX, y: event.offsetY, cx: this.x, cy: this.y, moving: false };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      const { offsetX: x, offsetY: y } = event;
      if (this.drag) {
        const dx = x - this.drag.x, dy = y - this.drag.y;
        this.drag.moving ||= Math.hypot(dx, dy) > 4;
        if (this.drag.moving) {
          this.x = this.drag.cx - dx / this.scale;
          this.y = this.drag.cy - dy / this.scale;
          this.hover = null;
          canvas.style.cursor = 'grabbing';
          this.draw();
        }
      } else {
        const hit = this.pick(x, y);
        if (hit !== this.hover) {
          this.hover = hit;
          canvas.style.cursor = hit === null ? '' : 'pointer';
          this.draw();
        }
      }
    });
    canvas.addEventListener('pointerup', (event) => {
      if (this.drag && !this.drag.moving) {
        const track = this.pick(event.offsetX, event.offsetY);
        if (track !== null) this.onSelect(track);
      }
      this.drag = null;
      canvas.style.cursor = '';
    });
    canvas.addEventListener('pointercancel', () => { this.drag = null; canvas.style.cursor = ''; });
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.draw(); });
    fetch('/land.json').then(res => res.json()).then(land => {
      this.land = land.map(rings => ({ rings, bounds: rings[0].reduce(([west, east, south, north], [lon, lat]) => (
        [Math.min(west, lon), Math.max(east, lon), Math.min(south, lat), Math.max(north, lat)]
      ), [180, -180, 90, -90]) }));
      this.draw();
    }).catch(() => { /* The chart and tracks still work without coastline data. */ });
  }

  setReplay(replay) {
    this.replay = replay;
    this.selected = this.hover = null;
    this.points = [];
    if (!replay) { this.draw(); return; }
    const meta = replay.meta;
    const lat = meta.lat0 - (meta.originZ + (meta.bounds.minZ + meta.bounds.maxZ) / 2) / METRES;
    this.lon = this.geographic(replay.a.X[0], replay.a.Z[0])[0];
    this.parallel = METRES * Math.max(0.1, Math.cos(lat * RAD));
    this.fit();
  }

  geographic(x, z) {
    const m = this.replay.meta;
    const lat = m.lat0 - (m.originZ + z) / METRES;
    const lon = m.lon0 + (m.originX + x) / (METRES * Math.max(1e-8, Math.cos(lat * RAD)));
    return [wrap(lon), lat];
  }

  world(x, z) {
    const [lon, lat] = this.geographic(x, z);
    return [wrap(lon - this.lon) * this.parallel, -lat * METRES];
  }

  label(i) { return this.replay.pilot(i) || this.replay.name(i) || `Object ${this.replay.hexId(i).toUpperCase()}`; }
  kind(i) { return KIND_NAMES[this.replay.a.kind[i]] ?? 'Unknown'; }
  colour(i) { return COLOURS[this.replay.coalition(i)] ?? COLOURS[this.replay.color(i)] ?? '#d6e5ec'; }
  visible(i) {
    if (i === this.selected || this.mode === 'All') return true;
    const kind = this.replay.a.kind[i];
    if (this.mode === 'Ships') return kind === KIND.SHIP;
    if (this.mode === 'Aircraft') return AIR.has(kind);
    if (this.mode === 'Weapons') return WEAPONS.has(kind);
    return !WEAPONS.has(kind);
  }

  fit() {
    const r = this.replay;
    if (!r) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const include = (x, z) => {
      const [a, b] = this.world(x, z);
      minX = Math.min(minX, a); minY = Math.min(minY, b);
      maxX = Math.max(maxX, a); maxY = Math.max(maxY, b);
    };
    for (let s = 0; s < r.activeCount; s++) {
      if (this.visible(r.active[s])) include(r.sx[s], r.sz[s]);
    }
    if (!Number.isFinite(minX)) include(r.a.X[0], r.a.Z[0]);
    this.x = (minX + maxX) / 2;
    this.y = (minY + maxY) / 2;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    this.scale = Math.max(0.00001, Math.min(0.07, (w - 100) / Math.max(6500, maxX - minX), (h - 110) / Math.max(6500, maxY - minY)));
    this.draw();
  }

  center(i) {
    const slot = this.replay.slotOf[i];
    if (slot < 0) return;
    [this.x, this.y] = this.world(this.replay.sx[slot], this.replay.sz[slot]);
    this.draw();
  }

  zoom(factor, x = this.w / 2, y = this.h / 2) {
    if (!this.replay) return;
    const deltaX = x - this.w / 2, deltaY = y - this.h / 2;
    const next = Math.max(0.00001, Math.min(0.4, this.scale * factor));
    this.x += deltaX / this.scale - deltaX / next;
    this.y += deltaY / this.scale - deltaY / next;
    this.scale = next;
    this.draw();
  }

  pixel(x, y) { return [(x - this.x) * this.scale + this.w / 2, (y - this.y) * this.scale + this.h / 2]; }
  point(x, z) { return this.pixel(...this.world(x, z)); }

  pick(x, y) {
    let hit = null, distance = 15;
    for (const p of this.points) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < distance) { hit = p.i; distance = d; }
    }
    return hit;
  }

  drawLand() {
    const g = this.ctx;
    const halfW = this.w / (2 * this.scale), halfH = this.h / (2 * this.scale);
    const west = this.lon + (this.x - halfW) / this.parallel, east = this.lon + (this.x + halfW) / this.parallel;
    const south = -(this.y + halfH) / METRES, north = -(this.y - halfH) / METRES;
    g.fillStyle = '#283b43';
    g.strokeStyle = '#53676c';
    g.lineWidth = 1;
    for (const { rings, bounds: [left, right, bottom, top] } of this.land) {
      if (bottom > north || top < south) continue;
      for (let shift = Math.ceil((west - right) / 360) * 360; left + shift <= east; shift += 360) {
        g.beginPath();
        for (const ring of rings) {
          for (const [i, [lon, lat]] of ring.entries()) {
            const [x, y] = this.pixel((lon + shift - this.lon) * this.parallel, -lat * METRES);
            if (i) g.lineTo(x, y); else g.moveTo(x, y);
          }
          g.closePath();
        }
        g.fill('evenodd');
        g.stroke();
      }
    }
    g.strokeStyle = '#9babb922';
    g.beginPath();
    const spacing = stepSize(100 / (this.scale * Math.min(this.parallel, METRES)));
    for (let lon = Math.ceil(west / spacing) * spacing; lon <= east; lon += spacing) {
      const [x] = this.pixel((lon - this.lon) * this.parallel, 0);
      g.moveTo(x, 0); g.lineTo(x, this.h);
    }
    for (let lat = Math.ceil(south / spacing) * spacing; lat <= north; lat += spacing) {
      const [, y] = this.pixel(0, -lat * METRES);
      g.moveTo(0, y); g.lineTo(this.w, y);
    }
    g.stroke();
  }

  drawTrail(i, x, y, colour) {
    const r = this.replay;
    if (!this.trails || r.a.count[i] < 2) return;
    const g = this.ctx, offset = r.a.offset[i];
    const last = r.cursor[i], first = r.locate(i, r.time - 150, last);
    const step = Math.max(1, Math.floor((last - first) / 90));
    g.beginPath();
    for (let k = first; k <= last; k += step) {
      const point = this.point(r.a.X[offset + k], r.a.Z[offset + k]);
      if (k === first) g.moveTo(...point); else g.lineTo(...point);
    }
    g.lineTo(x, y);
    g.lineWidth = i === this.selected ? 2 : 1;
    g.strokeStyle = colour + (i === this.selected ? 'cc' : '65');
    g.stroke();
  }

  drawUnit({ i, x, y }) {
    const g = this.ctx, kind = this.replay.a.kind[i], colour = this.colour(i);
    const active = i === this.selected || i === this.hover;
    g.save();
    g.translate(x, y);
    if (active) {
      g.strokeStyle = colour + 'aa'; g.lineWidth = 1;
      g.beginPath(); g.arc(0, 0, 13, 0, 2 * Math.PI); g.stroke();
    }
    g.strokeStyle = colour;
    g.fillStyle = '#12232e';
    g.lineJoin = 'round'; g.lineWidth = 1.65;
    g.beginPath();
    if (kind === KIND.SHIP) {
      g.moveTo(0, -6); g.lineTo(7, 0); g.lineTo(0, 6); g.lineTo(-7, 0); g.closePath();
    } else if (AIR.has(kind)) {
      g.moveTo(0, -6); g.lineTo(6, 5); g.lineTo(-6, 5); g.closePath();
    } else if (WEAPONS.has(kind)) {
      g.moveTo(-2, -2); g.lineTo(2, 2); g.moveTo(2, -2); g.lineTo(-2, 2);
    } else g.rect(-3.5, -3.5, 7, 7);
    g.fill(); g.stroke();
    g.restore();
  }

  drawLabels(points) {
    const g = this.ctx, r = this.replay;
    const shown = points.filter(({ i }) => i === this.selected || i === this.hover || (r.a.kind[i] === KIND.SHIP && r.coalition(i) === 'Allies'));
    const boxes = [];
    g.font = '600 14px system-ui';
    g.textBaseline = 'middle';
    for (const { i, x, y } of shown.sort((a, b) => Number(b.i === this.selected) - Number(a.i === this.selected))) {
      let label = this.label(i);
      if (label.length > 38) label = label.slice(0, 37) + '…';
      const width = g.measureText(label).width + 12;
      const left = Math.max(5, Math.min(this.w - width - 5, x + 17 + width > this.w ? x - 16 - width : x + 15));
      const top = Math.max(3, Math.min(this.h - 26, y - 11));
      if (boxes.some(([a, b, w]) => left < a + w && left + width > a && Math.abs(top - b) < 23)) continue;
      boxes.push([left, top, width]);
      g.fillStyle = '#101e28ed'; g.fillRect(left, top, width, 23);
      g.fillStyle = this.colour(i); g.fillText(label, left + 6, top + 11.5);
    }
  }

  draw() {
    const dpr = Math.min(2, devicePixelRatio || 1), g = this.ctx;
    const w = this.w = this.canvas.clientWidth, h = this.h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#142a37'; g.fillRect(0, 0, w, h);
    const r = this.replay;
    if (!r) return;
    this.drawLand();
    this.points = [];
    for (let s = 0; s < r.activeCount; s++) {
      const i = r.active[s];
      if (!this.visible(i)) continue;
      const [x, y] = this.point(r.sx[s], r.sz[s]);
      if (x >= -15 && x <= w + 15 && y >= -15 && y <= h + 15) this.points.push({ i, x, y });
    }
    for (const p of this.points) this.drawTrail(p.i, p.x, p.y, this.colour(p.i));
    for (const p of this.points) this.drawUnit(p);
    this.drawLabels(this.points);
    const span = stepSize(57 / (this.scale * NM));
    this.onChange(span * NM * this.scale, `${Number(span.toPrecision(2))} nmi`);
  }
}
