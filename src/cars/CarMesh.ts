import * as THREE from 'three';
import { CarState, QualityLevel, TireCompound } from '../types';
import { TIRE_STATS } from '../physics/CarPhysics';

// Shared geometries for ultra-fast rendering of 21 cars on mobile & desktop
const sharedGeos = {
  chassis: new THREE.BoxGeometry(0.92, 0.42, 3.2),
  nose: new THREE.BoxGeometry(0.46, 0.24, 1.55),
  sidepod: new THREE.BoxGeometry(0.46, 0.36, 1.75),
  engineCover: new THREE.BoxGeometry(0.48, 0.46, 1.55),
  sharkFin: new THREE.BoxGeometry(0.06, 0.34, 1.05),
  floor: new THREE.BoxGeometry(1.78, 0.07, 3.25),
  frontWingMain: new THREE.BoxGeometry(1.86, 0.06, 0.46),
  frontWingEndplate: new THREE.BoxGeometry(0.07, 0.24, 0.56),
  rearWingMain: new THREE.BoxGeometry(1.18, 0.06, 0.36),
  rearWingFlap: new THREE.BoxGeometry(1.14, 0.05, 0.22),
  rearWingEndplate: new THREE.BoxGeometry(0.06, 0.56, 0.48),
  rearPillar: new THREE.BoxGeometry(0.08, 0.52, 0.14),
  haloArch: new THREE.TorusGeometry(0.32, 0.042, 8, 16, Math.PI),
  haloPillar: new THREE.CylinderGeometry(0.032, 0.038, 0.36, 8),
  helmet: new THREE.SphereGeometry(0.19, 12, 10),
  visor: new THREE.BoxGeometry(0.24, 0.09, 0.16),
  wheelTire: new THREE.CylinderGeometry(0.34, 0.34, 0.36, 16),
  wheelRim: new THREE.CylinderGeometry(0.20, 0.20, 0.37, 10),
  wheelStripe: new THREE.TorusGeometry(0.26, 0.024, 6, 18),
  suspensionArm: new THREE.BoxGeometry(0.75, 0.04, 0.07),
  rainLight: new THREE.BoxGeometry(0.09, 0.16, 0.05),
};

// Rotate cylinder geometries so axle is along X
sharedGeos.wheelTire.rotateZ(Math.PI / 2);
sharedGeos.wheelRim.rotateZ(Math.PI / 2);
sharedGeos.wheelStripe.rotateY(Math.PI / 2);

const carbonMat = new THREE.MeshStandardMaterial({
  color: '#171920',
  roughness: 0.45,
  metalness: 0.25,
});

const tireMat = new THREE.MeshStandardMaterial({
  color: '#141518',
  roughness: 0.85,
  metalness: 0.05,
});

const rimMat = new THREE.MeshStandardMaterial({
  color: '#cbd5e1',
  roughness: 0.3,
  metalness: 0.8,
});

const visorMat = new THREE.MeshStandardMaterial({
  color: '#0f172a',
  roughness: 0.12,
  metalness: 0.9,
});

export class CarMesh {
  public readonly root: THREE.Group;
  public readonly bodyGroup: THREE.Group;
  private readonly frontWheelPivots: THREE.Group[] = [];
  private readonly wheelSpinners: THREE.Group[] = [];
  private readonly stripeMaterials: THREE.MeshBasicMaterial[] = [];
  private readonly rearWingFlap: THREE.Mesh;
  private readonly frontWingLeftEnd: THREE.Mesh;
  private readonly frontWingRightEnd: THREE.Mesh;
  private readonly rainLightMat: THREE.MeshStandardMaterial;
  private currentCompound: TireCompound;
  private wheelAngle = 0;

  constructor(car: CarState, quality: QualityLevel) {
    this.root = new THREE.Group();
    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);
    this.currentCompound = car.tireCompound;

    const castShadow = quality === 'high' || (quality === 'medium' && !!car.driver.isPlayer);

    const primaryMat = new THREE.MeshStandardMaterial({
      color: car.team.primaryColor,
      roughness: 0.28,
      metalness: 0.55,
    });
    const secondaryMat = new THREE.MeshStandardMaterial({
      color: car.team.secondaryColor,
      roughness: 0.4,
      metalness: 0.35,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: car.team.accentColor,
      roughness: 0.3,
      metalness: 0.45,
    });
    const helmetMat = new THREE.MeshStandardMaterial({
      color: car.driver.helmetColor,
      roughness: 0.2,
      metalness: 0.4,
    });

