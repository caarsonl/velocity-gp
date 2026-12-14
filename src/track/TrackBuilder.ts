import * as THREE from 'three';
import { QualityLevel, RacingLineMode, TrackDefinition, TrackZone } from '../types';

export interface TrackSample {
  index: number;
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  s: number;
  norm: number;
  curvature: number; // signed rad/m
  recommendedSpeed: number; // m/s
  inBoostZone: boolean;
  inPitZone: boolean;
}

export interface TrackProjection {
  index: number;
  s: number;
  norm: number;
  lateralOffset: number; // +right, -left
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  curvature: number;
  recommendedSpeed: number;
  surface: 'asphalt' | 'kerb' | 'runoff' | 'pitlane';
  inBoostZone: boolean;
  inPitZone: boolean;
}

const UP = new THREE.Vector3(0, 1, 0);

function isInZone(norm: number, zone: TrackZone): boolean {
  if (zone.startNorm <= zone.endNorm) {
    return norm >= zone.startNorm && norm <= zone.endNorm;
  }
  // Wraps around 1.0 -> 0.0
  return norm >= zone.startNorm || norm <= zone.endNorm;
}

function createAsphaltTexture(isNight: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Base asphalt
  ctx.fillStyle = isNight ? '#1e222b' : '#2b2f38';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle aggregate grain
  for (let i = 0; i < 9000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = isNight ? 24 + Math.random() * 24 : 36 + Math.random() * 34;
    ctx.fillStyle = `rgb(${v},${v},${v + 4})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle darker rubbered-in racing groove in the center
  const grad = ctx.createLinearGradient(0, 0, 512, 0);
  grad.addColorStop(0.0, 'rgba(0,0,0,0)');
  grad.addColorStop(0.25, 'rgba(0,0,0,0.18)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.24)');
  grad.addColorStop(0.75, 'rgba(0,0,0,0.18)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Crisp white track limit lines along edges
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(10, 0, 10, 512);
  ctx.fillRect(492, 0, 10, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function createKerbTexture(primary: string, secondary: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = primary;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = secondary;
  ctx.fillRect(0, 128, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function createSponsorBarrierTexture(isNight: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isNight ? '#0f172a' : '#1e293b';
  ctx.fillRect(0, 0, 1024, 128);

  const sponsors = [
    { text: 'VELOCITY GP', bg: '#dc2626', fg: '#ffffff' },
    { text: 'APEX TIRES', bg: '#0f172a', fg: '#facc15' },
    { text: 'AERO TECH', bg: '#0284c7', fg: '#ffffff' },
    { text: 'VGP HYBRID', bg: '#111827', fg: '#34d399' },
  ];

  const segW = 256;
  sponsors.forEach((sp, i) => {
    ctx.fillStyle = sp.bg;
    ctx.fillRect(i * segW + 4, 8, segW - 8, 112);
    ctx.fillStyle = sp.fg;
    ctx.font = 'bold 30px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sp.text, i * segW + segW / 2, 64);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

function createCheckeredTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const sq = 16;
  for (let y = 0; y < 64; y += sq) {
    for (let x = 0; x < 256; x += sq) {
      ctx.fillStyle = ((x / sq + y / sq) % 2 === 0) ? '#ffffff' : '#111827';
      ctx.fillRect(x, y, sq, sq);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export class BuiltTrack {
  public readonly def: TrackDefinition;
  public readonly group: THREE.Group;
  public readonly samples: TrackSample[];
  public readonly totalLength: number;
  public readonly startLights: THREE.Mesh[] = [];
  public readonly racingLineMesh: THREE.Mesh;
  public readonly minimapPoints: { x: number; y: number }[] = [];
  public readonly asphaltMaterial: THREE.MeshStandardMaterial;

  private readonly racingLineMaterials: {
    full: THREE.MeshBasicMaterial;
    corners: THREE.MeshBasicMaterial;
  };

  constructor(def: TrackDefinition, quality: QualityLevel) {
    this.def = def;
    this.group = new THREE.Group();
    const isNight = def.theme === 'night';

    // 1. Build closed Catmull-Rom spline
    const pts = def.controlPoints.map(([x, z]) => new THREE.Vector3(x, 0, z));
    const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);

    const N = 720;
    const rawPoints = curve.getSpacedPoints(N);
    // rawPoints has N+1 points where rawPoints[N] === rawPoints[0]
    rawPoints.pop();

    // Compute cumulative lengths and tangents
    const samples: TrackSample[] = [];
    let cumS = 0;
    for (let i = 0; i < N; i++) {
      const prev = rawPoints[(i - 1 + N) % N];
      const curr = rawPoints[i];
      const next = rawPoints[(i + 1) % N];
      if (i > 0) {
        cumS += curr.distanceTo(rawPoints[i - 1]);
      }
      const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
      const right = new THREE.Vector3().crossVectors(tangent, UP).normalize();

      // Signed curvature using cross product of incoming & outgoing directions
      const v1 = new THREE.Vector3().subVectors(curr, prev);
      const v2 = new THREE.Vector3().subVectors(next, curr);
      const len = (v1.length() + v2.length()) * 0.5;
      v1.normalize();
      v2.normalize();
      const crossY = v1.z * v2.x - v1.x * v2.z; // signed turn angle approx
      const dot = THREE.MathUtils.clamp(v1.dot(v2), -1, 1);
      const angle = Math.acos(dot) * Math.sign(crossY);
      const curvature = len > 0.001 ? angle / len : 0;

      samples.push({
        index: i,
        pos: curr.clone(),
        tangent,
        right,
        s: cumS,
        norm: 0,
        curvature,
        recommendedSpeed: 92, // filled below
        inBoostZone: false,
        inPitZone: false,
      });
    }
    const closingDist = rawPoints[0].distanceTo(rawPoints[N - 1]);
    this.totalLength = cumS + closingDist;

    for (let i = 0; i < N; i++) {
      samples[i].norm = samples[i].s / this.totalLength;
      samples[i].inBoostZone = def.boostZones.some((z) => isInZone(samples[i].norm, z));
      samples[i].inPitZone = isInZone(samples[i].norm, def.pitLaneZone);
    }

    // 2. Peak-preserving curvature & physics-matched recommended cornering speeds
    const peakCurv = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let maxK = 0;
      let avgK = 0;
      for (let k = -2; k <= 2; k++) {
        const ak = Math.abs(samples[(i + k + N) % N].curvature);
        avgK += ak;
        if (ak > maxK) maxK = ak;
      }
      // Blend peak + local mean so tight hairpins are never underestimated
      peakCurv[i] = maxK * 0.65 + (avgK / 5) * 0.35;
    }

    const maxSpeed = 93; // ~335 km/h
    for (let i = 0; i < N; i++) {
      const k = peakCurv[i];
      if (k > 0.0012) {
        // Solve v^2 * k = latGrip(v) iteratively with realistic open-wheel downforce & margin
        let v = Math.sqrt(26 / k);
        for (let iter = 0; iter < 3; iter++) {
          const df = 1.0 + 0.00028 * v * v;
          const safeLatAccel = 26.5 * df;
          v = Math.sqrt(safeLatAccel / k);
        }
        samples[i].recommendedSpeed = Math.min(maxSpeed, Math.max(18, v));
      } else {
        samples[i].recommendedSpeed = maxSpeed;
      }
    }

    // Backward braking propagation (2 passes around closed loop with realistic 25 m/s^2 braking margin)
    const maxBrakeDecel = 25; // m/s^2
    for (let pass = 0; pass < 2; pass++) {
      for (let i = N - 1; i >= 0; i--) {
        const nextIdx = (i + 1) % N;
        const ds = samples[i].pos.distanceTo(samples[nextIdx].pos);
        const vNext = samples[nextIdx].recommendedSpeed;
        const vAllow = Math.sqrt(vNext * vNext + 2 * maxBrakeDecel * ds);
        if (vAllow < samples[i].recommendedSpeed) {
          samples[i].recommendedSpeed = vAllow;
        }
      }
    }

    this.samples = samples;

    // 3. Precompute normalized minimap points (0..100 SVG coordinate space)
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const s of samples) {
      if (s.pos.x < minX) minX = s.pos.x;
      if (s.pos.x > maxX) maxX = s.pos.x;
      if (s.pos.z < minZ) minZ = s.pos.z;
      if (s.pos.z > maxZ) maxZ = s.pos.z;
    }
    const span = Math.max(maxX - minX, maxZ - minZ) || 1;
    const padX = (span - (maxX - minX)) * 0.5;
    const padZ = (span - (maxZ - minZ)) * 0.5;
    for (let i = 0; i < N; i += 4) {
      const p = samples[i].pos;
      this.minimapPoints.push({
        x: 8 + ((p.x - minX + padX) / span) * 84,
        y: 8 + ((p.z - minZ + padZ) / span) * 84,
      });
    }

    // 4a. Procedural Sky Dome with vertical gradient + sun/stars
    this.buildSkyDome(def);

    // 4b. Build ground terrain plane
    const groundColor =
      def.scenery === 'street'
        ? '#1e293b'
        : def.scenery === 'night'
          ? '#0b1120'
          : def.scenery === 'temple'
            ? '#3b6b35'
            : '#2f5e34';
    const groundGeo = new THREE.PlaneGeometry(2400, 2400);
    const groundMat = new THREE.MeshStandardMaterial({
      color: groundColor,
      roughness: 0.95,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.15;
    ground.receiveShadow = quality !== 'low';
    this.group.add(ground);

    // Harbor water plane for street & night circuits
    if (def.scenery === 'street' || def.scenery === 'night') {
      const waterGeo = new THREE.PlaneGeometry(2400, 2400);
      const waterMat = new THREE.MeshStandardMaterial({
        color: def.scenery === 'night' ? '#07172b' : '#1e4e79',
        roughness: 0.16,
        metalness: 0.65,
      });
      const water = new THREE.Mesh(waterGeo, waterMat);
      water.rotation.x = -Math.PI / 2;
      water.position.y = -0.25;
      this.group.add(water);
    }

    // 5. Build main asphalt track ribbon
    const halfW = def.trackWidth / 2;
    const asphaltTex = createAsphaltTexture(isNight);
    asphaltTex.repeat.set(1, Math.round(this.totalLength / 14));
    this.asphaltMaterial = new THREE.MeshStandardMaterial({
      map: asphaltTex,
      roughness: 0.74,
      metalness: 0.1,
      envMapIntensity: 0.9,
    });
    const asphaltMesh = this.buildRibbonMesh(samples, -halfW, halfW, 0.02, this.asphaltMaterial, this.totalLength / 14);
    asphaltMesh.receiveShadow = quality !== 'low';
    this.group.add(asphaltMesh);

    // 6. Build runoff aprons (left & right)
    const runoffW = def.scenery === 'street' ? 2.5 : 8.5;
    const runoffMat = new THREE.MeshStandardMaterial({
      color: def.scenery === 'street' ? '#334155' : def.scenery === 'night' ? '#172033' : '#4a5548',
      roughness: 0.92,
    });
    this.group.add(this.buildRibbonMesh(samples, -halfW - runoffW, -halfW - 1.1, -0.02, runoffMat, 1));
    this.group.add(this.buildRibbonMesh(samples, halfW + 1.1, halfW + runoffW, -0.02, runoffMat, 1));

    // 7. Build kerbs (left & right)
    const kerbTex = createKerbTexture(def.kerbPrimary, def.kerbSecondary);
    kerbTex.repeat.set(1, Math.round(this.totalLength / 4));
    const kerbMat = new THREE.MeshStandardMaterial({
      map: kerbTex,
      roughness: 0.6,
      emissive: isNight ? new THREE.Color(def.kerbPrimary) : new THREE.Color('#000000'),
      emissiveIntensity: isNight ? 0.35 : 0,
    });
    this.group.add(this.buildRibbonMesh(samples, -halfW - 1.15, -halfW + 0.05, 0.05, kerbMat, this.totalLength / 4));
    this.group.add(this.buildRibbonMesh(samples, halfW - 0.05, halfW + 1.15, 0.05, kerbMat, this.totalLength / 4));

    // 8. Build safety barriers (recessed along right pit lane so pit entry is open on street tracks too!)
    const barrierOffset = halfW + runoffW;
    const barrierTex = createSponsorBarrierTexture(isNight);
    barrierTex.repeat.set(Math.round(this.totalLength / 32), 1);
    const barrierMat = new THREE.MeshStandardMaterial({
      map: barrierTex,
      roughness: 0.5,
      metalness: 0.18,
    });
    this.group.add(this.buildWallMesh(samples, -barrierOffset, 1.35, barrierMat, true, false));
    this.group.add(this.buildWallMesh(samples, barrierOffset, 1.35, barrierMat, false, true));

    // Glowing accent strips on night circuit
    if (isNight) {
      const neonMat = new THREE.MeshBasicMaterial({ color: '#06b6d4' });
      this.group.add(this.buildRibbonMesh(samples, -barrierOffset - 0.1, -barrierOffset + 0.15, 1.38, neonMat, 1));
      this.group.add(this.buildRibbonMesh(samples, barrierOffset - 0.15, barrierOffset + 0.1, 1.38, neonMat, 1));
    }

    // 9. Build Pit Lane strip & Pit Garage on right side of start straight
    this.buildPitLane(samples, halfW, isNight);

    // 10. Build Start/Finish checkered line, painted 21-car grid boxes & overhead gantry
    this.buildStartFinishGantry(samples[0], halfW, isNight);
    this.buildStartingGridBoxes();
    this.buildBrakingBoards(samples, halfW);

    // 11. Build Boost Zone green/cyan chevron markers on track
    this.buildBoostZoneMarkers(samples, halfW);

    // 12. Build Dynamic Racing Line mesh (vertex-colored by braking/speed)
    this.racingLineMaterials = {
      full: new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
      corners: new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    };
    this.racingLineMesh = this.buildRacingLineMesh(samples);
    this.group.add(this.racingLineMesh);

    // 13. Build instanced trackside scenery (grandstands, trees/buildings, floodlights)
    this.buildScenery(samples, barrierOffset, quality, isNight);
  }

  public setRacingLineMode(mode: RacingLineMode): void {
    if (mode === 'off') {
      this.racingLineMesh.visible = false;
      return;
    }
    this.racingLineMesh.visible = true;
    const colors = this.racingLineMesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const N = this.samples.length;
    const c = new THREE.Color();
    for (let i = 0; i <= N; i++) {
      const s = this.samples[i % N];
      const nextS = this.samples[(i + 6) % N];
      const speedDrop = s.recommendedSpeed - nextS.recommendedSpeed;
      const isBraking = speedDrop > 3.5 || s.recommendedSpeed < 58;
      const isHeavyBrake = speedDrop > 10 || s.recommendedSpeed < 42;

      if (mode === 'corners' && !isBraking) {
        c.setRGB(0.05, 0.1, 0.05);
      } else if (isHeavyBrake) {
        c.set('#ef4444');
      } else if (isBraking) {
        c.set('#f59e0b');
      } else {
        c.set('#22c55e');
      }
      colors.setXYZ(i * 2, c.r, c.g, c.b);
      colors.setXYZ(i * 2 + 1, c.r, c.g, c.b);
    }
    colors.needsUpdate = true;
    this.racingLineMesh.material = this.racingLineMaterials[mode];
  }

  public setWetness(wetness: number): void {
    // Wet asphalt becomes darker and shinier
    this.asphaltMaterial.roughness = THREE.MathUtils.lerp(0.78, 0.24, wetness);
    this.asphaltMaterial.metalness = THREE.MathUtils.lerp(0.08, 0.35, wetness);
  }

  public setStartLights(redCount: number, greenGo: boolean): void {
    this.startLights.forEach((mesh, idx) => {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (greenGo) {
        mat.color.set('#22c55e');
        mat.emissive.set('#22c55e');
        mat.emissiveIntensity = 2.2;
      } else if (idx < redCount) {
        mat.color.set('#ff1e1e');
        mat.emissive.set('#ff1e1e');
        mat.emissiveIntensity = 2.5;
      } else {
        mat.color.set('#1f2937');
        mat.emissive.set('#000000');
        mat.emissiveIntensity = 0;
      }
    });
  }

  public getSampleAtS(s: number): TrackSample {
    const wrapped = ((s % this.totalLength) + this.totalLength) % this.totalLength;
    const norm = wrapped / this.totalLength;
    const idx = Math.floor(norm * this.samples.length) % this.samples.length;
    return this.samples[idx];
  }

  public projectPoint(x: number, z: number, hintIndex?: number): TrackProjection {
    const N = this.samples.length;
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < N) {
      const window = 28;
      for (let offset = -window; offset <= window; offset++) {
        const i = (hintIndex + offset + N) % N;
        const p = this.samples[i].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
    }

    // Fallback full scan if far from hint or no hint
    if (bestDistSq > 900 || hintIndex === undefined) {
      for (let i = 0; i < N; i++) {
        const p = this.samples[i].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
    }

    const s0 = this.samples[bestIdx];
    const dx = x - s0.pos.x;
    const dz = z - s0.pos.z;
    const along = dx * s0.tangent.x + dz * s0.tangent.z;
    const lateralOffset = dx * s0.right.x + dz * s0.right.z;

    let s = s0.s + along;
    s = ((s % this.totalLength) + this.totalLength) % this.totalLength;
    const norm = s / this.totalLength;

    const halfW = this.def.trackWidth / 2;
    const absLat = Math.abs(lateralOffset);
    let surface: 'asphalt' | 'kerb' | 'runoff' | 'pitlane' = 'asphalt';
    if (s0.inPitZone && lateralOffset > halfW + 0.8 && lateralOffset < halfW + 7.5) {
      surface = 'pitlane';
    } else if (absLat <= halfW - 0.1) {
      surface = 'asphalt';
    } else if (absLat <= halfW + 1.25) {
      surface = 'kerb';
    } else {
      surface = 'runoff';
    }

    return {
      index: bestIdx,
      s,
      norm,
      lateralOffset,
      pos: s0.pos,
      tangent: s0.tangent,
      right: s0.right,
      curvature: s0.curvature,
      recommendedSpeed: s0.recommendedSpeed,
      surface,
      inBoostZone: s0.inBoostZone,
      inPitZone: s0.inPitZone,
    };
  }

  private buildRibbonMesh(
    samples: TrackSample[],
    leftOffset: number,
    rightOffset: number,
    y: number,
    material: THREE.Material,
    vRepeat: number
  ): THREE.Mesh {
    const N = samples.length;
    const positions = new Float32Array((N + 1) * 2 * 3);
    const uvs = new Float32Array((N + 1) * 2 * 2);
    const indices: number[] = [];

    for (let i = 0; i <= N; i++) {
      const s = samples[i % N];
      const v = (i / N) * vRepeat;

      const lx = s.pos.x + s.right.x * leftOffset;
      const lz = s.pos.z + s.right.z * leftOffset;
      const rx = s.pos.x + s.right.x * rightOffset;
      const rz = s.pos.z + s.right.z * rightOffset;

      const pIdx = i * 6;
      positions[pIdx] = lx;
      positions[pIdx + 1] = y;
      positions[pIdx + 2] = lz;
      positions[pIdx + 3] = rx;
      positions[pIdx + 4] = y;
      positions[pIdx + 5] = rz;

      const uvIdx = i * 4;
      uvs[uvIdx] = 0;
      uvs[uvIdx + 1] = v;
      uvs[uvIdx + 2] = 1;
      uvs[uvIdx + 3] = v;

      if (i < N) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, material);
  }

  private buildWallMesh(
    samples: TrackSample[],
    offset: number,
    height: number,
    material: THREE.Material,
    faceRight: boolean,
    recessForPit: boolean
  ): THREE.Mesh {
    const N = samples.length;
    const positions = new Float32Array((N + 1) * 2 * 3);
    const uvs = new Float32Array((N + 1) * 2 * 2);
    const indices: number[] = [];
    const halfW = this.def.trackWidth / 2;

    for (let i = 0; i <= N; i++) {
      const s = samples[i % N];
      const u = i / N;
      const effOffset =
        recessForPit && s.inPitZone ? Math.max(offset, halfW + 7.8) : offset;
      const wx = s.pos.x + s.right.x * effOffset;
      const wz = s.pos.z + s.right.z * effOffset;

      const pIdx = i * 6;
      positions[pIdx] = wx;
      positions[pIdx + 1] = 0;
      positions[pIdx + 2] = wz;
      positions[pIdx + 3] = wx;
      positions[pIdx + 4] = height;
      positions[pIdx + 5] = wz;

      const uvIdx = i * 4;
      uvs[uvIdx] = u;
      uvs[uvIdx + 1] = 0;
      uvs[uvIdx + 2] = u;
      uvs[uvIdx + 3] = 1;

      if (i < N) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        if (faceRight) {
          indices.push(a, c, b, b, c, d);
        } else {
          indices.push(a, b, c, b, d, c);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, material);
  }

  private buildSkyDome(def: TrackDefinition): void {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, def.skyTop);
    grad.addColorStop(0.52, def.skyHorizon);
    grad.addColorStop(1.0, def.fogColor);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    if (def.theme === 'night') {
      // Crisp night starfield
      for (let i = 0; i < 240; i++) {
        const sx = Math.random() * 512;
        const sy = Math.random() * 120;
        const alpha = 0.35 + Math.random() * 0.65;
        ctx.fillStyle = `rgba(226, 232, 240, ${alpha})`;
        ctx.fillRect(sx, sy, 1.5, 1.5);
      }
      // Subtle moon glow
      const moonGrad = ctx.createRadialGradient(380, 58, 3, 380, 58, 36);
      moonGrad.addColorStop(0, 'rgba(224, 242, 254, 0.95)');
      moonGrad.addColorStop(0.3, 'rgba(147, 197, 253, 0.35)');
      moonGrad.addColorStop(1, 'rgba(147, 197, 253, 0)');
      ctx.fillStyle = moonGrad;
      ctx.fillRect(340, 18, 80, 80);
    } else {
      // Glowing sun disc & atmospheric halo
      const sunX = def.theme === 'sunset' ? 140 : 340;
      const sunY = def.theme === 'sunset' ? 112 : 64;
      const sunGrad = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 55);
      sunGrad.addColorStop(0, 'rgba(255, 253, 240, 1)');
      sunGrad.addColorStop(0.25, def.theme === 'sunset' ? 'rgba(251, 146, 60, 0.55)' : 'rgba(255, 247, 200, 0.45)');
      sunGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(sunX - 60, sunY - 60, 120, 120);
    }

    const tex = new THREE.CanvasTexture(canvas);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1350, 24, 16),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false })
    );
    this.group.add(dome);
  }

  private buildStartingGridBoxes(): void {
    const lineMat = new THREE.MeshBasicMaterial({ color: '#f8fafc', transparent: true, opacity: 0.85 });
    const frontGeo = new THREE.PlaneGeometry(2.6, 0.22);
    const sideGeo = new THREE.PlaneGeometry(0.18, 2.2);

    for (let gridIdx = 0; gridIdx < 21; gridIdx++) {
      const distBehind = 16 + gridIdx * 8.2;
      const sample = this.getSampleAtS(this.totalLength - distBehind);
      const sideOffset = gridIdx % 2 === 0 ? -3.1 : 3.1;
      const yaw = Math.atan2(sample.tangent.x, sample.tangent.z);

      const box = new THREE.Group();
      box.position.set(
        sample.pos.x + sample.right.x * sideOffset,
        0.045,
        sample.pos.z + sample.right.z * sideOffset
      );
      box.rotation.y = yaw;

      const front = new THREE.Mesh(frontGeo, lineMat);
      front.rotation.x = -Math.PI / 2;
      front.position.set(0, 0, 2.5);
      box.add(front);

      for (const s of [-1, 1]) {
        const sideLine = new THREE.Mesh(sideGeo, lineMat);
        sideLine.rotation.x = -Math.PI / 2;
        sideLine.position.set(s * 1.25, 0, 1.45);
        box.add(sideLine);
      }
      this.group.add(box);
    }
  }

  private buildBrakingBoards(samples: TrackSample[], halfW: number): void {
    const N = samples.length;
    const makeBoardTex = (label: string) => {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 64;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, 128, 64);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, 122, 58);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 34px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 64, 34);
      return new THREE.CanvasTexture(c);
    };

    const mats = [
      new THREE.MeshBasicMaterial({ map: makeBoardTex('150') }),
      new THREE.MeshBasicMaterial({ map: makeBoardTex('100') }),
      new THREE.MeshBasicMaterial({ map: makeBoardTex('50') }),
    ];
    const boardGeo = new THREE.BoxGeometry(1.4, 0.75, 0.14);

    // Detect heavy braking zones where recommendedSpeed drops steeply
    let lastPlaced = -40;
    for (let i = 20; i < N - 20; i += 4) {
      if (i - lastPlaced < 45) continue;
      const prevSpeed = samples[(i - 10 + N) % N].recommendedSpeed;
      const currSpeed = samples[i].recommendedSpeed;
      if (prevSpeed - currSpeed > 22) {
        lastPlaced = i;
        const side = samples[(i + 6) % N].curvature > 0 ? 1 : -1;
        const offsets = [24, 16, 8]; // approx 150m, 100m, 50m before apex
        offsets.forEach((backSteps, idx) => {
          const s = samples[(i - backSteps + N) % N];
          const board = new THREE.Mesh(boardGeo, mats[idx]);
          board.position.set(
            s.pos.x + s.right.x * side * (halfW + 2.2),
            1.15,
            s.pos.z + s.right.z * side * (halfW + 2.2)
          );
          board.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);
          this.group.add(board);
        });
      }
    }
  }

  private buildRacingLineMesh(samples: TrackSample[]): THREE.Mesh {
    const N = samples.length;
    const positions = new Float32Array((N + 1) * 2 * 3);
    const colors = new Float32Array((N + 1) * 2 * 3);
    const indices: number[] = [];
    const halfLineW = 0.45;

    for (let i = 0; i <= N; i++) {
      const s = samples[i % N];
      // Slight apex bias toward inside of corners
      const apexShift = THREE.MathUtils.clamp(-s.curvature * 115, -this.def.trackWidth * 0.28, this.def.trackWidth * 0.28);

      const lx = s.pos.x + s.right.x * (apexShift - halfLineW);
      const lz = s.pos.z + s.right.z * (apexShift - halfLineW);
      const rx = s.pos.x + s.right.x * (apexShift + halfLineW);
      const rz = s.pos.z + s.right.z * (apexShift + halfLineW);

      const pIdx = i * 6;
      positions[pIdx] = lx;
      positions[pIdx + 1] = 0.06;
      positions[pIdx + 2] = lz;
      positions[pIdx + 3] = rx;
      positions[pIdx + 4] = 0.06;
      positions[pIdx + 5] = rz;

      colors[pIdx] = 0.2;
      colors[pIdx + 1] = 0.9;
      colors[pIdx + 2] = 0.3;
      colors[pIdx + 3] = 0.2;
      colors[pIdx + 4] = 0.9;
      colors[pIdx + 5] = 0.3;

      if (i < N) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, this.racingLineMaterials.corners);
  }

  private buildPitLane(samples: TrackSample[], halfW: number, isNight: boolean): void {
    const pitSamples = samples.filter((s) => s.inPitZone);
    if (pitSamples.length < 4) return;

    // Pit tarmac pads along pit zone
    const pitMat = new THREE.MeshStandardMaterial({
      color: isNight ? '#1a202e' : '#313744',
      roughness: 0.72,
    });
    const pitMarkerMat = new THREE.MeshBasicMaterial({ color: '#facc15' });

    for (let i = 0; i < pitSamples.length; i += 2) {
      const s = pitSamples[i];
      const pad = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.06, 7), pitMat);
      pad.position.set(
        s.pos.x + s.right.x * (halfW + 4.2),
        0.02,
        s.pos.z + s.right.z * (halfW + 4.2)
      );
      pad.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);
      this.group.add(pad);
    }

    // Pit garage building near s=0
    const s0 = samples[0];
    const garage = new THREE.Mesh(
      new THREE.BoxGeometry(8, 6.5, 95),
      new THREE.MeshStandardMaterial({ color: isNight ? '#1e293b' : '#cbd5e1', roughness: 0.6 })
    );
    garage.position.set(
      s0.pos.x + s0.right.x * (halfW + 13),
      3.25,
      s0.pos.z + s0.right.z * (halfW + 13)
    );
    garage.rotation.y = Math.atan2(s0.tangent.x, s0.tangent.z);
    this.group.add(garage);

    // Pit entry sign stripe at actual pit entry norm (not samples[0])
    const entryIdx = Math.floor(this.def.pitLaneZone.startNorm * samples.length) % samples.length;
    const entry = samples[entryIdx];
    const line = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.09, 1.5), pitMarkerMat);
    line.position.set(
      entry.pos.x + entry.right.x * (halfW + 4.2),
      0.04,
      entry.pos.z + entry.right.z * (halfW + 4.2)
    );
    line.rotation.y = Math.atan2(entry.tangent.x, entry.tangent.z);
    this.group.add(line);
  }

  private buildStartFinishGantry(s0: TrackSample, halfW: number, isNight: boolean): void {
    const yaw = Math.atan2(s0.tangent.x, s0.tangent.z);

    // Overhead Gantry & Checkered Start/Finish group (aligned cleanly via rotation.y = yaw)
    const gantry = new THREE.Group();
    gantry.position.set(s0.pos.x, 0, s0.pos.z);
    gantry.rotation.y = yaw;

    // Checkered start/finish strip flush with asphalt
    const checkGeo = new THREE.PlaneGeometry(this.def.trackWidth, 3.2);
    const checkMat = new THREE.MeshStandardMaterial({
      map: createCheckeredTexture(),
      roughness: 0.7,
    });
    const checkLine = new THREE.Mesh(checkGeo, checkMat);
    checkLine.rotation.x = -Math.PI / 2;
    checkLine.position.set(0, 0.05, 0);
    gantry.add(checkLine);

    // Note: in gantry local coords (+Z forward), local -X is track RIGHT (+right, pit lane side), +X is track LEFT
    const pillarMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.6, roughness: 0.35 });
    const pitSidePillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 9, 1.1), pillarMat);
    // Clear the entire right-side pit lane (pit lane extends to halfW + 7.5)
    pitSidePillar.position.set(-halfW - 8.6, 4.5, 0);
    gantry.add(pitSidePillar);

    const outerLeftPillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 9, 1.1), pillarMat);
    outerLeftPillar.position.set(halfW + 2.6, 4.5, 0);
    gantry.add(outerLeftPillar);

    const bridgeSpan = this.def.trackWidth + 12.2;
    const bridge = new THREE.Mesh(
      new THREE.BoxGeometry(bridgeSpan, 1.8, 1.6),
      new THREE.MeshStandardMaterial({
        color: isNight ? '#0f172a' : '#dc2626',
        metalness: 0.4,
        roughness: 0.4,
      })
    );
    bridge.position.set(-3.0, 8.4, 0);
    gantry.add(bridge);

    // 5 Start Lights suspended centered directly above main track
    const lightHousing = new THREE.Mesh(
      new THREE.BoxGeometry(8.2, 1.1, 0.9),
      new THREE.MeshStandardMaterial({ color: '#090d16', roughness: 0.5 })
    );
    lightHousing.position.set(0, 6.8, 0.4);
    gantry.add(lightHousing);

    const lightGeo = new THREE.SphereGeometry(0.32, 12, 12);
    for (let i = 0; i < 5; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: '#1f2937',
        emissive: '#000000',
        emissiveIntensity: 0,
      });
      const bulb = new THREE.Mesh(lightGeo, mat);
      bulb.position.set(-3.0 + i * 1.5, 6.8, -0.1);
      gantry.add(bulb);
      this.startLights.push(bulb);
    }

    this.group.add(gantry);
  }

  private buildBoostZoneMarkers(samples: TrackSample[], halfW: number): void {
    const markerMat = new THREE.MeshBasicMaterial({ color: '#00e5ff' });
    for (const zone of this.def.boostZones) {
      const startIdx = Math.floor(zone.startNorm * samples.length) % samples.length;
      const s = samples[startIdx];
      const yaw = Math.atan2(s.tangent.x, s.tangent.z);

      // Glowing cyan line across track at Active Aero activation point
      const strip = new THREE.Mesh(new THREE.BoxGeometry(halfW * 1.9, 0.06, 0.8), markerMat);
      strip.position.set(s.pos.x, 0.04, s.pos.z);
      strip.rotation.y = yaw;
      this.group.add(strip);

      // Side sign board
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.2, 2.8), markerMat);
      sign.position.set(
        s.pos.x - s.right.x * (halfW + 2.5),
        1.4,
        s.pos.z - s.right.z * (halfW + 2.5)
      );
      sign.rotation.y = yaw;
      this.group.add(sign);
    }
  }

  private buildScenery(
    samples: TrackSample[],
    barrierOffset: number,
    quality: QualityLevel,
    isNight: boolean
  ): void {
    const dummy = new THREE.Object3D();

    // 1. Grandstands near start/finish & major straights
    const standPositions: { pos: THREE.Vector3; yaw: number }[] = [];
    for (let i = 0; i < samples.length; i += 65) {
      const s = samples[i];
      if (Math.abs(s.curvature) < 0.008) {
        const side = i % 130 === 0 ? -1 : 1;
        // Avoid overlapping pit garage near start on right side
        if (side === 1 && s.inPitZone) continue;
        const dist = barrierOffset + 12;
        const pos = new THREE.Vector3(
          s.pos.x + s.right.x * side * dist,
          0,
          s.pos.z + s.right.z * side * dist
        );
        const yaw = Math.atan2(s.tangent.x, s.tangent.z) + (side === 1 ? Math.PI : 0);
        standPositions.push({ pos, yaw });
      }
    }

    if (standPositions.length > 0) {
      const standGeo = new THREE.BoxGeometry(10, 8, 34);
      const standMat = new THREE.MeshStandardMaterial({
        color: isNight ? '#1e293b' : '#e2e8f0',
        roughness: 0.7,
      });
      const stands = new THREE.InstancedMesh(standGeo, standMat, standPositions.length);
      const roofGeo = new THREE.BoxGeometry(12, 0.7, 35);
      const roofMat = new THREE.MeshStandardMaterial({
        color: this.def.kerbPrimary,
        roughness: 0.5,
      });
      const roofs = new THREE.InstancedMesh(roofGeo, roofMat, standPositions.length);

      standPositions.forEach((sp, idx) => {
        dummy.position.set(sp.pos.x, 4, sp.pos.z);
        dummy.rotation.set(0, sp.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        stands.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(sp.pos.x, 8.4, sp.pos.z);
        dummy.updateMatrix();
        roofs.setMatrixAt(idx, dummy.matrix);
      });
      this.group.add(stands, roofs);
    }

    // 2. Environment props: Trees (GP/Temple) or City Towers (Street/Night)
    const propCount = quality === 'low' ? 70 : quality === 'medium' ? 130 : 200;
    const isCity = this.def.scenery === 'street' || this.def.scenery === 'night';

    if (isCity) {
      const bGeo = new THREE.BoxGeometry(1, 1, 1);
      const bMat = new THREE.MeshStandardMaterial({
        color: isNight ? '#131d35' : '#475569',
        roughness: 0.45,
        metalness: 0.35,
        emissive: isNight ? '#1e3a8a' : '#000000',
        emissiveIntensity: isNight ? 0.35 : 0,
      });
      const buildings = new THREE.InstancedMesh(bGeo, bMat, propCount);
      let placed = 0;
      for (let i = 0; i < propCount * 3 && placed < propCount; i++) {
        const s = samples[Math.floor((i * 17) % samples.length)];
        const side = i % 2 === 0 ? -1 : 1;
        const dist = barrierOffset + 24 + ((i * 37) % 120);
        const bx = s.pos.x + s.right.x * side * dist;
        const bz = s.pos.z + s.right.z * side * dist;
        if (this.isTooCloseToTrack(bx, bz, barrierOffset + 14)) continue;

        const w = 12 + ((i * 13) % 18);
        const d = 12 + ((i * 23) % 18);
        const h = 18 + ((i * 41) % 68);
        dummy.position.set(bx, h / 2, bz);
        dummy.rotation.set(0, ((i * 19) % 100) * 0.06, 0);
        dummy.scale.set(w, h, d);
        dummy.updateMatrix();
        buildings.setMatrixAt(placed++, dummy.matrix);
      }
      buildings.count = placed;
      this.group.add(buildings);
    } else {
      const trunkGeo = new THREE.CylinderGeometry(0.45, 0.65, 3.5, 6);
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#5c4033', roughness: 0.9 });
      const crownGeo = new THREE.ConeGeometry(3.2, 8.5, 7);
      const crownMat = new THREE.MeshStandardMaterial({
        color: this.def.scenery === 'temple' ? '#2e6f40' : '#1f5e3b',
        roughness: 0.85,
      });
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, propCount);
      const crowns = new THREE.InstancedMesh(crownGeo, crownMat, propCount);
      let placed = 0;
      for (let i = 0; i < propCount * 3 && placed < propCount; i++) {
        const s = samples[Math.floor((i * 11) % samples.length)];
        const side = i % 2 === 0 ? -1 : 1;
        const dist = barrierOffset + 18 + ((i * 29) % 140);
        const tx = s.pos.x + s.right.x * side * dist;
        const tz = s.pos.z + s.right.z * side * dist;
        if (this.isTooCloseToTrack(tx, tz, barrierOffset + 12)) continue;

        const sc = 0.8 + ((i * 7) % 10) * 0.08;
        dummy.position.set(tx, 1.75 * sc, tz);
        dummy.rotation.set(0, i * 0.7, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        trunks.setMatrixAt(placed, dummy.matrix);

        dummy.position.set(tx, 6.2 * sc, tz);
        dummy.updateMatrix();
        crowns.setMatrixAt(placed, dummy.matrix);
        placed++;
      }
      trunks.count = placed;
      crowns.count = placed;
      this.group.add(trunks, crowns);
    }

    // 3. Floodlight towers for Night track
    if (isNight) {
      const poleStep = 30;
      const poleCount = Math.floor(samples.length / poleStep);
      const poleGeo = new THREE.CylinderGeometry(0.25, 0.35, 16, 6);
      const poleMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.6 });
      const lampGeo = new THREE.BoxGeometry(2.6, 0.8, 1.2);
      const lampMat = new THREE.MeshBasicMaterial({ color: '#e0f2fe' });
      const poles = new THREE.InstancedMesh(poleGeo, poleMat, poleCount);
      const lamps = new THREE.InstancedMesh(lampGeo, lampMat, poleCount);

      for (let k = 0; k < poleCount; k++) {
        const s = samples[k * poleStep];
        const side = k % 2 === 0 ? -1 : 1;
        const px = s.pos.x + s.right.x * side * (barrierOffset + 2.5);
        const pz = s.pos.z + s.right.z * side * (barrierOffset + 2.5);
        const yaw = Math.atan2(s.tangent.x, s.tangent.z);

        dummy.position.set(px, 8, pz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(k, dummy.matrix);

        dummy.position.set(px - s.right.x * side * 1.1, 16, pz - s.right.z * side * 1.1);
        dummy.updateMatrix();
        lamps.setMatrixAt(k, dummy.matrix);
      }
      this.group.add(poles, lamps);
    }
  }

  private isTooCloseToTrack(x: number, z: number, minRadius: number): boolean {
    const r2 = minRadius * minRadius;
    for (let i = 0; i < this.samples.length; i += 6) {
      const p = this.samples[i].pos;
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz < r2) return true;
    }
    return false;
  }
}
