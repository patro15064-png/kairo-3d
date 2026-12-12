import * as THREE from 'three';
import { ICON_PATHS, getNodeStyle } from '../core/presets';
import type { AppearanceConfig, IconKey, SafeEdge, SafeNode } from '../core/types';
import type { PacketVisualRef } from './svgRenderer';

export interface StudioSceneStateProvider {
  getNodes: () => SafeNode[];
  getEdges: () => SafeEdge[];
  getAppearance: () => AppearanceConfig;
  getSelectedNodeId: () => string | null;
  getHoveredNodeId: () => string | null;
  setHoveredNodeId: (id: string | null) => void;
  getViewMode: () => '3d' | '2d';
  isTransitioning2D: () => boolean;
  isPlaying: () => boolean;
  getRps: () => number;
  onSelectNode: (id: string | null) => void;
}

interface NodeMeshRecord {
  root: THREE.Group;
  hitMesh: THREE.Mesh;
  frameBarMat: THREE.MeshStandardMaterial;
  glassPaneMat: THREE.MeshPhysicalMaterial;
  frameEdgeMat: THREE.LineBasicMaterial;
  darkCoreMat: THREE.MeshStandardMaterial;
  glowSpriteMat: THREE.SpriteMaterial;
  glowSprite: THREE.Sprite;
  innerCoreGroup: THREE.Group;
  iconSprite: THREE.Sprite;
  iconTex: THREE.CanvasTexture;
  nodeLight: THREE.PointLight;
  poolMat: THREE.MeshBasicMaterial;
  poolMesh: THREE.Mesh;
  baseLightIntensity: number;
  spawnDelay: number;
  currentScale: number;
  squishStartDelay: number;
  squishStartScale: THREE.Vector3 | null;
  squishStartY: number | undefined;
}

interface EdgeRenderEntry {
  outerTubeMesh: THREE.Mesh;
  outerTubeGeo: THREE.TubeGeometry;
  outerTubeMat: THREE.MeshPhysicalMaterial;
  innerLineObj: THREE.Line;
  innerLineGeo: THREE.BufferGeometry;
  innerLineMat: THREE.LineBasicMaterial;
  edge: SafeEdge;
}

interface ThreePacketEntry extends PacketVisualRef {
  group: THREE.Group;
  coreMat: THREE.MeshBasicMaterial;
  flareMat: THREE.SpriteMaterial;
  flareSprite: THREE.Sprite;
  curve: THREE.QuadraticBezierCurve3;
}

interface CameraAnim {
  startTime: number;
  duration: number;
  fromTheta: number;
  fromPhi: number;
  fromRadius: number;
  toTheta: number;
  toPhi: number;
  toRadius: number;
}

const DEFAULT_CAM = { theta: 0.62, phi: 0.88, radius: 11.4 };
const TOP_DOWN_CAM = { theta: 0.0, phi: 0.14, radius: 12.4 };
// Aiming slightly below the graph lifts it above the bottom simulation dock, so the
// nearest node and its label never sit underneath it.
const CAM_LOOK_AT_Y = -0.98;

const S = 0.98;
const H = S / 2;
const T = 0.015;
const GAP = 0.14;
const segLen = (S - GAP) / 2;
const IS = 0.42;
const IH = IS / 2;
const IT = 0.012;

const FACE_CONFIGS: Array<{ pos: [number, number, number]; rot: [number, number, number] }> = [
  { pos: [0, 0, H], rot: [0, 0, 0] },
  { pos: [0, 0, -H], rot: [0, Math.PI, 0] },
  { pos: [H, 0, 0], rot: [0, Math.PI / 2, 0] },
  { pos: [-H, 0, 0], rot: [0, -Math.PI / 2, 0] },
  { pos: [0, H, 0], rot: [-Math.PI / 2, 0, 0] },
  { pos: [0, -H, 0], rot: [Math.PI / 2, 0, 0] },
];

const STRUT_DIRS: Array<[number, number, number]> = [
  [1, 1, 1],
  [-1, 1, -1],
  [-1, -1, 1],
  [1, -1, -1],
];

function easeOutBack(t: number): number {
  const c1 = 1.55;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function createMatteFrostTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(size, size);
  for (let i = 0; i < imgData.data.length; i += 4) {
    const v = 135 + Math.floor((Math.random() - 0.5) * 38);
    imgData.data[i] = v;
    imgData.data[i + 1] = v;
    imgData.data[i + 2] = v;
    imgData.data[i + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

function createFloorPoolTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 0.30)');
  g.addColorStop(0.45, 'rgba(255, 255, 255, 0.12)');
  g.addColorStop(0.68, 'rgba(255, 255, 255, 0.14)');
  g.addColorStop(0.74, 'rgba(255, 255, 255, 0.04)');
  g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

function createGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 0.65)');
  g.addColorStop(0.3, 'rgba(200, 230, 255, 0.28)');
  g.addColorStop(0.65, 'rgba(130, 195, 255, 0.08)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

function createPulseStreakTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 32;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  g.addColorStop(0.35, 'rgba(255, 255, 255, 0.28)');
  g.addColorStop(0.5, 'rgba(255, 255, 255, 0.95)');
  g.addColorStop(0.65, 'rgba(255, 255, 255, 0.28)');
  g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  const vg = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, h / 2);
  vg.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  vg.addColorStop(0.45, 'rgba(255, 255, 255, 0.4)');
  vg.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);
  return new THREE.CanvasTexture(canvas);
}

