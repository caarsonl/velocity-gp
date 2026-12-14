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
  soft: { dryGrip: 1.12, wetGrip: 0.54, wearRate: 1.45, color: '#ef4444', label: 'Soft', short: 'S' },
  medium: { dryGrip: 1.04, wetGrip: 0.57, wearRate: 0.95, color: '#eab308', label: 'Medium', short: 'M' },
  hard: { dryGrip: 0.97, wetGrip: 0.60, wearRate: 0.58, color: '#f8fafc', label: 'Hard', short: 'H' },
  wet: { dryGrip: 0.87, wetGrip: 1.10, wearRate: 1.05, color: '#38bdf8', label: 'Wet', short: 'W' },
};

// Exact open-wheel car OBB dimensions matching CarMesh.ts (length 4.84m, width 2.04m)
export const CAR_HALF_LENGTH = 2.42;
export const CAR_HALF_WIDTH = 1.02;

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
      return 0.62;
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
  allowMovement: boolean;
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
    car.vx *= 0.82;
    car.vz *= 0.82;
    car.angularVelocity *= 0.7;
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
    car.angularVelocity = 0;
    car.speed = 0;
    car.forwardSpeed = 0;
    car.lateralSpeed = 0;
    car.gear = 1;
    car.rpm = 4800 + input.throttle * 7200;
    car.steerAngle = input.steer * 0.35;
    car.pitch = 0;
    car.roll = 0;
    return;
  }

  // Car body axes (Three.js Y-up: heading=0 -> fwd=(0,0,+1), right=(-1,0,0))
  const sinH = Math.sin(car.heading);
  const cosH = Math.cos(car.heading);
  const fwdX = sinH;
  const fwdZ = cosH;
  const rightX = -cosH;
  const rightZ = sinH;

  // Project world velocity into body frame
  let vFwd = car.vx * fwdX + car.vz * fwdZ;
  let vLat = car.vx * rightX + car.vz * rightZ;

  // Project position onto track spline
  const proj = track.projectPoint(car.x, car.z, car.trackIndex);
  car.trackIndex = proj.index;
  car.trackS = proj.s;
  car.trackNorm = proj.norm;
  car.lateralOffset = proj.lateralOffset;
  car.surface = proj.surface;

  // Pit stop trigger when in pit lane near pit box (s ≈ 0)
  if (
    car.pitRequested &&
    proj.surface === 'pitlane' &&
    (proj.norm < 0.035 || proj.norm > 0.985)
  ) {
    const repairTime =
      car.damage.frontWing + car.damage.rearWing + car.damage.chassis > 25 ? 2.2 : 0;
    car.inPitStop = true;
    car.pitStopTimer = 2.4 + repairTime;
    return;
  }

  // Grip environment factors
  const wetness = getWeatherWetness(weather);
  const tire = TIRE_STATS[car.tireCompound];
  const compoundGrip = tire.dryGrip * (1 - wetness) + tire.wetGrip * wetness;

  const wearFrac = clamp(car.tireWear / 100, 0, 1);
  const wearGrip = wearFrac > 0.18 ? 0.80 + 0.20 * wearFrac : 0.56 + (wearFrac / 0.18) * 0.28;

  let surfaceGrip = 1.0;
  let surfaceDrag = 0.0;
  if (proj.surface === 'kerb') {
    surfaceGrip = 0.93;
    surfaceDrag = 0.03;
  } else if (proj.surface === 'runoff') {
    surfaceGrip = 0.58;
    surfaceDrag = 0.45;
  } else if (proj.surface === 'pitlane') {
    surfaceGrip = 0.95;
  }

  // Damage aero & chassis penalties
  const frontWingHealth = 1 - (car.damage.frontWing / 100) * 0.36;
  const rearWingHealth = 1 - (car.damage.rearWing / 100) * 0.32;
  const chassisHealth = 1 - (car.damage.chassis / 100) * 0.18;

  // Active Aero rear wing boost
  car.aeroOpen =
    car.aeroAvailable &&
    input.aeroBoost &&
    input.brake < 0.08 &&
    vFwd > 32 &&
    Math.abs(input.steer) < 0.55;

  // ERS Electric Overtake Deployment & Braking Harvest
  const wantsErs = input.ers && input.throttle > 0.4 && car.ersCharge > 1 && vFwd > 15;
  car.ersActive = wantsErs;
  if (car.ersActive) {
    car.ersCharge = Math.max(0, car.ersCharge - dt * 13.0);
  } else if (input.brake > 0.15 && vFwd > 15) {
    car.ersCharge = Math.min(100, car.ersCharge + dt * (10.5 * input.brake));
  } else if (vFwd > 25 && input.throttle < 0.3) {
    car.ersCharge = Math.min(100, car.ersCharge + dt * 2.8);
  }

  // Slipstream drafting check
  car.inSlipstream = false;
  if (vFwd > 35 && ctx.allCars.length > 1) {
    for (let i = 0; i < ctx.allCars.length; i++) {
      const other = ctx.allCars[i];
      if (other === car || other.inPitStop) continue;
      const dx = other.x - car.x;
      const dz = other.z - car.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 20 && d2 < 900) {
        const ahead = dx * fwdX + dz * fwdZ;
        const side = Math.abs(dx * rightX + dz * rightZ);
        if (ahead > 4.5 && ahead < 30 && side < 2.6) {
          car.inSlipstream = true;
          break;
        }
      }
    }
  }

  // Speed-proportional aerodynamic downforce
  const speedAbs = Math.abs(vFwd);
  const aeroScale = (frontWingHealth * 0.55 + rearWingHealth * 0.45) * (car.aeroOpen ? 0.88 : 1.0);
  const downforceFactor = 1.0 + 0.00031 * speedAbs * speedAbs * aeroScale;
  const totalGrip = compoundGrip * wearGrip * surfaceGrip * downforceFactor;

  // Gearbox logic (always auto for AI; respects setting for player)
  const useAutoGearbox = !isPlayer || assists.autoGearbox;
  if (useAutoGearbox) {
    if (vFwd < -0.5 && input.brake > 0.2) {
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

  // Throttle + Optional Auto-Accelerate + High-Assist Gentle Corner Brake Help
  let throttle = input.throttle;
  let brake = input.brake;

  if (isPlayer && assists.autoAccelerate && brake < 0.08) {
    throttle = Math.max(throttle, 0.94);
  }

  // High stability assist gently modulates excess entry speed into tight corners for beginners
  if (isPlayer && assists.stabilityControl === 3 && vFwd > proj.recommendedSpeed * 1.18) {
    const excess = vFwd - proj.recommendedSpeed * 1.18;
    throttle *= 0.35;
    brake = Math.max(brake, clamp(excess * 0.055, 0, 0.72));
  }

  // Pit lane speed limiter (80 km/h)
  const inPitLimit = proj.surface === 'pitlane';
  if (inPitLimit && vFwd > 22.2) {
    throttle = 0;
  }

  // Engine drive acceleration
  const teamPerf = car.team.performance;
  const ersBonus = car.ersActive ? 1.15 : 1.0;
  const baseAccel = 26.8 * teamPerf * chassisHealth * ersBonus;
  const speedRatio = clamp(vFwd / 96, 0, 1.15);
  let driveAccel = throttle * baseAccel * (1.15 - 0.57 * speedRatio);

  // Traction Control & Wheelspin
  const rearGripLimit = 23.5 * totalGrip;
  const latUsage = clamp(Math.abs(vLat) / (10 + speedAbs * 0.16), 0, 1);
  let wheelSpin = 0;
  if (driveAccel > rearGripLimit * (1 - latUsage * 0.52)) {
    const excess = driveAccel - rearGripLimit * (1 - latUsage * 0.52);
    const tcStrength = isPlayer ? assists.tractionControl / 3 : 0.92;
    driveAccel -= excess * (0.32 + 0.68 * tcStrength);
    wheelSpin = (excess / 24) * (1 - tcStrength);
  }

  // Manual reverse gear
  if (car.gear === -1 && throttle > 0.05) {
    driveAccel = -throttle * 13;
  }

  // Braking & ABS
  let brakeAccel = 0;
  let lockup = 0;
  if (brake > 0.02) {
    if (vFwd > 1.0) {
      const maxBrake = 45.0 * totalGrip;
      const requestedBrake = brake * 47.0;
      if (!assists.abs && isPlayer && requestedBrake > maxBrake * 0.92) {
        lockup = clamp((requestedBrake - maxBrake * 0.92) / 18, 0, 1);
        brakeAccel = -maxBrake * (1 - lockup * 0.26);
      } else {
        brakeAccel = -Math.min(requestedBrake, maxBrake);
      }
    } else if (vFwd <= 1.0 && vFwd > -14 && useAutoGearbox) {
      // Smooth reverse when holding brake from low speed (works for both player & AI!)
      brakeAccel = -brake * 12.5;
    }
  }

  // Aerodynamic drag & rolling resistance
  let dragCoeff = 0.00202;
  if (car.aeroOpen) dragCoeff *= 0.82;
  if (car.inSlipstream) dragCoeff *= 0.86;
  const aeroDrag = -Math.sign(vFwd) * dragCoeff * vFwd * vFwd;
  const rollingDrag = -Math.sign(vFwd) * (0.62 + surfaceDrag * 13) * Math.min(1, speedAbs);

  const longAccel = driveAccel + brakeAccel + aeroDrag + rollingDrag;

  // --- STEERING & TRUE BODY-FRAME BICYCLE TIRE DYNAMICS ---
  // Speed-sensitive max wheel angle: agile in tight hairpins, stable at 330 km/h
  const maxSteerAngle = 0.11 + 0.44 / (1 + speedAbs * 0.032);
  const targetSteerAngle = input.steer * maxSteerAngle;
  car.steerAngle += (targetSteerAngle - car.steerAngle) * Math.min(1, dt * 16);

  // Directional damage steering pull (only pulls toward broken wing side, subtle)
  let damagePull = 0;
  if (damageMode !== 'off' && car.damage.frontWing > 25) {
    const pullSide =
      (car.damage.frontWingRightBroken ? 1 : 0) - (car.damage.frontWingLeftBroken ? 1 : 0);
    damagePull = pullSide * (car.damage.frontWing / 100) * 0.025;
  }

  // High stability assist gentle lane centering on straights
  let assistSteerBias = 0;
  if (isPlayer && assists.stabilityControl === 3 && speedAbs > 10) {
    const trackYaw = Math.atan2(proj.tangent.x, proj.tangent.z);
    let yawErr = trackYaw - car.heading;
    while (yawErr > Math.PI) yawErr -= Math.PI * 2;
    while (yawErr < -Math.PI) yawErr += Math.PI * 2;
    const centerPull = clamp(-proj.lateralOffset / (track.def.trackWidth * 0.8), -1, 1);
    assistSteerBias = clamp(-yawErr * 0.25 + centerPull * 0.06, -0.14, 0.14);
  }

  const effectiveSteer = clamp(car.steerAngle + damagePull + assistSteerBias, -0.58, 0.58);
  const lockupSteerLoss = 1 - lockup * 0.52;
  const stab = isPlayer ? assists.stabilityControl / 3 : 0.92;

  // Dynamic longitudinal weight transfer shifts grip front <-> rear under braking/accel
  const weightShift = clamp(-longAccel * 0.0045, -0.14, 0.14);
  const frontLoadFrac = 0.47 + weightShift;
  const rearLoadFrac = 0.53 - weightShift;

  // Front & rear tire lateral capacity (m/s^2 equivalent acceleration budget)
  const maxLatAccel = 31.5 * totalGrip;
  const frontMaxLat = maxLatAccel * (frontLoadFrac * 2.02) * (0.72 + 0.28 * frontWingHealth) * lockupSteerLoss;
  const rearMaxLat = maxLatAccel * (rearLoadFrac * 2.02) * (0.72 + 0.28 * rearWingHealth) * (1 - wheelSpin * 0.42);

  // Bicycle geometry (front axle +1.55m, rear axle -1.55m, wheelbase = 3.1m)
  const lf = 1.55;
  const lr = 1.55;

  let latAccel = 0;
  let yawAccel = 0;

  if (speedAbs > 1.8) {
    // Slip velocities at front and rear axles in body frame (+right)
    // Remember: heading decreases when turning right (yawRate < 0), so nose moves +right by -lf * yawRate
    const vFwdSafe = Math.max(2.5, speedAbs);
    const dirSign = vFwd >= 0 ? 1 : -1;

    const slipFront = Math.atan2(vLat - lf * car.angularVelocity, vFwdSafe) - effectiveSteer * dirSign;
    const slipRear = Math.atan2(vLat + lr * car.angularVelocity, vFwdSafe);

    // Pacejka-style saturating cornering stiffness (sharp initial bite, smooth progressive limit)
    const stiffnessF = 6.2 + stab * 2.4;
    const stiffnessR = 6.8 + stab * 3.0;

    const fyFront = -frontMaxLat * Math.tanh(stiffnessF * slipFront);
    const fyRear = -rearMaxLat * Math.tanh(stiffnessR * slipRear);

    // Total lateral acceleration in body frame
    latAccel = (fyFront + fyRear) * 0.5;

    // Yaw angular acceleration (positive fyFront pushes nose +right -> decreases heading -> negative yawAccel!)
    const invInertia = 0.72;
    yawAccel = -(lf * fyFront - lr * fyRear) * invInertia;

    // Stability control yaw damping prevents snap spins at medium/high assist
    yawAccel -= car.angularVelocity * (1.2 + stab * 3.8);

    // Subtle power oversteer rotation when TC is off/low and wheels are spinning mid-corner
    if (wheelSpin > 0.08 && Math.abs(effectiveSteer) > 0.06) {
      yawAccel -= Math.sign(effectiveSteer) * wheelSpin * 3.2;
    }

    // Integrate body-frame velocities including true rotating-frame Coriolis/centrifugal term (+vFwd * yawRate)!
    vFwd += (longAccel - vLat * car.angularVelocity) * dt;
    vLat += (latAccel + vFwd * car.angularVelocity) * dt;
    car.angularVelocity += yawAccel * dt;

    // Clamp excessive lateral slide at higher stability assist
    const maxSlipV = (0.36 - stab * 0.22) * speedAbs + 2.5;
    vLat = clamp(vLat, -maxSlipV, maxSlipV);
  } else {
    // Low-speed kinematic bicycle steering (crisp, zero division artifacts near standstill)
    vFwd += longAccel * dt;
    const targetYaw = -(vFwd / (lf + lr)) * Math.tan(effectiveSteer);
    car.angularVelocity += (targetYaw - car.angularVelocity) * Math.min(1, dt * 15);
    vLat *= Math.max(0, 1 - dt * 12);
    if (Math.abs(vFwd) < 0.08 && throttle < 0.02 && brake < 0.02) {
      vFwd = 0;
      vLat = 0;
      car.angularVelocity = 0;
    }
  }

  // Enforce pit speed limiter cleanly
  if (inPitLimit && vFwd > 22.4) {
    vFwd = Math.max(22.4, vFwd - 30 * dt);
  }

  // Integrate heading
  car.heading += car.angularVelocity * dt;
  // Normalize heading to [-PI, PI]
  if (car.heading > Math.PI) car.heading -= Math.PI * 2;
  if (car.heading < -Math.PI) car.heading += Math.PI * 2;

  // Store telemetry
  car.forwardSpeed = vFwd;
  car.lateralSpeed = vLat;
  car.speed = Math.hypot(vFwd, vLat);
  car.slipAngle = speedAbs > 3 ? Math.atan2(vLat, Math.abs(vFwd)) : 0;
  car.slipRatio = clamp(Math.abs(car.slipAngle) * 3.0 + wheelSpin + lockup, 0, 1);

  // Convert body-frame velocity back to world coordinates
  const newSin = Math.sin(car.heading);
  const newCos = Math.cos(car.heading);
  car.vx = vFwd * newSin + vLat * -newCos;
  car.vz = vFwd * newCos + vLat * newSin;

  // Integrate world position
  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // Realistic visual suspension pitch (nose dips under braking) & roll (leans OUTWARD in corners!)
  const targetPitch = clamp(-longAccel * 0.0014, -0.045, 0.045);
  // Turning right (angularVelocity < 0) creates outward centrifugal lean toward LEFT (+X -> negative rotation.z)
  const targetRoll = clamp(vFwd * car.angularVelocity * 0.0016, -0.06, 0.06);
  car.pitch += (targetPitch - car.pitch) * Math.min(1, dt * 11);
  car.roll += (targetRoll - car.roll) * Math.min(1, dt * 11);

  // RPM calculation
  const gearIdx = Math.max(1, car.gear);
  const gearMinV = gearIdx === 1 ? 0 : GEAR_MAX_SPEED[gearIdx - 1] * 0.62;
  const gearMaxV = GEAR_MAX_SPEED[gearIdx];
  const gearFrac = clamp((speedAbs - gearMinV) / Math.max(1, gearMaxV - gearMinV), 0, 1.05);
  const targetRpm = 4500 + gearFrac * 8900 + wheelSpin * 1600;
  car.rpm += (targetRpm - car.rpm) * Math.min(1, dt * 16);

  // Tire wear accumulation
  const dryPenaltyOnWetTire = car.tireCompound === 'wet' && wetness < 0.25 ? 2.0 : 1.0;
  const wearDelta =
    dt *
    tire.wearRate *
    dryPenaltyOnWetTire *
    (0.07 + speedAbs * 0.0022 + car.slipRatio * 0.36 + lockup * 0.65);
  car.tireWear = Math.max(0, car.tireWear - wearDelta);

  // --- EXACT OBB-VS-WALL BARRIER COLLISION ---
  const runoffW = track.def.scenery === 'street' ? 2.5 : 8.5;
  const postProj = track.projectPoint(car.x, car.z, car.trackIndex);

  // Exact projected half-width of the car's OBB onto the track's right vector!
  const carLatExtent =
    Math.abs(newSin * postProj.right.x + newCos * postProj.right.z) * CAR_HALF_LENGTH +
    Math.abs(-newCos * postProj.right.x + newSin * postProj.right.z) * CAR_HALF_WIDTH;

  const baseWallHalf = track.def.trackWidth / 2 + runoffW;
  const rightPitExtra =
    postProj.inPitZone && postProj.lateralOffset > 0 ? Math.max(0, 7.8 - runoffW) : 0;
  const wallLimit = baseWallHalf + rightPitExtra - carLatExtent;

  if (Math.abs(postProj.lateralOffset) > wallLimit) {
    const sign = Math.sign(postProj.lateralOffset);
    const excess = Math.abs(postProj.lateralOffset) - wallLimit;
    car.x -= postProj.right.x * sign * excess;
    car.z -= postProj.right.z * sign * excess;

    // Velocity component into the wall
    const vIntoWall = (car.vx * postProj.right.x + car.vz * postProj.right.z) * sign;
    if (vIntoWall > 0) {
      // Realistic low-bounce barrier scrape (restitution 0.16, tangential friction 0.90)
      car.vx -= postProj.right.x * sign * vIntoWall * 1.16;
      car.vz -= postProj.right.z * sign * vIntoWall * 1.16;
      car.vx *= 0.90;
      car.vz *= 0.90;
      car.angularVelocity *= 0.55;

      // Gently guide nose along wall on glancing barrier scrapes so cars don't snag
      const wallYaw = Math.atan2(postProj.tangent.x, postProj.tangent.z);
      let wallErr = wallYaw - car.heading;
      while (wallErr > Math.PI) wallErr -= Math.PI * 2;
      while (wallErr < -Math.PI) wallErr += Math.PI * 2;
      if (Math.abs(wallErr) < 0.7) {
        car.heading += wallErr * 0.18;
      }

      if (vIntoWall > 4.2) {
        const impact = clamp((vIntoWall - 4.2) / 28, 0.08, 1.0);
        applyDamage(car, impact, sign, 'front', damageMode);
        collisionsOut.push({ car, intensity: impact, type: 'wall' });
      }
    }
  }
}

// --- EXACT 2D ORIENTED BOUNDING BOX (SAT) CAR-TO-CAR COLLISION SOLVER ---
interface OBB {
  cx: number;
  cz: number;
  fx: number; // forward unit vector
  fz: number;
  rx: number; // right unit vector
  rz: number;
}

function testOBBOverlap(
  a: OBB,
  b: OBB
): { nx: number; nz: number; depth: number } | null {
  const dx = b.cx - a.cx;
  const dz = b.cz - a.cz;

  // Test the 4 separating axes (A.fwd, A.right, B.fwd, B.right)
  let minOverlap = Infinity;
  let bestNx = 0;
  let bestNz = 0;

  const axes: [number, number][] = [
    [a.fx, a.fz],
    [a.rx, a.rz],
    [b.fx, b.fz],
    [b.rx, b.rz],
  ];

  for (let k = 0; k < 4; k++) {
    const ax = axes[k][0];
    const az = axes[k][1];

    const projA =
      Math.abs(a.fx * ax + a.fz * az) * CAR_HALF_LENGTH +
      Math.abs(a.rx * ax + a.rz * az) * CAR_HALF_WIDTH;
    const projB =
      Math.abs(b.fx * ax + b.fz * az) * CAR_HALF_LENGTH +
      Math.abs(b.rx * ax + b.rz * az) * CAR_HALF_WIDTH;

    const dist = dx * ax + dz * az;
    const overlap = projA + projB - Math.abs(dist);
    if (overlap <= 0) return null; // Separating axis found — no collision!

    if (overlap < minOverlap) {
      minOverlap = overlap;
      const sign = dist >= 0 ? 1 : -1;
      bestNx = ax * sign;
      bestNz = az * sign;
    }
  }

  return { nx: bestNx, nz: bestNz, depth: minOverlap };
}

export function resolveCarCollisions(
  cars: CarState[],
  damageMode: DamageMode,
  collisionsOut: CollisionEvent[]
): void {
  // Broadphase bounding sphere radius: hypot(2.42, 1.02) = 2.63m -> max center dist = 5.26m
  const broadphaseSq = 5.4 * 5.4;
  const iterations = 3; // Multi-iteration solver prevents pack clipping in Turn 1

  for (let iter = 0; iter < iterations; iter++) {
    for (let i = 0; i < cars.length; i++) {
      const a = cars[i];
      if (a.inPitStop) continue;
      const sinA = Math.sin(a.heading);
      const cosA = Math.cos(a.heading);
      const obbA: OBB = {
        cx: a.x,
        cz: a.z,
        fx: sinA,
        fz: cosA,
        rx: -cosA,
        rz: sinA,
      };

      for (let j = i + 1; j < cars.length; j++) {
        const b = cars[j];
        if (b.inPitStop) continue;

        const dx = b.x - a.x;
        const dz = b.z - a.z;
        if (dx * dx + dz * dz > broadphaseSq) continue;

        const sinB = Math.sin(b.heading);
        const cosB = Math.cos(b.heading);
        const obbB: OBB = {
          cx: b.x,
          cz: b.z,
          fx: sinB,
          fz: cosB,
          rx: -cosB,
          rz: sinB,
        };

        const hit = testOBBOverlap(obbA, obbB);
        if (!hit) continue;

        // Separate overlapping OBBs cleanly
        const push = hit.depth * 0.52;
        a.x -= hit.nx * push;
        a.z -= hit.nz * push;
        b.x += hit.nx * push;
        b.z += hit.nz * push;
        obbA.cx = a.x;
        obbA.cz = a.z;

        // Relative velocity along contact normal (pointing from A to B)
        const rvx = b.vx - a.vx;
        const rvz = b.vz - a.vz;
        const relNormal = rvx * hit.nx + rvz * hit.nz;

        if (relNormal < 0) {
          // Realistic motorsport contact restitution (0.18 = solid thud, no rubber ping-pong)
          const restitution = 0.18;
          const jImpulse = (-(1 + restitution) * relNormal) * 0.5;
          a.vx -= hit.nx * jImpulse;
          a.vz -= hit.nz * jImpulse;
          b.vx += hit.nx * jImpulse;
          b.vz += hit.nz * jImpulse;

          // Subtle glancing yaw perturbation (capped so wheel-to-wheel rubs stay raceable!)
          const tx = -hit.nz;
          const tz = hit.nx;
          const relTangent = rvx * tx + rvz * tz;
          const yawKick = clamp(relTangent * 0.015, -0.35, 0.35);
          a.angularVelocity -= yawKick * 0.35;
          b.angularVelocity += yawKick * 0.35;

          const impactSpeed = -relNormal;
          if (iter === 0 && impactSpeed > 3.6) {
            const intensity = clamp((impactSpeed - 3.6) / 26, 0.08, 1.0);
            // Directional impact zone detection
            const dotA = hit.nx * obbA.fx + hit.nz * obbA.fz;
            const dotB = -hit.nx * obbB.fx - hit.nz * obbB.fz;
            const zoneA: 'front' | 'rear' | 'side' =
              dotA > 0.55 ? 'front' : dotA < -0.55 ? 'rear' : 'side';
            const zoneB: 'front' | 'rear' | 'side' =
              dotB > 0.55 ? 'front' : dotB < -0.55 ? 'rear' : 'side';

            const sideA = hit.nx * obbA.rx + hit.nz * obbA.rz;
            const sideB = -hit.nx * obbB.rx - hit.nz * obbB.rz;

            applyDamage(a, intensity * 0.72, sideA, zoneA, damageMode);
            applyDamage(b, intensity * 0.72, sideB, zoneB, damageMode);

            // Emit collision event for BOTH cars so player always receives sound + shake!
            collisionsOut.push({ car: a, intensity, type: 'car' });
            collisionsOut.push({ car: b, intensity, type: 'car' });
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
  zone: 'front' | 'rear' | 'side',
  mode: DamageMode
): void {
  const mult = getDamageMultiplier(mode);
  if (mult <= 0) return;

  const amt = intensity * 46 * mult;
  if (zone === 'front') {
    car.damage.frontWing = Math.min(100, car.damage.frontWing + amt * 1.2);
    car.damage.chassis = Math.min(100, car.damage.chassis + amt * 0.4);
  } else if (zone === 'rear') {
    car.damage.rearWing = Math.min(100, car.damage.rearWing + amt * 1.15);
    car.damage.chassis = Math.min(100, car.damage.chassis + amt * 0.35);
  } else {
    car.damage.chassis = Math.min(100, car.damage.chassis + amt * 0.75);
    car.damage.frontWing = Math.min(100, car.damage.frontWing + amt * 0.45);
  }

  if (car.damage.frontWing > 36) {
    if (side >= -0.1) car.damage.frontWingRightBroken = true;
    if (side <= 0.1) car.damage.frontWingLeftBroken = true;
  }
  if (car.damage.frontWing > 72) {
    car.damage.frontWingLeftBroken = true;
    car.damage.frontWingRightBroken = true;
  }
}
