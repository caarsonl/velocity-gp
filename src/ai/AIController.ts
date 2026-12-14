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
      // Deterministic personal racing line & start reaction variance
      const seed = (car.driver.number * 13 + 7) % 17;
      const frac = seed / 16;
      st = {
        preferredOffset: (frac - 0.5) * 1.8,
        targetOvertakeOffset: 0,
        currentOvertakeOffset: 0,
        overtakeTimer: 0,
        paceVariance: 0.986 + frac * 0.028,
        startReactionDelay: 0.06 + (1 - car.driver.skill * 0.5) * 0.25 * frac,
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
    const halfW = track.def.trackWidth / 2;
    const wetness = getWeatherWetness(weather);

    // 1. Realistic grid launch reaction delay (prevents simultaneous 20-car unison launch)
    if (raceTime < st.startReactionDelay) {
      return {
        throttle: 0.25,
        brake: 0,
        steer: 0,
        ers: false,
        aeroBoost: false,
        shiftUp: false,
        shiftDown: false,
      };
    }

    // 2. Stuck / Wrong-Way / Wall-Pinning Recovery State Machine
    if (raceTime > 2.5 && !car.inPitStop) {
      const sampleNow = track.samples[car.trackIndex];
      const trackYaw = Math.atan2(sampleNow.tangent.x, sampleNow.tangent.z);
      let yawErrNow = trackYaw - car.heading;
      while (yawErrNow > Math.PI) yawErrNow -= Math.PI * 2;
      while (yawErrNow < -Math.PI) yawErrNow += Math.PI * 2;

      const isWrongWay = Math.abs(yawErrNow) > Math.PI * 0.62;
      if (car.speed < 3.8 || isWrongWay) {
        st.stuckTimer += dt;
      } else {
        st.stuckTimer = Math.max(0, st.stuckTimer - dt * 2.5);
      }

      // Emergency ghost reset if wedged for > 4.5s so AI never permanently blocks track
      if (st.stuckTimer > 4.5) {
        car.x = sampleNow.pos.x;
        car.z = sampleNow.pos.z;
        car.heading = trackYaw;
        car.vx = sampleNow.tangent.x * 14;
        car.vz = sampleNow.tangent.z * 14;
        car.angularVelocity = 0;
        st.stuckTimer = 0;
        st.reverseTimer = 0;
      } else if (st.stuckTimer > 1.15 && st.reverseTimer <= 0) {
        // Trigger brief reverse maneuver away from nearest wall
        st.reverseTimer = 0.95;
        st.reverseSteer = car.lateralOffset >= 0 ? -0.85 : 0.85;
      }
    }

    if (st.reverseTimer > 0) {
      st.reverseTimer -= dt;
      return {
        throttle: 0,
        brake: 0.95, // triggers smooth reverse at low/negative speed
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
      const heavyDamage = car.damage.frontWing > 58;
      if (needsWet || needsDry || wornOut || heavyDamage) {
        car.pitRequested = true;
        car.pitNextCompound = wetness >= 0.55 ? 'wet' : lapsLeft <= 2 ? 'soft' : 'medium';
      }
    }

    // 4. Lookahead along spline based on speed
    const lookaheadSteps = Math.max(5, Math.min(24, Math.round(5 + car.speed * 0.17)));
    const targetIdx = (car.trackIndex + lookaheadSteps) % N;
    const targetSample = track.samples[targetIdx];

    // 5. Smooth Overtaking & Collision Avoidance (with hysteresis to stop left-right jitter)
    if (st.overtakeTimer > 0) {
      st.overtakeTimer -= dt;
    } else {
      st.targetOvertakeOffset = 0;
    }

    let closestAheadDist = Infinity;
    let closestAheadSpeed = 999;
    let leftOccupied = false;
    let rightOccupied = false;

    const sinH = Math.sin(car.heading);
    const cosH = Math.cos(car.heading);
    const rightX = -cosH;
    const rightZ = sinH;

    for (let i = 0; i < allCars.length; i++) {
      const other = allCars[i];
      if (other === car || other.inPitStop) continue;
      const dx = other.x - car.x;
      const dz = other.z - car.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 625) {
        const ahead = dx * sinH + dz * cosH;
        const side = dx * rightX + dz * rightZ;

        // Track side-by-side occupancy so we don't swerve into an adjacent car
        if (ahead > -4.5 && ahead < 6.0) {
          if (side > 0.4 && side < 4.5) rightOccupied = true;
          if (side < -0.4 && side > -4.5) leftOccupied = true;
        }

        // Car directly ahead in our path
        if (ahead > 2.0 && ahead < 23 && Math.abs(side) < 2.55) {
          if (ahead < closestAheadDist) {
            closestAheadDist = ahead;
            closestAheadSpeed = other.speed;
          }
        }

        // Immediate side-by-side separation
        if (ahead > -3.0 && ahead < 4.0 && Math.abs(side) < 2.35) {
          const nudgeDir = side >= 0 ? -1 : 1;
          st.targetOvertakeOffset = nudgeDir * Math.min(halfW - 1.9, 2.8);
          st.overtakeTimer = Math.max(st.overtakeTimer, 0.55);
        }
      }
    }

    const aheadBlocked = closestAheadDist < 22;
    // Only pick a new passing side if not already committed to an overtake move
    if (aheadBlocked && st.overtakeTimer <= 0.35 && raceTime > 2.2) {
      const roomLeft = car.lateralOffset + (halfW - 2.0);
      const roomRight = (halfW - 2.0) - car.lateralOffset;
      let passDir = roomLeft >= roomRight ? -1 : 1;
      if (passDir === -1 && leftOccupied && !rightOccupied) passDir = 1;
      if (passDir === 1 && rightOccupied && !leftOccupied) passDir = -1;

      const passShift = Math.min(halfW - 2.1, 3.8);
      st.targetOvertakeOffset = passDir * passShift;
      st.overtakeTimer = 1.9;
    }

    // Smoothly interpolate lateral overtake offset (zero snappy weaving!)
    st.currentOvertakeOffset +=
      (st.targetOvertakeOffset - st.currentOvertakeOffset) * Math.min(1, dt * 3.4);

    // 6. Compute target lateral offset
    let targetLat: number;
    const enteringPit =
      car.pitRequested &&
      (car.trackNorm > 0.90 || (car.trackNorm < 0.045 && car.surface === 'pitlane'));

    if (enteringPit) {
      targetLat = halfW + 4.1;
    } else if (raceTime < 3.2) {
      // Hold starting grid lane cleanly off the line to prevent Turn 1 bunching
      const blend = Math.max(0, (raceTime - 1.2) / 2.0);
      const apexBias = Math.max(-halfW * 0.42, Math.min(halfW * 0.42, -targetSample.curvature * 145));
      const raceLine = Math.max(
        -(halfW - 1.9),
        Math.min(halfW - 1.9, apexBias + st.preferredOffset + st.currentOvertakeOffset)
      );
      targetLat = st.launchLaneOffset * (1 - blend) + raceLine * blend;
    } else {
      const apexBias = Math.max(-halfW * 0.42, Math.min(halfW * 0.42, -targetSample.curvature * 145));
      targetLat = Math.max(
        -(halfW - 1.9),
        Math.min(halfW - 1.9, apexBias + st.preferredOffset + st.currentOvertakeOffset)
      );
    }

    // Target world point
    const tx = targetSample.pos.x + targetSample.right.x * targetLat;
    const tz = targetSample.pos.z + targetSample.right.z * targetLat;

    // Angle to target
    const desiredHeading = Math.atan2(tx - car.x, tz - car.z);
    let headingErr = desiredHeading - car.heading;
    while (headingErr > Math.PI) headingErr -= Math.PI * 2;
    while (headingErr < -Math.PI) headingErr += Math.PI * 2;

    // Heading decreases when turning right (+steer)
    const steerGain = car.speed > 55 ? 2.15 : 2.55;
    const steer = Math.max(-1, Math.min(1, -headingErr * steerGain));

    // 7. Full Braking Horizon Scan (scans every 2 samples ahead so no sharp chicane is ever skipped!)
    const scanSteps = Math.max(10, Math.min(46, Math.round(8 + car.speed * 0.36)));
    let minUpcomingSpeed = track.samples[car.trackIndex].recommendedSpeed;
    for (let step = 2; step <= scanSteps; step += 2) {
      const sSpeed = track.samples[(car.trackIndex + step) % N].recommendedSpeed;
      if (sSpeed < minUpcomingSpeed) minUpcomingSpeed = sSpeed;
    }

    // Adjust target cornering speed for tire grip, wear, wetness & damage
    const tire = TIRE_STATS[car.tireCompound];
    const compoundGrip = tire.dryGrip * (1 - wetness) + tire.wetGrip * wetness;
    const wearScale = 0.85 + 0.15 * (car.tireWear / 100);
    const dmgScale = 1 - (car.damage.frontWing / 100) * 0.18;
    const gripSpeedFactor = Math.sqrt(Math.max(0.45, compoundGrip * wearScale * dmgScale));

    const weatherSkill = wetness > 0.3 ? car.driver.wetSkill : 1.0;
    const skillScale = car.driver.skill * aiDifficulty * st.paceVariance * weatherSkill;

    let targetSpeed = minUpcomingSpeed * gripSpeedFactor * skillScale;

    // Pit lane entry speed limiter
    if (enteringPit && (car.trackNorm > 0.91 || car.surface === 'pitlane')) {
      targetSpeed = Math.min(targetSpeed, 21.5);
    }

    // Closing-speed brake modulation when directly behind a slower car (prevents rear-ending)
    if (aheadBlocked && closestAheadDist < 12) {
      const safeFollowSpeed = closestAheadSpeed + Math.max(0, (closestAheadDist - 6.5) * 1.4);
      if (safeFollowSpeed < targetSpeed) {
        targetSpeed = safeFollowSpeed;
      }
    }

    let throttle = 0;
    let brake = 0;
    const speedDiff = targetSpeed - car.speed;

    if (speedDiff > 0.8) {
      throttle = Math.min(1, 0.55 + speedDiff * 0.14);
    } else if (speedDiff < -1.8) {
      brake = Math.min(1, (-speedDiff - 1.2) * 0.16);
    } else {
      throttle = 0.42;
    }

    // Smooth corner-exit throttle modulation
    if (Math.abs(steer) > 0.65 && car.speed > 38) {
      throttle *= 0.72;
    }

    // Smart Active Aero & ERS deployment
    const aeroBoost = car.aeroAvailable && Math.abs(steer) < 0.25 && throttle > 0.82;
    const ers =
      car.ersCharge > 28 &&
      throttle > 0.88 &&
      Math.abs(steer) < 0.22 &&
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
