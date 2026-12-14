import * as THREE from 'three';
import { CarState, QualityLevel, WeatherType } from '../types';
import { getWeatherWetness } from '../physics/CarPhysics';

export class WeatherAndParticles {
  private readonly rainPoints: THREE.Points;
  private readonly rainPositions: Float32Array;
  private readonly rainCount: number;
  private readonly rainMat: THREE.PointsMaterial;

  private readonly sprayPoints: THREE.Points;
  private readonly sprayPositions: Float32Array;
  private readonly sprayVel: Float32Array;
  private readonly sprayLife: Float32Array;
  private readonly sprayMax: number;
  private sprayCursor = 0;

  constructor(scene: THREE.Scene, quality: QualityLevel) {
    // 1. Rain streaks following camera
    this.rainCount = quality === 'low' ? 450 : quality === 'medium' ? 950 : 1600;
    this.rainPositions = new Float32Array(this.rainCount * 3);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainPositions[i * 3] = (Math.random() - 0.5) * 90;
      this.rainPositions[i * 3 + 1] = Math.random() * 40;
      this.rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 90;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainMat = new THREE.PointsMaterial({
      color: '#cbd5e1',
      size: 0.28,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.rainPoints = new THREE.Points(rainGeo, this.rainMat);
    this.rainPoints.visible = false;
    this.rainPoints.frustumCulled = false;
    scene.add(this.rainPoints);

    // 2. Tire smoke / wet spray particles
    this.sprayMax = quality === 'low' ? 120 : quality === 'medium' ? 240 : 400;
    this.sprayPositions = new Float32Array(this.sprayMax * 3);
    this.sprayVel = new Float32Array(this.sprayMax * 3);
    this.sprayLife = new Float32Array(this.sprayMax);
    for (let i = 0; i < this.sprayMax; i++) {
      this.sprayPositions[i * 3 + 1] = -100;
    }
    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute('position', new THREE.BufferAttribute(this.sprayPositions, 3));
    const sprayMat = new THREE.PointsMaterial({
      color: '#e2e8f0',
      size: 0.72,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    this.sprayPoints = new THREE.Points(sprayGeo, sprayMat);
    this.sprayPoints.frustumCulled = false;
    scene.add(this.sprayPoints);
  }

  public spawnSpray(x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    const idx = this.sprayCursor;
    this.sprayCursor = (this.sprayCursor + 1) % this.sprayMax;
    this.sprayPositions[idx * 3] = x;
    this.sprayPositions[idx * 3 + 1] = y;
    this.sprayPositions[idx * 3 + 2] = z;
    this.sprayVel[idx * 3] = vx;
    this.sprayVel[idx * 3 + 1] = vy;
    this.sprayVel[idx * 3 + 2] = vz;
    this.sprayLife[idx] = 0.45 + Math.random() * 0.25;
  }

  public update(
    dt: number,
    cameraPos: THREE.Vector3,
    cars: CarState[],
    weather: WeatherType
  ): void {
    const wetness = getWeatherWetness(weather);

    // Update rain particles
    if (weather === 'light_rain' || weather === 'heavy_rain') {
      this.rainPoints.visible = true;
      this.rainMat.opacity = weather === 'heavy_rain' ? 0.65 : 0.35;
      const fallSpeed = weather === 'heavy_rain' ? 46 : 32;

      for (let i = 0; i < this.rainCount; i++) {
        let rx = this.rainPositions[i * 3];
        let ry = this.rainPositions[i * 3 + 1];
        let rz = this.rainPositions[i * 3 + 2];

        ry -= fallSpeed * dt;
        rx -= 4 * dt;

        if (ry < 0) {
          rx = cameraPos.x + (Math.random() - 0.5) * 90;
          ry = 22 + Math.random() * 20;
          rz = cameraPos.z + (Math.random() - 0.5) * 90;
        }
        this.rainPositions[i * 3] = rx;
        this.rainPositions[i * 3 + 1] = ry;
        this.rainPositions[i * 3 + 2] = rz;
      }
      this.rainPoints.geometry.attributes.position.needsUpdate = true;
    } else {
      this.rainPoints.visible = false;
    }

    // Spawn spray/smoke behind cars
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.speed < 12) continue;
      const shouldSpray =
        (wetness > 0.4 && c.speed > 26 && Math.random() < wetness * 0.45) ||
        (c.slipRatio > 0.32 && Math.random() < 0.6) ||
        (c.surface === 'runoff' && Math.random() < 0.5);

      if (shouldSpray) {
        const sinH = Math.sin(c.heading);
        const cosH = Math.cos(c.heading);
        const bx = c.x - sinH * 1.9 + (Math.random() - 0.5) * 1.2;
        const bz = c.z - cosH * 1.9 + (Math.random() - 0.5) * 1.2;
        this.spawnSpray(
          bx,
          0.25,
          bz,
          -sinH * 4 + (Math.random() - 0.5) * 2,
          1.4 + Math.random() * 1.8,
          -cosH * 4 + (Math.random() - 0.5) * 2
        );
      }
    }

    // Update spray particles
    for (let i = 0; i < this.sprayMax; i++) {
      if (this.sprayLife[i] > 0) {
        this.sprayLife[i] -= dt;
        this.sprayPositions[i * 3] += this.sprayVel[i * 3] * dt;
        this.sprayPositions[i * 3 + 1] += this.sprayVel[i * 3 + 1] * dt;
        this.sprayPositions[i * 3 + 2] += this.sprayVel[i * 3 + 2] * dt;
        if (this.sprayLife[i] <= 0) {
          this.sprayPositions[i * 3 + 1] = -100;
        }
      }
    }
    this.sprayPoints.geometry.attributes.position.needsUpdate = true;
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.rainPoints);
    scene.remove(this.sprayPoints);
    this.rainPoints.geometry.dispose();
    this.sprayPoints.geometry.dispose();
  }
}
