import * as THREE from 'three';
import { CarState, QualityLevel, TireCompound } from '../types';
import { TIRE_STATS } from '../physics/CarPhysics';

// Shared geometries for ultra-fast rendering of 21 cars on mobile & desktop
const sharedGeos = {
  chassis: new THREE.BoxGeometry(0.92, 0.42, 3.2),
  nose: new THREE.BoxGeometry(0.44, 0.23, 1.6),
  noseTip: new THREE.BoxGeometry(0.28, 0.14, 0.35),
  sidepod: new THREE.BoxGeometry(0.48, 0.36, 1.78),
  sidepodIntake: new THREE.BoxGeometry(0.36, 0.24, 0.08),
  engineCover: new THREE.BoxGeometry(0.46, 0.46, 1.58),
  airbox: new THREE.BoxGeometry(0.34, 0.24, 0.45),
  sharkFin: new THREE.BoxGeometry(0.05, 0.36, 1.12),
  floor: new THREE.BoxGeometry(1.82, 0.07, 3.3),
  diffuser: new THREE.BoxGeometry(1.12, 0.22, 0.42),
  exhaust: new THREE.CylinderGeometry(0.06, 0.07, 0.28, 10),
  frontWingMain: new THREE.BoxGeometry(1.9, 0.055, 0.46),
  frontWingFlap: new THREE.BoxGeometry(1.82, 0.045, 0.22),
  frontWingEndplate: new THREE.BoxGeometry(0.065, 0.26, 0.58),
  rearWingMain: new THREE.BoxGeometry(1.2, 0.06, 0.36),
  rearWingFlap: new THREE.BoxGeometry(1.16, 0.05, 0.24),
  rearWingEndplate: new THREE.BoxGeometry(0.06, 0.58, 0.5),
  rearPillar: new THREE.BoxGeometry(0.08, 0.54, 0.16),
  haloArch: new THREE.TorusGeometry(0.32, 0.042, 8, 18, Math.PI),
  haloPillar: new THREE.CylinderGeometry(0.03, 0.036, 0.36, 8),
  mirrorArm: new THREE.BoxGeometry(0.28, 0.03, 0.05),
  mirrorCap: new THREE.BoxGeometry(0.14, 0.08, 0.1),
  steerWheel: new THREE.BoxGeometry(0.26, 0.15, 0.04),
  steerScreen: new THREE.BoxGeometry(0.14, 0.07, 0.045),
  helmet: new THREE.SphereGeometry(0.19, 14, 12),
  visor: new THREE.BoxGeometry(0.24, 0.09, 0.16),
  wheelTire: new THREE.CylinderGeometry(0.34, 0.34, 0.36, 18),
  wheelRim: new THREE.CylinderGeometry(0.21, 0.21, 0.37, 12),
  wheelHub: new THREE.CylinderGeometry(0.07, 0.07, 0.39, 8),
  wheelStripe: new THREE.TorusGeometry(0.27, 0.025, 6, 20),
  suspensionArm: new THREE.BoxGeometry(0.76, 0.038, 0.065),
  rainLight: new THREE.BoxGeometry(0.09, 0.16, 0.05),
};

// Orient cylinders properly
sharedGeos.wheelTire.rotateZ(Math.PI / 2);
sharedGeos.wheelRim.rotateZ(Math.PI / 2);
sharedGeos.wheelHub.rotateZ(Math.PI / 2);
sharedGeos.wheelStripe.rotateY(Math.PI / 2);
sharedGeos.exhaust.rotateX(Math.PI / 2);

const carbonMat = new THREE.MeshStandardMaterial({
  color: '#161922',
  roughness: 0.38,
  metalness: 0.35,
  envMapIntensity: 1.1,
});

const intakeDarkMat = new THREE.MeshStandardMaterial({
  color: '#05070a',
  roughness: 0.9,
  metalness: 0.1,
});

const tireMat = new THREE.MeshStandardMaterial({
  color: '#15161a',
  roughness: 0.82,
  metalness: 0.06,
});

