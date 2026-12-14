import {
  AssistConfig,
  CarInput,
  CarState,
  DamageMode,
  TireCompound,
  WeatherType,
} from '../types';
import { BuiltTrack } from '../track/TrackBuilder';

export interface TireStats {
  dryGrip: number;
  wetGrip: number;
  wearRate: number;
  color: string;
  label: string;
  short: string;
}

export const TIRE_STATS: Record<TireCompound, TireStats> = {
  soft: { dryGrip: 1.13, wetGrip: 0.54, wearRate: 1.55, color: '#ef4444', label: 'Soft', short: 'S' },
  medium: { dryGrip: 1.04, wetGrip: 0.57, wearRate: 1.0, color: '#eab308', label: 'Medium', short: 'M' },
  hard: { dryGrip: 0.96, wetGrip: 0.59, wearRate: 0.6, color: '#f8fafc', label: 'Hard', short: 'H' },
  wet: { dryGrip: 0.86, wetGrip: 1.09, wearRate: 1.1, color: '#38bdf8', label: 'Wet', short: 'W' },
};

export function getWeatherWetness(weather: WeatherType): number {
  switch (weather) {
    case 'dry':
      return 0;
    case 'overcast':
      return 0.08;
    case 'light_rain':
      return 0.58;
    case 'heavy_rain':
      return 1.0;
  }
}

export function getDamageMultiplier(mode: DamageMode): number {
  switch (mode) {
    case 'off':
      return 0;
    case 'beginner':
      return 0.28;
    case 'intermediate':
      return 0.65;
    case 'realistic':
      return 1.0;
  }
}

// 8-speed open-wheel gear max speeds (m/s)
const GEAR_MAX_SPEED = [0, 31, 44, 56, 67, 77, 86, 94, 102];

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export interface PhysicsContext {
  track: BuiltTrack;
  weather: WeatherType;
  damageMode: DamageMode;
  allowMovement: boolean; // false during red lights countdown
  isPlayer: boolean;
  assists: AssistConfig;
  allCars: CarState[];
}

export interface CollisionEvent {
  car: CarState;
  intensity: number; // 0..1
  type: 'wall' | 'car';
}

