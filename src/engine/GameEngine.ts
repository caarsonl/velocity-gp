import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  CameraMode,
  CarState,
  CHAMPIONSHIP_POINTS,
  ChampionshipState,
  DEFAULT_SETTINGS,
  DriverData,
  GameSettings,
  RaceConfig,
  RaceResultEntry,
  SessionPhase,
  TireCompound,
  WeatherType,
} from '../types';
import { AI_DRIVERS, createPlayerDriver, getTeamById } from '../data/teams';
import { getTrackById, TRACKS } from '../data/tracks';
import { BuiltTrack } from '../track/TrackBuilder';
import { CarMesh } from '../cars/CarMesh';
import {
  CollisionEvent,
  getWeatherWetness,
  resolveCarCollisions,
  stepCarPhysics,
} from '../physics/CarPhysics';
import { AIController } from '../ai/AIController';
import { SoundEngine } from '../audio/SoundEngine';
import { WeatherAndParticles } from '../effects/WeatherAndParticles';
import { InputManager } from './InputManager';

const STORAGE_SETTINGS_KEY = 'velocity_gp_settings_v1';
const STORAGE_BESTLAPS_KEY = 'velocity_gp_bestlaps_v1';
const STORAGE_CHAMPIONSHIP_KEY = 'velocity_gp_champ_v1';