const rimMat = new THREE.MeshStandardMaterial({
  color: '#d8e0e8',
  roughness: 0.2,
  metalness: 0.92,
  envMapIntensity: 1.5,
});

const visorMat = new THREE.MeshStandardMaterial({
  color: '#0b1324',
  roughness: 0.08,
  metalness: 0.95,
  envMapIntensity: 1.8,
});

const steerScreenMat = new THREE.MeshBasicMaterial({
  color: '#22d3ee',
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
  private readonly steeringWheel: THREE.Group;
  private readonly driverHeadGroup: THREE.Group;
  private readonly rainLightMat: THREE.MeshStandardMaterial;
  private readonly exhaustMat: THREE.MeshStandardMaterial;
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
      roughness: 0.22,
      metalness: 0.62,
      envMapIntensity: 1.45,
    });
    const secondaryMat = new THREE.MeshStandardMaterial({
      color: car.team.secondaryColor,
      roughness: 0.34,
      metalness: 0.45,
      envMapIntensity: 1.2,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: car.team.accentColor,
      roughness: 0.24,
      metalness: 0.55,
      envMapIntensity: 1.35,
    });
    const helmetMat = new THREE.MeshStandardMaterial({
      color: car.driver.helmetColor,
      roughness: 0.14,
      metalness: 0.55,
      envMapIntensity: 1.6,
    });

    // Underbody floor + rear diffuser
    const floor = new THREE.Mesh(sharedGeos.floor, carbonMat);
    floor.position.set(0, 0.145, -0.1);
    floor.castShadow = castShadow;
    this.bodyGroup.add(floor);

    const diffuser = new THREE.Mesh(sharedGeos.diffuser, carbonMat);
    diffuser.position.set(0, 0.22, -1.88);
    diffuser.rotation.x = 0.2;
    this.bodyGroup.add(diffuser);

    // Exhaust tailpipe with subtle heat glow on ERS/high RPM
    this.exhaustMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      metalness: 0.85,
      roughness: 0.25,
      emissive: '#f97316',
      emissiveIntensity: 0,
    });
    const exhaust = new THREE.Mesh(sharedGeos.exhaust, this.exhaustMat);
    exhaust.position.set(0, 0.48, -1.96);
    this.bodyGroup.add(exhaust);

    // Central monocoque chassis
    const chassis = new THREE.Mesh(sharedGeos.chassis, primaryMat);
    chassis.position.set(0, 0.38, -0.15);
    chassis.castShadow = castShadow;
    this.bodyGroup.add(chassis);

    // Racing stripe along top of nose/chassis
    const topStripe = new THREE.Mesh(sharedGeos.noseTip, accentMat);
    topStripe.scale.set(0.55, 0.2, 5.2);
    topStripe.position.set(0, 0.59, 0.6);
    this.bodyGroup.add(topStripe);

    // Tapered Nose cone (+Z is forward)
    const nose = new THREE.Mesh(sharedGeos.nose, primaryMat);
    nose.position.set(0, 0.32, 1.82);
    nose.rotation.x = 0.085;
    nose.castShadow = castShadow;
    this.bodyGroup.add(nose);

    const noseTip = new THREE.Mesh(sharedGeos.noseTip, accentMat);
    noseTip.position.set(0, 0.24, 2.55);
    noseTip.rotation.x = 0.1;
    this.bodyGroup.add(noseTip);

    // Sculpted Sidepods + recessed dark air intakes + rearview mirrors
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(sharedGeos.sidepod, primaryMat);
      pod.position.set(side * 0.66, 0.36, -0.26);
      pod.castShadow = castShadow;
      this.bodyGroup.add(pod);

      const intake = new THREE.Mesh(sharedGeos.sidepodIntake, intakeDarkMat);
      intake.position.set(side * 0.66, 0.37, 0.62);
      this.bodyGroup.add(intake);

      const trim = new THREE.Mesh(sharedGeos.sidepod, accentMat);
      trim.scale.set(0.24, 0.2, 0.94);
      trim.position.set(side * 0.87, 0.45, -0.22);
      this.bodyGroup.add(trim);

      // Rearview mirror stalk & housing
      const mArm = new THREE.Mesh(sharedGeos.mirrorArm, carbonMat);
      mArm.position.set(side * 0.55, 0.58, 0.45);
      this.bodyGroup.add(mArm);

      const mCap = new THREE.Mesh(sharedGeos.mirrorCap, primaryMat);
      mCap.position.set(side * 0.68, 0.6, 0.45);
      this.bodyGroup.add(mCap);
    }

    // Engine cover, overhead airbox intake & shark fin
    const cover = new THREE.Mesh(sharedGeos.engineCover, secondaryMat);
    cover.position.set(0, 0.64, -0.78);
    cover.castShadow = castShadow;
    this.bodyGroup.add(cover);

    const airbox = new THREE.Mesh(sharedGeos.airbox, primaryMat);
    airbox.position.set(0, 0.9, -0.18);
    this.bodyGroup.add(airbox);

    const airboxMouth = new THREE.Mesh(sharedGeos.sidepodIntake, intakeDarkMat);
    airboxMouth.scale.set(0.65, 0.68, 1);
    airboxMouth.position.set(0, 0.9, 0.04);
    this.bodyGroup.add(airboxMouth);

    const fin = new THREE.Mesh(sharedGeos.sharkFin, accentMat);
    fin.position.set(0, 0.9, -1.12);
    this.bodyGroup.add(fin);

    // Cockpit steering wheel (rotates with steer angle!)
    this.steeringWheel = new THREE.Group();
    this.steeringWheel.position.set(0, 0.56, 0.48);
    const swBody = new THREE.Mesh(sharedGeos.steerWheel, carbonMat);
    const swScreen = new THREE.Mesh(sharedGeos.steerScreen, steerScreenMat);
    swScreen.position.z = -0.005;
    this.steeringWheel.add(swBody, swScreen);
    this.bodyGroup.add(this.steeringWheel);

    // Halo safety hoop
    const haloArch = new THREE.Mesh(sharedGeos.haloArch, carbonMat);
    haloArch.position.set(0, 0.68, 0.22);
    haloArch.rotation.x = Math.PI / 2;
    this.bodyGroup.add(haloArch);

    const haloPillar = new THREE.Mesh(sharedGeos.haloPillar, carbonMat);
    haloPillar.position.set(0, 0.56, 0.56);
    haloPillar.rotation.x = -0.35;
    this.bodyGroup.add(haloPillar);

    // Driver helmet + metallic visor (hidden in player Cockpit POV to avoid camera clipping)
    this.driverHeadGroup = new THREE.Group();
    const helmet = new THREE.Mesh(sharedGeos.helmet, helmetMat);
    helmet.position.set(0, 0.69, 0.04);
    this.driverHeadGroup.add(helmet);

    const visor = new THREE.Mesh(sharedGeos.visor, visorMat);
    visor.position.set(0, 0.7, 0.18);
    this.driverHeadGroup.add(visor);
    this.bodyGroup.add(this.driverHeadGroup);

    // Multi-element Front Wing
    const fwMain = new THREE.Mesh(sharedGeos.frontWingMain, secondaryMat);
    fwMain.position.set(0, 0.155, 2.4);
    fwMain.castShadow = castShadow;
    this.bodyGroup.add(fwMain);

    const fwFlap = new THREE.Mesh(sharedGeos.frontWingFlap, accentMat);
    fwFlap.position.set(0, 0.22, 2.25);
    fwFlap.rotation.x = -0.22;
    this.bodyGroup.add(fwFlap);

    this.frontWingLeftEnd = new THREE.Mesh(sharedGeos.frontWingEndplate, primaryMat);
    this.frontWingLeftEnd.position.set(0.95, 0.24, 2.38);
    this.bodyGroup.add(this.frontWingLeftEnd);

    this.frontWingRightEnd = new THREE.Mesh(sharedGeos.frontWingEndplate, primaryMat);
    this.frontWingRightEnd.position.set(-0.95, 0.24, 2.38);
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
    this.rearWingFlap.position.set(0, 1.0, -2.14);
    this.rearWingFlap.rotation.x = 0.28;
    this.bodyGroup.add(this.rearWingFlap);

    for (const side of [-1, 1]) {
      const rwEnd = new THREE.Mesh(sharedGeos.rearWingEndplate, primaryMat);
      rwEnd.position.set(side * 0.61, 0.78, -2.06);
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

    // Double wishbone suspension
    for (const zPos of [1.48, -1.48]) {
      const armUpper = new THREE.Mesh(sharedGeos.suspensionArm, carbonMat);
      armUpper.scale.set(2.15, 1, 1);
      armUpper.position.set(0, 0.39, zPos);
      this.bodyGroup.add(armUpper);

      const armLower = new THREE.Mesh(sharedGeos.suspensionArm, carbonMat);
      armLower.scale.set(2.15, 1, 1);
      armLower.position.set(0, 0.25, zPos);
      this.bodyGroup.add(armLower);
    }

    // 4 Open Wheels with metallic rims, center hubs, and compound sidewall stripes
    const wheelPositions: [number, number, number, boolean][] = [
      [0.93, 0.34, 1.48, true],
      [-0.93, 0.34, 1.48, true],
      [0.96, 0.34, -1.48, false],
      [-0.96, 0.34, -1.48, false],
    ];

    const stripeColor = TIRE_STATS[car.tireCompound].color;
    for (const [wx, wy, wz, isFront] of wheelPositions) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, wy, wz);

      const spinner = new THREE.Group();
      const tire = new THREE.Mesh(sharedGeos.wheelTire, tireMat);
      if (!isFront) tire.scale.set(1.18, 1.04, 1.04);
      tire.castShadow = castShadow;
      spinner.add(tire);

      const rim = new THREE.Mesh(sharedGeos.wheelRim, rimMat);
      if (!isFront) rim.scale.set(1.18, 1.02, 1.02);
      spinner.add(rim);

      const hub = new THREE.Mesh(sharedGeos.wheelHub, accentMat);
      if (!isFront) hub.scale.set(1.18, 1, 1);
      spinner.add(hub);

      const stripeMat = new THREE.MeshBasicMaterial({ color: stripeColor });
      this.stripeMaterials.push(stripeMat);
      const outerStripe = new THREE.Mesh(sharedGeos.wheelStripe, stripeMat);
      outerStripe.position.x = (wx > 0 ? 1 : -1) * (isFront ? 0.186 : 0.216);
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

    // Front wheel steering & cockpit steering wheel rotation
    const visualSteer = -car.steerAngle * 0.9;
    for (const pivot of this.frontWheelPivots) {
      pivot.rotation.y = visualSteer;
    }
    this.steeringWheel.rotation.z = car.steerAngle * 1.6;

    // Wheel spin
    this.wheelAngle += (car.forwardSpeed / 0.34) * dt;
    for (const spinner of this.wheelSpinners) {
      spinner.rotation.x = this.wheelAngle;
    }

    // Active Aero rear wing flap animation
    const targetFlapRot = car.aeroOpen ? -0.14 : 0.3;
    this.rearWingFlap.rotation.x += (targetFlapRot - this.rearWingFlap.rotation.x) * Math.min(1, dt * 16);

    // Exhaust heat glow on ERS deployment or high RPM
    const heat = car.ersActive ? 1.8 : Math.max(0, (car.rpm - 11000) / 3000) * 0.9;
    this.exhaustMat.emissiveIntensity = heat;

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
      this.rainLightMat.emissiveIntensity = blink ? 2.6 : 0.2;
    } else {
      this.rainLightMat.emissiveIntensity = 0.25;
    }
  }

  public setCockpitMode(active: boolean): void {
    this.driverHeadGroup.visible = !active;
  }
}
