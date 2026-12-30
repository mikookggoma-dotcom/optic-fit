/*!
 * CALM SCORPIO 가상 착용 위젯 (tryon.js)
 *
 * 상세페이지에 아래 두 줄만 넣으면 "가상 착용해 보기" 버튼이 생깁니다.
 *   <script type="module" src="/web/upload/tryon/tryon.js"></script>
 *   <virtual-tryon auto label="가상 착용해 보기"></virtual-tryon>
 *
 * 규칙
 *  - 안경 사진은 "상품번호.png" 이름으로 /web/upload/tryon/ 에 올립니다. (예: 49.png)
 *  - PNG 는 정면, 투명 배경, 다리(템플) 제거. 가로 픽셀 10px = 실제 1mm 로 저장합니다.
 *    (프레임 전체 가로 145mm 안경이면 가로 1450px)
 *  - 해당 상품의 PNG 가 없으면 버튼이 나타나지 않습니다.
 *  - (선택) 안경다리: "상품번호-temple.png" (옆에서 본 다리, 경첩이 왼쪽 끝, 10px = 1mm).
 *    있으면 고개를 옆으로 돌렸을 때 보이는 쪽 다리가 귀 쪽으로 그려집니다.
 *
 * 크기 계산
 *  - 눈동자 검은자(홍채) 지름은 사람마다 거의 같아서(약 11.7mm) 이것을 자로 씁니다.
 *  - 화면의 1mm 가 몇 px 인지 구한 뒤, 안경을 실제 가로 mm 크기 그대로 그립니다.
 *    그래서 얼굴이 작은 사람에게는 크게, 큰 사람에게는 알맞게 보입니다.
 *
 * 사진과 카메라 영상은 브라우저 안에서만 처리되고 어디에도 전송·저장되지 않습니다.
 */

const DEFAULTS = {
  base: '/web/upload/tryon/', // 상품번호.png 가 있는 폴더
  ext: '.png',
  lib: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14',
  model:
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  widthMm: 0, // 0 이면 PNG 가로 px / 10 으로 계산 (1450px → 145mm)
  pxPerMm: 10, // PNG 저장 규칙: 10px = 1mm
  anchorY: 0.45, // PNG 위에서부터 렌즈 가운데까지의 비율
  dropMm: 3, // 눈동자는 렌즈 가운데보다 살짝 위에 옴 → 안경을 이만큼(mm) 아래로 내려 씌움
  irisMm: 11.7, // 평균 홍채 지름
  label: '가상 착용해 보기',
  color: '#4f3f3b',
};

const IRIS_R = [469, 470, 471, 472]; // 오른쪽 홍채 테두리 (화면 기준 왼쪽 눈)
const IRIS_L = [474, 475, 476, 477];
const IRIS_R_C = 468;
const IRIS_L_C = 473;
const NOSE_TIP = 1;
const FACE_R = 234;
const FACE_L = 454;
const EAR_R = 127; // 얼굴 옆선, 귀 바로 앞 (눈 높이)
const EAR_L = 356;

function config() {
  return { ...DEFAULTS, ...(window.TRYON_CONFIG || {}) };
}

/** 카페24 상세페이지에서 상품번호 찾기 */
export function detectProductNo(loc = window.location) {
  if (window.iProductNo) return String(window.iProductNo);
  const q = new URLSearchParams(loc.search).get('product_no');
  if (q) return q;
  // SEO 주소: /product/상품명/49/category/1/display/1/
  const m = loc.pathname.match(/\/product\/[^/]+\/(\d+)(?:\/|$)/);
  return m ? m[1] : null;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image not found: ' + src));
    img.src = src;
  });
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/* ---------- 얼굴 인식 엔진 (처음 열 때 한 번만 불러옴) ---------- */
let enginePromise = null;
function loadEngine() {
  if (enginePromise) return enginePromise;
  const c = config();
  const lib = c.lib.replace(/\/$/, '');
  enginePromise = (async () => {
    const vision = await import(/* webpackIgnore: true */ lib + '/vision_bundle.mjs');
    const files = await vision.FilesetResolver.forVisionTasks(lib + '/wasm');
    const make = (delegate) =>
      vision.FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: c.model, delegate },
        runningMode: 'IMAGE',
        numFaces: 1,
        outputFacialTransformationMatrixes: true, // 머리 방향 (안경다리 각도 계산)
      });
    try {
      return await make('GPU');
    } catch (e) {
      return await make('CPU');
    }
  })();
  enginePromise.catch(() => (enginePromise = null));
  return enginePromise;
}

