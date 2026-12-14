import { CarInput, CarState, WeatherType } from '../types';
import { BuiltTrack } from '../track/TrackBuilder';
import { getWeatherWetness, TIRE_STATS } from '../physics/CarPhysics';

export interface AIState {
  preferredOffset: number;
  targetOvertakeOffset: number;
  currentOvertakeOffset: number;
  overtakeTimer: number;
  paceVariance: number;
  startReactionDelay: number;
  stuckTimer: number;
  reverseTimer: number;
  reverseSteer: number;
  launchLaneOffset: number;
}

export class AIController {
  private readonly states = new Map<string, AIState>();

  public reset(): void {
    this.states.clear();
  }

  private getState(car: CarState): AIState {
    let st = this.states.get(car.driver.id);
    if (!st) {
      const seed = (car.driver.number * 13 + 7) % 17;
      const frac = seed / 16;
      st = {
        preferredOffset: (frac - 0.5) * 1.4,
        targetOvertakeOffset: 0,
        currentOvertakeOffset: 0,
        overtakeTimer: 0,
        paceVariance: 0.986 + frac * 0.028,
        startReactionDelay: 0.05 + (1 - car.driver.skill * 0.5) * 0.24 * frac,
        stuckTimer: 0,
        reverseTimer: 0,
        reverseSteer: 0,
        launchLaneOffset: car.lateralOffset,
      };
      this.states.set(car.driver.id, st);
    }
    return st;
  }

