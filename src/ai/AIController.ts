import { CarInput, CarState, WeatherType } from '../types';
import { BuiltTrack } from '../track/TrackBuilder';
import { getWeatherWetness } from '../physics/CarPhysics';

export interface AIState {
  preferredOffset: number;
  overtakeOffset: number;
  overtakeTimer: number;
  paceVariance: number;
}

export class AIController {
  private readonly states = new Map<string, AIState>();

  public reset(): void {
    this.states.clear();
  }

  private getState(car: CarState): AIState {
    let st = this.states.get(car.driver.id);
    if (!st) {
      // Deterministic slight personal racing line variation
      const seed = (car.driver.number * 13) % 11;
      st = {
        preferredOffset: (seed - 5) * 0.22,
        overtakeOffset: 0,
        overtakeTimer: 0,
        paceVariance: 0.985 + (seed / 11) * 0.03,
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
    dt: number
  ): CarInput {
    const st = this.getState(car);
    const N = track.samples.length;
    const halfW = track.def.trackWidth / 2;
    const wetness = getWeatherWetness(weather);

    // Pit strategy for AI
    const lapsLeft = totalLaps - car.lap;
    if (!car.pitRequested && lapsLeft >= 1) {
      const needsWet = wetness >= 0.55 && car.tireCompound !== 'wet';
      const needsDry = wetness < 0.2 && car.tireCompound === 'wet';
      const wornOut = car.tireWear < 22;
      const heavyDamage = car.damage.frontWing > 55;
      if (needsWet || needsDry || wornOut || heavyDamage) {
        car.pitRequested = true;
        car.pitNextCompound = wetness >= 0.55 ? 'wet' : lapsLeft <= 2 ? 'soft' : 'medium';
      }
    }

    // Lookahead along spline based on speed
    const lookaheadSteps = Math.max(4, Math.min(22, Math.round(4 + car.speed * 0.17)));
    const targetIdx = (car.trackIndex + lookaheadSteps) % N;
    const targetSample = track.samples[targetIdx];

    // Decay overtake lane offset smoothly
    if (st.overtakeTimer > 0) {
      st.overtakeTimer -= dt;
    } else {
      st.overtakeOffset += (0 - st.overtakeOffset) * Math.min(1, dt * 1.8);
    }

    // Check for slower cars ahead to overtake or avoid
    let aheadBlocked = false;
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
      if (d2 < 324) {
        const ahead = dx * sinH + dz * cosH;
        const side = dx * rightX + dz * rightZ;
        if (ahead > 1.5 && ahead < 18 && Math.abs(side) < 2.6) {
          aheadBlocked = true;
          // Pick passing side with more track room
          const passDir = car.lateralOffset > 0 ? -1 : 1;
          st.overtakeOffset = passDir * Math.min(halfW - 2.2, 3.6);
          st.overtakeTimer = 1.6;
          break;
        }
        // Close side-by-side separation
        if (ahead > -2.5 && ahead < 3.5 && Math.abs(side) < 2.3) {
          st.overtakeOffset = -Math.sign(side || 1) * 2.4;
          st.overtakeTimer = 0.6;
        }
      }
    }

    // Target lateral offset: pit lane if pitting, otherwise racing line + apex + overtake
    let targetLat: number;
    if (car.pitRequested && (car.trackNorm > 0.89 || car.trackNorm < 0.06)) {
      targetLat = halfW + 4.1;
    } else {
      const apexBias = Math.max(-halfW * 0.45, Math.min(halfW * 0.45, -targetSample.curvature * 150));
      targetLat = Math.max(
        -(halfW - 1.8),
        Math.min(halfW - 1.8, apexBias + st.preferredOffset + st.overtakeOffset)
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

    // Remember: heading decreases when turning right (+steer)
    const steer = Math.max(-1, Math.min(1, -headingErr * 2.4));

    // Target speed based on upcoming track curvature + AI skill + weather
    const brakeLookIdx = (car.trackIndex + Math.max(5, Math.round(car.speed * 0.24))) % N;
    const minUpcomingSpeed = Math.min(
      track.samples[car.trackIndex].recommendedSpeed,
      targetSample.recommendedSpeed,
      track.samples[brakeLookIdx].recommendedSpeed
    );

    const weatherSkill = wetness > 0.3 ? car.driver.wetSkill : 1.0;
    const wetSpeedScale = wetness > 0.5 && car.tireCompound !== 'wet' ? 0.78 : 1 - wetness * 0.10;
    const skillScale = car.driver.skill * aiDifficulty * st.paceVariance * weatherSkill * wetSpeedScale;

    let targetSpeed = minUpcomingSpeed * skillScale;
    if (car.pitRequested && car.trackNorm > 0.91) {
      targetSpeed = Math.min(targetSpeed, 21.5);
    }
    if (aheadBlocked && Math.abs(st.overtakeOffset) < 1.5) {
      targetSpeed *= 0.92;
    }

    let throttle = 0;
    let brake = 0;
    const speedDiff = targetSpeed - car.speed;

    if (speedDiff > 1.0) {
      throttle = Math.min(1, 0.55 + speedDiff * 0.12);
    } else if (speedDiff < -2.2) {
      brake = Math.min(1, (-speedDiff - 1.5) * 0.14);
    } else {
      throttle = 0.35;
    }

    // Reduce throttle slightly if steering sharply
    if (Math.abs(steer) > 0.65 && car.speed > 40) {
      throttle *= 0.7;
    }

    // Use ERS & Active Aero smartly on straights
    const aeroBoost = car.aeroAvailable && Math.abs(steer) < 0.25 && throttle > 0.85;
    const ers =
      car.ersCharge > 32 &&
      throttle > 0.9 &&
      Math.abs(steer) < 0.2 &&
      (car.inSlipstream || aheadBlocked || car.ersCharge > 80);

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