/* ---------- 얼굴 → 안경 위치/크기 ---------- */
/**
 * @param lm  얼굴 랜드마크 (0~1 정규화 좌표)
 * @param w,h 그릴 화면 크기(px)
 * @param mirror 셀카 화면처럼 좌우 반전해서 그리는지
 * @returns { x, y, angle, mmPx, yaw }
 */
export function facePose(lm, w, h, mirror, matrix) {
  const P = (i) => ({ x: (mirror ? 1 - lm[i].x : lm[i].x) * w, y: lm[i].y * h });
  const irisDiam = (ids) => {
    const [a, b, c, d] = ids.map(P);
    // 가로(a-c), 세로(b-d) 중 큰 값: 눈꺼풀에 가리거나 고개를 돌려도 덜 줄어듦
    return Math.max(dist(a, c), dist(b, d));
  };
  const eR = P(IRIS_R_C);
  const eL = P(IRIS_L_C);
  const left = eR.x < eL.x ? eR : eL;
  const right = eR.x < eL.x ? eL : eR;
  const irisPx = (irisDiam(IRIS_R) + irisDiam(IRIS_L)) / 2;
  const nose = P(NOSE_TIP);
  const fa = P(FACE_R);
  const fb = P(FACE_L);
  const da = Math.abs(nose.x - fa.x);
  const db = Math.abs(fb.x - nose.x);
  const yaw = (da - db) / Math.max(1, da + db); // -1 ~ 1, 0 이면 정면
  // 머리가 향한 방향으로 본 "뒤쪽"(안경다리 방향)을 화면에 투영한 값. 정면이면 (0,0)
  let back = null;
  if (matrix && matrix.length >= 16) {
    // 열 우선 4x4. 얼굴 모델의 -z(뒤쪽)를 카메라 좌표로: -(3번째 열). 카메라 y 는 위쪽이 + 라서 화면에선 뒤집음
    // 다리는 정면 기준 뒤로 가면서 살짝(약 12°) 아래로 내려가 귀에 걸림
    const c = Math.cos(0.21);
    const s = Math.sin(0.21);
    back = { x: (-c * matrix[8] - s * matrix[4]) * (mirror ? -1 : 1), y: c * matrix[9] + s * matrix[5] };
  }
  // 귀 바로 앞 얼굴 옆선 점(눈 높이). 실제 안경다리가 이 점 위를 지나 귀에 걸림
  const ears = [P(EAR_R), P(EAR_L)];
  return {
    back,
    ears,
    x: (left.x + right.x) / 2,
    y: (left.y + right.y) / 2,
    angle: Math.atan2(right.y - left.y, right.x - left.x),
    mmPx: irisPx / config().irisMm,
    yaw,
  };
}

/** 안경 PNG 를 실제 mm 크기로 그리기 */
export function drawGlasses(ctx, img, pose, opts) {
  const { widthMm, anchorY, dropMm = 0, scale = 1 } = opts;
  // 고개를 돌리면 정면 폭보다 살짝 좁게 보임 (홍채 지름은 max 로 재서 이중으로 줄지 않음)
  const turn = 1 - 0.3 * Math.min(1, Math.abs(pose.yaw));
  const gw = widthMm * pose.mmPx * scale * turn;
  const gh = gw * (img.naturalHeight / img.naturalWidth);
  const drop = dropMm * pose.mmPx * scale;
  const top = -gh * anchorY + drop; // 안경 위쪽 끝 (안경 좌표)
  if (opts.temple && pose.back) drawTemple(ctx, pose, opts, gw, gh, top, scale);
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.angle);
  ctx.drawImage(img, -gw / 2, top, gw, gh);
  ctx.restore();
  return gw;
}