    // Underbody floor
    const floor = new THREE.Mesh(sharedGeos.floor, carbonMat);
    floor.position.set(0, 0.15, -0.1);
    floor.castShadow = castShadow;
    this.bodyGroup.add(floor);

    // Central monocoque chassis
    const chassis = new THREE.Mesh(sharedGeos.chassis, primaryMat);
    chassis.position.set(0, 0.38, -0.15);
    chassis.castShadow = castShadow;
    this.bodyGroup.add(chassis);

    // Tapered Nose cone (+Z is forward)
    const nose = new THREE.Mesh(sharedGeos.nose, primaryMat);
    nose.position.set(0, 0.32, 1.82);
    nose.rotation.x = 0.08;
    nose.castShadow = castShadow;
    this.bodyGroup.add(nose);

    // Sidepods (left & right)
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(sharedGeos.sidepod, primaryMat);
      pod.position.set(side * 0.65, 0.36, -0.25);
      pod.castShadow = castShadow;
      this.bodyGroup.add(pod);

      const trim = new THREE.Mesh(sharedGeos.sidepod, accentMat);
      trim.scale.set(0.28, 0.22, 0.92);
      trim.position.set(side * 0.85, 0.44, -0.22);
      this.bodyGroup.add(trim);
    }

    // Engine cover & shark fin
    const cover = new THREE.Mesh(sharedGeos.engineCover, secondaryMat);
    cover.position.set(0, 0.64, -0.78);
    cover.castShadow = castShadow;
    this.bodyGroup.add(cover);

    const fin = new THREE.Mesh(sharedGeos.sharkFin, accentMat);
    fin.position.set(0, 0.88, -1.1);
    this.bodyGroup.add(fin);

    // Halo safety hoop
    const haloArch = new THREE.Mesh(sharedGeos.haloArch, carbonMat);
    haloArch.position.set(0, 0.68, 0.22);
    haloArch.rotation.x = Math.PI / 2;
    this.bodyGroup.add(haloArch);

    const haloPillar = new THREE.Mesh(sharedGeos.haloPillar, carbonMat);
    haloPillar.position.set(0, 0.56, 0.56);
    haloPillar.rotation.x = -0.35;
    this.bodyGroup.add(haloPillar);

    // Driver helmet
    const helmet = new THREE.Mesh(sharedGeos.helmet, helmetMat);
    helmet.position.set(0, 0.69, 0.05);
    this.bodyGroup.add(helmet);

    const visor = new THREE.Mesh(sharedGeos.visor, visorMat);
    visor.position.set(0, 0.70, 0.19);
    this.bodyGroup.add(visor);

    // Front Wing
    const fwMain = new THREE.Mesh(sharedGeos.frontWingMain, secondaryMat);
    fwMain.position.set(0, 0.16, 2.38);
    fwMain.castShadow = castShadow;
    this.bodyGroup.add(fwMain);

    const fwAccent = new THREE.Mesh(sharedGeos.frontWingMain, accentMat);
    fwAccent.scale.set(0.96, 0.7, 0.35);
    fwAccent.position.set(0, 0.21, 2.26);
    this.bodyGroup.add(fwAccent);

    this.frontWingLeftEnd = new THREE.Mesh(sharedGeos.frontWingEndplate, primaryMat);
    this.frontWingLeftEnd.position.set(0.93, 0.24, 2.36);
    this.bodyGroup.add(this.frontWingLeftEnd);

    this.frontWingRightEnd = new THREE.Mesh(sharedGeos.frontWingEndplate, primaryMat);
    this.frontWingRightEnd.position.set(-0.93, 0.24, 2.36);
    this.bodyGroup.add(this.frontWingRightEnd);

    // Rear Wing + Animated Active Aero Flap
    const rwPillar = new THREE.Mesh(sharedGeos.rearPillar, carbonMat);
    rwPillar.position.set(0, 0.64, -2.02);
    this.bodyGroup.add(rwPillar);

    const rwMain = new THREE.Mesh(sharedGeos.rearWingMain, secondaryMat);
    rwMain.position.set(0, 0.86, -2.08);
    rwMain.castShadow = castShadow;
    this.bodyGroup.add(rwMain);

    this.rearWingFlap = new THREE.Mesh(sharedGeos.rearWingFlap, accentMat);
    this.rearWingFlap.position.set(0, 0.99, -2.14);
    this.rearWingFlap.rotation.x = 0.28;
    this.bodyGroup.add(this.rearWingFlap);

    for (const side of [-1, 1]) {
      const rwEnd = new THREE.Mesh(sharedGeos.rearWingEndplate, primaryMat);
      rwEnd.position.set(side * 0.60, 0.78, -2.06);
      this.bodyGroup.add(rwEnd);
    }

    // Rear Rain / ERS Harvest LED Light
    this.rainLightMat = new THREE.MeshStandardMaterial({
      color: '#ff1e1e',
      emissive: '#ff1e1e',
      emissiveIntensity: 0.4,
    });
    const rainLight = new THREE.Mesh(sharedGeos.rainLight, this.rainLightMat);
    rainLight.position.set(0, 0.36, -2.16);
    this.bodyGroup.add(rainLight);

    // Suspension wishbones
    for (const zPos of [1.45, -1.45]) {
      const arm = new THREE.Mesh(sharedGeos.suspensionArm, carbonMat);
      arm.scale.set(2.1, 1, 1);
      arm.position.set(0, 0.34, zPos);
      this.bodyGroup.add(arm);
    }

    // 4 Open Wheels
    const wheelPositions: [number, number, number, boolean][] = [
      [0.92, 0.34, 1.48, true],   // Front Left
      [-0.92, 0.34, 1.48, true],  // Front Right
      [0.95, 0.34, -1.48, false], // Rear Left
      [-0.95, 0.34, -1.48, false], // Rear Right
    ];

    const stripeColor = TIRE_STATS[car.tireCompound].color;
    for (const [wx, wy, wz, isFront] of wheelPositions) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, wy, wz);

      const spinner = new THREE.Group();
      const tire = new THREE.Mesh(sharedGeos.wheelTire, tireMat);
      if (!isFront) tire.scale.set(1.18, 1.04, 1.04); // Wider rear slicks
      tire.castShadow = castShadow;
      spinner.add(tire);

      const rim = new THREE.Mesh(sharedGeos.wheelRim, rimMat);
      if (!isFront) rim.scale.set(1.18, 1.02, 1.02);
      spinner.add(rim);

      const stripeMat = new THREE.MeshBasicMaterial({ color: stripeColor });
      this.stripeMaterials.push(stripeMat);
      const outerStripe = new THREE.Mesh(sharedGeos.wheelStripe, stripeMat);
      outerStripe.position.x = (wx > 0 ? 1 : -1) * (isFront ? 0.185 : 0.215);
      spinner.add(outerStripe);

      pivot.add(spinner);
      this.root.add(pivot);
      this.wheelSpinners.push(spinner);
      if (isFront) this.frontWheelPivots.push(pivot);
    }
  }

  public sync(car: CarState, dt: number, isWet: boolean): void {
    this.root.position.set(car.x, car.y, car.z);
    this.root.rotation.y = car.heading;

    // Suspension pitch & roll on chassis body
    this.bodyGroup.rotation.x = car.pitch;
    this.bodyGroup.rotation.z = car.roll;

    // Front wheel steering
    const visualSteer = -car.steerAngle * 0.9;
    for (const pivot of this.frontWheelPivots) {
      pivot.rotation.y = visualSteer;
    }

    // Wheel spin
    this.wheelAngle += (car.forwardSpeed / 0.34) * dt;
    for (const spinner of this.wheelSpinners) {
      spinner.rotation.x = this.wheelAngle;
    }

    // Active Aero rear wing flap animation
    const targetFlapRot = car.aeroOpen ? -0.14 : 0.30;
    this.rearWingFlap.rotation.x += (targetFlapRot - this.rearWingFlap.rotation.x) * Math.min(1, dt * 16);

    // Visual front wing endplate damage
    this.frontWingLeftEnd.visible = !car.damage.frontWingLeftBroken;
    this.frontWingRightEnd.visible = !car.damage.frontWingRightBroken;

    // Update tire sidewall color if compound changed in pit stop
    if (car.tireCompound !== this.currentCompound) {
      this.currentCompound = car.tireCompound;
      const col = TIRE_STATS[car.tireCompound].color;
      for (const m of this.stripeMaterials) {
        m.color.set(col);
      }
    }

    // Flashing rear rain / pit / harvest LED
    const shouldFlash = isWet || car.surface === 'pitlane' || (!car.ersActive && car.ersCharge < 25);
    if (shouldFlash) {
      const blink = Math.sin(performance.now() * 0.018) > 0;
      this.rainLightMat.emissiveIntensity = blink ? 2.4 : 0.2;
    } else {
      this.rainLightMat.emissiveIntensity = 0.25;
    }
  }
}
