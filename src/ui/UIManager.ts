import {
  AssistPreset,
  CameraMode,
  ChampionshipState,
  createAssistPreset,
  DamageMode,
  GameMode,
  QualityLevel,
  RaceResultEntry,
  RacingLineMode,
  SessionPhase,
  TireCompound,
  WeatherType,
} from '../types';
import { AI_DRIVERS, getTeamById, TEAMS } from '../data/teams';
import { getTrackById, TRACKS } from '../data/tracks';
import { TIRE_STATS } from '../physics/CarPhysics';
import { formatTime, GameEngine, HudSnapshot } from '../engine/GameEngine';

type MenuTab = 'race' | 'garage' | 'settings';

export class UIManager {
  private readonly root: HTMLElement;
  private readonly engine: GameEngine;
  private menuTab: MenuTab = 'race';
  private pitDrawerOpen = false;
  private isTouchDevice: boolean;

  // Cached HUD element references for 20Hz flicker-free updates
  private hudRefs: {
    towerBody: HTMLElement | null;
    posVal: HTMLElement | null;
    lapVal: HTMLElement | null;
    timeVal: HTMLElement | null;
    bestVal: HTMLElement | null;
    weatherVal: HTMLElement | null;
    notifBox: HTMLElement | null;
    lightsBox: HTMLElement | null;
    minimapSvg: SVGSVGElement | null;
    speedVal: HTMLElement | null;
    gearVal: HTMLElement | null;
    rpmLeds: HTMLElement[];
    ersFill: HTMLElement | null;
    ersText: HTMLElement | null;
    tireFill: HTMLElement | null;
    tireText: HTMLElement | null;
    dmgFill: HTMLElement | null;
    dmgText: HTMLElement | null;
    badgesBox: HTMLElement | null;
    pitBtn: HTMLElement | null;
    pitDrawer: HTMLElement | null;
    touchAeroBtn: HTMLElement | null;
    touchErsBtn: HTMLElement | null;
  } = {
    towerBody: null,
    posVal: null,
    lapVal: null,
    timeVal: null,
    bestVal: null,
    weatherVal: null,
    notifBox: null,
    lightsBox: null,
    minimapSvg: null,
    speedVal: null,
    gearVal: null,
    rpmLeds: [],
    ersFill: null,
    ersText: null,
    tireFill: null,
    tireText: null,
    dmgFill: null,
    dmgText: null,
    badgesBox: null,
    pitBtn: null,
    pitDrawer: null,
    touchAeroBtn: null,
    touchErsBtn: null,
  };

  constructor(root: HTMLElement, engine: GameEngine) {
    this.root = root;
    this.engine = engine;
    this.isTouchDevice =
      'ontouchstart' in window || navigator.maxTouchPoints > 0;

    this.engine.onPhaseChange = (phase, results, champ) => {
      this.pitDrawerOpen = false;
      this.renderPhase(phase, results, champ);
    };
    this.engine.onPauseChange = (paused) => {
      this.renderPauseOverlay(paused);
    };
    this.engine.onHudUpdate = (snap) => {
      this.updateHud(snap);
    };

    this.renderPhase('menu');
  }

  private renderPhase(
    phase: SessionPhase,
    results?: RaceResultEntry[],
    championship?: ChampionshipState | null
  ): void {
    if (phase === 'menu') {
      this.renderMenu();
    } else if (phase === 'results') {
      this.renderResults(results || [], championship ?? null);
    } else {
      this.renderHudShell(phase);
    }
  }