export function stepCarPhysics(
  car: CarState,
  input: CarInput,
  dt: number,
  ctx: PhysicsContext,
  collisionsOut: CollisionEvent[]
): void {
  const { track, weather, damageMode, allowMovement, assists, isPlayer } = ctx;

  // Handle active pit stop stationary service
  if (car.inPitStop) {
    car.vx *= 0.85;
    car.vz *= 0.85;
    car.speed = Math.hypot(car.vx, car.vz);
    car.forwardSpeed = car.speed;
    car.lateralSpeed = 0;
    car.rpm = 5200 + Math.sin(performance.now() * 0.02) * 200;
    car.pitStopTimer -= dt;
    if (car.pitStopTimer <= 0) {
      car.inPitStop = false;
      car.pitRequested = false;
      car.tireCompound = car.pitNextCompound;
      car.tireWear = 100;
      car.damage.frontWing = 0;
      car.damage.rearWing = 0;
      car.damage.chassis = 0;
      car.damage.frontWingLeftBroken = false;
      car.damage.frontWingRightBroken = false;
      car.pitStopsCount += 1;
    }
    return;
  }

  // Waiting on starting grid during red lights
  if (!allowMovement) {
    car.vx = 0;
    car.vz = 0;
    car.speed = 0;
    car.forwardSpeed = 0;
    car.lateralSpeed = 0;
    car.gear = 1;
    car.rpm = 4800 + input.throttle * 7200;
    car.steerAngle = input.steer * 0.4;
    return;
  }

  // Forward and right unit vectors (Three.js Y-up, heading=0 -> +Z, right=-X)
  const sinH = Math.sin(car.heading);
  const cosH = Math.cos(car.heading);
  const fwdX = sinH;
  const fwdZ = cosH;
  const rightX = -cosH;
  const rightZ = sinH;

  // Project velocity onto local car axes
  let vFwd = car.vx * fwdX + car.vz * fwdZ;
  let vLat = car.vx * rightX + car.vz * rightZ;

  // Project position onto track
  const proj = track.projectPoint(car.x, car.z, car.trackIndex);
  car.trackIndex = proj.index;
  car.trackS = proj.s;
  car.trackNorm = proj.norm;
  car.lateralOffset = proj.lateralOffset;
  car.surface = proj.surface;

  // Pit stop trigger when in pit lane and pit requested
  if (car.pitRequested && proj.surface === 'pitlane' && Math.abs(proj.norm) < 0.04) {
    const repairTime =
      (car.damage.frontWing + car.damage.rearWing + car.damage.chassis) > 25 ? 2.4 : 0;
    car.inPitStop = true;
    car.pitStopTimer = 2.6 + repairTime;
    return;
  }

  // Compute grip factors
  const wetness = getWeatherWetness(weather);
  const tire = TIRE_STATS[car.tireCompound];
  const compoundGrip = tire.dryGrip * (1 - wetness) + tire.wetGrip * wetness;

  // Tire wear curve (gradual drop, steeper cliff under 18%)
  const wearFrac = clamp(car.tireWear / 100, 0, 1);
  const wearGrip = wearFrac > 0.18 ? 0.78 + 0.22 * wearFrac : 0.52 + (wearFrac / 0.18) * 0.30;

  // Surface grip & rolling resistance
  let surfaceGrip = 1.0;
  let surfaceDrag = 0.0;
  if (proj.surface === 'kerb') {
    surfaceGrip = 0.91;
    surfaceDrag = 0.04;
  } else if (proj.surface === 'runoff') {
    surfaceGrip = 0.52;
    surfaceDrag = 0.55;
  } else if (proj.surface === 'pitlane') {
    surfaceGrip = 0.92;
  }

  // Damage aero & chassis penalties
  const frontWingHealth = 1 - (car.damage.frontWing / 100) * 0.42;
  const rearWingHealth = 1 - (car.damage.rearWing / 100) * 0.38;
  const chassisHealth = 1 - (car.damage.chassis / 100) * 0.22;

  // Active Aero (wing boost)
  car.aeroOpen =
    car.aeroAvailable &&
    input.aeroBoost &&
    input.brake < 0.08 &&
    vFwd > 32 &&
    Math.abs(input.steer) < 0.55;

  // ERS Electric Overtake Deployment & Braking Regen
  const wantsErs = input.ers && input.throttle > 0.4 && car.ersCharge > 1 && vFwd > 15;
  car.ersActive = wantsErs;
  if (car.ersActive) {
    car.ersCharge = Math.max(0, car.ersCharge - dt * 13.5);
  } else if (input.brake > 0.15 && vFwd > 15) {
    car.ersCharge = Math.min(100, car.ersCharge + dt * (9.5 * input.brake));
  } else if (vFwd > 25 && input.throttle < 0.3) {
    car.ersCharge = Math.min(100, car.ersCharge + dt * 2.5);
  }

  // Slipstream check (drafting behind another car ahead)
  car.inSlipstream = false;
  if (vFwd > 35 && ctx.allCars.length > 1) {
    for (let i = 0; i < ctx.allCars.length; i++) {
      const other = ctx.allCars[i];
      if (other === car) continue;
      const dx = other.x - car.x;
      const dz = other.z - car.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 9 && d2 < 784) {
        const ahead = dx * fwdX + dz * fwdZ;
        const side = Math.abs(dx * rightX + dz * rightZ);
        if (ahead > 3 && ahead < 28 && side < 2.6) {
          car.inSlipstream = true;
          break;
        }
      }
    }
  }

  // Aerodynamic downforce scales with v^2
  const speedAbs = Math.abs(vFwd);
  const aeroScale = (frontWingHealth * 0.55 + rearWingHealth * 0.45) * (car.aeroOpen ? 0.88 : 1.0);
  const downforceFactor = 1.0 + 0.00027 * speedAbs * speedAbs * aeroScale;

  // Combined grip budget
  const totalGrip = compoundGrip * wearGrip * surfaceGrip * downforceFactor;

  // Gearbox logic
  if (assists.autoGearbox || !isPlayer) {
    if (vFwd < -1 && input.brake > 0.2) {
      car.gear = -1;
    } else {
      if (car.gear < 1) car.gear = 1;
      while (car.gear < 8 && vFwd > GEAR_MAX_SPEED[car.gear] * 0.95) {
        car.gear++;
      }
      while (car.gear > 1 && vFwd < GEAR_MAX_SPEED[car.gear - 1] * 0.78) {
        car.gear--;
      }
    }
  } else {
    if (input.shiftUp && car.gear < 8) car.gear = car.gear === -1 ? 1 : car.gear + 1;
    if (input.shiftDown && car.gear > -1) car.gear = car.gear === 1 ? -1 : car.gear - 1;
  }

  // Engine drive force
  const teamPerf = car.team.performance;
  const ersBonus = car.ersActive ? 1.15 : 1.0;
  let throttle = input.throttle;
  if (isPlayer && assists.autoAccelerate && input.brake < 0.1) {
    throttle = Math.max(throttle, 0.92);
  }

  // Pit lane speed limiter (22 m/s ~ 80 km/h)
  const inPitLimit = proj.surface === 'pitlane';
  if (inPitLimit && vFwd > 22.2) {
    throttle = 0;
  }

  // Realistic acceleration curve (stronger in lower gears, tapering at 320+ km/h)
  const baseAccel = 26.5 * teamPerf * chassisHealth * ersBonus;
  const speedRatio = clamp(vFwd / 96, 0, 1.15);
  let driveAccel = throttle * baseAccel * (1.15 - 0.58 * speedRatio);

  // Traction Control vs Wheelspin
  const rearGripLimit = 22.5 * totalGrip;
  const latUsage = clamp(Math.abs(vLat) / (12 + speedAbs * 0.18), 0, 1);
  let wheelSpin = 0;
  if (driveAccel > rearGripLimit * (1 - latUsage * 0.55)) {
    const excess = driveAccel - rearGripLimit * (1 - latUsage * 0.55);
    const tcStrength = isPlayer ? assists.tractionControl / 3 : 0.85;
    driveAccel -= excess * (0.35 + 0.65 * tcStrength);
    wheelSpin = (excess / 25) * (1 - tcStrength);
  }

  // Reverse gear
  if (car.gear === -1 && throttle > 0.05) {
    driveAccel = -throttle * 12;
  }

  // Braking & ABS
  let brakeAccel = 0;
  let lockup = 0;
  if (input.brake > 0.02) {
    if (vFwd > 1.2) {
      const maxBrake = 44.0 * totalGrip;
      const requestedBrake = input.brake * 46.0;
      if (!assists.abs && isPlayer && requestedBrake > maxBrake * 0.94) {
        lockup = clamp((requestedBrake - maxBrake * 0.94) / 18, 0, 1);
        brakeAccel = -maxBrake * (1 - lockup * 0.28);
      } else {
        brakeAccel = -Math.min(requestedBrake, maxBrake);
      }
    } else if (vFwd <= 1.2 && vFwd > -12 && assists.autoGearbox) {
      // Allow backing up smoothly when holding brake at standstill
      brakeAccel = -input.brake * 10;
    }
  }

  // Aerodynamic drag (quadratic) + rolling resistance
  let dragCoeff = 0.00205;
  if (car.aeroOpen) dragCoeff *= 0.82;
  if (car.inSlipstream) dragCoeff *= 0.86;
  const aeroDrag = -Math.sign(vFwd) * dragCoeff * vFwd * vFwd;
  const rollingDrag = -Math.sign(vFwd) * (0.65 + surfaceDrag * 14) * Math.min(1, speedAbs);

  // Longitudinal acceleration
  const longAccel = driveAccel + brakeAccel + aeroDrag + rollingDrag;
  vFwd += longAccel * dt;

  // Enforce pit limiter smoothly
  if (inPitLimit && vFwd > 22.5) {
    vFwd = Math.max(22.5, vFwd - 28 * dt);
  }

  // Steering & Lateral Dynamics
  const steerSensitivity = 1 / (1 + speedAbs * 0.028);
  const targetSteerAngle = input.steer * (0.46 * steerSensitivity + 0.075);
  car.steerAngle += (targetSteerAngle - car.steerAngle) * Math.min(1, dt * 14);

  // Subtle steering pull if chassis is heavily damaged
  const damagePull =
    damageMode === 'off' ? 0 : (car.damage.chassis / 100) * 0.045;

  // High stability assist gently helps keep player aligned with track
  let assistSteerBias = 0;
  if (isPlayer && assists.stabilityControl === 3 && speedAbs > 8) {
    const trackYaw = Math.atan2(proj.tangent.x, proj.tangent.z);
    let yawErr = trackYaw - car.heading;
    while (yawErr > Math.PI) yawErr -= Math.PI * 2;
    while (yawErr < -Math.PI) yawErr += Math.PI * 2;
    const centerPull = clamp(proj.lateralOffset / (track.def.trackWidth * 0.6), -1, 1);
    assistSteerBias = clamp(-yawErr * 0.35 + centerPull * 0.12, -0.18, 0.18);
  }

  const effectiveSteer = car.steerAngle + damagePull + assistSteerBias;
  const lockupSteerLoss = 1 - lockup * 0.55;

  // Desired yaw rate from bicycle model (steer > 0 turns right => heading decreases)
  const wheelbase = 3.2;
  const frontGripPenalty = 0.65 + 0.35 * frontWingHealth;
  const desiredYawRate = -(vFwd / wheelbase) * Math.tan(effectiveSteer) * lockupSteerLoss * frontGripPenalty;

  // Cornering grip limit (lateral acceleration cap)
  const maxLatAccel = 27.5 * totalGrip;
  const requiredLatAccel = Math.abs(vFwd * desiredYawRate);
  const gripUtilization = maxLatAccel > 0.1 ? requiredLatAccel / maxLatAccel : 0;

  let actualYawRate = desiredYawRate;
  if (gripUtilization > 1.0) {
    // Understeer / limit saturation
    actualYawRate = desiredYawRate / Math.pow(gripUtilization, 0.72);
  }

  // Power oversteer when traction control is low/off
  if (wheelSpin > 0.08 && Math.abs(input.steer) > 0.1) {
    actualYawRate -= Math.sign(input.steer) * wheelSpin * 1.4;
  }

  // Stability control yaw damping
  const stab = isPlayer ? assists.stabilityControl / 3 : 0.85;
  const yawResponsiveness = 9.5 + stab * 6.5;
  car.angularVelocity += (actualYawRate - car.angularVelocity) * Math.min(1, dt * yawResponsiveness);
  car.heading += car.angularVelocity * dt;

  // Lateral velocity (slip angle / drift)
  const slipCornering = Math.max(0, gripUtilization - 0.85) * 4.2 * Math.sign(effectiveSteer);
  const latGripDamp = (7.2 + stab * 5.0) * clamp(totalGrip, 0.5, 1.8);
  vLat += (-vLat * latGripDamp + slipCornering * (1 - stab * 0.6)) * dt;

  // Store telemetry
  car.forwardSpeed = vFwd;
  car.lateralSpeed = vLat;
  car.speed = Math.hypot(vFwd, vLat);
  car.slipAngle = speedAbs > 3 ? Math.atan2(vLat, Math.abs(vFwd)) : 0;
  car.slipRatio = clamp(Math.abs(car.slipAngle) * 2.5 + wheelSpin + lockup, 0, 1);

  // Convert back to world velocity
  const newSin = Math.sin(car.heading);
  const newCos = Math.cos(car.heading);
  car.vx = vFwd * newSin + vLat * -newCos;
  car.vz = vFwd * newCos + vLat * newSin;

  // Integrate position
  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // Visual suspension pitch & roll
  const targetPitch = clamp(-longAccel * 0.0018, -0.055, 0.055);
  const targetRoll = clamp(-vFwd * car.angularVelocity * 0.0022, -0.075, 0.075);
  car.pitch += (targetPitch - car.pitch) * Math.min(1, dt * 10);
  car.roll += (targetRoll - car.roll) * Math.min(1, dt * 10);

  // RPM calculation
  const gearIdx = Math.max(1, car.gear);
  const gearMinV = gearIdx === 1 ? 0 : GEAR_MAX_SPEED[gearIdx - 1] * 0.62;
  const gearMaxV = GEAR_MAX_SPEED[gearIdx];
  const gearFrac = clamp((speedAbs - gearMinV) / Math.max(1, gearMaxV - gearMinV), 0, 1.05);
  const targetRpm = 4500 + gearFrac * 8900 + wheelSpin * 1600;
  car.rpm += (targetRpm - car.rpm) * Math.min(1, dt * 16);

  // Tire wear accumulation
  const dryPenaltyOnWetTire = car.tireCompound === 'wet' && wetness < 0.25 ? 2.1 : 1.0;
  const wearDelta =
    dt *
    tire.wearRate *
    dryPenaltyOnWetTire *
    (0.08 + speedAbs * 0.0024 + car.slipRatio * 0.42 + lockup * 0.75);
  car.tireWear = Math.max(0, car.tireWear - wearDelta);

  // Wall barrier collision check (recessed on right side inside pit zone so pit lane is accessible on all circuits)
  const runoffW = track.def.scenery === 'street' ? 2.5 : 8.5;
  const postProj = track.projectPoint(car.x, car.z, car.trackIndex);
  const baseWallLimit = track.def.trackWidth / 2 + runoffW - 1.15;
  const rightPitExtra = postProj.inPitZone && postProj.lateralOffset > 0 ? Math.max(0, 7.6 - runoffW) : 0;
  const wallLimit = baseWallLimit + rightPitExtra;
  if (Math.abs(postProj.lateralOffset) > wallLimit) {
    const sign = Math.sign(postProj.lateralOffset);
    const excess = Math.abs(postProj.lateralOffset) - wallLimit;
    car.x -= postProj.right.x * sign * excess;
    car.z -= postProj.right.z * sign * excess;

    // Velocity component into the wall
    const vIntoWall = (car.vx * postProj.right.x + car.vz * postProj.right.z) * sign;
    if (vIntoWall > 0) {
      // Bounce & scrape friction
      car.vx -= postProj.right.x * sign * vIntoWall * 1.35;
      car.vz -= postProj.right.z * sign * vIntoWall * 1.35;
      car.vx *= 0.84;
      car.vz *= 0.84;

      if (vIntoWall > 4.5) {
        const impact = clamp((vIntoWall - 4.5) / 30, 0.08, 1.0);
        applyDamage(car, impact, sign, damageMode);
        collisionsOut.push({ car, intensity: impact, type: 'wall' });
      }
    }
  }
}