/** 고개를 돌렸을 때 바깥으로 보이는 쪽 안경다리를 경첩에서 머리 뒤쪽 방향으로 그리기 */
function drawTemple(ctx, pose, opts, gw, gh, top, scale) {
  const b = pose.back;
  const fade = Math.max(0, Math.min(1, (Math.abs(b.x) - 0.12) / 0.15));
  if (!fade) return;
  const cos = Math.cos(pose.angle);
  const sin = Math.sin(pose.angle);
  // 다리가 뻗는 화면 방향이 안경 좌표에서 어느 쪽인지 → 그쪽 경첩의 다리만 보임 (반대쪽은 머리에 가려짐)
  const side = Math.sign(b.x * cos + b.y * sin) || 1;
  const lx = (side * gw) / 2;
  const ly = top + gh * opts.hingeY;
  const hx = pose.x + lx * cos - ly * sin;
  const hy = pose.y + lx * sin + ly * cos;
  const t = opts.temple;
  const k = (pose.mmPx * scale) / config().pxPerMm; // PNG px → 화면 px (실제 mm 기준)
  const th = t.naturalHeight * k;
  // 기본: 머리 방향으로 계산한 뒤쪽
  let dx = b.x;
  let dy = b.y;
  let len = t.naturalWidth * k * Math.hypot(b.x, b.y);
  // 귀 쪽 얼굴 옆선 점이 보이면 그쪽으로 겨냥: 경첩 → (옆선 점 + 귀까지 약 22mm 뒤)
  if (pose.ears) {
    const ear = pose.ears.find((e) => Math.sign((e.x - pose.x) * cos + (e.y - pose.y) * sin) === side);
    if (ear) {
      const back = 22 * pose.mmPx * scale;
      const vx = ear.x + b.x * back - hx;
      const vy = ear.y + b.y * back - hy;
      const vl = Math.hypot(vx, vy);
      // 앞쪽으로 꺾이거나 너무 짧으면(거의 정면) 기본값 사용
      if (vx * b.x + vy * b.y > 0.5 * vl * Math.hypot(b.x, b.y) && vl > 8 * pose.mmPx * scale) {
        dx = vx;
        dy = vy;
        // 경첩~귀 실제 거리 약 92mm 기준으로 다리 전체 길이 환산
        len = vl * (t.naturalWidth / config().pxPerMm / 92);
      }
    }
  }
  if (len < 4) return;
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.translate(hx, hy);
  ctx.scale(Math.sign(dx) || 1, 1);
  ctx.rotate(Math.atan2(dy, Math.abs(dx)));
  ctx.drawImage(t, 0, -th * opts.templeHingeY, len, th);
  ctx.restore();
}

/** PNG 의 왼쪽(또는 양쪽) 끝 몇 % 열에서 불투명한 부분의 평균 높이 비율 → 경첩 높이 */
function edgeRowRatio(img, both) {
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const n = Math.max(2, Math.round(w * 0.04));
    let sum = 0;
    let cnt = 0;
    const scan = (x0) => {
      const d = g.getImageData(x0, 0, n, h).data;
      for (let y = 0; y < h; y++) for (let x = 0; x < n; x++) if (d[(y * n + x) * 4 + 3] > 128) (sum += y), cnt++;
    };
    scan(0);
    if (both) scan(w - n);
    return cnt ? sum / cnt / h : 0.4;
  } catch (e) {
    return 0.4;
  }
}

/* ---------- 화면 (body 바로 아래에 붙여서 스킨의 sticky/overflow 에 안 가려지게) ---------- */
const CSS = `
:host{all:initial}
.ov{position:fixed;inset:0;z-index:2147483600;display:none;flex-direction:column;background:#111;color:#fff;
  font:15px/1.45 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif}
.ov.on{display:flex}
.top{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;flex:none}
.top b{font-size:16px;letter-spacing:.3px}
.x{width:40px;height:40px;border-radius:50%;border:0;background:rgba(255,255,255,.12);color:#fff;font-size:20px;cursor:pointer}
.stage{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden}
canvas,.shot{max-width:100%;max-height:100%;display:block}
.shot{display:none}
.msg{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);background:rgba(0,0,0,.6);padding:8px 14px;
  border-radius:20px;font-size:14px;white-space:nowrap;max-width:92%;overflow:hidden;text-overflow:ellipsis}
.msg:empty{display:none}
.start{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center}
.start p{margin:0 0 8px;color:#ccc}
.btn{min-height:48px;padding:0 22px;border-radius:24px;border:0;font:inherit;font-weight:700;cursor:pointer;background:#fff;color:#111}
.btn.sub{background:rgba(255,255,255,.14);color:#fff}
.bar{flex:none;display:flex;align-items:center;justify-content:center;gap:14px;padding:12px 16px 8px}
.cap{width:66px;height:66px;border-radius:50%;border:4px solid rgba(255,255,255,.5);background:#fff;cursor:pointer;flex:none}
.size{display:flex;align-items:center;gap:8px;font-size:13px;color:#ccc;padding:0 16px 6px;justify-content:center}
.size input{width:180px;accent-color:#fff}
.note{flex:none;text-align:center;font-size:12px;color:#999;padding:4px 16px 14px}
[hidden]{display:none!important}
`;