  public computeInput(
    car: CarState,
    track: BuiltTrack,
    allCars: CarState[],
    weather: WeatherType,
    aiDifficulty: number,
    totalLaps: number,
    raceTime: number,
    dt: number
  ): CarInput {
    const st = this.getState(car);
    const N = track.samples.length;
    const stepLen = track.totalLength / N;
    const halfW = track.def.trackWidth / 2;
    const wetness = getWeatherWetness(weather);

    // 1. Realistic individualized grid reaction delay
    if (raceTime < st.startReactionDelay) {
      return {
        throttle: 0.2,
        brake: 0,
        steer: 0,
        ers: false,
        aeroBoost: false,
        shiftUp: false,
        shiftDown: false,
      };
    }

    // 2. Stuck / Wrong-Way / Wall-Pinning Recovery
    const sampleNow = track.samples[car.trackIndex];
    const trackYaw = Math.atan2(sampleNow.tangent.x, sampleNow.tangent.z);
    let yawErrNow = trackYaw - car.heading;
    while (yawErrNow > Math.PI) yawErrNow -= Math.PI * 2;
    while (yawErrNow < -Math.PI) yawErrNow += Math.PI * 2;

    if (raceTime > 2.8 && !car.inPitStop) {
      const isWrongWay = Math.abs(yawErrNow) > Math.PI * 0.58;
      if (car.speed < 3.5 || isWrongWay) {
        st.stuckTimer += dt;
      } else {
        st.stuckTimer = Math.max(0, st.stuckTimer - dt * 2.5);
      }

      if (st.stuckTimer > 4.2) {
        // Emergency recovery back onto clear racing line
        car.x = sampleNow.pos.x;
        car.z = sampleNow.pos.z;
        car.heading = trackYaw;
        car.vx = sampleNow.tangent.x * 16;
        car.vz = sampleNow.tangent.z * 16;
        car.angularVelocity = 0;
        st.stuckTimer = 0;
        st.reverseTimer = 0;
      } else if (st.stuckTimer > 1.1 && st.reverseTimer <= 0) {
        st.reverseTimer = 0.85;
        st.reverseSteer = car.lateralOffset >= 0 ? -0.85 : 0.85;
      }
    }

    if (st.reverseTimer > 0) {
      st.reverseTimer -= dt;
      return {
        throttle: 0,
        brake: 0.95,
        steer: st.reverseSteer,
        ers: false,
        aeroBoost: false,
        shiftUp: false,
        shiftDown: false,
      };
    }

    // 3. Pit Strategy for AI
    const lapsLeft = totalLaps - car.lap;
    if (!car.pitRequested && lapsLeft >= 1 && car.lap >= 1) {
      const needsWet = wetness >= 0.55 && car.tireCompound !== 'wet';
      const needsDry = wetness < 0.2 && car.tireCompound === 'wet';
      const wornOut = car.tireWear < 22;
      const heavyDamage = car.damage.frontWing > 60;
      if (needsWet || needsDry || wornOut || heavyDamage) {
        car.pitRequested = true;
        car.pitNextCompound = wetness >= 0.55 ? 'wet' : lapsLeft <= 2 ? 'soft' : 'medium';
      }
    }

    // 4. Curvature-Adaptive Pure-Pursuit Lookahead (short in hairpins, long on straights!)
    const localCurv = Math.max(
      Math.abs(sampleNow.curvature),
      Math.abs(track.samples[(car.trackIndex + 4) % N].curvature),
      Math.abs(track.samples[(car.trackIndex + 8) % N].curvature)
    );
    const rawLookMeters = Math.max(9, Math.min(26, 8.5 + car.speed * 0.24));
    const lookMeters = Math.max(8.5, rawLookMeters / (1 + localCurv * 24));
    const lookaheadSteps = Math.max(2, Math.min(10, Math.round(lookMeters / Math.max(1, stepLen))));
    const targetIdx = (car.trackIndex + lookaheadSteps) % N;
    const targetSample = track.samples[targetIdx];

    // 5. OBB-Aware Traffic Detection, Overtaking Hysteresis & Side-by-Side Space
    if (st.overtakeTimer > 0) {
      st.overtakeTimer -= dt;
    } else {
      st.targetOvertakeOffset = 0;
    }

    let closestAheadDist = Infinity;
    let closestAheadSpeed = 999;
    let leftOccupied = false;
    let rightOccupied = false;
    let minAllowedLat = -(halfW - 1.9);
    let maxAllowedLat = halfW - 1.9;

    const totalLen = track.totalLength;
    for (let i = 0; i < allCars.length; i++) {
      const other = allCars[i];
      if (other === car || other.inPitStop) continue;

      // Signed arc distance along track spline (accurate around tight curves & chicanes)
      let ds = other.trackS - car.trackS;
      if (ds > totalLen * 0.5) ds -= totalLen;
      if (ds < -totalLen * 0.5) ds += totalLen;
      if (ds < -8 || ds > 42) continue;

      const dLat = other.lateralOffset - car.lateralOffset;

      // Side-by-side car ("always leave a car's width" -> 2.95m center-to-center clearance!)
      if (ds > -6.5 && ds < 7.8) {
        if (dLat > 0.15 && dLat < 4.8) {
          rightOccupied = true;
          maxAllowedLat = Math.min(maxAllowedLat, other.lateralOffset - 2.95);
        } else if (dLat < -0.15 && dLat > -4.8) {
          leftOccupied = true;
          minAllowedLat = Math.max(minAllowedLat, other.lateralOffset + 2.95);
        }
      }

      // Car ahead in our racing corridor (follows curve!)
      if (ds > 3.2 && ds < 40 && Math.abs(dLat) < 2.6) {
        if (ds < closestAheadDist) {
          closestAheadDist = ds;
          closestAheadSpeed = other.speed;
        }
      }
    }

    const followHorizon = Math.max(13, Math.min(38, 10 + car.speed * 0.44));
    const aheadBlocked = closestAheadDist < followHorizon;
    if (aheadBlocked && st.overtakeTimer <= 0.3 && raceTime > 1.8) {
      const roomLeft = car.lateralOffset - minAllowedLat;
      const roomRight = maxAllowedLat - car.lateralOffset;
      let passDir = roomLeft >= roomRight ? -1 : 1;
      if (passDir === -1 && leftOccupied && !rightOccupied) passDir = 1;
      if (passDir === 1 && rightOccupied && !leftOccupied) passDir = -1;

      const passShift = Math.min(halfW - 2.1, localCurv > 0.025 ? 2.6 : 3.5);
      st.targetOvertakeOffset = passDir * passShift;
      st.overtakeTimer = 1.9;
    }

    st.currentOvertakeOffset +=
      (st.targetOvertakeOffset - st.currentOvertakeOffset) * Math.min(1, dt * 4.5);

    // 6. Target Lateral Racing Line (clamped strictly to asphalt & adjacent car clearance!)
    const maxLatMargin = halfW - 2.05;
    const apexBias = Math.max(
      -maxLatMargin * 0.72,
      Math.min(maxLatMargin * 0.72, -targetSample.curvature * 115)
    );

    let targetLat: number;
    const enteringPit =
      car.pitRequested &&
      (car.trackNorm > 0.90 || (car.trackNorm < 0.045 && car.surface === 'pitlane'));

    if (enteringPit) {
      targetLat = halfW + 4.1;
    } else if (raceTime < 3.0) {
      const blend = Math.max(0, (raceTime - 1.0) / 2.0);
      const raceLine = Math.max(
        -maxLatMargin,
        Math.min(maxLatMargin, apexBias + st.preferredOffset + st.currentOvertakeOffset)
      );
      targetLat = st.launchLaneOffset * (1 - blend) + raceLine * blend;
    } else {
      targetLat = Math.max(
        -maxLatMargin,
        Math.min(maxLatMargin, apexBias + st.preferredOffset + st.currentOvertakeOffset)
      );
    }

    // Apply "leave a car's width" corridor clamp unless pitting
    if (!enteringPit) {
      if (minAllowedLat <= maxAllowedLat) {
        targetLat = Math.max(minAllowedLat, Math.min(maxAllowedLat, targetLat));
      } else {
        targetLat = (minAllowedLat + maxAllowedLat) * 0.5;
      }
    }

    const tx = targetSample.pos.x + targetSample.right.x * targetLat;
    const tz = targetSample.pos.z + targetSample.right.z * targetLat;

    // 7. Pure-Pursuit Geometric Steering Controller
    const dxT = tx - car.x;
    const dzT = tz - car.z;
    const distToTarget = Math.max(4.0, Math.hypot(dxT, dzT));
    const desiredHeading = Math.atan2(dxT, dzT);
    let alpha = desiredHeading - car.heading;
    while (alpha > Math.PI) alpha -= Math.PI * 2;
    while (alpha < -Math.PI) alpha += Math.PI * 2;

    const wheelbase = 3.1;
    const desiredWheelAngle = Math.atan2(2 * wheelbase * Math.sin(-alpha), distToTarget);
    const maxSteerAngle = 0.11 + 0.44 / (1 + Math.abs(car.forwardSpeed) * 0.032);
    const steer = Math.max(-1, Math.min(1, (desiredWheelAngle / maxSteerAngle) * 1.18));

    // 8. Full Braking Horizon Scan
    const scanMeters = Math.max(30, Math.min(190, 22 + car.speed * 1.9));
    const scanSteps = Math.max(6, Math.round(scanMeters / Math.max(1, stepLen)));
    let minUpcomingSpeed = sampleNow.recommendedSpeed;
    for (let step = 1; step <= scanSteps; step += 2) {
      const sSpeed = track.samples[(car.trackIndex + step) % N].recommendedSpeed;
      if (sSpeed < minUpcomingSpeed) minUpcomingSpeed = sSpeed;
    }

    // Scale cornering speed by actual tire grip, wear, wetness & wing health
    const tire = TIRE_STATS[car.tireCompound];
    const compoundGrip = tire.dryGrip * (1 - wetness) + tire.wetGrip * wetness;
    const wearScale = 0.84 + 0.16 * (car.tireWear / 100);
    const dmgScale = 1 - (car.damage.frontWing / 100) * 0.18;
    const gripSpeedFactor = Math.sqrt(Math.max(0.45, compoundGrip * wearScale * dmgScale));

    const weatherSkill = wetness > 0.3 ? car.driver.wetSkill : 1.0;
    const skillScale = car.driver.skill * aiDifficulty * st.paceVariance * weatherSkill;

    let targetSpeed = minUpcomingSpeed * gripSpeedFactor * skillScale;

    if (enteringPit && (car.trackNorm > 0.91 || car.surface === 'pitlane')) {
      targetSpeed = Math.min(targetSpeed, 21.5);
    }

    // Smooth closing-speed traffic avoidance (no accordion-stopping when car ahead is already moving away!)
    let emergencyBrake = 0;
    if (aheadBlocked) {
      const bumperGap = closestAheadDist - 5.1; // 4.84m OBB + 0.26m buffer
      const closingSpeed = car.speed - closestAheadSpeed;
      if (closingSpeed > 0.6) {
        const stopDist = Math.max(1.2, bumperGap - 2.2);
        const reqDecel = (closingSpeed * closingSpeed) / (2 * stopDist);
        if (bumperGap < 2.5 || reqDecel > 4.5) {
          emergencyBrake = Math.min(0.95, Math.max(0.25, reqDecel / 24));
        }
        targetSpeed = Math.min(targetSpeed, closestAheadSpeed);
      } else if (bumperGap < 2.8) {
        // Already matched speed, just match car ahead cleanly without slamming brakes
        targetSpeed = Math.min(targetSpeed, closestAheadSpeed * 0.96);
      }
    }

    let throttle = 0;
    let brake = emergencyBrake;
    const speedDiff = targetSpeed - car.speed;

    if (brake < 0.05) {
      if (speedDiff > 0.8) {
        throttle = Math.min(1, 0.55 + speedDiff * 0.14);
      } else if (speedDiff < -1.8) {
        brake = Math.min(1, (-speedDiff - 1.2) * 0.18);
      } else {
        throttle = 0.42;
      }
    }

    // Reduce throttle if car is drifting toward outer edge in a corner
    if (Math.abs(car.lateralOffset) > halfW - 1.5 && localCurv > 0.015) {
      throttle *= 0.45;
      if (car.speed > minUpcomingSpeed * 0.95) brake = Math.max(brake, 0.35);
    }

    // Smart Active Aero & ERS deployment
    const aeroBoost = car.aeroAvailable && Math.abs(steer) < 0.22 && throttle > 0.85;
    const ers =
      car.ersCharge > 28 &&
      throttle > 0.88 &&
      Math.abs(steer) < 0.2 &&
      (car.inSlipstream || aheadBlocked || car.ersCharge > 78);

    return {
      throttle,
      brake,
      steer,
      ers,
      aeroBoost,
      shiftUp: false,
      shiftDown: false,
    };
  }
}