  // --- MAIN MENU ---
  private renderMenu(): void {
    const cfg = this.engine.config;
    const set = this.engine.settings;
    const champ = this.engine.championship;

    const screen = document.createElement('div');
    screen.className = 'menu-screen pointer-auto';

    screen.innerHTML = `
      <div class="menu-header">
        <div>
          <div class="brand-title">VELOCITY <span>GP</span></div>
          <div class="brand-sub">3D Open-Wheel Grand Prix &bull; 21-Car Grid &bull; Real Physics</div>
        </div>
        <div class="menu-tabs">
          <button class="tab-btn ${this.menuTab === 'race' ? 'active' : ''}" data-tab="race">Race Setup</button>
          <button class="tab-btn ${this.menuTab === 'garage' ? 'active' : ''}" data-tab="garage">Team &amp; Livery</button>
          <button class="tab-btn ${this.menuTab === 'settings' ? 'active' : ''}" data-tab="settings">Assists &amp; Damage</button>
        </div>
      </div>

      <div class="menu-body">
        <div class="menu-panel" id="menu-tab-content"></div>
        <div></div>
      </div>

      <div class="menu-footer">
        <div class="controls-hint">
          <b>Desktop:</b> WASD / Arrows Drive &bull; <b>Shift/Space</b> ERS Boost &bull; <b>E</b> Active Aero &bull; <b>C</b> Camera &bull; <b>P</b> Pit Stop &bull; <b>Esc</b> Pause
        </div>
        <div style="display:flex; gap:10px; align-items:center;">
          ${
            cfg.mode === 'championship' && champ?.active
              ? `<button class="secondary-btn" id="btn-reset-champ">Reset Season</button>`
              : ''
          }
          <button class="primary-cta" id="btn-start-race">
            ${this.getStartButtonLabel()}
          </button>
        </div>
      </div>
    `;

    this.root.innerHTML = '';
    this.root.appendChild(screen);

    // Tab switching
    screen.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.menuTab = btn.dataset.tab as MenuTab;
        this.renderMenu();
      });
    });

    // Populate active tab content
    const content = screen.querySelector<HTMLElement>('#menu-tab-content')!;
    if (this.menuTab === 'race') this.renderRaceTab(content);
    else if (this.menuTab === 'garage') this.renderGarageTab(content);
    else this.renderSettingsTab(content);

    // Start button
    screen.querySelector('#btn-start-race')?.addEventListener('click', () => {
      this.engine.startSession(this.engine.config);
    });

    screen.querySelector('#btn-reset-champ')?.addEventListener('click', () => {
      this.engine.resetChampionship();
      this.renderMenu();
    });

    // Keep unused reference clean
    void set;
  }

  private getStartButtonLabel(): string {
    const cfg = this.engine.config;
    if (cfg.mode === 'time_trial') return 'Start Time Trial';
    if (cfg.mode === 'race_weekend') return 'Start Qualifying';
    if (cfg.mode === 'championship') {
      const ch = this.engine.championship;
      if (ch?.active) return `Continue Season (Round ${ch.roundIndex + 1}/4)`;
      return 'Start 4-Round Championship';
    }
    return 'Lights Out — Quick Race';
  }

  private renderRaceTab(el: HTMLElement): void {
    const cfg = this.engine.config;
    const modes: { id: GameMode; name: string; sub: string }[] = [
      { id: 'quick_race', name: 'Quick Race', sub: 'Instant 21-car grid start' },
      { id: 'race_weekend', name: 'Race Weekend', sub: 'Qualifying + Grand Prix' },
      { id: 'time_trial', name: 'Time Trial', sub: 'Solo hotlap & sector splits' },
      { id: 'championship', name: 'Championship', sub: '4-round points season' },
    ];

    const weathers: { id: WeatherType; label: string }[] = [
      { id: 'dry', label: 'Dry' },
      { id: 'overcast', label: 'Overcast' },
      { id: 'light_rain', label: 'Light Rain' },
      { id: 'heavy_rain', label: 'Heavy Rain' },
    ];

    const tires: TireCompound[] = ['soft', 'medium', 'hard', 'wet'];
    const lapChoices = [3, 5, 8, 12];

    el.innerHTML = `
      <div class="section-label">Game Mode</div>
      <div class="chip-grid">
        ${modes
          .map(
            (m) => `
          <button class="chip-btn ${cfg.mode === m.id ? 'active' : ''}" data-mode="${m.id}">
            ${m.name}
            <span class="chip-sub">${m.sub}</span>
          </button>`
          )
          .join('')}
      </div>

      <div class="section-label">Select Circuit</div>
      <div class="chip-grid">
        ${TRACKS.map((t) => {
          const best = this.engine.getBestLapForTrack(t.id);
          return `
            <button class="chip-btn ${cfg.trackId === t.id ? 'active' : ''}" data-track="${t.id}">
              ${t.name}
              <span class="chip-sub">${t.country} &bull; Best: ${formatTime(best)}</span>
            </button>
          `;
        }).join('')}
      </div>

      ${
        cfg.mode !== 'time_trial'
          ? `
        <div class="section-label">Race Distance (Laps)</div>
        <div class="chip-grid-4">
          ${lapChoices
            .map(
              (l) => `
            <button class="chip-btn center ${cfg.laps === l ? 'active' : ''}" data-laps="${l}">
              ${l} Laps
            </button>`
            )
            .join('')}
        </div>
      `
          : ''
      }

      <div class="section-label">Weather &amp; Dynamic Conditions</div>
      <div class="chip-grid-4">
        ${weathers
          .map(
            (w) => `
          <button class="chip-btn center ${cfg.weather === w.id ? 'active' : ''}" data-weather="${w.id}">
            ${w.label}
          </button>`
          )
          .join('')}
      </div>
      <div class="setting-row" style="margin-top:6px;">
        <span>Dynamic Mid-Race Weather Shifts</span>
        <button class="chip-btn center ${cfg.dynamicWeather ? 'active' : ''}" id="btn-dyn-weather" style="width:76px; padding:5px;">
          ${cfg.dynamicWeather ? 'ON' : 'OFF'}
        </button>
      </div>

      <div class="section-label">Starting Tire Compound</div>
      <div class="chip-grid-4">
        ${tires
          .map((t) => {
            const st = TIRE_STATS[t];
            return `
              <button class="chip-btn center ${cfg.startingCompound === t ? 'active' : ''}" data-tire="${t}">
                <span class="team-swatch" style="background:${st.color}; border-radius:50%;"></span>${st.label}
              </button>
            `;
          })
          .join('')}
      </div>
    `;

    el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        cfg.mode = b.dataset.mode as GameMode;
        this.renderMenu();
      })
    );
    el.querySelectorAll<HTMLButtonElement>('[data-track]').forEach((b) =>
      b.addEventListener('click', () => {
        cfg.trackId = b.dataset.track!;
        this.renderMenu();
      })
    );
    el.querySelectorAll<HTMLButtonElement>('[data-laps]').forEach((b) =>
      b.addEventListener('click', () => {
        cfg.laps = Number(b.dataset.laps);
        this.renderMenu();
      })
    );
    el.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach((b) =>
      b.addEventListener('click', () => {
        cfg.weather = b.dataset.weather as WeatherType;
        if ((cfg.weather === 'light_rain' || cfg.weather === 'heavy_rain') && cfg.startingCompound !== 'wet') {
          cfg.startingCompound = 'wet';
        }
        this.renderMenu();
      })
    );
    el.querySelector('#btn-dyn-weather')?.addEventListener('click', () => {
      cfg.dynamicWeather = !cfg.dynamicWeather;
      this.renderMenu();
    });
    el.querySelectorAll<HTMLButtonElement>('[data-tire]').forEach((b) =>
      b.addEventListener('click', () => {
        cfg.startingCompound = b.dataset.tire as TireCompound;
        this.renderMenu();
      })
    );
  }

  private renderGarageTab(el: HTMLElement): void {
    const cfg = this.engine.config;
    el.innerHTML = `
      <div class="section-label">Driver Name</div>
      <input class="text-input" id="driver-name-input" maxlength="16" value="${cfg.playerName}" placeholder="Enter driver name" />

      <div class="section-label">Select Constructor Livery (20 AI Rivals on Grid)</div>
      <div class="chip-grid">
        ${TEAMS.map(
          (t) => `
          <button class="chip-btn ${cfg.playerTeamId === t.id ? 'active' : ''}" data-team="${t.id}">
            <span class="team-swatch" style="background:${t.primaryColor};"></span>
            ${t.name}
            <span class="chip-sub">Aero/Power Rating: ${Math.round(t.performance * 96)}</span>
          </button>
        `
        ).join('')}
      </div>
    `;

    el.querySelector<HTMLInputElement>('#driver-name-input')?.addEventListener('input', (e) => {
      cfg.playerName = (e.target as HTMLInputElement).value.toUpperCase() || 'PLAYER';
    });

    el.querySelectorAll<HTMLButtonElement>('[data-team]').forEach((b) =>
      b.addEventListener('click', () => {
        cfg.playerTeamId = b.dataset.team!;
        this.engine.refreshShowcaseCar();
        this.renderMenu();
      })
    );
  }

  private renderSettingsTab(el: HTMLElement): void {
    const s = this.engine.settings;
    const a = s.assists;
    const presets: { id: AssistPreset; label: string }[] = [
      { id: 'none', label: 'None (Pro)' },
      { id: 'low', label: 'Low' },
      { id: 'medium', label: 'Medium' },
      { id: 'high', label: 'High' },
    ];
    const damageModes: { id: DamageMode; label: string }[] = [
      { id: 'off', label: 'Off' },
      { id: 'beginner', label: 'Beginner' },
      { id: 'intermediate', label: 'Intermediate' },
      { id: 'realistic', label: 'Realistic' },
    ];
    const cameras: { id: CameraMode; label: string }[] = [
      { id: 'tcam', label: 'T-Cam' },
      { id: 'cockpit', label: 'Cockpit' },
      { id: 'chase', label: 'Chase' },
      { id: 'nose', label: 'Nose' },
    ];
    const qualities: { id: QualityLevel; label: string }[] = [
      { id: 'low', label: 'Low (Fast)' },
      { id: 'medium', label: 'Medium' },
      { id: 'high', label: 'High' },
    ];

    el.innerHTML = `
      <div class="section-label">Driving Assists Preset (None &rarr; High)</div>
      <div class="chip-grid-4">
        ${presets
          .map(
            (p) => `
          <button class="chip-btn center ${a.preset === p.id ? 'active' : ''}" data-preset="${p.id}">
            ${p.label}
          </button>`
          )
          .join('')}
      </div>

      <div class="setting-row">
        <span>Traction Control</span>
        <button class="chip-btn center" id="btn-tc" style="width:92px; padding:5px;">
          ${['OFF', 'LOW', 'MEDIUM', 'HIGH'][a.tractionControl]}
        </button>
      </div>
      <div class="setting-row">
        <span>ABS (Anti-Lock Brakes)</span>
        <button class="chip-btn center ${a.abs ? 'active' : ''}" id="btn-abs" style="width:92px; padding:5px;">
          ${a.abs ? 'ON' : 'OFF'}
        </button>
      </div>
      <div class="setting-row">
        <span>Stability &amp; Steering Assist</span>
        <button class="chip-btn center" id="btn-stab" style="width:92px; padding:5px;">
          ${['OFF', 'LOW', 'MEDIUM', 'HIGH'][a.stabilityControl]}
        </button>
      </div>
      <div class="setting-row">
        <span>Dynamic Racing Line</span>
        <button class="chip-btn center" id="btn-line" style="width:92px; padding:5px;">
          ${a.racingLine.toUpperCase()}
        </button>
      </div>
      <div class="setting-row">
        <span>Gearbox</span>
        <button class="chip-btn center" id="btn-gearbox" style="width:92px; padding:5px;">
          ${a.autoGearbox ? 'AUTO' : 'MANUAL'}
        </button>
      </div>
      <div class="setting-row">
        <span>Auto-Accelerate (Mobile Friendly)</span>
        <button class="chip-btn center ${a.autoAccelerate ? 'active' : ''}" id="btn-autoaccel" style="width:92px; padding:5px;">
          ${a.autoAccelerate ? 'ON' : 'OFF'}
        </button>
      </div>

      <div class="section-label">Car Damage Model</div>
      <div class="chip-grid-4">
        ${damageModes
          .map(
            (d) => `
          <button class="chip-btn center ${s.damageMode === d.id ? 'active' : ''}" data-dmg="${d.id}">
            ${d.label}
          </button>`
          )
          .join('')}
      </div>

      <div class="section-label">AI Difficulty: <span id="ai-diff-val">${Math.round(s.aiDifficulty * 100)}%</span></div>
      <input type="range" id="ai-diff-slider" min="75" max="105" value="${Math.round(s.aiDifficulty * 100)}" style="width:100%;" />

      <div class="section-label">Camera View</div>
      <div class="chip-grid-4">
        ${cameras
          .map(
            (c) => `
          <button class="chip-btn center ${s.camera === c.id ? 'active' : ''}" data-cam="${c.id}">
            ${c.label}
          </button>`
          )
          .join('')}
      </div>

      <div class="section-label">Graphics &amp; Mobile Controls</div>
      <div class="chip-grid-4" style="grid-template-columns: repeat(3, 1fr);">
        ${qualities
          .map(
            (q) => `
          <button class="chip-btn center ${s.quality === q.id ? 'active' : ''}" data-qual="${q.id}">
            ${q.label}
          </button>`
          )
          .join('')}
      </div>
      <div class="section-label">On-Screen Touch Controls (Phone &amp; iPad)</div>
      <div class="chip-grid-4" style="grid-template-columns: repeat(3, 1fr);">
        ${(['auto', 'on', 'off'] as ('auto' | 'on' | 'off')[])
          .map(
            (m) => `
          <button class="chip-btn center ${s.touchControls === m ? 'active' : ''}" data-touch-mode="${m}">
            ${m.toUpperCase()}
          </button>`
          )
          .join('')}
      </div>
      <div class="setting-row" style="margin-top:6px;">
        <span>Engine &amp; Race Audio</span>
        <button class="chip-btn center ${s.soundEnabled ? 'active' : ''}" id="btn-sound" style="width:92px; padding:5px;">
          ${s.soundEnabled ? 'ON' : 'MUTED'}
        </button>
      </div>
    `;

    el.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) =>
      b.addEventListener('click', () => {
        const next = createAssistPreset(b.dataset.preset as AssistPreset);
        next.autoAccelerate = a.autoAccelerate;
        this.engine.updateSettings({ assists: next });
        this.renderMenu();
      })
    );

    el.querySelector('#btn-tc')?.addEventListener('click', () => {
      const next = { ...a, tractionControl: ((a.tractionControl + 1) % 4) as 0 | 1 | 2 | 3 };
      this.engine.updateSettings({ assists: next });
      this.renderMenu();
    });
    el.querySelector('#btn-abs')?.addEventListener('click', () => {
      this.engine.updateSettings({ assists: { ...a, abs: !a.abs } });
      this.renderMenu();
    });
    el.querySelector('#btn-stab')?.addEventListener('click', () => {
      const next = { ...a, stabilityControl: ((a.stabilityControl + 1) % 4) as 0 | 1 | 2 | 3 };
      this.engine.updateSettings({ assists: next });
      this.renderMenu();
    });
    el.querySelector('#btn-line')?.addEventListener('click', () => {
      const order: RacingLineMode[] = ['off', 'corners', 'full'];
      const nextLine = order[(order.indexOf(a.racingLine) + 1) % order.length];
      this.engine.updateSettings({ assists: { ...a, racingLine: nextLine } });
      this.renderMenu();
    });
    el.querySelector('#btn-gearbox')?.addEventListener('click', () => {
      this.engine.updateSettings({ assists: { ...a, autoGearbox: !a.autoGearbox } });
      this.renderMenu();
    });
    el.querySelector('#btn-autoaccel')?.addEventListener('click', () => {
      this.engine.updateSettings({ assists: { ...a, autoAccelerate: !a.autoAccelerate } });
      this.renderMenu();
    });

    el.querySelectorAll<HTMLButtonElement>('[data-dmg]').forEach((b) =>
      b.addEventListener('click', () => {
        this.engine.updateSettings({ damageMode: b.dataset.dmg as DamageMode });
        this.renderMenu();
      })
    );

    const slider = el.querySelector<HTMLInputElement>('#ai-diff-slider');
    const diffVal = el.querySelector<HTMLElement>('#ai-diff-val');
    slider?.addEventListener('input', () => {
      const v = Number(slider.value) / 100;
      if (diffVal) diffVal.textContent = `${slider.value}%`;
      this.engine.updateSettings({ aiDifficulty: v });
    });

    el.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((b) =>
      b.addEventListener('click', () => {
        this.engine.updateSettings({ camera: b.dataset.cam as CameraMode });
        this.renderMenu();
      })
    );
    el.querySelectorAll<HTMLButtonElement>('[data-qual]').forEach((b) =>
      b.addEventListener('click', () => {
        this.engine.updateSettings({ quality: b.dataset.qual as QualityLevel });
        this.renderMenu();
      })
    );
    el.querySelectorAll<HTMLButtonElement>('[data-touch-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        this.engine.updateSettings({
          touchControls: b.dataset.touchMode as 'auto' | 'on' | 'off',
        });
        this.renderMenu();
      })
    );
    el.querySelector('#btn-sound')?.addEventListener('click', () => {
      this.engine.updateSettings({ soundEnabled: !s.soundEnabled });
      this.renderMenu();
    });
  }

  // --- IN-RACE HUD SHELL ---
  private renderHudShell(phase: SessionPhase): void {
    const showTouch =
      this.engine.settings.touchControls === 'on' ||
      (this.engine.settings.touchControls === 'auto' && this.isTouchDevice);

    const ledsHtml = Array.from({ length: 15 }, () => `<div class="rpm-led"></div>`).join('');

    this.root.innerHTML = `
      <div class="hud-layer ${showTouch ? 'touch-active' : ''}">
        <div class="hud-top">
          <div class="timing-tower" ${phase === 'time_trial' ? 'style="display:none;"' : ''}>
            <div class="tower-header">
              <span>VELOCITY GP</span>
              <span>${phase === 'qualifying' ? 'QUALI' : 'LIVE'}</span>
            </div>
            <div id="hud-tower-body"></div>
          </div>

          <div class="hud-center-top">
            <div class="race-pill-bar">
              <div class="stat-block">
                <div class="stat-k">${phase === 'time_trial' ? 'MODE' : 'POS'}</div>
                <div class="stat-v" id="hud-pos">--</div>
              </div>
              <div class="stat-block">
                <div class="stat-k">${phase === 'qualifying' ? 'TIME LEFT' : 'LAP'}</div>
                <div class="stat-v" id="hud-lap">1/5</div>
              </div>
              <div class="stat-block">
                <div class="stat-k">CURRENT</div>
                <div class="stat-v" id="hud-time">0:00.000</div>
              </div>
              <div class="stat-block hide-phone">
                <div class="stat-k">BEST</div>
                <div class="stat-v" id="hud-best">--:--.---</div>
              </div>
              <div class="stat-block hide-phone">
                <div class="stat-k">TRACK</div>
                <div class="stat-v" id="hud-weather" style="font-size:0.78rem;">DRY</div>
              </div>
            </div>
            <div class="hud-notification" id="hud-notif" style="display:none;"></div>
            <div class="start-lights-box" id="hud-lights" style="display:none;">
              <div class="start-bulb"></div>
              <div class="start-bulb"></div>
              <div class="start-bulb"></div>
              <div class="start-bulb"></div>
              <div class="start-bulb"></div>
            </div>
          </div>

          <div class="hud-right-top">
            <div class="hud-action-row pointer-auto">
              <button class="hud-mini-btn" id="hud-cam-btn">CAM</button>
              ${phase === 'race' ? `<button class="hud-mini-btn" id="hud-pit-btn">PIT</button>` : ''}
              <button class="hud-mini-btn" id="hud-pause-btn">II</button>
            </div>
            <div class="pit-drawer pointer-auto" id="hud-pit-drawer" style="display:none;">
              <div style="font-family:var(--font-display); font-weight:700; color:#facc15;">PIT WALL STRATEGY</div>
              <div style="color:var(--muted); font-size:0.68rem; margin-top:2px;">Select next compound &amp; enter right lane at start/finish:</div>
              <div class="pit-tire-row">
                <button class="hud-mini-btn" data-pit-tire="soft" style="border-color:#ef4444;">S</button>
                <button class="hud-mini-btn" data-pit-tire="medium" style="border-color:#eab308;">M</button>
                <button class="hud-mini-btn" data-pit-tire="hard" style="border-color:#f8fafc;">H</button>
                <button class="hud-mini-btn" data-pit-tire="wet" style="border-color:#38bdf8;">W</button>
              </div>
              <button class="hud-mini-btn" id="hud-pit-cancel" style="width:100%; margin-top:6px;">CANCEL BOX</button>
            </div>
            <div class="minimap-box">
              <svg id="hud-minimap" viewBox="0 0 100 100" width="100%" height="100%"></svg>
            </div>
          </div>
        </div>

        <div class="hud-bottom">
          <div class="telemetry-cluster">
            <div class="rpm-strip" id="hud-rpm-strip">${ledsHtml}</div>
            <div class="telemetry-main">
              <div>
                <div class="speed-readout" id="hud-speed">0</div>
                <div class="speed-unit">KM/H</div>
              </div>
              <div class="gear-badge" id="hud-gear">1</div>
              <div class="telemetry-bars">
                <div class="bar-row">
                  <span style="width:32px; color:#22d3ee;">ERS</span>
                  <div class="bar-track"><div class="bar-fill" id="hud-ers-fill" style="width:100%; background:#06b6d4;"></div></div>
                  <span style="width:30px; text-align:right;" id="hud-ers-text">100%</span>
                </div>
                <div class="bar-row">
                  <span style="width:32px; color:#facc15;">TIRE</span>
                  <div class="bar-track"><div class="bar-fill" id="hud-tire-fill" style="width:100%; background:#22c55e;"></div></div>
                  <span style="width:30px; text-align:right;" id="hud-tire-text">100%</span>
                </div>
                <div class="bar-row">
                  <span style="width:32px; color:#f87171;">DMG</span>
                  <div class="bar-track"><div class="bar-fill" id="hud-dmg-fill" style="width:0%; background:#ef4444;"></div></div>
                  <span style="width:30px; text-align:right;" id="hud-dmg-text">0%</span>
                </div>
              </div>
            </div>
            <div class="status-badges" id="hud-badges"></div>
          </div>
        </div>
      </div>

      ${
        showTouch
          ? `
        <div class="touch-controls">
          <div class="touch-left-pad" id="t-steer-pad">
            <button class="touch-btn" id="t-left">&larr;</button>
            <button class="touch-btn" id="t-right">&rarr;</button>
          </div>
          <div class="touch-right-pad">
            <div class="touch-boosts">
              <button class="touch-btn boost" id="t-aero">AERO</button>
              <button class="touch-btn boost" id="t-ers">ERS</button>
            </div>
            <div class="touch-pedals">
              <button class="touch-btn pedal brake" id="t-brake">BRAKE</button>
              <button class="touch-btn pedal gas" id="t-gas">
                GAS
                ${this.engine.settings.assists.autoAccelerate ? '<span style="font-size:0.55rem; opacity:0.8;">AUTO</span>' : ''}
              </button>
            </div>
          </div>
        </div>
      `
          : ''
      }
      <div id="pause-mount"></div>
    `;

    // Cache refs
    this.hudRefs = {
      towerBody: this.root.querySelector('#hud-tower-body'),
      posVal: this.root.querySelector('#hud-pos'),
      lapVal: this.root.querySelector('#hud-lap'),
      timeVal: this.root.querySelector('#hud-time'),
      bestVal: this.root.querySelector('#hud-best'),
      weatherVal: this.root.querySelector('#hud-weather'),
      notifBox: this.root.querySelector('#hud-notif'),
      lightsBox: this.root.querySelector('#hud-lights'),
      minimapSvg: this.root.querySelector('#hud-minimap'),
      speedVal: this.root.querySelector('#hud-speed'),
      gearVal: this.root.querySelector('#hud-gear'),
      rpmLeds: Array.from(this.root.querySelectorAll<HTMLElement>('#hud-rpm-strip .rpm-led')),
      ersFill: this.root.querySelector('#hud-ers-fill'),
      ersText: this.root.querySelector('#hud-ers-text'),
      tireFill: this.root.querySelector('#hud-tire-fill'),
      tireText: this.root.querySelector('#hud-tire-text'),
      dmgFill: this.root.querySelector('#hud-dmg-fill'),
      dmgText: this.root.querySelector('#hud-dmg-text'),
      badgesBox: this.root.querySelector('#hud-badges'),
      pitBtn: this.root.querySelector('#hud-pit-btn'),
      pitDrawer: this.root.querySelector('#hud-pit-drawer'),
      touchAeroBtn: this.root.querySelector('#t-aero'),
      touchErsBtn: this.root.querySelector('#t-ers'),
    };

    // Action buttons
    this.root.querySelector('#hud-cam-btn')?.addEventListener('click', () => {
      this.engine.cycleCamera();
    });
    this.root.querySelector('#hud-pause-btn')?.addEventListener('click', () => {
      this.engine.setPaused(true);
    });
    this.hudRefs.pitBtn?.addEventListener('click', () => {
      this.pitDrawerOpen = !this.pitDrawerOpen;
      if (this.hudRefs.pitDrawer) {
        this.hudRefs.pitDrawer.style.display = this.pitDrawerOpen ? 'block' : 'none';
      }
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-pit-tire]').forEach((b) =>
      b.addEventListener('click', () => {
        this.engine.setPitCompound(b.dataset.pitTire as TireCompound);
        this.pitDrawerOpen = false;
        if (this.hudRefs.pitDrawer) this.hudRefs.pitDrawer.style.display = 'none';
      })
    );
    this.root.querySelector('#hud-pit-cancel')?.addEventListener('click', () => {
      if (this.engine.getPhase() === 'race') {
        this.engine.togglePitRequest();
      }
      this.pitDrawerOpen = false;
      if (this.hudRefs.pitDrawer) this.hudRefs.pitDrawer.style.display = 'none';
    });

    // Bind ergonomic multi-touch controls (slide-to-steer pad + individual pedals/boosts)
    if (showTouch) {
      this.bindSlideSteerPad();
      this.bindTouchButton('#t-gas', 'throttle');
      this.bindTouchButton('#t-brake', 'brake');
      this.bindTouchButton('#t-ers', 'ers');
      this.bindTouchButton('#t-aero', 'aero');
    }
  }

  private bindSlideSteerPad(): void {
    const pad = this.root.querySelector<HTMLElement>('#t-steer-pad');
    const leftBtn = this.root.querySelector<HTMLElement>('#t-left');
    const rightBtn = this.root.querySelector<HTMLElement>('#t-right');
    if (!pad || !leftBtn || !rightBtn) return;

    let activePointerId: number | null = null;

    const updateFromClientX = (clientX: number) => {
      const rect = pad.getBoundingClientRect();
      // Map left edge -> -1, center -> 0, right edge -> +1 with crisp response on button taps
      const norm = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const clamped = Math.max(-1, Math.min(1, norm * 1.45));
      const val = Math.abs(clamped) < 0.12 ? 0 : clamped;
      this.engine.input.touch.steerAnalog = val;
      this.engine.input.touch.left = val < -0.12;
      this.engine.input.touch.right = val > 0.12;
      leftBtn.classList.toggle('pressed', val < -0.12);
      rightBtn.classList.toggle('pressed', val > 0.12);
    };

    const release = () => {
      activePointerId = null;
      this.engine.input.touch.steerAnalog = null;
      this.engine.input.touch.left = false;
      this.engine.input.touch.right = false;
      leftBtn.classList.remove('pressed');
      rightBtn.classList.remove('pressed');
    };

    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activePointerId = e.pointerId;
      pad.setPointerCapture(e.pointerId);
      updateFromClientX(e.clientX);
    });
    pad.addEventListener('pointermove', (e) => {
      if (activePointerId !== e.pointerId) return;
      e.preventDefault();
      updateFromClientX(e.clientX);
    });
    pad.addEventListener('pointerup', (e) => {
      if (activePointerId !== e.pointerId) return;
      e.preventDefault();
      release();
    });
    pad.addEventListener('pointercancel', release);
  }

  private bindTouchButton(
    selector: string,
    field: 'throttle' | 'brake' | 'ers' | 'aero'
  ): void {
    const el = this.root.querySelector<HTMLElement>(selector);
    if (!el) return;

    const setPressed = (val: boolean) => {
      this.engine.input.touch[field] = val;
      el.classList.toggle('pressed', val);
    };

    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      setPressed(true);
    });
    el.addEventListener('pointerup', (e) => {
      e.preventDefault();
      setPressed(false);
    });
    el.addEventListener('pointercancel', () => setPressed(false));
  }

  private updateHud(snap: HudSnapshot): void {
    const p = snap.playerCar;
    if (!p) return;
    const r = this.hudRefs;

    // Position / Lap / Time / Weather
    const pIdx = snap.standings.findIndex((c) => c.driver.isPlayer);
    if (r.posVal) {
      r.posVal.textContent =
        snap.phase === 'time_trial'
          ? 'HOTLAP'
          : `P${pIdx + 1}/${snap.standings.length}`;
    }
    if (r.lapVal) {
      r.lapVal.textContent =
        snap.phase === 'qualifying'
          ? `${Math.ceil(snap.qualifyingTimer)}s`
          : snap.phase === 'time_trial'
            ? `LAP ${Math.max(1, p.lap)}`
            : `${Math.min(snap.totalLaps, Math.max(1, p.lap))}/${snap.totalLaps}`;
    }
    if (r.timeVal) r.timeVal.textContent = formatTime(p.currentLapTime);
    if (r.bestVal) r.bestVal.textContent = formatTime(p.bestLapTime ?? snap.bestTrackLap);
    if (r.weatherVal) r.weatherVal.textContent = snap.weather.replace('_', ' ').toUpperCase();

    // Notification
    if (r.notifBox) {
      if (snap.notification) {
        r.notifBox.style.display = 'block';
        r.notifBox.textContent = snap.notification;
      } else {
        r.notifBox.style.display = 'none';
      }
    }

    // Start lights
    if (r.lightsBox) {
      if (snap.startLightsVisible) {
        r.lightsBox.style.display = 'flex';
        const bulbs = r.lightsBox.children;
        for (let i = 0; i < bulbs.length; i++) {
          bulbs[i].className = 'start-bulb';
          if (snap.startLightsGo) bulbs[i].classList.add('green');
          else if (i < snap.startLightCount) bulbs[i].classList.add('red');
        }
      } else {
        r.lightsBox.style.display = 'none';
      }
    }

    // Timing Tower (compact 4-row on phones, 5-row on iPads, 7-row on desktops, with ··· gap separator)
    if (r.towerBody && snap.phase === 'race') {
      const leaderProg = snap.standings[0]?.totalProgress ?? 0;
      const isPhone = window.innerWidth <= 640 || window.innerHeight <= 500;
      const isTablet = !isPhone && window.innerWidth <= 1120;
      const topCount = isPhone ? 1 : isTablet ? 4 : 7;
      const indicesToShow = new Set<number>();
      for (let i = 0; i < Math.min(topCount, snap.standings.length); i++) indicesToShow.add(i);
      if (pIdx >= topCount) {
        if (pIdx > topCount) indicesToShow.add(pIdx - 1);
        indicesToShow.add(pIdx);
        if (pIdx + 1 < snap.standings.length) indicesToShow.add(pIdx + 1);
      } else if (isPhone) {
        for (let i = 0; i < Math.min(4, snap.standings.length); i++) indicesToShow.add(i);
      }

      const sortedIndices = Array.from(indicesToShow).sort((a, b) => a - b);
      const htmlParts: string[] = [];
      let prevIdx = -1;
      for (const idx of sortedIndices) {
        if (prevIdx !== -1 && idx > prevIdx + 1) {
          htmlParts.push(`<div class="tower-sep">&middot;&middot;&middot;</div>`);
        }
        prevIdx = idx;
        const c = snap.standings[idx];
        const gapMeters = Math.max(0, leaderProg - c.totalProgress);
        const gapSec = gapMeters / Math.max(48, c.speed || 58);
        const gapStr = idx === 0 ? 'LEAD' : `+${gapSec.toFixed(1)}s`;
        const tStat = TIRE_STATS[c.tireCompound];
        htmlParts.push(`
          <div class="tower-row ${c.driver.isPlayer ? 'player' : ''}">
            <span>${idx + 1}</span>
            <span class="tower-bar" style="background:${c.team.primaryColor};"></span>
            <span>${c.driver.code}</span>
            <span style="text-align:right; color:var(--muted);">${gapStr}</span>
            <span class="tire-dot" style="background:${tStat.color};">${tStat.short}</span>
          </div>
        `);
      }
      r.towerBody.innerHTML = htmlParts.join('');
    }

    // Minimap SVG
    if (r.minimapSvg && snap.minimapPoints.length > 0) {
      const poly = snap.minimapPoints.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
      const dots = snap.carDots
        .map(
          (d) =>
            `<circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="${d.isPlayer ? 3.5 : 2.1}" fill="${d.color}" ${
              d.isPlayer ? 'stroke="#ef4444" stroke-width="1.2"' : ''
            } />`
        )
        .join('');
      r.minimapSvg.innerHTML = `
        <polygon points="${poly}" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="3.2" stroke-linejoin="round" />
        ${dots}
      `;
    }

    // Speed, Gear, RPM LEDs
    const kmh = Math.round(Math.abs(p.forwardSpeed) * 3.6);
    if (r.speedVal) r.speedVal.textContent = String(kmh);
    if (r.gearVal) r.gearVal.textContent = p.gear === -1 ? 'R' : String(p.gear);

    const rpmFrac = Math.max(0, Math.min(1, (p.rpm - 5500) / 8000));
    const litCount = Math.round(rpmFrac * 15);
    for (let i = 0; i < r.rpmLeds.length; i++) {
      if (i < litCount) {
        r.rpmLeds[i].style.background = i < 5 ? '#22c55e' : i < 10 ? '#ef4444' : '#a855f7';
      } else {
        r.rpmLeds[i].style.background = 'rgba(255,255,255,0.12)';
      }
    }

    // ERS, Tire Wear, Damage bars
    const ersPct = Math.round(p.ersCharge);
    if (r.ersFill) r.ersFill.style.width = `${ersPct}%`;
    if (r.ersText) r.ersText.textContent = `${ersPct}%`;

    const wearPct = Math.round(p.tireWear);
    if (r.tireFill) {
      r.tireFill.style.width = `${wearPct}%`;
      r.tireFill.style.background = wearPct > 45 ? '#22c55e' : wearPct > 20 ? '#eab308' : '#ef4444';
    }
    if (r.tireText) r.tireText.textContent = `${wearPct}%`;

    const avgDmg = Math.round((p.damage.frontWing + p.damage.rearWing + p.damage.chassis) / 3);
    if (r.dmgFill) r.dmgFill.style.width = `${avgDmg}%`;
    if (r.dmgText) r.dmgText.textContent = `${avgDmg}%`;

    // Status pills
    if (r.badgesBox) {
      const tStat = TIRE_STATS[p.tireCompound];
      const pills: string[] = [];
      pills.push(`<span class="badge-pill" style="border:1px solid ${tStat.color}; color:${tStat.color};">${tStat.label.toUpperCase()}</span>`);
      if (p.aeroOpen) pills.push(`<span class="badge-pill green">AERO OPEN</span>`);
      else if (p.aeroAvailable) pills.push(`<span class="badge-pill cyan">AERO READY</span>`);
      if (p.ersActive) pills.push(`<span class="badge-pill cyan">ERS DEPLOY</span>`);
      if (p.inSlipstream) pills.push(`<span class="badge-pill amber">SLIPSTREAM</span>`);
      if (p.inPitStop) pills.push(`<span class="badge-pill amber">SERVICING ${p.pitStopTimer.toFixed(1)}s</span>`);
      else if (p.pitRequested) pills.push(`<span class="badge-pill amber">BOX THIS LAP</span>`);
      if (p.damage.frontWing > 30) pills.push(`<span class="badge-pill red">WING DMG</span>`);
      if (this.engine.settings.assists.autoAccelerate) pills.push(`<span class="badge-pill">AUTO-GAS</span>`);
      r.badgesBox.innerHTML = pills.join('');
    }

    // Live tactile glow on mobile AERO and ERS buttons
    if (r.touchAeroBtn) {
      r.touchAeroBtn.classList.toggle('ready', p.aeroAvailable);
      r.touchAeroBtn.classList.toggle('active-glow', p.aeroOpen);
    }
    if (r.touchErsBtn) {
      r.touchErsBtn.classList.toggle('active-glow', p.ersActive);
    }

    if (r.pitBtn) {
      r.pitBtn.classList.toggle('active', p.pitRequested);
    }
  }

  // --- PAUSE OVERLAY ---
  private renderPauseOverlay(paused: boolean): void {
    const mount = this.root.querySelector('#pause-mount');
    if (!mount) return;
    if (!paused) {
      mount.innerHTML = '';
      return;
    }

    const s = this.engine.settings;
    mount.innerHTML = `
      <div class="modal-backdrop pointer-auto">
        <div class="modal-card" style="width:min(440px, 100%);">
          <div class="modal-title">RACE PAUSED</div>

          <div class="section-label">Quick Assist Level</div>
          <div class="chip-grid-4">
            ${(['none', 'low', 'medium', 'high'] as AssistPreset[])
              .map(
                (p) =>
                  `<button class="chip-btn center ${s.assists.preset === p ? 'active' : ''}" data-p-preset="${p}">${p.toUpperCase()}</button>`
              )
              .join('')}
          </div>

          <div class="section-label">Car Damage Mode</div>
          <div class="chip-grid-4">
            ${(['off', 'beginner', 'intermediate', 'realistic'] as DamageMode[])
              .map(
                (d) =>
                  `<button class="chip-btn center ${s.damageMode === d ? 'active' : ''}" data-p-dmg="${d}">${d.toUpperCase()}</button>`
              )
              .join('')}
          </div>

          <div class="setting-row" style="margin-top:8px;">
            <span>Auto-Accelerate (Mobile)</span>
            <button class="chip-btn center ${s.assists.autoAccelerate ? 'active' : ''}" id="p-autoaccel" style="width:88px; padding:5px;">
              ${s.assists.autoAccelerate ? 'ON' : 'OFF'}
            </button>
          </div>
          <div class="setting-row">
            <span>Touch Controls</span>
            <button class="chip-btn center" id="p-touch" style="width:88px; padding:5px;">
              ${s.touchControls.toUpperCase()}
            </button>
          </div>
          <div class="setting-row">
            <span>Audio</span>
            <button class="chip-btn center ${s.soundEnabled ? 'active' : ''}" id="p-sound" style="width:88px; padding:5px;">
              ${s.soundEnabled ? 'ON' : 'MUTED'}
            </button>
          </div>

          <div style="display:flex; flex-direction:column; gap:8px; margin-top:16px;">
            <button class="primary-cta" id="p-resume">Resume Race</button>
            <button class="secondary-btn" id="p-restart">Restart Session</button>
            <button class="secondary-btn" id="p-quit">Return to Paddock Menu</button>
          </div>
        </div>
      </div>
    `;

    mount.querySelectorAll<HTMLButtonElement>('[data-p-preset]').forEach((b) =>
      b.addEventListener('click', () => {
        const next = createAssistPreset(b.dataset.pPreset as AssistPreset);
        next.autoAccelerate = s.assists.autoAccelerate;
        this.engine.updateSettings({ assists: next });
        this.renderPauseOverlay(true);
      })
    );
    mount.querySelectorAll<HTMLButtonElement>('[data-p-dmg]').forEach((b) =>
      b.addEventListener('click', () => {
        this.engine.updateSettings({ damageMode: b.dataset.pDmg as DamageMode });
        this.renderPauseOverlay(true);
      })
    );
    mount.querySelector('#p-autoaccel')?.addEventListener('click', () => {
      this.engine.updateSettings({ assists: { ...s.assists, autoAccelerate: !s.assists.autoAccelerate } });
      this.renderHudShell(this.engine.getPhase());
      this.renderPauseOverlay(true);
    });
    mount.querySelector('#p-touch')?.addEventListener('click', () => {
      const order: ('auto' | 'on' | 'off')[] = ['auto', 'on', 'off'];
      const next = order[(order.indexOf(s.touchControls) + 1) % order.length];
      this.engine.updateSettings({ touchControls: next });
      this.renderHudShell(this.engine.getPhase());
      this.renderPauseOverlay(true);
    });
    mount.querySelector('#p-sound')?.addEventListener('click', () => {
      this.engine.updateSettings({ soundEnabled: !s.soundEnabled });
      this.renderPauseOverlay(true);
    });
    mount.querySelector('#p-resume')?.addEventListener('click', () => this.engine.setPaused(false));
    mount.querySelector('#p-restart')?.addEventListener('click', () => {
      this.engine.setPaused(false);
      this.engine.restartCurrentSession();
    });
    mount.querySelector('#p-quit')?.addEventListener('click', () => {
      this.engine.setPaused(false);
      this.engine.setupMenuShowcase();
    });
  }

  // --- RESULTS & CHAMPIONSHIP STANDINGS ---
  private renderResults(results: RaceResultEntry[], champ: ChampionshipState | null): void {
    const cfg = this.engine.config;
    const track = getTrackById(cfg.trackId);
    const isQualiResults = cfg.mode === 'race_weekend' && results.every((r) => r.points === 0);
    const playerEntry = results.find((r) => r.driver.isPlayer);

    let champHtml = '';
    if (cfg.mode === 'championship' && champ) {
      const driverRows = [
        { id: 'player', name: champ.playerName, teamId: champ.playerTeamId, pts: champ.driverPoints['player'] || 0, isPlayer: true },
        ...AI_DRIVERS.map((d) => ({
          id: d.id,
          name: d.name,
          teamId: d.teamId,
          pts: champ.driverPoints[d.id] || 0,
          isPlayer: false,
        })),
      ]
        .sort((a, b) => b.pts - a.pts)
        .slice(0, 10);

      champHtml = `
        <div class="section-label">Championship Driver Standings (After Round ${champ.roundIndex + 1}/4)</div>
        <table class="results-table">
          <thead><tr><th>POS</th><th>DRIVER</th><th>TEAM</th><th>PTS</th></tr></thead>
          <tbody>
            ${driverRows
              .map(
                (d, i) => `
              <tr class="${d.isPlayer ? 'player-row' : ''}">
                <td>${i + 1}</td>
                <td>${d.name}</td>
                <td><span class="team-swatch" style="background:${getTeamById(d.teamId).primaryColor};"></span>${getTeamById(d.teamId).shortName}</td>
                <td>${d.pts}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      `;
    }

    this.root.innerHTML = `
      <div class="modal-backdrop pointer-auto">
        <div class="modal-card">
          <div class="modal-title">
            ${isQualiResults ? 'QUALIFYING CLASSIFICATION' : 'GRAND PRIX RESULTS'} &mdash; ${track.name}
          </div>
          ${
            playerEntry
              ? `<div style="margin-bottom:10px; color:#facc15; font-family:var(--font-display); font-weight:700;">
                  YOU FINISHED P${playerEntry.position} ${playerEntry.points > 0 ? `(+${playerEntry.points} PTS)` : ''}
                </div>`
              : ''
          }
          <table class="results-table">
            <thead>
              <tr>
                <th>POS</th>
                <th>DRIVER</th>
                <th>TEAM</th>
                <th>BEST LAP</th>
                <th>GAP</th>
                ${isQualiResults ? '' : '<th>PITS</th><th>PTS</th>'}
              </tr>
            </thead>
            <tbody>
              ${results
                .map(
                  (r) => `
                <tr class="${r.driver.isPlayer ? 'player-row' : ''}">
                  <td>${r.position}</td>
                  <td>${r.driver.name} ${r.fastestLap ? '<span style="color:#c084fc;">[FL]</span>' : ''}</td>
                  <td><span class="team-swatch" style="background:${r.team.primaryColor};"></span>${r.team.shortName}</td>
                  <td>${formatTime(r.bestLapTime)}</td>
                  <td>${r.position === 1 ? 'WINNER' : `+${r.gapToLeader.toFixed(2)}s`}</td>
                  ${isQualiResults ? '' : `<td>${r.pitStops}</td><td>${r.points || '-'}</td>`}
                </tr>`
                )
                .join('')}
            </tbody>
          </table>

          ${champHtml}

          <div style="display:flex; gap:10px; justify-content:flex-end; flex-wrap:wrap;">
            <button class="secondary-btn" id="res-menu">Paddock Menu</button>
            ${
              isQualiResults
                ? `<button class="primary-cta" id="res-start-gp">Start Grand Prix from P${playerEntry?.position ?? 10}</button>`
                : cfg.mode === 'championship' && champ?.active && champ.roundIndex < 3
                  ? `<button class="primary-cta" id="res-next-round">Next Championship Round (${champ.roundIndex + 2}/4)</button>`
                  : `<button class="primary-cta" id="res-rematch">Race Again</button>`
            }
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('#res-menu')?.addEventListener('click', () => {
      this.engine.setupMenuShowcase();
    });
    this.root.querySelector('#res-start-gp')?.addEventListener('click', () => {
      this.engine.startRaceAfterQualifying();
    });
    this.root.querySelector('#res-next-round')?.addEventListener('click', () => {
      this.engine.advanceChampionshipRound();
    });
    this.root.querySelector('#res-rematch')?.addEventListener('click', () => {
      this.engine.startSession(this.engine.config);
    });
  }
}