export interface HudSnapshot {
  phase: SessionPhase;
  paused: boolean;
  startLightCount: number; // 0..5
  startLightsGo: boolean;
  startLightsVisible: boolean;
  raceTime: number;
  totalLaps: number;
  weather: WeatherType;
  playerCar: CarState | null;
  standings: CarState[];
  trackName: string;
  trackId: string;
  minimapPoints: { x: number; y: number }[];
  carDots: { x: number; y: number; color: string; isPlayer: boolean }[];
  bestTrackLap: number | null;
  qualifyingTimer: number;
  qualifyingGridPos: number | null;
  notification: string | null;
}

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly ambientLight: THREE.AmbientLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;

  public settings: GameSettings;
  public config: RaceConfig;
  public championship: ChampionshipState | null = null;
  public readonly input: InputManager;
  public readonly sound: SoundEngine;
  private readonly ai: AIController;

  private track: BuiltTrack | null = null;
  private weatherFx: WeatherAndParticles | null = null;
  private showcaseGroup: THREE.Group | null = null;
  private showcaseCarMesh: CarMesh | null = null;

  private cars: CarState[] = [];
  private carMeshes = new Map<string, CarMesh>();
  private playerCar: CarState | null = null;
  private standings: CarState[] = [];
  private lastResults: RaceResultEntry[] = [];
  private qualifyingGridOrder: string[] | null = null;

  private phase: SessionPhase = 'menu';
  private paused = false;
  private raceTime = 0;
  private countdownTimer = 0;
  private startLightCount = 0;
  private startLightsGo = false;
  private startLightsVisible = false;
  private currentWeather: WeatherType = 'dry';
  private weatherChangeTimer = 45;
  private qualifyingTimer = 0;

  private cameraShake = 0;
  private camYawSmooth = 0;
  private camSteerLook = 0;
  private notificationText: string | null = null;
  private notificationTimer = 0;

  private bestLaps: Record<string, number> = {};
  private lastFrameTime = 0;
  private physicsAccumulator = 0;
  private hudUpdateAccum = 0;
  private animFrameId = 0;

  // Minimap coordinate bounds cache
  private mmMinX = 0;
  private mmMinZ = 0;
  private mmSpan = 1;
  private mmPadX = 0;
  private mmPadZ = 0;

  public onHudUpdate?: (snap: HudSnapshot) => void;
  public onPhaseChange?: (
    phase: SessionPhase,
    results?: RaceResultEntry[],
    championship?: ChampionshipState | null
  ) => void;
  public onPauseChange?: (paused: boolean) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.settings = this.loadSettings();
    this.bestLaps = this.loadBestLaps();
    this.championship = this.loadChampionship();

    this.config = {
      mode: 'quick_race',
      trackId: 'silvercrest',
      laps: 5,
      weather: 'dry',
      dynamicWeather: false,
      playerTeamId: 'rossa',
      playerName: 'PLAYER',
      startingCompound: 'soft',
    };

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.settings.quality !== 'low',
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.applyQualitySettings();

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.25, 1800);

    this.ambientLight = new THREE.AmbientLight('#ffffff', 0.65);
    this.hemiLight = new THREE.HemisphereLight('#a5d8ff', '#1e293b', 0.65);
    this.sunLight = new THREE.DirectionalLight('#fff7e6', 2.0);
    this.sunLight.position.set(160, 260, 120);
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 900;
    const d = 160;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.scene.add(this.ambientLight, this.hemiLight, this.sunLight);

    this.input = new InputManager();
    this.sound = new SoundEngine();
    this.sound.setConfig(this.settings.soundEnabled, this.settings.soundVolume);
    this.ai = new AIController();

    this.input.onCameraToggle = () => {
      if (this.phase !== 'menu' && this.phase !== 'results') {
        this.cycleCamera();
      }
    };
    this.input.onPauseToggle = () => {
      if (this.phase === 'race' || this.phase === 'qualifying' || this.phase === 'time_trial') {
        this.setPaused(!this.paused);
      }
    };
    this.input.onPitToggle = () => {
      if (this.playerCar && this.phase === 'race') {
        this.togglePitRequest();
      }
    };

    window.addEventListener('resize', this.handleResize);
    this.handleResize();

    this.setupMenuShowcase();
    this.lastFrameTime = performance.now();
    this.loop(this.lastFrameTime);
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    if (this.phase === 'menu') {
      this.positionShowcaseCamera();
    }
  };

  public applyQualitySettings(): void {
    const dprCap = this.settings.quality === 'low' ? 1 : this.settings.quality === 'medium' ? 1.5 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    this.renderer.shadowMap.enabled = this.settings.quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...partial };
    this.saveSettings();
    this.applyQualitySettings();
    this.sound.setConfig(this.settings.soundEnabled, this.settings.soundVolume);
    if (this.track) {
      this.track.setRacingLineMode(this.settings.assists.racingLine);
    }
  }

  public cycleCamera(): CameraMode {
    const order: CameraMode[] = ['tcam', 'cockpit', 'chase', 'nose'];
    const next = order[(order.indexOf(this.settings.camera) + 1) % order.length];
    this.updateSettings({ camera: next });
    const labels: Record<CameraMode, string> = {
      tcam: 'T-CAM ONBOARD',
      cockpit: 'COCKPIT HALO',
      chase: 'CHASE CAM',
      nose: 'NOSE CAM',
    };
    this.showNotification(`CAMERA: ${labels[next]}`, 1.6);
    return next;
  }

  public togglePitRequest(compound?: TireCompound): void {
    if (!this.playerCar) return;
    if (compound) {
      this.playerCar.pitNextCompound = compound;
      this.playerCar.pitRequested = true;
      this.showNotification(`BOX THIS LAP — ${compound.toUpperCase()} TIRES`, 2.4);
    } else {
      this.playerCar.pitRequested = !this.playerCar.pitRequested;
      this.showNotification(
        this.playerCar.pitRequested
          ? `PIT REQUESTED (${this.playerCar.pitNextCompound.toUpperCase()}) — ENTER RIGHT LANE AT FINISH`
          : 'PIT REQUEST CANCELLED',
        2.4
      );
    }
  }

  public setPitCompound(compound: TireCompound): void {
    if (!this.playerCar) return;
    this.playerCar.pitNextCompound = compound;
    this.playerCar.pitRequested = true;
    this.showNotification(`NEXT PIT STOP: ${compound.toUpperCase()} TIRES`, 2.0);
  }

  public setPaused(p: boolean): void {
    this.paused = p;
    if (p) this.sound.muteEngine();
    this.onPauseChange?.(p);
  }

  public showNotification(text: string, duration = 2.2): void {
    this.notificationText = text;
    this.notificationTimer = duration;
  }

  // --- Menu 3D Showcase ---
  public setupMenuShowcase(): void {
    this.clearWorld();
    this.phase = 'menu';
    this.paused = false;
    this.sound.muteEngine();

    const team = getTeamById(this.config.playerTeamId);

    this.scene.background = new THREE.Color('#070b14');
    this.scene.fog = new THREE.Fog('#070b14', 22, 75);
    this.ambientLight.intensity = 0.7;
    this.sunLight.color.set('#fff5e6');
    this.sunLight.intensity = 2.4;
    this.sunLight.position.set(10, 18, 12);

    const group = new THREE.Group();

    // Glossy showroom turntable plinth
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(14, 14, 0.2, 64),
      new THREE.MeshStandardMaterial({ color: '#0d1322', roughness: 0.16, metalness: 0.82 })
    );
    floor.position.y = -0.1;
    group.add(floor);

    // Team-tinted glowing accent ring + inner ring
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(4.1, 4.35, 64),
      new THREE.MeshBasicMaterial({ color: team.primaryColor, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.015;
    group.add(ring);

    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(2.8, 2.86, 64),
      new THREE.MeshBasicMaterial({ color: team.accentColor, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.014;
    group.add(innerRing);

    // Team-colored rim spotlight for dramatic livery sheen
    const rimLight = new THREE.PointLight(team.primaryColor, 18, 18);
    rimLight.position.set(-4.5, 2.8, -4.5);
    group.add(rimLight);

    const dummyCar = this.createCarState(
      createPlayerDriver(this.config.playerName, team.id),
      team,
      this.config.startingCompound
    );
    const mesh = new CarMesh(dummyCar, this.settings.quality);
    group.add(mesh.root);

    this.showcaseGroup = group;
    this.showcaseCarMesh = mesh;
    this.scene.add(group);

    this.positionShowcaseCamera();
    this.onPhaseChange?.('menu');
  }

  private positionShowcaseCamera(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / Math.max(1, h);
    const isPortrait = aspect < 0.95;
    if (isPortrait) {
      // Wide vertical FOV on tall screens so car sits crisply in the top hero window above the bottom sheet
      const isTablet = w >= 640;
      this.camera.fov = isTablet ? 48 : 54;
      this.camera.updateProjectionMatrix();
      const dist = isTablet ? 6.0 : 6.6;
      this.camera.position.set(dist * 0.84, 2.35, dist * 0.88);
      this.camera.lookAt(0, isTablet ? -0.9 : -1.2, 0);
    } else {
      this.camera.fov = 52;
      this.camera.updateProjectionMatrix();
      this.camera.position.set(4.8, 2.05, 5.2);
      this.camera.lookAt(-1.25, 0.5, 0);
    }
  }

  public refreshShowcaseCar(): void {
    if (this.phase === 'menu') {
      this.setupMenuShowcase();
    }
  }

  // --- Session Launchers ---
  public startSession(cfg: RaceConfig): void {
    this.config = { ...cfg };
    this.sound.init();

    if (cfg.mode === 'championship') {
      if (!this.championship || !this.championship.active) {
        this.startNewChampionship(cfg);
      } else {
        this.config.trackId = this.championship.trackOrder[this.championship.roundIndex];
        this.config.laps = this.championship.lapsPerRace;
      }
      this.launchRace(null);
    } else if (cfg.mode === 'race_weekend') {
      this.qualifyingGridOrder = null;
      this.launchQualifying();
    } else if (cfg.mode === 'time_trial') {
      this.launchTimeTrial();
    } else {
      this.launchRace(null);
    }
  }

  public startNewChampionship(cfg: RaceConfig): void {
    const driverPoints: Record<string, number> = { player: 0 };
    const teamPoints: Record<string, number> = {};
    for (const d of AI_DRIVERS) {
      driverPoints[d.id] = 0;
      teamPoints[d.teamId] = 0;
    }
    teamPoints[cfg.playerTeamId] = 0;

    this.championship = {
      active: true,
      roundIndex: 0,
      trackOrder: TRACKS.map((t) => t.id),
      driverPoints,
      teamPoints,
      playerTeamId: cfg.playerTeamId,
      playerName: cfg.playerName,
      lapsPerRace: cfg.laps,
    };
    this.saveChampionship();
    this.config.trackId = this.championship.trackOrder[0];
  }

  public advanceChampionshipRound(): void {
    if (!this.championship || !this.championship.active) {
      this.setupMenuShowcase();
      return;
    }
    this.championship.roundIndex += 1;
    if (this.championship.roundIndex >= this.championship.trackOrder.length) {
      this.championship.active = false;
      this.saveChampionship();
      this.setupMenuShowcase();
      return;
    }
    this.saveChampionship();
    this.config.trackId = this.championship.trackOrder[this.championship.roundIndex];
    this.config.laps = this.championship.lapsPerRace;
    this.launchRace(null);
  }

  public resetChampionship(): void {
    this.championship = null;
    localStorage.removeItem(STORAGE_CHAMPIONSHIP_KEY);
  }

  public startRaceAfterQualifying(): void {
    this.launchRace(this.qualifyingGridOrder);
  }

  public restartCurrentSession(): void {
    if (this.phase === 'time_trial') {
      this.launchTimeTrial();
    } else if (this.phase === 'qualifying') {
      this.launchQualifying();
    } else {
      this.launchRace(this.qualifyingGridOrder);
    }
  }

  private launchTimeTrial(): void {
    this.buildWorld(this.config.trackId, this.config.weather);
    if (!this.track) return;

    this.phase = 'time_trial';
    this.paused = false;
    this.raceTime = 0;
    this.startLightsVisible = false;
    this.startLightsGo = true;
    this.countdownTimer = 0;

    const team = getTeamById(this.config.playerTeamId);
    const pDriver = createPlayerDriver(this.config.playerName, team.id);
    const car = this.createCarState(pDriver, team, this.config.startingCompound);

    // Rolling start just before start/finish line
    const startSample = this.track.getSampleAtS(this.track.totalLength - 45);
    car.x = startSample.pos.x;
    car.z = startSample.pos.z;
    car.heading = Math.atan2(startSample.tangent.x, startSample.tangent.z);
    car.vx = startSample.tangent.x * 48;
    car.vz = startSample.tangent.z * 48;
    car.speed = 48;
    car.forwardSpeed = 48;
    car.gear = 4;
    car.lap = 0; // Crosses line to begin Lap 1
    car.trackIndex = startSample.index;

    this.cars = [car];
    this.playerCar = car;
    this.standings = [car];
    this.spawnCarMeshes();
    this.snapCameraToPlayer();

    this.showNotification('TIME TRIAL — SET YOUR FASTEST LAP!', 2.5);
    this.onPhaseChange?.('time_trial');
  }

  private launchQualifying(): void {
    this.buildWorld(this.config.trackId, this.config.weather);
    if (!this.track) return;

    this.phase = 'qualifying';
    this.paused = false;
    this.raceTime = 0;
    this.qualifyingTimer = 90; // 90 seconds hotlap shootout
    this.startLightsVisible = false;
    this.startLightsGo = true;
    this.countdownTimer = 0;

    const team = getTeamById(this.config.playerTeamId);
    const pDriver = createPlayerDriver(this.config.playerName, team.id);
    const car = this.createCarState(pDriver, team, 'soft');

    // Rolling flying lap start
    const startSample = this.track.getSampleAtS(this.track.totalLength - 65);
    car.x = startSample.pos.x;
    car.z = startSample.pos.z;
    car.heading = Math.atan2(startSample.tangent.x, startSample.tangent.z);
    car.vx = startSample.tangent.x * 52;
    car.vz = startSample.tangent.z * 52;
    car.speed = 52;
    car.forwardSpeed = 52;
    car.gear = 4;
    car.lap = 0;
    car.trackIndex = startSample.index;

    this.cars = [car];
    this.playerCar = car;
    this.standings = [car];
    this.spawnCarMeshes();
    this.snapCameraToPlayer();

    this.showNotification('QUALIFYING — COMPLETE A FAST LAP TO SET GRID POSITION!', 3.0);
    this.onPhaseChange?.('qualifying');
  }

  private launchRace(gridOrder: string[] | null): void {
    this.buildWorld(this.config.trackId, this.config.weather);
    if (!this.track) return;

    this.phase = 'race';
    this.paused = false;
    this.raceTime = 0;
    this.ai.reset();

    // Snappy 5-red-lights race start countdown (3.8s total)
    this.countdownTimer = 3.8;
    this.startLightCount = 0;
    this.startLightsGo = false;
    this.startLightsVisible = true;
    this.track.setStartLights(0, false);

    // Build 21-car roster: Player + 20 AI opponents
    const playerTeam = getTeamById(this.config.playerTeamId);
    const playerDriver = createPlayerDriver(this.config.playerName, playerTeam.id);

    const allDrivers: DriverData[] = [...AI_DRIVERS, playerDriver];

    // Determine starting grid order
    let orderedDrivers: DriverData[];
    if (gridOrder && gridOrder.length === allDrivers.length) {
      orderedDrivers = gridOrder
        .map((id) => allDrivers.find((d) => d.id === id))
        .filter((d): d is DriverData => !!d);
    } else {
      // Quick race: sort AI by skill/team performance, place player in P10 for exciting overtakes!
      const sortedAI = [...AI_DRIVERS].sort((a, b) => {
        const perfA = a.skill * getTeamById(a.teamId).performance;
        const perfB = b.skill * getTeamById(b.teamId).performance;
        return perfB - perfA;
      });
      orderedDrivers = [
        ...sortedAI.slice(0, 9),
        playerDriver,
        ...sortedAI.slice(9),
      ];
    }

    const wetness = getWeatherWetness(this.currentWeather);
    const aiCompounds: TireCompound[] = ['soft', 'medium', 'hard'];

    this.cars = orderedDrivers.map((drv, gridIdx) => {
      const team = getTeamById(drv.teamId);
      const compound: TireCompound = drv.isPlayer
        ? this.config.startingCompound
        : wetness >= 0.55
          ? 'wet'
          : aiCompounds[gridIdx % 3];

      const car = this.createCarState(drv, team, compound);
      // Staggered 2-by-2 open-wheel starting grid behind start/finish line
      const distBehind = 16 + gridIdx * 8.2;
      const sample = this.track!.getSampleAtS(this.track!.totalLength - distBehind);
      const sideOffset = gridIdx % 2 === 0 ? -3.1 : 3.1;

      car.x = sample.pos.x + sample.right.x * sideOffset;
      car.z = sample.pos.z + sample.right.z * sideOffset;
      car.heading = Math.atan2(sample.tangent.x, sample.tangent.z);
      car.trackIndex = sample.index;
      car.trackS = sample.s;
      car.trackNorm = sample.norm;
      car.lap = 1;
      car.totalProgress = -distBehind;
      return car;
    });

    this.playerCar = this.cars.find((c) => c.driver.isPlayer) ?? this.cars[0];
    this.standings = [...this.cars];
    this.spawnCarMeshes();
    this.snapCameraToPlayer();

    this.onPhaseChange?.('race');
  }

  private buildWorld(trackId: string, weather: WeatherType): void {
    this.clearWorld();
    const def = getTrackById(trackId);
    this.currentWeather = weather;
    this.weatherChangeTimer = 38 + Math.random() * 25;

    this.track = new BuiltTrack(def, this.settings.quality);
    this.track.setRacingLineMode(this.settings.assists.racingLine);
    this.scene.add(this.track.group);

    // Cache minimap bounds for car dots
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const s of this.track.samples) {
      if (s.pos.x < minX) minX = s.pos.x;
      if (s.pos.x > maxX) maxX = s.pos.x;
      if (s.pos.z < minZ) minZ = s.pos.z;
      if (s.pos.z > maxZ) maxZ = s.pos.z;
    }
    this.mmMinX = minX;
    this.mmMinZ = minZ;
    this.mmSpan = Math.max(maxX - minX, maxZ - minZ) || 1;
    this.mmPadX = (this.mmSpan - (maxX - minX)) * 0.5;
    this.mmPadZ = (this.mmSpan - (maxZ - minZ)) * 0.5;

    this.weatherFx = new WeatherAndParticles(this.scene, this.settings.quality);
    this.applyWeatherLighting();
  }

  private applyWeatherLighting(): void {
    if (!this.track) return;
    const def = this.track.def;
    const wetness = getWeatherWetness(this.currentWeather);
    this.track.setWetness(wetness);

    const baseSky = new THREE.Color(def.skyHorizon);
    const rainSky = new THREE.Color(def.theme === 'night' ? '#070b14' : '#475569');
    const skyCol = baseSky.clone().lerp(rainSky, wetness * 0.78);
    this.scene.background = skyCol;
    this.scene.fog = new THREE.FogExp2(skyCol.getHex(), 0.0012 + wetness * 0.0018);

    this.ambientLight.intensity = def.ambientIntensity * (1 - wetness * 0.25);
    this.sunLight.color.set(def.sunColor);
    this.sunLight.intensity = def.sunIntensity * (1 - wetness * 0.55);
    this.sunLight.position.set(...def.sunPosition);
  }

  private clearWorld(): void {
    if (this.showcaseGroup) {
      this.scene.remove(this.showcaseGroup);
      this.showcaseGroup = null;
      this.showcaseCarMesh = null;
    }
    if (this.track) {
      this.scene.remove(this.track.group);
      this.track = null;
    }
    if (this.weatherFx) {
      this.weatherFx.dispose(this.scene);
      this.weatherFx = null;
    }
    for (const mesh of this.carMeshes.values()) {
      this.scene.remove(mesh.root);
    }
    this.carMeshes.clear();
    this.cars = [];
    this.playerCar = null;
  }

  private spawnCarMeshes(): void {
    for (const car of this.cars) {
      const mesh = new CarMesh(car, this.settings.quality);
      mesh.sync(car, 0, getWeatherWetness(this.currentWeather) > 0.4);
      this.carMeshes.set(car.driver.id, mesh);
      this.scene.add(mesh.root);
    }
  }

  private createCarState(driver: DriverData, team: ReturnType<typeof getTeamById>, compound: TireCompound): CarState {
    return {
      driver,
      team,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vz: 0,
      heading: 0,
      angularVelocity: 0,
      speed: 0,
      forwardSpeed: 0,
      lateralSpeed: 0,
      rpm: 4800,
      gear: 1,
      steerAngle: 0,
      pitch: 0,
      roll: 0,
      slipRatio: 0,
      slipAngle: 0,
      ersCharge: 100,
      ersActive: false,
      aeroAvailable: false,
      aeroOpen: false,
      inSlipstream: false,
      tireCompound: compound,
      tireWear: 100,
      damage: {
        frontWing: 0,
        rearWing: 0,
        chassis: 0,
        frontWingLeftBroken: false,
        frontWingRightBroken: false,
      },
      surface: 'asphalt',
      trackIndex: 0,
      trackS: 0,
      trackNorm: 0,
      lateralOffset: 0,
      lap: 1,
      totalProgress: 0,
      currentLapTime: 0,
      lastLapTime: null,
      bestLapTime: null,
      sectorTimes: [null, null, null],
      currentSector: 0,
      sectorStartTime: 0,
      finished: false,
      finishTime: 0,
      pitRequested: false,
      pitNextCompound: compound === 'soft' ? 'medium' : 'soft',
      inPitStop: false,
      pitStopTimer: 0,
      pitStopsCount: 0,
      penaltySeconds: 0,
    };
  }

  // --- Main Loop ---
  private loop = (now: number): void => {
    this.animFrameId = requestAnimationFrame(this.loop);
    const rawDt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    const dt = Math.min(rawDt, 0.05);

    if (this.phase === 'menu') {
      if (this.showcaseGroup) {
        this.showcaseGroup.rotation.y += dt * 0.35;
      }
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (!this.paused && this.track) {
      // Notification decay
      if (this.notificationTimer > 0) {
        this.notificationTimer -= dt;
        if (this.notificationTimer <= 0) this.notificationText = null;
      }

      // Dynamic weather progression
      if (this.config.dynamicWeather && this.phase === 'race' && this.startLightsGo) {
        this.weatherChangeTimer -= dt;
        if (this.weatherChangeTimer <= 0) {
          this.weatherChangeTimer = 35 + Math.random() * 25;
          const seq: WeatherType[] = ['dry', 'overcast', 'light_rain', 'heavy_rain'];
          const idx = seq.indexOf(this.currentWeather);
          const dir = Math.random() < 0.55 ? 1 : -1;
          const nextIdx = Math.max(0, Math.min(seq.length - 1, idx + dir));
          if (nextIdx !== idx) {
            this.currentWeather = seq[nextIdx];
            this.applyWeatherLighting();
            this.showNotification(`WEATHER SHIFT: ${this.currentWeather.replace('_', ' ').toUpperCase()}`, 3.0);
          }
        }
      }

      // Race Start Lights sequence
      if (this.phase === 'race' && !this.startLightsGo) {
        this.countdownTimer -= dt;
        const elapsed = 3.8 - this.countdownTimer;
        const newRedCount = Math.min(5, Math.floor(elapsed / 0.62));
        if (newRedCount > this.startLightCount && newRedCount <= 5) {
          this.startLightCount = newRedCount;
          this.track.setStartLights(this.startLightCount, false);
          this.sound.playStartLightBeep(false);
        }
        if (this.countdownTimer <= 0) {
          this.startLightsGo = true;
          this.track.setStartLights(0, true);
          this.sound.playStartLightBeep(true);
          this.showNotification('LIGHTS OUT AND AWAY WE GO!', 2.2);
          setTimeout(() => {
            this.startLightsVisible = false;
            this.track?.setStartLights(0, false);
          }, 1400);
        }
      }

      // Fixed 60Hz physics substeps
      const fixedStep = 1 / 60;
      this.physicsAccumulator += dt;
      while (this.physicsAccumulator >= fixedStep) {
        this.stepSimulation(fixedStep);
        this.physicsAccumulator -= fixedStep;
      }

      // Sync 3D car meshes & particles
      const isWet = getWeatherWetness(this.currentWeather) > 0.4;
      for (const car of this.cars) {
        this.carMeshes.get(car.driver.id)?.sync(car, dt, isWet);
      }
      this.weatherFx?.update(dt, this.camera.position, this.cars, this.currentWeather);

      // Update camera & audio
      this.updateCamera(dt);
      if (this.playerCar) {
        this.sound.update(this.playerCar, dt);
      }

      // Push HUD snapshots at ~20Hz for smooth, zero-jank UI updates
      this.hudUpdateAccum += dt;
      if (this.hudUpdateAccum >= 0.05) {
        this.hudUpdateAccum = 0;
        this.emitHudSnapshot();
      }
    }

    this.renderer.render(this.scene, this.camera);
  };

  private stepSimulation(dt: number): void {
    if (!this.track) return;

    const allowMovement = this.phase !== 'race' || this.startLightsGo;
    if (allowMovement) {
      this.raceTime += dt;
    }

    // Qualifying countdown
    if (this.phase === 'qualifying') {
      this.qualifyingTimer -= dt;
      if (this.qualifyingTimer <= 0) {
        this.finishQualifying();
        return;
      }
    }

    const playerInput = this.input.getInput(dt);
    const collisions: CollisionEvent[] = [];

    // Update Active Aero availability
    this.updateAeroAvailability();

    // Step each car
    for (const car of this.cars) {
      const prevNorm = car.trackNorm;

      let carInput = playerInput;
      if (!car.driver.isPlayer || car.finished) {
        carInput = this.ai.computeInput(
          car,
          this.track,
          this.cars,
          this.currentWeather,
          this.settings.aiDifficulty,
          this.config.laps,
          this.raceTime,
          dt
        );
      }

      stepCarPhysics(
        car,
        carInput,
        dt,
        {
          track: this.track,
          weather: this.currentWeather,
          damageMode: this.phase === 'time_trial' ? 'off' : this.settings.damageMode,
          allowMovement,
          isPlayer: !!car.driver.isPlayer && !car.finished,
          assists: this.settings.assists,
          allCars: this.cars,
        },
        collisions
      );

      // Lap & sector timing
      if (allowMovement) {
        this.updateTiming(car, prevNorm, dt);
      }
    }

    // Car-to-car collision resolution
    if (this.cars.length > 1 && allowMovement) {
      resolveCarCollisions(
        this.cars,
        this.phase === 'time_trial' ? 'off' : this.settings.damageMode,
        collisions
      );
    }

    // Trigger audio & camera shake for player collisions
    for (const ev of collisions) {
      if (ev.car === this.playerCar) {
        this.sound.playCollision(ev.intensity);
        this.cameraShake = Math.min(0.6, this.cameraShake + ev.intensity * 0.45);
      }
    }

    // Sort live standings
    this.standings = [...this.cars].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.totalProgress - a.totalProgress;
    });

    // Check player finish in Race mode
    if (this.phase === 'race' && this.playerCar?.finished) {
      this.finishRace();
    }
  }

  private updateAeroAvailability(): void {
    if (!this.track) return;
    for (let i = 0; i < this.standings.length; i++) {
      const car = this.standings[i];
      const sample = this.track.samples[car.trackIndex];
      if (!sample.inBoostZone) {
        car.aeroAvailable = false;
        continue;
      }
      if (this.phase === 'time_trial' || this.phase === 'qualifying') {
        car.aeroAvailable = true;
      } else if (car.lap >= 2) {
        // Available if within ~75m (~1 second) of car directly ahead
        const ahead = i > 0 ? this.standings[i - 1] : null;
        if (ahead && ahead.totalProgress - car.totalProgress < 78) {
          car.aeroAvailable = true;
        } else {
          car.aeroAvailable = false;
        }
      } else {
        car.aeroAvailable = false;
      }
    }
  }

  private updateTiming(car: CarState, prevNorm: number, dt: number): void {
    if (!this.track) return;
    const len = this.track.totalLength;
    const [s1, s2] = this.track.def.sectorSplits;

    if (car.lap >= 1 && !car.finished) {
      car.currentLapTime += dt;
    }

    // Sector splits (strict sequential validation prevents fake laps & reverse-over-line exploits!)
    if (car.lap >= 1 && !car.finished) {
      if (car.currentSector === 0 && car.trackNorm >= s1 && prevNorm < s1 && prevNorm > 0.05) {
        car.sectorTimes[0] = car.currentLapTime - car.sectorStartTime;
        car.sectorStartTime = car.currentLapTime;
        car.currentSector = 1;
      } else if (car.currentSector === 1 && car.trackNorm >= s2 && prevNorm < s2) {
        car.sectorTimes[1] = car.currentLapTime - car.sectorStartTime;
        car.sectorStartTime = car.currentLapTime;
        car.currentSector = 2;
      }
    }

    // Start/finish line crossing detection (prevNorm > 0.85 -> trackNorm < 0.15)
    if (prevNorm > 0.85 && car.trackNorm < 0.15) {
      if (car.lap === 0) {
        // Started first flying lap in Time Trial / Qualifying
        car.lap = 1;
        car.currentLapTime = 0;
        car.sectorStartTime = 0;
        car.currentSector = 0;
        car.sectorTimes = [null, null, null];
      } else if (car.currentSector === 2 && car.currentLapTime > 15) {
        // Completed a genuine full lap (passed S1 and S2!)
        car.sectorTimes[2] = car.currentLapTime - car.sectorStartTime;
        car.lastLapTime = car.currentLapTime;

        if (car.bestLapTime === null || car.lastLapTime < car.bestLapTime) {
          car.bestLapTime = car.lastLapTime;
          if (car.driver.isPlayer) {
            this.recordBestLap(this.track.def.id, car.bestLapTime);
            this.showNotification(`NEW PERSONAL BEST: ${formatTime(car.bestLapTime)}!`, 2.6);
          }
        }

        if (this.phase === 'race') {
          if (car.lap >= this.config.laps && !car.finished) {
            car.finished = true;
            car.finishTime = this.raceTime;
          } else {
            car.lap += 1;
          }
        } else if (this.phase === 'qualifying') {
          car.lap += 1;
          if (car.driver.isPlayer && car.lap > 2) {
            this.finishQualifying();
            return;
          }
        } else {
          car.lap += 1;
        }

        car.currentLapTime = 0;
        car.sectorStartTime = 0;
        car.currentSector = 0;
      }
    }

    // Continuous monotonic race progress (safe even if a car reverses slightly behind the start line!)
    if (car.lap === 1 && car.currentSector === 0 && car.trackNorm > 0.75) {
      // Behind start line on opening launch
      car.totalProgress = -(len - car.trackS);
    } else if (car.currentSector === 0 && car.trackNorm > 0.75) {
      // Slightly reversed behind line on lap N -> clamp to previous lap's end
      car.totalProgress = (car.lap - 1) * len - (len - car.trackS);
    } else {
      car.totalProgress = Math.max(0, car.lap - 1) * len + car.trackS;
    }
  }

  private finishQualifying(): void {
    if (!this.track || !this.playerCar) return;
    // Simulate realistic AI qualifying times based on track length & driver skill
    const baseLap = this.track.totalLength / 62.5; // ~54s average lap reference
    const entries: { id: string; time: number }[] = AI_DRIVERS.map((d) => {
      const perf = d.skill * getTeamById(d.teamId).performance;
      const noise = (Math.random() - 0.5) * 0.7;
      return { id: d.id, time: baseLap / (perf * this.settings.aiDifficulty) + noise };
    });

    const pBest = this.playerCar.bestLapTime ?? baseLap * 1.18;
    entries.push({ id: this.playerCar.driver.id, time: pBest });
    entries.sort((a, b) => a.time - b.time);

    this.qualifyingGridOrder = entries.map((e) => e.id);
    const gridPos = this.qualifyingGridOrder.indexOf('player') + 1;

    this.lastResults = entries.map((e, idx) => {
      const drv = e.id === 'player' ? this.playerCar!.driver : AI_DRIVERS.find((d) => d.id === e.id)!;
      const team = getTeamById(drv.teamId);
      return {
        position: idx + 1,
        driver: drv,
        team,
        bestLapTime: e.time,
        totalTime: e.time,
        gapToLeader: e.time - entries[0].time,
        lapsCompleted: 1,
        pitStops: 0,
        points: 0,
        fastestLap: idx === 0,
      };
    });

    this.phase = 'results';
    this.sound.muteEngine();
    this.showNotification(`QUALIFIED P${gridPos}!`, 3.0);
    this.onPhaseChange?.('results', this.lastResults, this.championship);
  }

  private finishRace(): void {
    if (!this.track) return;
    const totalDist = this.config.laps * this.track.totalLength;
    const leaderTime = this.standings[0].finished
      ? this.standings[0].finishTime
      : this.raceTime;

    // Estimate finish times for cars still on track when player crosses line
    const computed = this.standings.map((car) => {
      let estTime = car.finishTime;
      if (!car.finished) {
        const remaining = Math.max(0, totalDist - car.totalProgress);
        const avgSpeed = Math.max(45, car.speed || 55);
        estTime = this.raceTime + remaining / avgSpeed;
      }
      return { car, estTime };
    });

    computed.sort((a, b) => a.estTime - b.estTime);

    // Find overall fastest lap
    let fastestLapId: string | null = null;
    let fastestLapVal = Infinity;
    for (const { car } of computed) {
      if (car.bestLapTime !== null && car.bestLapTime < fastestLapVal) {
        fastestLapVal = car.bestLapTime;
        fastestLapId = car.driver.id;
      }
    }

    this.lastResults = computed.map(({ car, estTime }, idx) => {
      const basePts = idx < CHAMPIONSHIP_POINTS.length ? CHAMPIONSHIP_POINTS[idx] : 0;
      const hasFL = car.driver.id === fastestLapId;
      const pts = basePts + (hasFL && idx < 10 ? 1 : 0);

      return {
        position: idx + 1,
        driver: car.driver,
        team: car.team,
        bestLapTime: car.bestLapTime,
        totalTime: estTime,
        gapToLeader: Math.max(0, estTime - Math.min(leaderTime, computed[0].estTime)),
        lapsCompleted: Math.min(this.config.laps, car.lap),
        pitStops: car.pitStopsCount,
        points: pts,
        fastestLap: hasFL,
      };
    });

    // Update Championship standings if active
    if (this.config.mode === 'championship' && this.championship?.active) {
      for (const r of this.lastResults) {
        this.championship.driverPoints[r.driver.id] =
          (this.championship.driverPoints[r.driver.id] || 0) + r.points;
        this.championship.teamPoints[r.team.id] =
          (this.championship.teamPoints[r.team.id] || 0) + r.points;
      }
      this.saveChampionship();
    }

    this.phase = 'results';
    this.sound.muteEngine();
    this.onPhaseChange?.('results', this.lastResults, this.championship);
  }

  // --- Camera System (4 Views: T-Cam, Cockpit, Chase, Nose) ---
  private snapCameraToPlayer(): void {
    if (!this.playerCar) return;
    this.camYawSmooth = this.playerCar.heading;
    this.camSteerLook = 0;
    this.updateCamera(1);
  }

  private updateCamera(dt: number): void {
    if (!this.playerCar) return;
    const c = this.playerCar;
    const mode = this.settings.camera;

    // Hide player helmet & visor in Cockpit POV so camera never clips inside the driver's head!
    const playerMesh = this.carMeshes.get(c.driver.id);
    if (playerMesh) {
      playerMesh.setCockpitMode(mode === 'cockpit');
    }

    // Aspect-ratio adaptive Vertical FOV!
    // Prevents telephoto tunnel vision on Portrait Phones (aspect ~0.46) & Portrait iPads (aspect ~0.75)
    const aspect = Math.max(0.42, this.camera.aspect);
    const targetHFovDeg =
      aspect < 0.72
        ? mode === 'chase'
          ? 70
          : 74
        : aspect < 1.1
          ? 80
          : mode === 'cockpit'
            ? 92
            : 88;
    const halfHFovRad = THREE.MathUtils.degToRad(targetHFovDeg * 0.5);
    const computedBaseVFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfHFovRad) / aspect));
    const baseFov = THREE.MathUtils.clamp(computedBaseVFov, 54, 94);

    // Subtle speed-proportional FOV kick (keeps peripheral sense of speed without fish-eye distortion)
    const speedFov = (c.speed / 95) * 9 + (c.ersActive ? 3 : 0) + (c.aeroOpen ? 2.5 : 0);
    const targetFov = Math.min(104, baseFov + speedFov);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 8);
    this.camera.updateProjectionMatrix();

    // Decay impact shake
    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 2.2);
    }
    const sx = (Math.random() - 0.5) * this.cameraShake;
    const sy = (Math.random() - 0.5) * this.cameraShake;

    const sinH = Math.sin(c.heading);
    const cosH = Math.cos(c.heading);
    const rightX = -cosH;
    const rightZ = sinH;

    // Subtle apex look-into-corner offset for natural onboard immersion
    this.camSteerLook += (c.steerAngle * 3.8 - this.camSteerLook) * Math.min(1, dt * 7);

    if (mode === 'tcam') {
      // Iconic broadcast T-Cam mounted cleanly above the airbox looking over Halo & front wheels
      const backDist = aspect < 0.8 ? 1.15 : 0.65;
      const camH = aspect < 0.8 ? 1.62 : 1.44;
      this.camera.position.set(
        c.x - sinH * backDist + sx * 0.25,
        camH + sy * 0.25,
        c.z - cosH * backDist
      );
      this.camera.lookAt(
        c.x + sinH * 34 + rightX * this.camSteerLook * 0.9,
        0.95,
        c.z + cosH * 34 + rightZ * this.camSteerLook * 0.9
      );
      return;
    }

    if (mode === 'cockpit') {
      // Clean driver eye-level POV looking past Halo pillar, mirrors & rotating steering wheel (helmet hidden)
      this.camera.position.set(
        c.x + sinH * 0.14 + sx * 0.2,
        0.82 + sy * 0.2,
        c.z + cosH * 0.14
      );
      this.camera.lookAt(
        c.x + sinH * 32 + rightX * this.camSteerLook * 1.15,
        0.74,
        c.z + cosH * 32 + rightZ * this.camSteerLook * 1.15
      );
      return;
    }

    if (mode === 'nose') {
      // Low front-wing splitter camera ahead of nose tip
      this.camera.position.set(
        c.x + sinH * 2.58 + sx * 0.15,
        0.52 + sy * 0.15,
        c.z + cosH * 2.58
      );
      this.camera.lookAt(
        c.x + sinH * 34 + rightX * this.camSteerLook * 0.7,
        0.46,
        c.z + cosH * 34 + rightZ * this.camSteerLook * 0.7
      );
      return;
    }

    // Zero-Rubber-Band Chase Camera: smoothly follows car heading angle (never lags behind at 330 km/h!)
    let yawDiff = c.heading - this.camYawSmooth;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.camYawSmooth += yawDiff * Math.min(1, dt * 8.5);

    const cSin = Math.sin(this.camYawSmooth);
    const cCos = Math.cos(this.camYawSmooth);
    const chaseDist = aspect < 0.8 ? 8.2 : 6.6;
    const chaseHeight = aspect < 0.8 ? 3.25 : 2.55;

    this.camera.position.set(
      c.x - cSin * chaseDist + sx * 0.6,
      chaseHeight + sy * 0.5,
      c.z - cCos * chaseDist
    );
    this.camera.lookAt(
      c.x + sinH * 14,
      0.85,
      c.z + cosH * 14
    );
  }

  private emitHudSnapshot(): void {
    if (!this.onHudUpdate || !this.track) return;

    const carDots = this.cars.map((c) => ({
      x: 8 + ((c.x - this.mmMinX + this.mmPadX) / this.mmSpan) * 84,
      y: 8 + ((c.z - this.mmMinZ + this.mmPadZ) / this.mmSpan) * 84,
      color: c.driver.isPlayer ? '#ffffff' : c.team.primaryColor,
      isPlayer: !!c.driver.isPlayer,
    }));

    this.onHudUpdate({
      phase: this.phase,
      paused: this.paused,
      startLightCount: this.startLightCount,
      startLightsGo: this.startLightsGo,
      startLightsVisible: this.startLightsVisible,
      raceTime: this.raceTime,
      totalLaps: this.config.laps,
      weather: this.currentWeather,
      playerCar: this.playerCar,
      standings: this.standings,
      trackName: this.track.def.name,
      trackId: this.track.def.id,
      minimapPoints: this.track.minimapPoints,
      carDots,
      bestTrackLap: this.bestLaps[this.track.def.id] ?? null,
      qualifyingTimer: this.qualifyingTimer,
      qualifyingGridPos: this.qualifyingGridOrder
        ? this.qualifyingGridOrder.indexOf('player') + 1
        : null,
      notification: this.notificationText,
    });
  }

  // --- Persistence Helpers ---
  private loadSettings(): GameSettings {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          assists: { ...DEFAULT_SETTINGS.assists, ...(parsed.assists || {}) },
        };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_SETTINGS, assists: { ...DEFAULT_SETTINGS.assists } };
  }

  private saveSettings(): void {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore
    }
  }

  private loadBestLaps(): Record<string, number> {
    try {
      const raw = localStorage.getItem(STORAGE_BESTLAPS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return {};
  }

  private recordBestLap(trackId: string, time: number): void {
    if (!this.bestLaps[trackId] || time < this.bestLaps[trackId]) {
      this.bestLaps[trackId] = time;
      try {
        localStorage.setItem(STORAGE_BESTLAPS_KEY, JSON.stringify(this.bestLaps));
      } catch {
        // ignore
      }
    }
  }

  private loadChampionship(): ChampionshipState | null {
    try {
      const raw = localStorage.getItem(STORAGE_CHAMPIONSHIP_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return null;
  }

  private saveChampionship(): void {
    try {
      if (this.championship) {
        localStorage.setItem(STORAGE_CHAMPIONSHIP_KEY, JSON.stringify(this.championship));
      }
    } catch {
      // ignore
    }
  }

  public getBestLapForTrack(trackId: string): number | null {
    return this.bestLaps[trackId] ?? null;
  }

  public getLastResults(): RaceResultEntry[] {
    return this.lastResults;
  }

  public getPhase(): SessionPhase {
    return this.phase;
  }

  public dispose(): void {
    cancelAnimationFrame(this.animFrameId);
    window.removeEventListener('resize', this.handleResize);
    this.input.dispose();
    this.renderer.dispose();
  }
}

export function formatTime(seconds: number | null): string {
  if (seconds === null || !isFinite(seconds) || seconds <= 0) return '--:--.---';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${mins}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
}