export function resolveCarCollisions(
  cars: CarState[],
  damageMode: DamageMode,
  collisionsOut: CollisionEvent[]
): void {
  const minDist = 2.45;
  const minDistSq = minDist * minDist;

  for (let i = 0; i < cars.length; i++) {
    const a = cars[i];
    if (a.inPitStop) continue;
    for (let j = i + 1; j < cars.length; j++) {
      const b = cars[j];
      if (b.inPitStop) continue;

      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minDistSq && d2 > 0.0001) {
        const dist = Math.sqrt(d2);
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = (minDist - dist) * 0.52;

        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;

        const rvx = b.vx - a.vx;
        const rvz = b.vz - a.vz;
        const relNormal = rvx * nx + rvz * nz;

        if (relNormal < 0) {
          const impulse = -relNormal * 0.65;
          a.vx -= nx * impulse;
          a.vz -= nz * impulse;
          b.vx += nx * impulse;
          b.vz += nz * impulse;

          const impactSpeed = -relNormal;
          if (impactSpeed > 4.0) {
            const intensity = clamp((impactSpeed - 4.0) / 26, 0.08, 1.0);
            applyDamage(a, intensity * 0.75, 0, damageMode);
            applyDamage(b, intensity * 0.75, 0, damageMode);
            collisionsOut.push({ car: a, intensity, type: 'car' });
          }
        }
      }
    }
  }
}

function applyDamage(
  car: CarState,
  intensity: number,
  side: number,
  mode: DamageMode
): void {
  const mult = getDamageMultiplier(mode);
  if (mult <= 0) return;

  const amt = intensity * 48 * mult;
  car.damage.frontWing = Math.min(100, car.damage.frontWing + amt * 1.15);
  car.damage.chassis = Math.min(100, car.damage.chassis + amt * 0.55);
  car.damage.rearWing = Math.min(100, car.damage.rearWing + amt * 0.4);

  if (car.damage.frontWing > 38) {
    if (side >= 0) car.damage.frontWingRightBroken = true;
    if (side <= 0) car.damage.frontWingLeftBroken = true;
  }
  if (car.damage.frontWing > 72) {
    car.damage.frontWingLeftBroken = true;
    car.damage.frontWingRightBroken = true;
  }
}
