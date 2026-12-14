import { CarInput } from '../types';

export interface TouchInputState {
  left: boolean;
  right: boolean;
  steerAnalog: number | null; // optional proportional slide-steer (-1..1)
  throttle: boolean;
  brake: boolean;
  ers: boolean;
  aero: boolean;
}

export class InputManager {
  private readonly keys = new Set<string>();
  public readonly touch: TouchInputState = {
    left: false,
    right: false,
    steerAnalog: null,
    throttle: false,
    brake: false,
    ers: false,
    aero: false,
  };

  private shiftUpQueued = false;
  private shiftDownQueued = false;
  private steerSmoothed = 0;

  public onCameraToggle?: () => void;
  public onPauseToggle?: () => void;
  public onPitToggle?: () => void;

  constructor() {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }

    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }

    if (!this.keys.has(code)) {
      if (code === 'KeyC') this.onCameraToggle?.();
      if (code === 'Escape') this.onPauseToggle?.();
      if (code === 'KeyP') this.onPitToggle?.();
      if (code === 'KeyX' || code === 'KeyQ') this.shiftUpQueued = true;
      if (code === 'KeyZ') this.shiftDownQueued = true;
    }
    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.touch.left = false;
    this.touch.right = false;
    this.touch.steerAnalog = null;
    this.touch.throttle = false;
    this.touch.brake = false;
    this.touch.ers = false;
    this.touch.aero = false;
  };

  public getInput(dt: number): CarInput {
    const keyLeft = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const keyRight = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touch.throttle ? 1 : 0;
    const brake = this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touch.brake ? 1 : 0;
    const ers = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('Space') || this.touch.ers;
    const aeroBoost = this.keys.has('KeyE') || this.keys.has('KeyF') || this.touch.aero;

    let rawSteer = (keyRight ? 1 : 0) - (keyLeft ? 1 : 0);
    if (rawSteer === 0) {
      if (this.touch.steerAnalog !== null) {
        rawSteer = this.touch.steerAnalog;
      } else {
        rawSteer = (this.touch.right ? 1 : 0) - (this.touch.left ? 1 : 0);
      }
    }

    const rate = rawSteer === 0 ? 12 : 9.5;
    this.steerSmoothed += (rawSteer - this.steerSmoothed) * Math.min(1, dt * rate);
    if (Math.abs(this.steerSmoothed) < 0.01 && rawSteer === 0) this.steerSmoothed = 0;

    const shiftUp = this.shiftUpQueued;
    const shiftDown = this.shiftDownQueued;
    this.shiftUpQueued = false;
    this.shiftDownQueued = false;

    return {
      throttle,
      brake,
      steer: this.steerSmoothed,
      ers,
      aeroBoost,
      shiftUp,
      shiftDown,
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }
}