class TryOnOverlay {
  constructor() {
    this.host = document.createElement('div');
    this.host.setAttribute('data-tryon-overlay', '');
    const root = this.host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style>
<div class="ov" role="dialog" aria-modal="true" aria-label="가상 착용">
  <div class="top"><b>가상 착용</b><button class="x" aria-label="닫기">✕</button></div>
  <div class="stage">
    <canvas></canvas><img class="shot" alt="착용 사진">
    <div class="start">
      <p>카메라를 켜거나 정면 셀카를 올려 주세요.</p>
      <button class="btn cam">카메라로 착용해 보기</button>
      <button class="btn sub pick">사진 올리기</button>
    </div>
    <div class="msg"></div>
  </div>
  <div class="size" hidden>크기 <input type="range" min="85" max="115" value="100" aria-label="안경 크기"></div>
  <div class="bar live" hidden>
    <button class="btn sub pick">사진</button>
    <button class="cap" aria-label="착용 사진 찍기"></button>
    <button class="btn sub cam">카메라</button>
  </div>
  <div class="bar done" hidden>
    <button class="btn sub again">다시 하기</button>
    <button class="btn save">사진 저장</button>
  </div>
  <div class="note">사진과 영상은 이 휴대폰 안에서만 처리되고, 어디에도 저장·전송되지 않아요.</div>
  <input type="file" accept="image/*" hidden>
</div>`;
    const $ = (s) => root.querySelector(s);
    this.$ = $;
    this.ov = $('.ov');
    this.canvas = $('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.shot = $('.shot');
    this.msg = $('.msg');
    this.file = $('input[type=file]');
    this.range = $('.size input');
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.setAttribute('playsinline', '');

    $('.x').onclick = () => this.close();
    root.querySelectorAll('.cam').forEach((b) => (b.onclick = () => this.startCamera()));
    root.querySelectorAll('.pick').forEach((b) => (b.onclick = () => this.file.click()));
    this.file.onchange = () => this.file.files[0] && this.usePhoto(this.file.files[0]);
    $('.cap').onclick = () => this.capture();
    $('.again').onclick = () => this.retake();
    $('.save').onclick = () => this.save();
    this.range.oninput = () => this.mode === 'photo' && this.renderPhoto();
    this.onKey = (e) => e.key === 'Escape' && this.close();
    document.body.appendChild(this.host);
  }

  say(t) {
    this.msg.textContent = t || '';
  }

  ui(state) {
    // state: start | live | done
    this.$('.start').hidden = state !== 'start';
    this.$('.bar.live').hidden = state !== 'live';
    this.$('.size').hidden = state !== 'live';
    this.$('.bar.done').hidden = state !== 'done';
    this.canvas.style.display = state === 'done' ? 'none' : 'block';
    this.shot.style.display = state === 'done' ? 'block' : 'none';
  }

  async open(glasses) {
    this.glasses = glasses; // { img, widthMm, anchorY }
    this.ov.classList.add('on');
    this.prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.addEventListener('keydown', this.onKey);
    this.range.value = 100;
    this.canvas.width = 0;
    this.ui('start');
    this.say('');
    loadEngine().catch(() => {}); // 미리 받아 두기
  }

  close() {
    this.stopCamera();
    this.ov.classList.remove('on');
    document.documentElement.style.overflow = this.prevOverflow || '';
    document.removeEventListener('keydown', this.onKey);
    this.mode = null;
  }

  async engine(mode) {
    this.say('얼굴 인식 준비 중…');
    const fl = await loadEngine();
    if (this.engineMode !== mode) {
      await fl.setOptions({ runningMode: mode });
      this.engineMode = mode;
    }
    return fl;
  }

  async startCamera() {
    this.stopCamera();
    this.mode = 'camera';
    this.ui('live');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (e) {
      this.ui('start');
      this.say('카메라를 쓸 수 없어요. 권한을 허용하거나 사진을 올려 주세요.');
      return;
    }
    this.video.srcObject = this.stream;
    await this.video.play();
    let fl;
    try {
      fl = await this.engine('VIDEO');
    } catch (e) {
      this.say('얼굴 인식을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.');
      return;
    }
    this.say('얼굴을 화면 가운데에 맞춰 주세요');
    this.smooth = null;
    const loop = () => {
      if (this.mode !== 'camera' || !this.stream) return;
      const v = this.video;
      if (v.videoWidth) {
        const w = v.videoWidth;
        const h = v.videoHeight;
        if (this.canvas.width !== w) {
          this.canvas.width = w;
          this.canvas.height = h;
        }
        const ctx = this.ctx;
        ctx.save();
        ctx.translate(w, 0);
        ctx.scale(-1, 1); // 거울처럼
        ctx.drawImage(v, 0, 0, w, h);
        ctx.restore();
        const res = fl.detectForVideo(v, performance.now());
        const lm = res.faceLandmarks && res.faceLandmarks[0];
        if (lm) {
          const mx = res.facialTransformationMatrixes && res.facialTransformationMatrixes[0];
          const p = facePose(lm, w, h, true, mx && mx.data);
          this.smooth = this.smooth ? blend(this.smooth, p, 0.45) : p;
          drawGlasses(ctx, this.glasses.img, this.smooth, this.drawOpts());
          this.say('');
        } else {
          this.say('얼굴을 찾고 있어요…');
        }
      }
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  stopCamera() {
    cancelAnimationFrame(this.raf);
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  drawOpts() {
    return { ...this.glasses, scale: this.range.value / 100 };
  }

  async usePhoto(file) {
    this.stopCamera();
    this.mode = 'photo';
    this.ui('live');
    this.file.value = '';
    const url = URL.createObjectURL(file);
    let img;
    try {
      img = await loadImage(url);
    } catch (e) {
      this.say('사진을 열 수 없어요.');
      return;
    } finally {
      URL.revokeObjectURL(url);
    }
    // 큰 사진은 줄여서 빠르게
    const max = 1600;
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    this.photo = c;
    this.photoPose = null;
    this.renderPhoto();
    try {
      const fl = await this.engine('IMAGE');
      const res = fl.detect(c);
      const lm = res.faceLandmarks && res.faceLandmarks[0];
      if (!lm) {
        this.say('얼굴을 찾지 못했어요. 정면 사진으로 다시 해 주세요.');
        return;
      }
      const mx = res.facialTransformationMatrixes && res.facialTransformationMatrixes[0];
      this.photoPose = facePose(lm, c.width, c.height, false, mx && mx.data);
      if (window.TRYON_DEBUG) console.log('tryon pose', JSON.stringify(this.photoPose));
      this.say('');
      this.renderPhoto();
    } catch (e) {
      this.say('얼굴 인식을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.');
    }
  }

  renderPhoto() {
    const c = this.photo;
    if (!c) return;
    this.canvas.width = c.width;
    this.canvas.height = c.height;
    this.ctx.drawImage(c, 0, 0);
    if (this.photoPose) drawGlasses(this.ctx, this.glasses.img, this.photoPose, this.drawOpts());
  }

  capture() {
    if (!this.canvas.width) return;
    this.stopCamera();
    this.shot.src = this.canvas.toDataURL('image/jpeg', 0.92);
    this.lastMode = this.mode;
    this.mode = 'done';
    this.ui('done');
    this.say('');
  }

  retake() {
    if (this.lastMode === 'photo' && this.photo) {
      this.mode = 'photo';
      this.ui('live');
      this.renderPhoto();
    } else {
      this.startCamera();
    }
  }

  async save() {
    const name = 'calmscorpio-tryon.jpg';
    try {
      const blob = await (await fetch(this.shot.src)).blob();
      const f = new File([blob], name, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [f] })) {
        await navigator.share({ files: [f], title: '가상 착용' });
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    const a = document.createElement('a');
    a.href = this.shot.src;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

function blend(a, b, t) {
  const L = (x, y) => x + (y - x) * t;
  const back = a.back && b.back ? { x: L(a.back.x, b.back.x), y: L(a.back.y, b.back.y) } : b.back;
  const ears = a.ears && b.ears ? b.ears.map((e, i) => ({ x: L(a.ears[i].x, e.x), y: L(a.ears[i].y, e.y) })) : b.ears;
  return { x: L(a.x, b.x), y: L(a.y, b.y), angle: L(a.angle, b.angle), mmPx: L(a.mmPx, b.mmPx), yaw: L(a.yaw, b.yaw), back, ears };
}

let overlay = null;

/* ---------- <virtual-tryon> 버튼 ---------- */
class VirtualTryOn extends HTMLElement {
  static get observedAttributes() {
    return ['product', 'src', 'label'];
  }

  connectedCallback() {
    if (!this.shadowRoot) {
      const c = config();
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>
:host{display:none;margin:10px 0}
:host([data-ready]){display:block}
button{width:100%;min-height:50px;border:1px solid var(--tryon-color,${c.color});background:#fff;color:var(--tryon-color,${c.color});
  border-radius:var(--tryon-radius,0);font:inherit;font-weight:700;font-size:15px;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px}
button:hover{background:var(--tryon-color,${c.color});color:#fff}
</style><button class="open" type="button" part="button"><span aria-hidden="true">👓</span><span class="t"></span></button>`;
      root.querySelector('.open').onclick = () => this.open();
    }
    this.shadowRoot.querySelector('.t').textContent = this.getAttribute('label') || config().label;
    this.prepare();
  }

  attributeChangedCallback() {
    if (this.shadowRoot) this.connectedCallback();
  }

  glassesUrl() {
    const c = config();
    if (this.getAttribute('src')) return this.getAttribute('src');
    let no = this.getAttribute('product');
    if (!no && this.hasAttribute('auto')) no = detectProductNo();
    if (!no) return null;
    const base = this.getAttribute('base') || c.base;
    return base.replace(/\/?$/, '/') + encodeURIComponent(no) + c.ext;
  }

  async prepare() {
    const url = this.glassesUrl();
    this.removeAttribute('data-ready');
    if (!url || url === this._url) {
      if (url && this.glasses) this.setAttribute('data-ready', '');
      return;
    }
    this._url = url;
    try {
      const img = await loadImage(url);
      if (this._url !== url) return;
      const c = config();
      const wmm = parseFloat(this.getAttribute('width-mm')) || c.widthMm || img.naturalWidth / c.pxPerMm;
      const ay = parseFloat(this.getAttribute('anchor-y'));
      const dm = parseFloat(this.getAttribute('drop-mm'));
      this.glasses = { img, widthMm: wmm, anchorY: isNaN(ay) ? c.anchorY : ay, dropMm: isNaN(dm) ? c.dropMm : dm };
      this.glasses.hingeY = edgeRowRatio(img, true);
      // 안경다리(선택): 상품번호-temple.png
      const turl = this.getAttribute('temple-src') || url.replace(/(\.[a-z]+)(\?.*)?$/i, '-temple$1');
      loadImage(turl)
        .then((t) => {
          if (this._url !== url) return;
          this.glasses.temple = t;
          this.glasses.templeHingeY = edgeRowRatio(t, false);
        })
        .catch(() => {});
      this.setAttribute('data-ready', '');
      this.dispatchEvent(new CustomEvent('tryon-ready', { detail: { url, widthMm: wmm } }));
    } catch (e) {
      // 이 상품은 가상 착용 이미지가 없음 → 버튼 숨김
      this.glasses = null;
      this.dispatchEvent(new CustomEvent('tryon-missing', { detail: { url } }));
    }
  }

  open() {
    if (!this.glasses) return;
    if (!overlay) overlay = new TryOnOverlay();
    overlay.open(this.glasses);
  }
}

if (!customElements.get('virtual-tryon')) customElements.define('virtual-tryon', VirtualTryOn);