function createNodeIconTexture(iconKey: IconKey, glowCss: string): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const pathMarkup = ICON_PATHS[iconKey] || ICON_PATHS.cpu;

  const svgStr = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24"
         fill="none" stroke="#f8fafc" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
      ${pathMarkup}
    </svg>`;
  const img = new Image();
  const tex = new THREE.CanvasTexture(canvas);
  img.onload = () => {
    ctx.clearRect(0, 0, size, size);
    ctx.shadowColor = glowCss;
    ctx.shadowBlur = 8;
    ctx.drawImage(img, 18, 18, size - 36, size - 36);
    tex.needsUpdate = true;
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr);
  return tex;
}

export class ThreeStudioEngine {
  private readonly threeContainer: HTMLElement;
  private readonly labelsLayer: HTMLElement;
  private readonly viewportEl: HTMLElement;
  private readonly provider: StudioSceneStateProvider;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly graphGroup: THREE.Group;

  // Persistent shared textures
  private readonly frostTexture: THREE.CanvasTexture;
  private readonly floorPoolTexture: THREE.CanvasTexture;
  private readonly glowSpriteTex: THREE.CanvasTexture;
  private readonly pulseStreakTex: THREE.CanvasTexture;

  // Persistent shared geometries
  private readonly hitBoxGeo = new THREE.BoxGeometry(S, S, S);
  private readonly paneGeo = new THREE.PlaneGeometry(S - T * 1.1, S - T * 1.1);
  private readonly vBarGeo = new THREE.BoxGeometry(T, S, T);
  private readonly hSegGeo = new THREE.BoxGeometry(segLen, T, T);
  private readonly faceOutlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(S, S, 0.004));
  private readonly innerEdgeGeoX = new THREE.BoxGeometry(IS, IT, IT);
  private readonly innerEdgeGeoY = new THREE.BoxGeometry(IT, IS, IT);
  private readonly innerEdgeGeoZ = new THREE.BoxGeometry(IT, IT, IS);
  private readonly darkCoreGeo = new THREE.BoxGeometry(0.26, 0.26, 0.26);
  private readonly strutGeo = new THREE.BoxGeometry(0.010, 0.40, 0.010);
  private readonly floorPoolGeo = new THREE.PlaneGeometry(2.15, 2.15);
  private readonly streakCoreGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.16, 6);
  private readonly floorGeo = new THREE.PlaneGeometry(60, 60);
  private readonly floorMat: THREE.MeshStandardMaterial;

  // Pre-allocated scratch math objects (zero allocations inside animate)
  private readonly labelProjVec = new THREE.Vector3();
  private readonly tangentTargetVec = new THREE.Vector3();
  private readonly scratchPoint = new THREE.Vector3();
  private readonly scratchTangent = new THREE.Vector3();
  private readonly scratchStrutDir = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly raycaster = new THREE.Raycaster();
  private readonly mouseVec = new THREE.Vector2();

  private nodeMeshes = new Map<string, NodeMeshRecord>();
  private hitMeshes: THREE.Mesh[] = [];
  private edgeEntries: EdgeRenderEntry[] = [];
  private packets: ThreePacketEntry[] = [];
  private labelEls = new Map<string, HTMLDivElement>();

  private camTheta = DEFAULT_CAM.theta;
  private camPhi = DEFAULT_CAM.phi;
  private camRadius = DEFAULT_CAM.radius;
  private isDragging = false;
  private prevMouse = { x: 0, y: 0 };
  private dragDistance = 0;
  private cameraAnim: CameraAnim | null = null;

  private sceneSpawnTime = performance.now();
  private spawnMode: 'pop' | 'extrude2d' | 'squish2d' = 'pop';
  private onSquishComplete: (() => void) | null = null;

  private rafId: number | null = null;
  private transitionRafId: number | null = null;
  private disposed = false;
  private resizeObserver: ResizeObserver | null = null;
  private on2DPacketTick: ((now: number, packets: PacketVisualRef[]) => void) | null = null;

  constructor(
    threeContainer: HTMLElement,
    labelsLayer: HTMLElement,
    viewportEl: HTMLElement,
    provider: StudioSceneStateProvider,
    on2DPacketTick: (now: number, packets: PacketVisualRef[]) => void
  ) {
    this.threeContainer = threeContainer;
    this.labelsLayer = labelsLayer;
    this.viewportEl = viewportEl;
    this.provider = provider;
    this.on2DPacketTick = on2DPacketTick;

    this.streakCoreGeo.rotateX(Math.PI / 2);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.threeContainer.appendChild(this.renderer.domElement);

    this.frostTexture = createMatteFrostTexture();
    this.floorPoolTexture = createFloorPoolTexture();
    this.glowSpriteTex = createGlowSpriteTexture();
    this.pulseStreakTex = createPulseStreakTexture();

    this.scene.add(new THREE.AmbientLight(0x94a3b8, 0.58));
    const topLight = new THREE.DirectionalLight(0xf8fafc, 1.15);
    topLight.position.set(3, 14, 5);
    this.scene.add(topLight);
    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    rimLight.position.set(-6, 4, -5);
    this.scene.add(rimLight);

    this.floorMat = new THREE.MeshStandardMaterial({
      color: 0x090b10,
      roughness: 0.85,
      metalness: 0.1,
    });
    const floorReceiver = new THREE.Mesh(this.floorGeo, this.floorMat);
    floorReceiver.rotation.x = -Math.PI / 2;
    floorReceiver.position.y = -0.50;
    this.scene.add(floorReceiver);

    const grid = new THREE.GridHelper(20, 20, 0x242c3d, 0x121621);
    grid.position.y = -0.49;
    this.scene.add(grid);

    this.graphGroup = new THREE.Group();
    this.scene.add(this.graphGroup);

    this.updateCamera();
    this.bindEvents();
  }

  private updateCamera(): void {
    this.camera.position.x = this.camRadius * Math.sin(this.camPhi) * Math.sin(this.camTheta);
    this.camera.position.y = this.camRadius * Math.cos(this.camPhi);
    this.camera.position.z = this.camRadius * Math.sin(this.camPhi) * Math.cos(this.camTheta);
    this.camera.lookAt(0, CAM_LOOK_AT_Y, 0);
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    dom.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    dom.addEventListener('wheel', this.handleWheel, { passive: true });
    dom.addEventListener('click', this.handleClick);
    window.addEventListener('resize', this.resizeRenderer);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('pagehide', this.dispose);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resizeRenderer());
      this.resizeObserver.observe(this.viewportEl);
    }
  }

  private readonly handleMouseDown = (e: MouseEvent): void => {
    this.isDragging = true;
    this.cameraAnim = null;
    this.dragDistance = 0;
    this.prevMouse = { x: e.clientX, y: e.clientY };
  };

  private readonly handleMouseUp = (): void => {
    this.isDragging = false;
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    this.mouseVec.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouseVec.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    if (!this.isDragging) {
      this.raycaster.setFromCamera(this.mouseVec, this.camera);
      const hits = this.raycaster.intersectObjects(this.hitMeshes);
      const hoveredId = hits.length > 0 ? (hits[0].object.userData.id as string) : null;
      this.provider.setHoveredNodeId(hoveredId);
      this.renderer.domElement.style.cursor = hoveredId ? 'pointer' : 'grab';
      return;
    }

    this.renderer.domElement.style.cursor = 'grabbing';
    const dx = e.clientX - this.prevMouse.x;
    const dy = e.clientY - this.prevMouse.y;
    this.dragDistance += Math.abs(dx) + Math.abs(dy);
    this.camTheta -= dx * 0.006;
    this.camPhi = Math.max(0.14, Math.min(1.45, this.camPhi - dy * 0.006));
    this.prevMouse = { x: e.clientX, y: e.clientY };
    this.updateCamera();
  };

  private readonly handleWheel = (e: WheelEvent): void => {
    this.cameraAnim = null;
    this.camRadius = Math.max(6, Math.min(20, this.camRadius + e.deltaY * 0.008));
    this.updateCamera();
  };

  private readonly handleClick = (e: MouseEvent): void => {
    if (this.dragDistance > 6) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.mouseVec.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouseVec.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.mouseVec, this.camera);
    const hits = this.raycaster.intersectObjects(this.hitMeshes);
    this.provider.onSelectNode(hits.length > 0 ? (hits[0].object.userData.id as string) : null);
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    } else if (!this.disposed && this.rafId === null) {
      this.rafId = requestAnimationFrame(this.animate);
    }
  };

  public start(): void {
    this.resizeRenderer();
    if (!document.hidden && this.rafId === null) {
      this.rafId = requestAnimationFrame(this.animate);
    }
  }

  public getPackets(): PacketVisualRef[] {
    return this.packets;
  }

  public getCanvasElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public renderSnapshotFrame(): void {
    this.renderer.render(this.scene, this.camera);
  }

  public readonly resizeRenderer = (): void => {
    const w = this.viewportEl.clientWidth;
    const h = this.viewportEl.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    if (this.provider.getViewMode() === '3d' || this.provider.isTransitioning2D()) {
      this.renderer.render(this.scene, this.camera);
    }
  };

  public syncCanvasDuringTransition(durationMs = 360): void {
    if (this.transitionRafId !== null) cancelAnimationFrame(this.transitionRafId);
    const start = performance.now();
    const step = (now: number): void => {
      this.resizeRenderer();
      if (now - start < durationMs) {
        this.transitionRafId = requestAnimationFrame(step);
      } else {
        this.transitionRafId = null;
        this.resizeRenderer();
      }
    };
    this.transitionRafId = requestAnimationFrame(step);
  }

  public triggerPopInAnimation(): void {
    this.spawnMode = 'pop';
    this.onSquishComplete = null;
    this.sceneSpawnTime = performance.now();
    const nodes = this.provider.getNodes();
    nodes.forEach((n, index) => {
      const rec = this.nodeMeshes.get(n.id);
      const lbl = this.labelEls.get(n.id);
      if (!rec) return;
      rec.spawnDelay = Math.min(index * 50, 550);
      rec.currentScale = 0.001;
      rec.root.scale.setScalar(0.001);
      rec.poolMesh.scale.setScalar(0.001);
      rec.nodeLight.intensity = 0;
      if (lbl) {
        lbl.style.opacity = '0';
        lbl.style.transform = 'translate(-50%, -50%) scale(0.82)';
      }
    });
  }

  public trigger2DTo3DTransition(): void {
    this.spawnMode = 'extrude2d';
    this.onSquishComplete = null;
    const now = performance.now();
    this.sceneSpawnTime = now;
    const app = this.provider.getAppearance();

    this.camTheta = TOP_DOWN_CAM.theta;
    this.camPhi = TOP_DOWN_CAM.phi;
    this.camRadius = TOP_DOWN_CAM.radius;
    this.updateCamera();

    this.cameraAnim = {
      startTime: now,
      duration: 640,
      fromTheta: this.camTheta,
      fromPhi: this.camPhi,
      fromRadius: this.camRadius,
      toTheta: DEFAULT_CAM.theta,
      toPhi: DEFAULT_CAM.phi,
      toRadius: DEFAULT_CAM.radius,
    };

    this.provider.getNodes().forEach((n, index) => {
      const rec = this.nodeMeshes.get(n.id);
      const lbl = this.labelEls.get(n.id);
      if (!rec) return;
      rec.spawnDelay = Math.min(index * 28, 350);
      rec.currentScale = 1.0;

      const flatSy = 0.04;
      const floorY = -0.48 + S * flatSy * 0.5;
      rec.root.position.set(n.pos[0], floorY, n.pos[2]);
      rec.root.scale.set(1.16 * app.boxScale, flatSy, 0.72 * app.boxScale);

      rec.iconSprite.material.opacity = 0;
      rec.poolMesh.scale.setScalar(0.85 * app.boxScale);
      rec.nodeLight.intensity = rec.baseLightIntensity * 0.25;
      if (lbl) {
        lbl.style.opacity = '0';
        lbl.style.transform = 'translate(-50%, -50%) scale(0.88)';
      }
    });
  }

  public trigger3DTo2DTransition(onDone: () => void): void {
    this.spawnMode = 'squish2d';
    this.onSquishComplete = onDone;
    const now = performance.now();
    const camDuration = 340;

    this.provider.getNodes().forEach((n, index) => {
      const rec = this.nodeMeshes.get(n.id);
      if (!rec) return;
      rec.squishStartDelay = 180 + Math.min(index * 20, 260);
      rec.squishStartScale = rec.root.scale.clone();
      rec.squishStartY = rec.root.position.y;
    });

    this.sceneSpawnTime = now;
    this.cameraAnim = {
      startTime: now,
      duration: camDuration,
      fromTheta: this.camTheta,
      fromPhi: this.camPhi,
      fromRadius: this.camRadius,
      toTheta: TOP_DOWN_CAM.theta,
      toPhi: TOP_DOWN_CAM.phi,
      toRadius: TOP_DOWN_CAM.radius,
    };
  }

  private disposePreviousGraphResources(): void {
    for (const rec of this.nodeMeshes.values()) {
      rec.frameBarMat.dispose();
      rec.glassPaneMat.dispose();
      rec.frameEdgeMat.dispose();
      rec.darkCoreMat.dispose();
      rec.glowSpriteMat.dispose();
      rec.iconSprite.material.dispose();
      rec.iconTex.dispose();
      rec.poolMat.dispose();
      (rec.hitMesh.material as THREE.Material).dispose();
    }
    for (const entry of this.edgeEntries) {
      entry.outerTubeGeo.dispose();
      entry.outerTubeMat.dispose();
      entry.innerLineGeo.dispose();
      entry.innerLineMat.dispose();
    }
    for (const pkt of this.packets) {
      pkt.coreMat.dispose();
      pkt.flareMat.dispose();
    }
    while (this.graphGroup.children.length > 0) {
      this.graphGroup.remove(this.graphGroup.children[0]);
    }
    this.labelsLayer.innerHTML = '';
    this.nodeMeshes.clear();
    this.hitMeshes = [];
    this.edgeEntries = [];
    this.packets = [];
    this.labelEls.clear();
  }

  private buildKairoLogoCube(node: SafeNode, app: AppearanceConfig): NodeMeshRecord {
    const st = getNodeStyle(node);
    const root = new THREE.Group();
    root.position.set(node.pos[0], node.pos[1], node.pos[2]);

    const glowSpriteMat = new THREE.SpriteMaterial({
      map: this.glowSpriteTex,
      color: st.tintHex,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowSprite = new THREE.Sprite(glowSpriteMat);
    glowSprite.scale.set(2.4, 2.4, 1);
    root.add(glowSprite);

    const frameBarMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: st.tintHex,
      emissiveIntensity: app.emissiveIntensity,
      roughness: 0.28,
      metalness: 0.25,
      transparent: true,
      opacity: 0.92,
    });

    const glassPaneMat = new THREE.MeshPhysicalMaterial({
      color: st.bodyHex,
      emissive: st.tintHex,
      emissiveIntensity: app.emissiveIntensity * 0.24,
      roughness: app.roughness,
      roughnessMap: this.frostTexture,
      bumpMap: this.frostTexture,
      bumpScale: 0.003,
      metalness: app.metalness,
      transparent: true,
      opacity: app.opacity,
      clearcoat: app.clearcoat,
      clearcoatRoughness: Math.max(0.08, app.roughness * 0.85),
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const frameEdgeMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: app.edgeOpacity,
      blending: THREE.AdditiveBlending,
    });

    for (const cfg of FACE_CONFIGS) {
      const fg = new THREE.Group();
      fg.position.set(...cfg.pos);
      fg.rotation.set(...cfg.rot);

      fg.add(new THREE.Mesh(this.paneGeo, glassPaneMat));

      const leftBar = new THREE.Mesh(this.vBarGeo, frameBarMat);
      leftBar.position.set(-H + T / 2, 0, 0);
      fg.add(leftBar);

      const rightBar = new THREE.Mesh(this.vBarGeo, frameBarMat);
      rightBar.position.set(H - T / 2, 0, 0);
      fg.add(rightBar);

      const topL = new THREE.Mesh(this.hSegGeo, frameBarMat);
      topL.position.set(-H + segLen / 2, H - T / 2, 0);
      fg.add(topL);

      const topR = new THREE.Mesh(this.hSegGeo, frameBarMat);
      topR.position.set(H - segLen / 2, H - T / 2, 0);
      fg.add(topR);

      const botL = new THREE.Mesh(this.hSegGeo, frameBarMat);
      botL.position.set(-H + segLen / 2, -H + T / 2, 0);
      fg.add(botL);

      const botR = new THREE.Mesh(this.hSegGeo, frameBarMat);
      botR.position.set(H - segLen / 2, -H + T / 2, 0);
      fg.add(botR);

      fg.add(new THREE.LineSegments(this.faceOutlineGeo, frameEdgeMat));
      root.add(fg);
    }

    const innerCoreGroup = new THREE.Group();
    root.add(innerCoreGroup);

    [-IH, IH].forEach((a) => {
      [-IH, IH].forEach((b) => {
        const ex = new THREE.Mesh(this.innerEdgeGeoX, frameBarMat);
        ex.position.set(0, a, b);
        innerCoreGroup.add(ex);

        const ey = new THREE.Mesh(this.innerEdgeGeoY, frameBarMat);
        ey.position.set(a, 0, b);
        innerCoreGroup.add(ey);

        const ez = new THREE.Mesh(this.innerEdgeGeoZ, frameBarMat);
        ez.position.set(a, b, 0);
        innerCoreGroup.add(ez);
      });
    });

    const darkCoreMat = new THREE.MeshStandardMaterial({
      color: 0x080b12,
      emissive: 0x1e293b,
      emissiveIntensity: 0.22,
      roughness: 0.65,
      transparent: true,
      opacity: 0.85,
    });
    innerCoreGroup.add(new THREE.Mesh(this.darkCoreGeo, darkCoreMat));

    for (const [dx, dy, dz] of STRUT_DIRS) {
      const strut = new THREE.Mesh(this.strutGeo, frameBarMat);
      this.scratchStrutDir.set(dx, dy, dz).normalize();
      strut.position.copy(this.scratchStrutDir).multiplyScalar(0.34);
      strut.quaternion.setFromUnitVectors(this.upAxis, this.scratchStrutDir);
      innerCoreGroup.add(strut);
    }

    const iconTex = createNodeIconTexture(node.icon, st.css);
    const iconSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: iconTex, transparent: true, opacity: 0.95, depthTest: false })
    );
    iconSprite.scale.set(0.34, 0.34, 1);
    iconSprite.visible = app.showIcons;
    root.add(iconSprite);

    const nodeLight = new THREE.PointLight(st.lightHex, app.lightIntensity, 4.4, 2);
    nodeLight.position.set(0, 0.05, 0);
    root.add(nodeLight);

    const hitMesh = new THREE.Mesh(
      this.hitBoxGeo,
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitMesh.userData = { id: node.id };
    root.add(hitMesh);

    const poolMat = new THREE.MeshBasicMaterial({
      map: this.floorPoolTexture,
      color: st.tintHex,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const poolMesh = new THREE.Mesh(this.floorPoolGeo, poolMat);
    poolMesh.rotation.x = -Math.PI / 2;
    poolMesh.position.set(node.pos[0], -0.48, node.pos[2]);
    poolMesh.visible = app.showFloorPools;
    poolMesh.frustumCulled = false;

    root.traverse((obj) => {
      obj.frustumCulled = false;
    });

    return {
      root,
      hitMesh,
      frameBarMat,
      glassPaneMat,
      frameEdgeMat,
      darkCoreMat,
      glowSpriteMat,
      glowSprite,
      innerCoreGroup,
      iconSprite,
      iconTex,
      nodeLight,
      poolMat,
      poolMesh,
      baseLightIntensity: app.lightIntensity,
      spawnDelay: 0,
      currentScale: 0.001,
      squishStartDelay: 180,
      squishStartScale: null,
      squishStartY: undefined,
    };
  }

  public rebuildScene(): void {
    this.disposePreviousGraphResources();

    const nodes = this.provider.getNodes();
    const edges = this.provider.getEdges();
    const app = this.provider.getAppearance();
    const nodeMap = new Map<string, SafeNode>();

    nodes.forEach((n, index) => {
      nodeMap.set(n.id, n);
      const st = getNodeStyle(n);
      const rec = this.buildKairoLogoCube(n, app);
      rec.spawnDelay = Math.min(index * 50, 550);
      rec.root.scale.setScalar(0.001);
      rec.poolMesh.scale.setScalar(0.001);

      this.graphGroup.add(rec.poolMesh);
      this.graphGroup.add(rec.root);
      this.nodeMeshes.set(n.id, rec);
      this.hitMeshes.push(rec.hitMesh);

      const lbl = document.createElement('div');
      lbl.className = 'node-label-3d';
      lbl.style.setProperty('--node-glow', st.glow);
      lbl.style.opacity = '0';
      lbl.style.transform = 'translate(-50%, -50%) scale(0.82)';
      lbl.textContent = n.label;
      this.labelsLayer.appendChild(lbl);
      this.labelEls.set(n.id, lbl);
    });

    for (const e of edges) {
      const fromNode = nodeMap.get(e.from);
      const toNode = nodeMap.get(e.to);
      if (!fromNode || !toNode) continue;

      const p1 = new THREE.Vector3(...fromNode.pos);
      const p2 = new THREE.Vector3(...toNode.pos);
      const mid = p1.clone().lerp(p2, 0.5);
      mid.y += e.inCycle ? 0.28 : 0.16;

      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      const srcStyle = getNodeStyle(fromNode);

      const outerTubeGeo = new THREE.TubeGeometry(curve, 32, 0.015, 8, false);
      const outerTubeMat = new THREE.MeshPhysicalMaterial({
        color: e.inCycle ? 0xfde68a : 0xe2e8f0,
        emissive: e.inCycle ? 0xf59e0b : srcStyle.tintHex,
        emissiveIntensity: e.inCycle ? 0.26 : 0.10,
        roughness: 0.12,
        metalness: 0.05,
        clearcoat: 1.0,
        transparent: true,
        opacity: e.inCycle ? 0.28 : 0.16,
        depthWrite: false,
      });
      const outerTubeMesh = new THREE.Mesh(outerTubeGeo, outerTubeMat);
      outerTubeMesh.frustumCulled = false;
      this.graphGroup.add(outerTubeMesh);

      const innerLineGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(28));
      const innerLineMat = new THREE.LineBasicMaterial({
        color: e.inCycle ? 0xfbbf24 : srcStyle.edgeHex,
        transparent: true,
        opacity: e.inCycle ? 0.45 : 0.22,
      });
      const innerLineObj = new THREE.Line(innerLineGeo, innerLineMat);
      innerLineObj.frustumCulled = false;
      this.graphGroup.add(innerLineObj);

      this.edgeEntries.push({
        outerTubeMesh,
        outerTubeGeo,
        outerTubeMat,
        innerLineObj,
        innerLineGeo,
        innerLineMat,
        edge: e,
      });

      for (let i = 0; i < 2; i++) {
        const pulseGroup = new THREE.Group();
        pulseGroup.frustumCulled = false;

        const coreMat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const coreMesh = new THREE.Mesh(this.streakCoreGeo, coreMat);
        coreMesh.frustumCulled = false;
        pulseGroup.add(coreMesh);

        const flareMat = new THREE.SpriteMaterial({
          map: this.pulseStreakTex,
          color: e.inCycle ? 0xfbbf24 : srcStyle.edgeHex,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const flareSprite = new THREE.Sprite(flareMat);
        flareSprite.scale.set(0.24, 0.08, 1);
        flareSprite.frustumCulled = false;
        pulseGroup.add(flareSprite);

        this.graphGroup.add(pulseGroup);
        this.packets.push({
          group: pulseGroup,
          coreMat,
          flareMat,
          flareSprite,
          curve,
          t: i * 0.5,
          phase: i * Math.PI,
          edge: e,
          colorHex: e.inCycle ? 0xfbbf24 : srcStyle.edgeHex,
        });
      }
    }

    this.spawnMode = 'pop';
    this.onSquishComplete = null;
    this.sceneSpawnTime = performance.now();
    this.updateNodeVisuals();
  }

  public updateNodeVisuals(): void {
    const app = this.provider.getAppearance();
    const nodes = this.provider.getNodes();
    const selectedId = this.provider.getSelectedNodeId();
    const nodeMap = new Map<string, SafeNode>();

    for (const n of nodes) {
      nodeMap.set(n.id, n);
      const rec = this.nodeMeshes.get(n.id);
      const lbl = this.labelEls.get(n.id);
      if (!rec) continue;

      const st = getNodeStyle(n);
      const isSelected = selectedId === n.id;

      rec.frameBarMat.emissive.setHex(st.tintHex);
      rec.frameBarMat.emissiveIntensity = isSelected
        ? app.emissiveIntensity + 0.22
        : app.emissiveIntensity;

      rec.glassPaneMat.color.setHex(st.bodyHex);
      rec.glassPaneMat.emissive.setHex(st.tintHex);
      rec.glassPaneMat.emissiveIntensity =
        (isSelected ? app.emissiveIntensity + 0.18 : app.emissiveIntensity) * 0.24;
      rec.glassPaneMat.roughness = app.roughness;
      rec.glassPaneMat.metalness = app.metalness;
      rec.glassPaneMat.clearcoat = app.clearcoat;
      rec.glassPaneMat.clearcoatRoughness = Math.max(0.08, app.roughness * 0.85);
      rec.glassPaneMat.opacity = isSelected ? Math.min(0.95, app.opacity + 0.07) : app.opacity;

      rec.frameEdgeMat.color.setHex(isSelected ? 0xffffff : st.edgeHex);
      rec.frameEdgeMat.opacity = isSelected ? Math.min(1, app.edgeOpacity + 0.2) : app.edgeOpacity;

      rec.glowSpriteMat.color.setHex(st.tintHex);
      rec.glowSpriteMat.opacity =
        (isSelected ? 0.42 : 0.24) * Math.min(1.4, app.emissiveIntensity * 1.8 + 0.2);

      rec.nodeLight.color.setHex(st.lightHex);
      rec.baseLightIntensity = isSelected ? app.lightIntensity * 1.45 : app.lightIntensity;

      rec.poolMesh.visible = app.showFloorPools;
      rec.poolMat.color.setHex(st.tintHex);
      rec.poolMat.opacity = isSelected ? 0.36 : 0.24;

      rec.iconSprite.visible = app.showIcons;

      if (lbl) {
        lbl.style.display = app.showLabels ? 'block' : 'none';
        lbl.style.setProperty('--node-glow', st.glow);
        lbl.className =
          'node-label-3d' +
          (isSelected ? ' selected' : '') +
          (st.state === 'slow' ? ' warn' : '') +
          (st.state === 'crashed' || st.state === 'cascaded' ? ' crashed' : '');
      }
    }

    for (const entry of this.edgeEntries) {
      const src = nodeMap.get(entry.edge.from);
      if (!src) continue;
      const st = getNodeStyle(src);
      entry.outerTubeMat.emissive.setHex(entry.edge.inCycle ? 0xf59e0b : st.tintHex);
      entry.innerLineMat.color.setHex(entry.edge.inCycle ? 0xfbbf24 : st.edgeHex);
    }
  }

  private readonly animate = (): void => {
    if (this.disposed || document.hidden) {
      this.rafId = null;
      return;
    }
    this.rafId = requestAnimationFrame(this.animate);

    const now = performance.now();
    const nodes = this.provider.getNodes();
    const nodeMap = new Map<string, SafeNode>();
    for (const n of nodes) nodeMap.set(n.id, n);

    const rps = this.provider.getRps();
    const speedBase = 0.0045 + (rps / 5000) * 0.018;
    const app = this.provider.getAppearance();

    if (this.provider.isPlaying()) {
      for (const p of this.packets) {
        const toNode = nodeMap.get(p.edge.to);
        const fromNode = nodeMap.get(p.edge.from);
        const crashed = Boolean(
          (toNode && (toNode.crashed || toNode.cascadedFailure)) ||
            (fromNode && (fromNode.crashed || fromNode.cascadedFailure))
        );
        const delayFactor = toNode ? Math.max(0.15, 1 - toNode.injectedLatency / 2400) : 1;

        let pulseColorHex: number;
        if (crashed && !(toNode && toNode.circuitBreaker)) {
          pulseColorHex = 0xf87171;
          p.t = (p.t + speedBase * 0.25) % 1;
        } else if (toNode && toNode.injectedLatency > 0) {
          pulseColorHex = 0xf59e0b;
          p.t = (p.t + speedBase * delayFactor) % 1;
        } else if (p.edge.inCycle) {
          pulseColorHex = 0xfbbf24;
          p.t = (p.t + speedBase * delayFactor) % 1;
        } else {
          pulseColorHex = fromNode ? getNodeStyle(fromNode).edgeHex : 0xe4e4e7;
          p.t = (p.t + speedBase * delayFactor) % 1;
        }

        p.colorHex = pulseColorHex;
        p.flareMat.color.setHex(pulseColorHex);

        const shimmer = 0.9 + 0.15 * Math.sin(now * 0.008 + p.phase);
        p.flareSprite.scale.set(0.24 * shimmer, 0.075 * shimmer, 1);

        p.curve.getPoint(p.t, this.scratchPoint);
        p.curve.getTangent(p.t, this.scratchTangent);
        p.group.position.copy(this.scratchPoint);
        this.tangentTargetVec.copy(this.scratchPoint).add(this.scratchTangent);
        p.group.lookAt(this.tangentTargetVec);
      }
    }

    if (this.provider.getViewMode() === '2d' && !this.provider.isTransitioning2D()) {
      this.on2DPacketTick?.(now, this.packets);
      return;
    }

    if (this.cameraAnim) {
      const camT = Math.min(1, Math.max(0, (now - this.cameraAnim.startTime) / this.cameraAnim.duration));
      const easedCam = easeInOutCubic(camT);
      this.camTheta = this.cameraAnim.fromTheta + (this.cameraAnim.toTheta - this.cameraAnim.fromTheta) * easedCam;
      this.camPhi = this.cameraAnim.fromPhi + (this.cameraAnim.toPhi - this.cameraAnim.fromPhi) * easedCam;
      this.camRadius = this.cameraAnim.fromRadius + (this.cameraAnim.toRadius - this.cameraAnim.fromRadius) * easedCam;
      this.updateCamera();
      if (camT >= 1) this.cameraAnim = null;
    }

    const w = this.threeContainer.clientWidth;
    const h = this.threeContainer.clientHeight;
    if (w <= 0 || h <= 0) return;

    let allSquishedDone = true;
    const selectedId = this.provider.getSelectedNodeId();
    const hoveredId = this.provider.getHoveredNodeId();

    for (const n of nodes) {
      const rec = this.nodeMeshes.get(n.id);
      const lbl = this.labelEls.get(n.id);
      if (!rec || !lbl) continue;

      const isSelected = selectedId === n.id;
      const isHovered = hoveredId === n.id;
      const elapsedSinceSpawn = now - this.sceneSpawnTime - rec.spawnDelay;
      const targetHeightOffsetY = (app.boxScale * app.boxHeight - 1) * (S * 0.5);

      if (this.spawnMode === 'squish2d') {
        const squishDelay = rec.squishStartDelay || 180;
        const elapsedSquish = now - this.sceneSpawnTime - squishDelay;
        const squishDuration = 320;
        const rawT = elapsedSquish < 0 ? 0 : Math.min(1, elapsedSquish / squishDuration);
        if (rawT < 1) allSquishedDone = false;

        const squishEase = easeInOutCubic(rawT);
        const startSx = rec.squishStartScale ? rec.squishStartScale.x : app.boxScale;
        const startSy = rec.squishStartScale ? rec.squishStartScale.y : app.boxScale * app.boxHeight;
        const startSz = rec.squishStartScale ? rec.squishStartScale.z : app.boxScale;
        const flatSy = 0.04;
        const targetSx = 1.16 * app.boxScale;
        const targetSz = 0.72 * app.boxScale;

        const sx = startSx + (targetSx - startSx) * squishEase;
        const sy = startSy + (flatSy - startSy) * squishEase;
        const sz = startSz + (targetSz - startSz) * squishEase;

        const targetFloorY = -0.48 + S * sy * 0.5;
        const startY = rec.squishStartY !== undefined ? rec.squishStartY : n.pos[1];
        const posY = startY * (1 - squishEase) + targetFloorY * squishEase;

        rec.root.position.set(n.pos[0], posY, n.pos[2]);
        rec.root.rotation.set(0, 0, 0);
        rec.root.scale.set(sx, sy, sz);

        rec.iconSprite.scale.set(0.34, 0.34, 1);
        rec.iconSprite.material.opacity = Math.max(0, 0.95 * (1 - rawT * 2.6));
        rec.glowSprite.scale.set(2.4, 2.4 * Math.max(0.25, sy / app.boxScale), 1);
        rec.poolMesh.scale.setScalar((1.0 - 0.15 * squishEase) * app.boxScale);
        rec.nodeLight.intensity = rec.baseLightIntensity * (1.0 - 0.75 * squishEase);

        this.labelProjVec.set(n.pos[0], n.pos[1] - 0.58, n.pos[2]).project(this.camera);
        lbl.style.left = `${(this.labelProjVec.x * 0.5 + 0.5) * w}px`;
        lbl.style.top = `${(-this.labelProjVec.y * 0.5 + 0.5) * h}px`;

        const lblAlpha = Math.max(0, 1 - rawT * 1.8);
        lbl.style.opacity = String(lblAlpha);
        lbl.style.transform = `translate(-50%, -50%) scale(${(1 - 0.1 * rawT).toFixed(3)})`;
        continue;
      }

      if (this.spawnMode === 'extrude2d') {
        const extrudeDuration = 540;
        const rawT = elapsedSinceSpawn < 0 ? 0 : Math.min(1, elapsedSinceSpawn / extrudeDuration);
        const growEase = easeOutCubic(rawT);
        const overshoot = rawT > 0 ? easeOutBack(rawT) : 0;

        const flatSy = 0.04;
        const targetSy = app.boxScale * app.boxHeight;
        const sy = flatSy + (targetSy - flatSy) * Math.max(0, overshoot);
        const sx = (1.16 * (1 - growEase) + 1.0 * growEase) * app.boxScale;
        const sz = (0.72 * (1 - growEase) + 1.0 * growEase) * app.boxScale;

        const currentPosY = -0.48 + S * sy * 0.5;
        rec.root.position.set(n.pos[0], currentPosY, n.pos[2]);
        rec.root.rotation.set(0, 0, 0);
        rec.root.scale.set(sx, sy, sz);
        rec.currentScale = 1.0;

        rec.iconSprite.scale.set(0.34, 0.34 / Math.max(0.35, sy / app.boxScale), 1);
        rec.iconSprite.material.opacity = rawT > 0.35 ? Math.min(0.95, (rawT - 0.35) * 1.6) : 0;
        rec.glowSprite.scale.set(2.4, 2.4 / Math.max(0.5, sy / app.boxScale), 1);
        rec.poolMesh.scale.setScalar((0.85 + 0.15 * growEase) * app.boxScale);
        rec.nodeLight.intensity = rec.baseLightIntensity * (0.25 + 0.75 * growEase);

        this.labelProjVec.set(n.pos[0], n.pos[1] - 0.58, n.pos[2]).project(this.camera);
        lbl.style.left = `${(this.labelProjVec.x * 0.5 + 0.5) * w}px`;
        lbl.style.top = `${(-this.labelProjVec.y * 0.5 + 0.5) * h}px`;

        const lblAlpha = rawT > 0.3 ? Math.min(1, (rawT - 0.3) / 0.55) : 0;
        const lblScale = 0.88 + 0.12 * lblAlpha;
        lbl.style.opacity = String(lblAlpha);
        lbl.style.transform = `translate(-50%, -50%) scale(${lblScale.toFixed(3)})`;
        continue;
      }

      const popDuration = 420;
      let popProgress = 1;
      let popScale = 1;
      let popLiftY = 0;

      if (elapsedSinceSpawn < 0) {
        popProgress = 0;
        popScale = 0.001;
        popLiftY = -0.26;
      } else if (elapsedSinceSpawn < popDuration) {
        popProgress = Math.min(1, Math.max(0, elapsedSinceSpawn / popDuration));
        popScale = Math.max(0.001, easeOutBack(popProgress));
        popLiftY = (1 - popProgress) * -0.26;
      }

      rec.root.position.set(n.pos[0], n.pos[1] + targetHeightOffsetY + popLiftY, n.pos[2]);
      rec.root.rotation.set(0, 0, 0);

      const targetScale = (isSelected ? 1.07 : isHovered ? 1.03 : 1.0) * popScale;
      if (elapsedSinceSpawn < popDuration) {
        rec.currentScale = targetScale;
      } else {
        rec.currentScale += (targetScale - rec.currentScale) * 0.16;
      }

      const sx = rec.currentScale * app.boxScale;
      const sy = rec.currentScale * app.boxScale * app.boxHeight;
      const sz = rec.currentScale * app.boxScale;
      rec.root.scale.set(sx, sy, sz);

      rec.iconSprite.scale.set(0.34, 0.34 / Math.max(0.5, app.boxHeight), 1);
      rec.iconSprite.material.opacity = 0.95;
      rec.glowSprite.scale.set(2.4, 2.4 / Math.max(0.5, app.boxHeight), 1);

      const lightFactor = Math.min(1, Math.max(0, popProgress));
      rec.poolMesh.scale.setScalar(lightFactor * app.boxScale);
      rec.nodeLight.intensity = rec.baseLightIntensity * lightFactor;

      this.labelProjVec.set(n.pos[0], n.pos[1] - 0.58, n.pos[2]).project(this.camera);
      lbl.style.left = `${(this.labelProjVec.x * 0.5 + 0.5) * w}px`;
      lbl.style.top = `${(-this.labelProjVec.y * 0.5 + 0.5) * h}px`;

      const lblAlpha = popProgress > 0.25 ? Math.min(1, (popProgress - 0.25) / 0.55) : 0;
      const lblScale = 0.85 + 0.15 * lblAlpha;
      lbl.style.opacity = String(lblAlpha);
      lbl.style.transform = `translate(-50%, -50%) scale(${lblScale.toFixed(3)})`;
    }

    this.renderer.render(this.scene, this.camera);

    if (this.spawnMode === 'squish2d' && allSquishedDone && !this.cameraAnim) {
      this.spawnMode = 'pop';
      const cb = this.onSquishComplete;
      this.onSquishComplete = null;
      cb?.();
    }
  };

  public readonly dispose = (): void => {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.transitionRafId !== null) cancelAnimationFrame(this.transitionRafId);

    this.resizeObserver?.disconnect();
    const dom = this.renderer.domElement;
    dom.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    dom.removeEventListener('wheel', this.handleWheel);
    dom.removeEventListener('click', this.handleClick);
    window.removeEventListener('resize', this.resizeRenderer);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('pagehide', this.dispose);

    this.disposePreviousGraphResources();

    this.hitBoxGeo.dispose();
    this.paneGeo.dispose();
    this.vBarGeo.dispose();
    this.hSegGeo.dispose();
    this.faceOutlineGeo.dispose();
    this.innerEdgeGeoX.dispose();
    this.innerEdgeGeoY.dispose();
    this.innerEdgeGeoZ.dispose();
    this.darkCoreGeo.dispose();
    this.strutGeo.dispose();
    this.floorPoolGeo.dispose();
    this.streakCoreGeo.dispose();
    this.floorGeo.dispose();
    this.floorMat.dispose();

    this.frostTexture.dispose();
    this.floorPoolTexture.dispose();
    this.glowSpriteTex.dispose();
    this.pulseStreakTex.dispose();

    this.renderer.dispose();
  };
}
