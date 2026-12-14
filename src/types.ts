export type GameMode = 'quick_race' | 'race_weekend' | 'time_trial' | 'championship';

export type SessionPhase = 'menu' | 'qualifying' | 'race' | 'time_trial' | 'results';

export type AssistPreset = 'none' | 'low' | 'medium' | 'high';

export type DamageMode = 'off' | 'beginner' | 'intermediate' | 'realistic';

export type TireCompound = 'soft' | 'medium' | 'hard' | 'wet';

export type WeatherType = 'dry' | 'overcast' | 'light_rain' | 'heavy_rain';

export type CameraMode = 'tcam' | 'cockpit' | 'chase' | 'nose';

export type QualityLevel = 'low' | 'medium' | 'high';

export type RacingLineMode = 'off' | 'corners' | 'full';

export interface AssistConfig {
  preset: AssistPreset;
  tractionControl: 0 | 1 | 2 | 3; // 0 = off, 3 = high
  abs: boolean;
  stabilityControl: 0 | 1 | 2 | 3; // 0 = off, 3 = high
  racingLine: RacingLineMode;
  autoGearbox: boolean;
  autoAccelerate: boolean;
}

export interface GameSettings {
  assists: AssistConfig;
  damageMode: DamageMode;
  quality: QualityLevel;
  camera: CameraMode;
  soundEnabled: boolean;
  soundVolume: number;
  touchControls: 'auto' | 'on' | 'off';
  aiDifficulty: number; // 0.75 to 1.05
}

export interface RaceConfig {
  mode: GameMode;
  trackId: string;
  laps: number;
  weather: WeatherType;
  dynamicWeather: boolean;
  playerTeamId: string;
  playerName: string;
  startingCompound: TireCompound;
}

export interface TeamData {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  performance: number; // 0.94 to 1.02
}

export interface DriverData {
  id: string;
  name: string;
  code: string;
  number: number;
  teamId: string;
  helmetColor: string;
  skill: number; // 0.88 to 1.02
  aggression: number; // 0.3 to 0.95
  wetSkill: number; // 0.88 to 1.02
  isPlayer?: boolean;
}

export interface TrackZone {
  startNorm: number; // 0..1 along spline
  endNorm: number;
}

export interface TrackDefinition {
  id: string;
  name: string;
  country: string;
  description: string;
  lengthMeters: number;
  trackWidth: number;
  defaultLaps: number;
  theme: 'day' | 'sunset' | 'midday' | 'night';
  scenery: 'gp' | 'street' | 'temple' | 'night';
  kerbPrimary: string;
  kerbSecondary: string;
  skyTop: string;
  skyHorizon: string;
  fogColor: string;
  ambientIntensity: number;
  sunColor: string;
  sunIntensity: number;
  sunPosition: [number, number, number];
  controlPoints: [number, number][]; // [x, z] closed loop
  boostZones: TrackZone[];
  pitLaneZone: TrackZone;
  sectorSplits: [number, number]; // normalized s for S1/S2 end
}

export interface DamageState {
  frontWing: number; // 0 = intact, 100 = destroyed
  rearWing: number;
  chassis: number;
  frontWingLeftBroken: boolean;
  frontWingRightBroken: boolean;
}

export interface CarInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. 1 (right)
  ers: boolean;
  aeroBoost: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
}

export interface CarState {
  driver: DriverData;
  team: TeamData;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  heading: number; // radians, 0 = +Z
  angularVelocity: number;
  speed: number; // m/s
  forwardSpeed: number;
  lateralSpeed: number;
  rpm: number;
  gear: number; // -1 (R), 1..8
  steerAngle: number;
  pitch: number;
  roll: number;
  slipRatio: number;
  slipAngle: number;
  ersCharge: number; // 0..100
  ersActive: boolean;
  aeroAvailable: boolean;
  aeroOpen: boolean;
  inSlipstream: boolean;
  tireCompound: TireCompound;
  tireWear: number; // 0..100 (100 = fresh)
  damage: DamageState;
  surface: 'asphalt' | 'kerb' | 'runoff' | 'pitlane';
  // Track progress & timing
  trackIndex: number;
  trackS: number; // meters along lap
  trackNorm: number; // 0..1
  lateralOffset: number; // meters from center (+right, -left)
  lap: number; // 1-indexed during race
  totalProgress: number; // lap * length + trackS
  currentLapTime: number;
  lastLapTime: number | null;
  bestLapTime: number | null;
  sectorTimes: [number | null, number | null, number | null];
  currentSector: 0 | 1 | 2;
  sectorStartTime: number;
  finished: boolean;
  finishTime: number;
  pitRequested: boolean;
  pitNextCompound: TireCompound;
  inPitStop: boolean;
  pitStopTimer: number;
  pitStopsCount: number;
  penaltySeconds: number;
}

export interface RaceResultEntry {
  position: number;
  driver: DriverData;
  team: TeamData;
  bestLapTime: number | null;
  totalTime: number;
  gapToLeader: number;
  lapsCompleted: number;
  pitStops: number;
  points: number;
  fastestLap: boolean;
}

export interface ChampionshipState {
  active: boolean;
  roundIndex: number; // 0..3
  trackOrder: string[];
  driverPoints: Record<string, number>;
  teamPoints: Record<string, number>;
  playerTeamId: string;
  playerName: string;
  lapsPerRace: number;
}

export function createAssistPreset(preset: AssistPreset): AssistConfig {
  switch (preset) {
    case 'none':
      return {
        preset: 'none',
        tractionControl: 0,
        abs: false,
        stabilityControl: 0,
        racingLine: 'off',
        autoGearbox: false,
        autoAccelerate: false,
      };
    case 'low':
      return {
        preset: 'low',
        tractionControl: 1,
        abs: true,
        stabilityControl: 1,
        racingLine: 'corners',
        autoGearbox: true,
        autoAccelerate: false,
      };
    case 'medium':
      return {
        preset: 'medium',
        tractionControl: 2,
        abs: true,
        stabilityControl: 2,
        racingLine: 'corners',
        autoGearbox: true,
        autoAccelerate: false,
      };
    case 'high':
      return {
        preset: 'high',
        tractionControl: 3,
        abs: true,
        stabilityControl: 3,
        racingLine: 'full',
        autoGearbox: true,
        autoAccelerate: false,
      };
  }
}

export const DEFAULT_SETTINGS: GameSettings = {
  assists: createAssistPreset('medium'),
  damageMode: 'intermediate',
  quality: 'medium',
  camera: 'tcam',
  soundEnabled: true,
  soundVolume: 0.65,
  touchControls: 'auto',
  aiDifficulty: 0.92,
};

export const CHAMPIONSHIP_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
