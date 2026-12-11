import * as THREE from 'three';

declare global {
  interface Window {
    launchApp?: () => void;
  }
}

interface CircuitSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  mx: number;
  my: number;
  jitter: number;
}

interface CircuitNode {
  x: number;
  y: number;
  jitter: number;
  hollow: boolean;
}

interface CircuitWave {
  ox: number;
  oy: number;
  radius: number;
  alpha: number;
  angle: number;
  p1: number;
  p2: number;
  p3: number;
}

interface StarDatum {
  x: number;
  y: number;
  z: number;
  speed: number;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function initLanding(): void {
  let triggerCircuitPanelPulse = (): void => {};
  let circuitRafId: number | null = null;
  let webglRafId: number | null = null;
  let disposed = false;

  // ==========================================
  // PART 1: MONOCHROME CIRCUIT BACKGROUND (PANEL-TRIGGERED RING PULSE)
  // ==========================================
  const circuitCanvas = document.getElementById('circuit-bg') as HTMLCanvasElement | null;
  if (circuitCanvas) {
    const ctx = circuitCanvas.getContext('2d');
    const baseCanvas = document.createElement('canvas');
    const baseCtx = baseCanvas.getContext('2d');

    if (ctx && baseCtx) {
      const CONFIG = {
        gridSize: 16,
        traceDensity: 0.85,
        cpuSize: 94,
        baseLineColor: 'rgba(180, 196, 224, 0.16)',
        baseNodeColor: 'rgba(200, 214, 240, 0.26)',
        waveSpeed: 12,
        waveBandWidth: 260,
        irregularity: 90,
        traceJitter: 60,
        fadeSpeed: 0.015,
        ambientGlowAlpha: 0.008,
        lineHaloAlpha: 0.04,
        lineCoreAlpha: 0.14,
        nodeAlpha: 0.16,
        darkOverlayColor: 'rgba(5, 6, 10, 0.36)',
        colors: ['#64748b', '#475569', '#94a3b8', '#334155'],
      };

      const DIRS = [
        { x: 1, y: 0 }, { x: -1, y: 0 },
        { x: 0, y: 1 }, { x: 0, y: -1 },
        { x: 1, y: 1 }, { x: -1, y: -1 },
        { x: 1, y: -1 }, { x: -1, y: 1 },
      ];

      let width = 0;
      let height = 0;
      let cx = 0;
      let cy = 0;
      let screenRadius = 0;
      let cols = 0;
      let rows = 0;
      let segments: CircuitSegment[] = [];
      let nodes: CircuitNode[] = [];
      const waves: CircuitWave[] = [];
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const drawRoundedBoxPath = (
        targetCtx: CanvasRenderingContext2D,
        x: number,
        y: number,
        w: number,
        h: number,
        r: number
      ): void => {
        if (typeof targetCtx.roundRect === 'function') {
          targetCtx.roundRect(x, y, w, h, r);
          return;
        }
        const radius = Math.min(r, w / 2, h / 2);
        targetCtx.moveTo(x + radius, y);
        targetCtx.arcTo(x + w, y, x + w, y + h, radius);
        targetCtx.arcTo(x + w, y + h, x, y + h, radius);
        targetCtx.arcTo(x, y + h, x, y, radius);
        targetCtx.arcTo(x, y, x + w, y, radius);
        targetCtx.closePath();
      };

      const isInsideCPU = (x: number, y: number, padding = 10): boolean => {
        const half = CONFIG.cpuSize / 2 + padding;
        return Math.abs(x - cx) < half && Math.abs(y - cy) < half;
      };

      const createMonochromeGradient = (
        targetCtx: CanvasRenderingContext2D,
        angleOffset = 0,
        originX = cx,
        originY = cy
      ): string | CanvasGradient => {
        if (typeof targetCtx.createConicGradient === 'function') {
          const grad = targetCtx.createConicGradient(angleOffset, originX, originY);
          const count = CONFIG.colors.length;
          for (let i = 0; i < count; i++) {
            grad.addColorStop(i / count, CONFIG.colors[i]);
          }
          grad.addColorStop(1, CONFIG.colors[0]);
          return grad;
        }
        return '#e2e8f0';
      };

      const getIrregularRadius = (baseRadius: number, angle: number, wave: CircuitWave): number => {
        const warp =
          Math.sin(angle * 3 + wave.p1) * 0.45 +
          Math.sin(angle * 5 + wave.p2) * 0.35 +
          Math.sin(angle * 8 + wave.p3) * 0.2;
        return Math.max(0, baseRadius + warp * CONFIG.irregularity);
      };

      const addSegment = (x1: number, y1: number, x2: number, y2: number, jitter: number): void => {
        segments.push({ x1, y1, x2, y2, mx: (x1 + x2) / 2, my: (y1 + y2) / 2, jitter });
      };

      const growTrace = (
        startC: number,
        startR: number,
        occupied: Set<string>,
        key: (c: number, r: number) => string,
        maxSteps: number,
        traceJitter: number
      ): void => {
        let c = startC;
        let r = startR;
        occupied.add(key(c, r));
        const pts = [{ x: c * CONFIG.gridSize, y: r * CONFIG.gridSize }];
        let dirIndex = Math.floor(Math.random() * DIRS.length);

        for (let step = 0; step < maxSteps; step++) {
          if (Math.random() < 0.3) dirIndex = Math.floor(Math.random() * DIRS.length);
          const dir = DIRS[dirIndex];
          const nc = c + dir.x;
          const nr = r + dir.y;
          if (nc < 0 || nc >= cols || nr < 0 || nr >= rows || occupied.has(key(nc, nr))) break;

          addSegment(c * CONFIG.gridSize, r * CONFIG.gridSize, nc * CONFIG.gridSize, nr * CONFIG.gridSize, traceJitter);
          c = nc;
          r = nr;
          occupied.add(key(c, r));
          pts.push({ x: nc * CONFIG.gridSize, y: nr * CONFIG.gridSize });
        }

        if (pts.length >= 2) {
          const endPt = pts[pts.length - 1];
          nodes.push({
            x: endPt.x,
            y: endPt.y,
            jitter: traceJitter,
            hollow: Math.random() > 0.45,
          });
        }
      };

      const generateCircuits = (): void => {
        segments = [];
        nodes = [];
        const occupied = new Set<string>();
        const key = (c: number, r: number): string => `${c},${r}`;

        for (let c = 0; c < cols; c++) {
          for (let r = 0; r < rows; r++) {
            if (isInsideCPU(c * CONFIG.gridSize, r * CONFIG.gridSize, 6)) {
              occupied.add(key(c, r));
            }
          }
        }

        const half = CONFIG.cpuSize / 2;
        const pinCount = 8;
        const pinStep = (CONFIG.cpuSize - 20) / (pinCount - 1);
        const startPoints: Array<{ x: number; y: number; dir: { x: number; y: number } }> = [];

        for (let i = 0; i < pinCount; i++) {
          const offset = -half + 10 + i * pinStep;
          startPoints.push({ x: cx + offset, y: cy - half, dir: { x: 0, y: -1 } });
          startPoints.push({ x: cx + offset, y: cy + half, dir: { x: 0, y: 1 } });
          startPoints.push({ x: cx - half, y: cy + offset, dir: { x: -1, y: 0 } });
          startPoints.push({ x: cx + half, y: cy + offset, dir: { x: 1, y: 0 } });
        }

        for (const sp of startPoints) {
          const c = Math.round((sp.x + sp.dir.x * CONFIG.gridSize) / CONFIG.gridSize);
          const r = Math.round((sp.y + sp.dir.y * CONFIG.gridSize) / CONFIG.gridSize);
          const traceJitter = (Math.random() - 0.5) * CONFIG.traceJitter;
          addSegment(sp.x, sp.y, c * CONFIG.gridSize, r * CONFIG.gridSize, traceJitter);
          growTrace(c, r, occupied, key, 14 + Math.floor(Math.random() * 14), traceJitter);
        }

        const targetTraces = Math.floor((cols * rows * CONFIG.traceDensity) / 4.8);
        for (let i = 0; i < targetTraces; i++) {
          const c = Math.floor(Math.random() * cols);
          const r = Math.floor(Math.random() * rows);
          if (occupied.has(key(c, r))) continue;
          const traceJitter = (Math.random() - 0.5) * CONFIG.traceJitter;
          growTrace(c, r, occupied, key, 5 + Math.floor(Math.random() * 14), traceJitter);
        }
      };

      const drawCPU = (
        targetCtx: CanvasRenderingContext2D,
        gradient: string | CanvasGradient | null,
        intensity: number
      ): void => {
        const size = CONFIG.cpuSize;
        const half = size / 2;
        const x = cx - half;
        const y = cy - half;

        targetCtx.save();
        targetCtx.fillStyle = 'rgba(6, 8, 13, 0.45)';
        targetCtx.strokeStyle = gradient ?? 'rgba(155, 170, 200, 0.06)';
        targetCtx.lineWidth = 1.0;
        targetCtx.globalAlpha = gradient ? 0.05 + intensity * 0.1 : 0.6;

        targetCtx.beginPath();
        drawRoundedBoxPath(targetCtx, x, y, size, size, 10);
        targetCtx.fill();
        targetCtx.stroke();

        const dieSize = size * 0.56;
        const dieOffset = (size - dieSize) / 2;
        targetCtx.fillStyle = 'rgba(8, 10, 16, 0.45)';
        targetCtx.strokeStyle = gradient ?? 'rgba(155, 170, 200, 0.05)';
        targetCtx.lineWidth = 1.0;
        targetCtx.beginPath();
        drawRoundedBoxPath(targetCtx, x + dieOffset, y + dieOffset, dieSize, dieSize, 5);
        targetCtx.fill();
        targetCtx.stroke();

        const coreSize = size * 0.22;
        const coreOffset = (size - coreSize) / 2;
        targetCtx.fillStyle = gradient ?? 'rgba(155, 170, 200, 0.045)';
        targetCtx.globalAlpha = gradient ? 0.05 + intensity * 0.12 : 0.6;
        targetCtx.beginPath();
        drawRoundedBoxPath(targetCtx, x + coreOffset, y + coreOffset, coreSize, coreSize, 3);
        targetCtx.fill();

        targetCtx.restore();
      };

      const renderBaseLayer = (): void => {
        baseCtx.clearRect(0, 0, width, height);
        baseCtx.lineWidth = 1.2;
        baseCtx.lineCap = 'round';
        baseCtx.strokeStyle = CONFIG.baseLineColor;
        baseCtx.beginPath();
        for (const seg of segments) {
          baseCtx.moveTo(seg.x1, seg.y1);
          baseCtx.lineTo(seg.x2, seg.y2);
        }
        baseCtx.stroke();

        for (const node of nodes) {
          baseCtx.beginPath();
          baseCtx.arc(node.x, node.y, 2.3, 0, Math.PI * 2);
          if (node.hollow) {
            baseCtx.fillStyle = '#05060a';
            baseCtx.fill();
            baseCtx.strokeStyle = CONFIG.baseNodeColor;
            baseCtx.lineWidth = 1.15;
            baseCtx.stroke();
          } else {
            baseCtx.fillStyle = CONFIG.baseNodeColor;
            baseCtx.fill();
          }
        }

        drawCPU(baseCtx, null, 0);

        baseCtx.fillStyle = CONFIG.darkOverlayColor;
        baseCtx.fillRect(0, 0, width, height);
      };

      const resizeCircuit = (): void => {
        width = window.innerWidth;
        height = window.innerHeight;
        cx = width / 2;
        cy = height / 2;
        screenRadius = Math.hypot(width, height) + CONFIG.waveBandWidth + 120;

        circuitCanvas.width = width * dpr;
        circuitCanvas.height = height * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        baseCanvas.width = width * dpr;
        baseCanvas.height = height * dpr;
        baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

        cols = Math.ceil(width / CONFIG.gridSize) + 1;
        rows = Math.ceil(height / CONFIG.gridSize) + 1;

        generateCircuits();
        renderBaseLayer();
      };

      triggerCircuitPanelPulse = (): void => {
        if (waves.length >= 2) waves.shift();
        waves.push({
          ox: cx,
          oy: cy,
          radius: 24,
          alpha: 0.9,
          angle: Math.random() * Math.PI * 2,
          p1: Math.random() * Math.PI * 2,
          p2: Math.random() * Math.PI * 2,
          p3: Math.random() * Math.PI * 2,
        });
      };

      const drawWaves = (): void => {
        let activeCpuGradient: string | CanvasGradient | null = null;
        let activeCpuIntensity = 0;

        for (let i = waves.length - 1; i >= 0; i--) {
          const wave = waves[i];
          wave.radius += CONFIG.waveSpeed;

          if (wave.radius > screenRadius * 0.42) {
            wave.alpha -= CONFIG.fadeSpeed;
          }
          if (wave.alpha <= 0 || wave.radius >= screenRadius + CONFIG.waveBandWidth) {
            waves.splice(i, 1);
            continue;
          }

          const monoGrad = createMonochromeGradient(ctx, wave.angle, wave.ox, wave.oy);
          if (wave.alpha > activeCpuIntensity) {
            activeCpuIntensity = wave.alpha;
            activeCpuGradient = monoGrad;
          }

          ctx.save();
          ctx.globalCompositeOperation = 'lighter';

          const innerR = Math.max(0, wave.radius - CONFIG.waveBandWidth);
          const outerR = wave.radius + 45;
          const ringGrad = ctx.createRadialGradient(wave.ox, wave.oy, innerR, wave.ox, wave.oy, outerR);
          ringGrad.addColorStop(0.0, 'rgba(147, 197, 253, 0)');
          ringGrad.addColorStop(0.72, 'rgba(226, 232, 240, 0.85)');
          ringGrad.addColorStop(1.0, 'rgba(147, 197, 253, 0)');
          ctx.fillStyle = ringGrad;
          ctx.globalAlpha = CONFIG.ambientGlowAlpha * wave.alpha;
          ctx.beginPath();
          ctx.arc(wave.ox, wave.oy, outerR, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = monoGrad;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (const seg of segments) {
            const dist = Math.hypot(seg.mx - wave.ox, seg.my - wave.oy);
            const ang = Math.atan2(seg.my - wave.oy, seg.mx - wave.ox);
            const front = getIrregularRadius(wave.radius, ang, wave);
            const d = dist + seg.jitter;
            if (d <= front && d >= front - CONFIG.waveBandWidth) {
              ctx.moveTo(seg.x1, seg.y1);
              ctx.lineTo(seg.x2, seg.y2);
            }
          }

          ctx.globalAlpha = CONFIG.lineHaloAlpha * wave.alpha;
          ctx.lineWidth = 3.4;
          ctx.stroke();

          ctx.globalAlpha = CONFIG.lineCoreAlpha * wave.alpha;
          ctx.lineWidth = 1.4;
          ctx.stroke();

          ctx.fillStyle = '#f8fafc';
          ctx.globalAlpha = CONFIG.nodeAlpha * wave.alpha;
          for (const node of nodes) {
            const dist = Math.hypot(node.x - wave.ox, node.y - wave.oy);
            const ang = Math.atan2(node.y - wave.oy, node.x - wave.ox);
            const front = getIrregularRadius(wave.radius, ang, wave);
            const d = dist + node.jitter;
            if (d <= front && d >= front - CONFIG.waveBandWidth) {
              ctx.beginPath();
              ctx.arc(node.x, node.y, 2.5, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.restore();
        }

        if (activeCpuGradient && activeCpuIntensity > 0) {
          drawCPU(ctx, activeCpuGradient, activeCpuIntensity);
        }
      };

      const animateCircuit = (): void => {
        if (disposed || document.hidden) {
          circuitRafId = null;
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(baseCanvas, 0, 0, width, height);
        drawWaves();
        circuitRafId = requestAnimationFrame(animateCircuit);
      };

      let resizeTimer: number | undefined;
      window.addEventListener('resize', () => {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(resizeCircuit, 150);
      });

      resizeCircuit();
      window.setTimeout(() => triggerCircuitPanelPulse(), 250);
      if (!document.hidden) {
        circuitRafId = requestAnimationFrame(animateCircuit);
      }

      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !disposed && circuitRafId === null) {
          circuitRafId = requestAnimationFrame(animateCircuit);
        }
      });
    }
  }

  // ==========================================
  // PART 2: THREE.JS HINGED UNRAVELING KAIRO LOGO CUBE + HYPERSPACE
  // ==========================================
  const container = document.getElementById('webgl-bg');
  if (!container) return;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 200);
  camera.position.set(0, 0, 7.6);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  container.appendChild(renderer.domElement);

  const createGlowSpriteTexture = (): THREE.CanvasTexture => {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const c = canvas.getContext('2d')!;
    const g = c.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size / 2);
    g.addColorStop(0.0, 'rgba(255, 255, 255, 0.85)');
    g.addColorStop(0.25, 'rgba(200, 230, 255, 0.45)');
    g.addColorStop(0.58, 'rgba(130, 195, 255, 0.15)');
    g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    c.fillStyle = g;
    c.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(canvas);
  };
  const glowSpriteTex = createGlowSpriteTexture();

  scene.add(new THREE.AmbientLight(0x94a3b8, 0.72));
  const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.3);
  keyLight.position.set(5, 10, 7);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.85);
  rimLight.position.set(-6, -4, -5);
  scene.add(rimLight);

  const cubePointLight = new THREE.PointLight(0x93c5fd, 2.2, 18, 2);
  scene.add(cubePointLight);

  const cubeGroup = new THREE.Group();
  scene.add(cubeGroup);

  const glowSpriteMat = new THREE.SpriteMaterial({
    map: glowSpriteTex,
    color: 0x93c5fd,
    transparent: true,
    opacity: 0.62,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const cubeGlowSprite = new THREE.Sprite(glowSpriteMat);
  cubeGlowSprite.scale.set(6.4, 6.4, 1);
  cubeGroup.add(cubeGlowSprite);

  const innerGlowMat = new THREE.SpriteMaterial({
    map: glowSpriteTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.4,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const innerGlowSprite = new THREE.Sprite(innerGlowMat);
  innerGlowSprite.scale.set(3.2, 3.2, 1);
  cubeGroup.add(innerGlowSprite);

  const frameBarMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0x93c5fd,
    emissiveIntensity: 0.65,
    roughness: 0.25,
    metalness: 0.3,
    transparent: true,
    opacity: 0.96,
  });

  const glassPaneMat = new THREE.MeshPhysicalMaterial({
    color: 0x0e1524,
    emissive: 0x93c5fd,
    emissiveIntensity: 0.16,
    roughness: 0.48,
    metalness: 0.1,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const frameEdgeMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
  });

  const S = 2.15;
  const H = S / 2;
  const T = 0.055;
  const GAP = 0.22;
  const segLen = (S - GAP) / 2;
  const halfW = (S - GAP) / 2;

  const sharedFacePaneGeo = new THREE.PlaneGeometry(S - T * 1.2, S - T * 1.2);
  const sharedVBarGeo = new THREE.BoxGeometry(T, S, T);
  const sharedHSegGeo = new THREE.BoxGeometry(segLen, T, T);
  const sharedFaceOutlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(S, S, 0.01));
  const sharedDoorPaneGeo = new THREE.PlaneGeometry(halfW - T * 0.6, S - T * 1.2);
  const sharedDoorHBarGeo = new THREE.BoxGeometry(halfW, T, T);
  const sharedDoorOutlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(halfW, S, 0.01));

  const createLogoFaceGroup = (): THREE.Group => {
    const fg = new THREE.Group();
    fg.add(new THREE.Mesh(sharedFacePaneGeo, glassPaneMat));

    const leftBar = new THREE.Mesh(sharedVBarGeo, frameBarMat);
    leftBar.position.set(-H + T / 2, 0, 0);
    fg.add(leftBar);

    const rightBar = new THREE.Mesh(sharedVBarGeo, frameBarMat);
    rightBar.position.set(H - T / 2, 0, 0);
    fg.add(rightBar);

    const topL = new THREE.Mesh(sharedHSegGeo, frameBarMat);
    topL.position.set(-H + segLen / 2, H - T / 2, 0);
    fg.add(topL);

    const topR = new THREE.Mesh(sharedHSegGeo, frameBarMat);
    topR.position.set(H - segLen / 2, H - T / 2, 0);
    fg.add(topR);

    const botL = new THREE.Mesh(sharedHSegGeo, frameBarMat);
    botL.position.set(-H + segLen / 2, -H + T / 2, 0);
    fg.add(botL);

    const botR = new THREE.Mesh(sharedHSegGeo, frameBarMat);
    botR.position.set(H - segLen / 2, -H + T / 2, 0);
    fg.add(botR);

    fg.add(new THREE.LineSegments(sharedFaceOutlineGeo, frameEdgeMat));
    return fg;
  };

  const createHalfDoorGroup = (isLeft: boolean): THREE.Group => {
    const dg = new THREE.Group();
    dg.add(new THREE.Mesh(sharedDoorPaneGeo, glassPaneMat));

    const outerBar = new THREE.Mesh(sharedVBarGeo, frameBarMat);
    outerBar.position.set(isLeft ? -halfW / 2 + T / 2 : halfW / 2 - T / 2, 0, 0);
    dg.add(outerBar);

    const topBar = new THREE.Mesh(sharedDoorHBarGeo, frameBarMat);
    topBar.position.set(0, H - T / 2, 0);
    dg.add(topBar);

    const botBar = new THREE.Mesh(sharedDoorHBarGeo, frameBarMat);
    botBar.position.set(0, -H + T / 2, 0);
    dg.add(botBar);

    dg.add(new THREE.LineSegments(sharedDoorOutlineGeo, frameEdgeMat));
    return dg;
  };

  const backFace = createLogoFaceGroup();
  backFace.position.set(0, 0, -H);
  cubeGroup.add(backFace);

  const topPivot = new THREE.Group();
  topPivot.position.set(0, H, -H);
  const topWall = createLogoFaceGroup();
  topWall.rotation.x = -Math.PI / 2;
  topWall.position.set(0, 0, H);
  topPivot.add(topWall);
  cubeGroup.add(topPivot);

  const bottomPivot = new THREE.Group();
  bottomPivot.position.set(0, -H, -H);
  const bottomWall = createLogoFaceGroup();
  bottomWall.rotation.x = Math.PI / 2;
  bottomWall.position.set(0, 0, H);
  bottomPivot.add(bottomWall);
  cubeGroup.add(bottomPivot);

  const leftPivot = new THREE.Group();
  leftPivot.position.set(-H, 0, -H);
  const leftWall = createLogoFaceGroup();
  leftWall.rotation.y = -Math.PI / 2;
  leftWall.position.set(0, 0, H);
  leftPivot.add(leftWall);
  cubeGroup.add(leftPivot);

  const rightPivot = new THREE.Group();
  rightPivot.position.set(H, 0, -H);
  const rightWall = createLogoFaceGroup();
  rightWall.rotation.y = Math.PI / 2;
  rightWall.position.set(0, 0, H);
  rightPivot.add(rightWall);
  cubeGroup.add(rightPivot);

  const frontLeftPivot = new THREE.Group();
  frontLeftPivot.position.set(0, 0, S);
  const frontLeftDoor = createHalfDoorGroup(true);
  frontLeftDoor.position.set(halfW / 2, 0, 0);
  frontLeftPivot.add(frontLeftDoor);
  leftPivot.add(frontLeftPivot);

  const frontRightPivot = new THREE.Group();
  frontRightPivot.position.set(0, 0, S);
  const frontRightDoor = createHalfDoorGroup(false);
  frontRightDoor.position.set(-halfW / 2, 0, 0);
  frontRightPivot.add(frontRightDoor);
  rightPivot.add(frontRightPivot);

  const innerCoreGroup = new THREE.Group();
  cubeGroup.add(innerCoreGroup);

  const innerShellMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0x93c5fd,
    emissiveIntensity: 0.72,
    roughness: 0.25,
    metalness: 0.35,
    transparent: true,
    opacity: 0.96,
  });

  const IS = 0.84;
  const IH = IS / 2;
  const IT = 0.045;
  const innerEdgeGeoX = new THREE.BoxGeometry(IS, IT, IT);
  const innerEdgeGeoY = new THREE.BoxGeometry(IT, IS, IT);
  const innerEdgeGeoZ = new THREE.BoxGeometry(IT, IT, IS);

  [-IH, IH].forEach((a) => {
    [-IH, IH].forEach((b) => {
      const ex = new THREE.Mesh(innerEdgeGeoX, innerShellMat);
      ex.position.set(0, a, b);
      innerCoreGroup.add(ex);

      const ey = new THREE.Mesh(innerEdgeGeoY, innerShellMat);
      ey.position.set(a, 0, b);
      innerCoreGroup.add(ey);

      const ez = new THREE.Mesh(innerEdgeGeoZ, innerShellMat);
      ez.position.set(a, b, 0);
      innerCoreGroup.add(ez);
    });
  });

  const darkCoreMat = new THREE.MeshStandardMaterial({
    color: 0x080b12,
    emissive: 0x1e293b,
    emissiveIntensity: 0.3,
    roughness: 0.6,
    transparent: true,
    opacity: 0.92,
  });
  const darkCoreGeo = new THREE.BoxGeometry(0.56, 0.56, 0.56);
  innerCoreGroup.add(new THREE.Mesh(darkCoreGeo, darkCoreMat));

  const strutGeo = new THREE.BoxGeometry(0.036, 0.88, 0.036);
  const upAxis = new THREE.Vector3(0, 1, 0);
  const strutDirScratch = new THREE.Vector3();
  [
    [1, 1, 1], [-1, 1, -1], [-1, -1, 1], [1, -1, -1],
  ].forEach(([dx, dy, dz]) => {
    const strut = new THREE.Mesh(strutGeo, innerShellMat);
    strutDirScratch.set(dx, dy, dz).normalize();
    strut.position.copy(strutDirScratch).multiplyScalar(0.76);
    strut.quaternion.setFromUnitVectors(upAxis, strutDirScratch);
    innerCoreGroup.add(strut);
  });

  // Infinite geometric corridor
  const corridorGroup = new THREE.Group();
  scene.add(corridorGroup);

  const CORRIDOR_COUNT = 24;
  const CORRIDOR_SPACING = 3.2;
  const CORRIDOR_DEPTH = CORRIDOR_COUNT * CORRIDOR_SPACING;
  const frameGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(5.6, 5.6, 0.01));
  const corridorFrames: Array<{ mesh: THREE.LineSegments; mat: THREE.LineBasicMaterial }> = [];

  for (let i = 0; i < CORRIDOR_COUNT; i++) {
    const fMat = new THREE.LineBasicMaterial({
      color: i % 2 === 0 ? 0x93c5fd : 0x88d8b0,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
    });
    const frame = new THREE.LineSegments(frameGeo, fMat);
    frame.position.z = -i * CORRIDOR_SPACING - 4;
    corridorGroup.add(frame);
    corridorFrames.push({ mesh: frame, mat: fMat });
  }

  // Hyperspace star trails
  const STAR_COUNT = 560;
  const starPositions = new Float32Array(STAR_COUNT * 2 * 3);
  const starData: StarDatum[] = [];

  for (let i = 0; i < STAR_COUNT; i++) {
    const angle = Math.random() * Math.PI * 2;
    const radius = 1.4 + Math.random() * 14;
    starData.push({
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      z: -Math.random() * 110,
      speed: 0.7 + Math.random() * 0.9,
    });
  }

  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starMat = new THREE.LineBasicMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.14,
    blending: THREE.AdditiveBlending,
  });
  const starLines = new THREE.LineSegments(starGeo, starMat);
  scene.add(starLines);

  let scrollTarget = 0;
  let scrollCurrent = 0;
  let activePanelIndex = 0;
  let isLaunching = false;
  let launchBoost = 0;

  const railFill = document.getElementById('scroll-rail-fill');
  const warpCtaBox = document.getElementById('warp-cta-box');

  const notifyPanelChange = (nextPanel: number): void => {
    if (nextPanel !== activePanelIndex) {
      activePanelIndex = nextPanel;
      triggerCircuitPanelPulse();
    }
  };

  const panelObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.45) {
          const idx = Number((entry.target as HTMLElement).dataset.panel);
          if (!Number.isNaN(idx)) notifyPanelChange(idx);
        }
      });
    },
    { threshold: [0.45, 0.75] }
  );
  document.querySelectorAll('section.snap-panel').forEach((sec) => panelObserver.observe(sec));

  const onScroll = (): void => {
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    scrollTarget = Math.min(1, Math.max(0, window.scrollY / maxScroll));
    if (railFill) railFill.style.height = `${scrollTarget * 100}%`;

    const approxPanel = Math.min(3, Math.max(0, Math.round(scrollTarget * 3)));
    notifyPanelChange(approxPanel);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const launchApp = (): void => {
    if (isLaunching) return;
    isLaunching = true;
    document.body.classList.add('is-entering');
    triggerCircuitPanelPulse();

    const overlay = document.getElementById('portal-entry-overlay');
    overlay?.classList.add('active');

    window.setTimeout(() => {
      overlay?.classList.add('handoff');
    }, 650);

    window.setTimeout(() => {
      window.location.href = 'main_page.html';
    }, 950);
  };

  window.launchApp = launchApp;
  document.querySelectorAll<HTMLElement>('[data-launch-app="true"]').forEach((btn) => {
    btn.addEventListener('click', launchApp);
  });

  const onResize = (): void => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    onScroll();
  };
  window.addEventListener('resize', onResize);

  const colorBlue = new THREE.Color(0x93c5fd);
  const colorMint = new THREE.Color(0x88d8b0);
  const colorCoral = new THREE.Color(0xf3a696);
  const tempColor = new THREE.Color();
  const timer = new THREE.Timer();
  timer.connect(document);

  const animateWebgl = (timestamp?: number): void => {
    if (disposed || document.hidden) {
      webglRafId = null;
      return;
    }

    timer.update(timestamp);
    const dt = Math.min(0.05, timer.getDelta());
    const elapsed = timer.getElapsed();

    scrollCurrent += (scrollTarget - scrollCurrent) * 0.085;
    const p = scrollCurrent;

    if (isLaunching) {
      launchBoost = Math.min(3.5, launchBoost + dt * 4.2);
    }

    let targetX = 0;
    const targetY = Math.sin(elapsed * 1.35) * 0.14;

    if (isLaunching) {
      targetX = 0;
    } else if (p < 0.333) {
      targetX = THREE.MathUtils.lerp(2.15, -2.2, smoothstep(0.0, 0.333, p));
    } else if (p < 0.666) {
      targetX = THREE.MathUtils.lerp(-2.2, 2.2, smoothstep(0.333, 0.666, p));
    } else {
      targetX = THREE.MathUtils.lerp(2.2, 0.0, smoothstep(0.666, 0.88, p));
    }

    const openProgress = isLaunching
      ? Math.min(1, smoothstep(0.72, 0.98, p) + launchBoost * 0.45)
      : smoothstep(0.72, 0.98, p);
    const warpProgress = isLaunching
      ? Math.min(1, smoothstep(0.8, 0.99, p) + launchBoost * 0.5)
      : smoothstep(0.8, 0.99, p);

    if (circuitCanvas) {
      circuitCanvas.style.opacity = String((0.92 * (1 - warpProgress * 0.94)).toFixed(3));
    }

    const targetZ = THREE.MathUtils.lerp(0, 4.6, openProgress);
    cubeGroup.position.x += (targetX - cubeGroup.position.x) * (isLaunching ? 0.18 : 1);
    cubeGroup.position.y = targetY * (1 - openProgress);
    cubeGroup.position.z += (targetZ - cubeGroup.position.z) * (isLaunching ? 0.18 : 1);

    const rotBlend = 1 - smoothstep(0.0, 0.45, openProgress);
    cubeGroup.rotation.x = (0.58 + Math.sin(elapsed * 0.35) * 0.14 + p * 3.2) * rotBlend;
    cubeGroup.rotation.y = (0.78 + elapsed * 0.32 + p * 4.6) * rotBlend;
    cubeGroup.rotation.z = Math.sin(elapsed * 0.45) * 0.08 * rotBlend;

    if (isLaunching) {
      tempColor.copy(colorBlue);
    } else if (p < 0.35) {
      tempColor.copy(colorBlue).lerp(colorMint, smoothstep(0.1, 0.35, p));
    } else if (p < 0.72) {
      tempColor.copy(colorMint).lerp(colorCoral, smoothstep(0.45, 0.68, p));
    } else {
      tempColor.copy(colorCoral).lerp(colorBlue, smoothstep(0.72, 0.92, p));
    }

    frameBarMat.emissive.copy(tempColor);
    glassPaneMat.emissive.copy(tempColor);
    innerShellMat.emissive.copy(tempColor);
    glowSpriteMat.color.copy(tempColor);
    cubePointLight.color.copy(tempColor);
    cubePointLight.position.copy(cubeGroup.position);

    const glowPulse = 0.6 + Math.sin(elapsed * 2.4) * 0.1;
    glowSpriteMat.opacity = glowPulse * (1 - openProgress * 0.85);
    innerGlowMat.opacity = 0.4 * (1 - openProgress * 0.9);
    cubeGlowSprite.scale.setScalar(6.4 + openProgress * 2.4);

    const doorSwing = smoothstep(0.0, 0.52, openProgress) * (Math.PI * 0.72);
    frontLeftPivot.rotation.y = -doorSwing;
    frontRightPivot.rotation.y = doorSwing;

    const wallUnfold = smoothstep(0.22, 0.88, openProgress) * (Math.PI * 0.62);
    topPivot.rotation.x = -wallUnfold;
    bottomPivot.rotation.x = wallUnfold;
    leftPivot.rotation.y = -wallUnfold;
    rightPivot.rotation.y = wallUnfold;

    const portalScale = 1 + smoothstep(0.45, 1.0, openProgress) * 1.65;
    backFace.scale.setScalar(portalScale);

    const faceFade = 1 - smoothstep(0.74, 1.0, openProgress);
    frameBarMat.opacity = 0.96 * faceFade;
    glassPaneMat.opacity = 0.28 * faceFade;
    frameEdgeMat.opacity = 0.78 * faceFade;

    innerCoreGroup.rotation.y = -elapsed * (0.45 + openProgress * 2.2);
    innerCoreGroup.rotation.x = openProgress * 0.6;
    innerCoreGroup.position.z = -openProgress * 5.2;
    innerCoreGroup.scale.setScalar(1 - openProgress * 0.35);
    innerShellMat.opacity = 0.96 * (1 - smoothstep(0.35, 0.88, openProgress));
    darkCoreMat.opacity = 0.92 * (1 - smoothstep(0.35, 0.88, openProgress));

    warpCtaBox?.classList.toggle('visible', warpProgress > 0.45 && !isLaunching);

    const corridorSpeed = (10 + warpProgress * 26 + launchBoost * 52) * dt;
    corridorFrames.forEach((f, idx) => {
      f.mesh.position.z += corridorSpeed;
      if (f.mesh.position.z > 6) f.mesh.position.z -= CORRIDOR_DEPTH;
      f.mesh.rotation.z = elapsed * 0.15 + idx * 0.04;
      const distFade = smoothstep(-CORRIDOR_DEPTH, -10, f.mesh.position.z);
      f.mat.opacity = warpProgress * 0.16 * distFade;
    });

    const posAttr = starGeo.attributes.position.array as Float32Array;
    const baseSpeed = 1.6 + warpProgress * 68 + launchBoost * 120;
    const streakLength = 0.14 + warpProgress * 8.5 + launchBoost * 18;
    starMat.opacity = 0.12 + warpProgress * 0.38;

    for (let i = 0; i < STAR_COUNT; i++) {
      const s = starData[i];
      s.z += baseSpeed * s.speed * dt;
      if (s.z > 10) s.z = -100 - Math.random() * 20;

      const idx = i * 6;
      posAttr[idx] = s.x;
      posAttr[idx + 1] = s.y;
      posAttr[idx + 2] = s.z;
      posAttr[idx + 3] = s.x;
      posAttr[idx + 4] = s.y;
      posAttr[idx + 5] = s.z - streakLength * s.speed;
    }
    starGeo.attributes.position.needsUpdate = true;

    camera.fov = 55 + warpProgress * 18 + launchBoost * 16;
    camera.updateProjectionMatrix();

    renderer.render(scene, camera);
    webglRafId = requestAnimationFrame(animateWebgl);
  };

  if (!document.hidden) {
    webglRafId = requestAnimationFrame(animateWebgl);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (webglRafId !== null) {
        cancelAnimationFrame(webglRafId);
        webglRafId = null;
      }
    } else if (!disposed && webglRafId === null) {
      timer.reset();
      webglRafId = requestAnimationFrame(animateWebgl);
    }
  });

  const disposeLanding = (): void => {
    if (disposed) return;
    disposed = true;
    if (circuitRafId !== null) cancelAnimationFrame(circuitRafId);
    if (webglRafId !== null) cancelAnimationFrame(webglRafId);
    timer.dispose();
    panelObserver.disconnect();
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);

    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => m.dispose());
      } else if (mat) {
        mat.dispose();
      }
    });
    glowSpriteTex.dispose();
    renderer.dispose();
  };

  window.addEventListener('pagehide', disposeLanding);
}

initLanding();
