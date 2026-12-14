# Velocity GP

A 3D open-wheel Grand Prix racing game built with **Three.js**, **TypeScript**, and **Vite**, designed for smooth 60fps gameplay on both desktop and mobile browsers.

## Features

- **21-Car Grid (Player + 20 AI Opponents)**: Race across 10 original constructors and 20 AI drivers with distinct liveries, skill levels, aggression traits, slipstream overtaking, and pit strategies.
- **4 Original Circuits**:
  - **Silvercrest Grand Prix** — Fast, flowing championship circuit (Day)
  - **Harborline Street Circuit** — Tight waterfront walls & chicanes (Golden Hour)
  - **Monzara Temple of Speed** — High-speed straights & heavy braking zones (Midday)
  - **Marina Dusk International** — Floodlit night circuit with illuminated kerbs (Night)
- **4 Game Modes**: Quick Race, Race Weekend (Qualifying + Grand Prix), Time Trial (with sector splits & saved best laps), and 4-Round Championship Season (with persisted standings).
- **Real Sim-Cade Physics & Assists (None to High)**:
  - Slip-angle tire grip model, speed-proportional aerodynamic downforce, slipstream drafting, longitudinal weight transfer, and 8-speed gearbox.
  - Selectable Assist Presets (**None / Low / Medium / High**) plus individual toggles for Traction Control, ABS, Stability Control, Dynamic Racing Line, Auto-Gearbox, and Mobile Auto-Accelerate.
- **Strategy, Damage & Dynamic Weather**:
  - **Pit Stops & Tire Compounds**: Soft, Medium, Hard, and Wet tires with wear curves and pit lane service.
  - **Active Aero & ERS Overtake**: Animated rear wing boost in designated zones + rechargeable electric boost.
  - **Configurable Car Damage**: **Off**, **Beginner**, **Intermediate**, and **Realistic** modes affecting downforce, top speed, steering pull, and visual front wing endplate loss (repairable in pit stops).
  - **Dynamic Weather**: Dry, Overcast, Light Rain, and Heavy Rain with 3D rain streaks, spray particles, and wet tarmac grip changes.
- **4 Camera Views & Procedural Web Audio**: T-Cam, Cockpit (with Halo), Chase, and Nose cameras + synthesized hybrid engine, turbo whine, gear shifts, tire screech, wind, collisions, and start-light tones.
- **Mobile Compatible**: Responsive HUD and multi-touch on-screen controls (steering pads, throttle/brake pedals, ERS/Active Aero buttons, and optional Auto-Accelerate).

## Controls

| Action | Desktop | Mobile |
| --- | --- | --- |
| Steer | `A` / `D` or `←` / `→` | Left / Right Touch Pads |
| Throttle / Brake | `W` / `S` or `↑` / `↓` | `GAS` / `BRAKE` Pedals (or Auto-Accelerate) |
| ERS Boost | `Shift` or `Space` | `ERS` Button |
| Active Aero | `E` or `F` | `AERO` Button |
| Camera View | `C` | `CAM` Button |
| Pit Strategy | `P` | `PIT` Button |
| Manual Gears | `X` / `Q` (Up), `Z` (Down) | Auto-Gearbox |
| Pause | `Esc` | `II` Button |

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
npm run preview
```
