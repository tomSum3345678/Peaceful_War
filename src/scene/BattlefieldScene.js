import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CORE_CHARS, FACTION_META, SIDES_ALL, getSideIdsForCount, getNukeMaxCharge, getIonMaxCharge } from '../config.js';
import { t } from '../i18n.js';
import {
  createBasePlatform,
  createCharMonolith,
  createFlagModel,
  createShieldDome,
  createBuildingModel,
  createSoldierMesh,
  createTrapBeaconModel,
  createAirdropCrateModel,
  createRubbleCraterModel,
  createHazardWarningGroup,
  createEliminatedWreckageModel,
} from './models.js';
import { soundFX } from '../audio.js';
import { VFXManager } from './vfx.js';

// Procedurally generate 60 neat, spacious 3D building slots across the 38x38 war continent
// (reserving the central [-5.5, +5.5] x [-5.5, +5.5] citadel for 天下太平 monoliths + 4 flags + trap beacons)
const BUILDING_SLOT_COORDS = (() => {
  const slots = [];
  const xs = [16.2, 13.0, 9.8, 6.6, 3.2, -3.2, -6.6, -9.8, -13.0, -16.2];
  const zs = [-15.0, -12.0, -9.0, -6.0, -3.0, 0.0, 3.0, 6.0, 9.0, 12.0, 15.0];
  // Prioritize front artillery lines first, then outer wings, then rear tech bays
  for (const x of xs) {
    for (const z of zs) {
      // Skip central citadel & tactical cross-road lanes
      if (Math.abs(x) < 7.5 && Math.abs(z) < 7.5) continue;
      if (Math.abs(z) < 1.2 && Math.abs(x) < 12) continue;
      slots.push({ x, z });
      if (slots.length >= 60) return slots;
    }
  }
  return slots;
})();

const FLAG_LOCAL_COORDS = [
  { x: 4.8, z: -4.8 },
  { x: 4.8, z: 4.8 },
  { x: -4.8, z: -4.8 },
  { x: -4.8, z: 4.8 },
];

export class BattlefieldScene {
  constructor(container, floatingLayerEl, onScreenEffect = null) {
    this.container = container;
    this.floatingLayerEl = floatingLayerEl;
    this.onScreenEffect = onScreenEffect;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060b16);
    this.scene.fog = new THREE.FogExp2(0x060b16, 0.0046);

    this.camera = new THREE.PerspectiveCamera(
      46,
      container.clientWidth / container.clientHeight,
      0.1,
      900
    );
    this.camera.position.set(0, 60, 82);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minDistance = 12;
    this.controls.maxDistance = 185;
    this.controls.target.set(0, 1.5, 0);

    this.cameraLerp = null;
    this.shakeAmount = 0;
    this.menuAutoOrbit = true;
    this.activeEventType = null;
    this.lightningTimer = 1.2;
    this.playerCount = 2;
    this.ringRadius = 38.5;

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.interactSide = null;
    this.onBuildingClick = null;

    this.setupLighting();
    this.setupEnvironment();
    this.setupWeatherFX();

    // Core 2 bases created immediately; factions 3-8 created lazily on demand for fast startup!
    this.bases = {
      player: this.createSideVisuals('player', -38.5, 0, FACTION_META.player.colorHex, FACTION_META.player.accentHex, 1),
      ai: this.createSideVisuals('ai', 38.5, 0, FACTION_META.ai.colorHex, FACTION_META.ai.accentHex, -1),
    };
    this.setArenaLayout(2);

    // Giant orbital 3D Airdrop Crate in center chasm
    this.airdropCrate = createAirdropCrateModel();
    this.airdropCrate.position.set(0, 8.5, 0);
    this.scene.add(this.airdropCrate);

    this.vfx = new VFXManager(
      this.scene,
      this.camera,
      (amount) => {
        this.shakeAmount = Math.max(this.shakeAmount, amount);
      },
      (worldPos, text, color) => this.spawnFloatingLabel(worldPos, text, color),
      (effectName) => {
        if (this.onScreenEffect) this.onScreenEffect(effectName);
      }
    );

    this.clock = new THREE.Clock();
    this.onResize = this.handleResize.bind(this);
    window.addEventListener('resize', this.onResize);

    this.renderer.domElement.addEventListener('pointerdown', (e) => {
      if (!this.interactSide || !this.onBuildingClick) return;
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);

      const vis = this.bases[this.interactSide];
      const targets = [];
      for (const [slot, entry] of vis.buildings.entries()) {
        entry.mesh.traverse((child) => {
          if (child.isMesh) {
            child.userData._interactSlot = slot;
            targets.push(child);
          }
        });
      }
      const hits = this.raycaster.intersectObjects(targets, false);
      if (hits.length > 0) {
        const slot = hits[0].object.userData._interactSlot;
        if (slot !== undefined) {
          this.onBuildingClick(this.interactSide, slot);
        }
      }
    });

    this.animate();
  }

  setInteractMode(sideId, onBuildingClick) {
    this.interactSide = sideId;
    this.onBuildingClick = onBuildingClick;
    this.renderer.domElement.style.cursor = sideId ? 'crosshair' : 'default';
  }

  setupLighting() {
    const hemi = new THREE.HemisphereLight(0x88c0ff, 0x0c1322, 0.95);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff5e8, 1.7);
    sun.position.set(35, 68, 42);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 220;
    const d = 78;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    this.scene.add(sun);

    const blueRim = new THREE.PointLight(0x06b6d4, 48, 85);
    blueRim.position.set(-54, 18, -18);
    this.scene.add(blueRim);

    const redRim = new THREE.PointLight(0xf43f5e, 48, 85);
    redRim.position.set(54, 18, -18);
    this.scene.add(redRim);
  }

  setupEnvironment() {
    const seaGrid = new THREE.GridHelper(460, 92, 0x1e3a5f, 0x0f1c30);
    seaGrid.position.y = -7.6;
    seaGrid.material.transparent = true;
    seaGrid.material.opacity = 0.48;
    this.scene.add(seaGrid);

    const divider = new THREE.Mesh(
      new THREE.PlaneGeometry(0.4, 140),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.36,
        side: THREE.DoubleSide,
      })
    );
    divider.rotation.x = -Math.PI / 2;
    divider.position.y = -7.4;
    this.scene.add(divider);
    this.divider2P = divider;

    // Cross-shaped arena border lines for 4-Player Four-Corner Arena
    const crossMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
    });
    const div4P = new THREE.Group();
    const hLine = new THREE.Mesh(new THREE.PlaneGeometry(175, 0.45), crossMat);
    hLine.rotation.x = -Math.PI / 2;
    const vLine = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 175), crossMat);
    vLine.rotation.x = -Math.PI / 2;
    div4P.add(hLine, vLine);
    div4P.position.y = -7.4;
    div4P.visible = false;
    this.scene.add(div4P);
    this.divider4P = div4P;

    const count = 280;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 240;
      positions[i * 3 + 1] = Math.random() * 68 - 2;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 180;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        color: 0x93c5fd,
        size: 0.42,
        transparent: true,
        opacity: 0.68,
      })
    );
    this.scene.add(stars);
    this.stars = stars;
  }

  // Single-draw-call 3D High-Altitude Gale Wind Streaks + Ion Storm Plasma Motes!
  setupWeatherFX() {
    const streakCount = 140;
    const windPos = new Float32Array(streakCount * 6);
    this.windData = [];
    for (let i = 0; i < streakCount; i++) {
      const x = (Math.random() - 0.5) * 160;
      const y = 3 + Math.random() * 34;
      const z = (Math.random() - 0.5) * 110;
      const len = 6 + Math.random() * 10;
      const spd = 55 + Math.random() * 45;
      this.windData.push({ x, y, z, len, spd });
      windPos[i * 6] = x;
      windPos[i * 6 + 1] = y;
      windPos[i * 6 + 2] = z;
      windPos[i * 6 + 3] = x + len;
      windPos[i * 6 + 4] = y;
      windPos[i * 6 + 5] = z;
    }
    const windGeo = new THREE.BufferGeometry();
    windGeo.setAttribute('position', new THREE.BufferAttribute(windPos, 3));
    this.windLines = new THREE.LineSegments(
      windGeo,
      new THREE.LineBasicMaterial({
        color: 0xbae6fd,
        transparent: true,
        opacity: 0.48,
      })
    );
    this.windLines.visible = false;
    this.scene.add(this.windLines);

    // Ion Storm floating electric violet plasma sparks
    const moteCount = 160;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePos[i * 3] = (Math.random() - 0.5) * 150;
      motePos[i * 3 + 1] = 1 + Math.random() * 36;
      motePos[i * 3 + 2] = (Math.random() - 0.5) * 100;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    this.stormMotes = new THREE.Points(
      moteGeo,
      new THREE.PointsMaterial({
        color: 0xd8b4fe,
        size: 0.85,
        transparent: true,
        opacity: 0.85,
      })
    );
    this.stormMotes.visible = false;
    this.scene.add(this.stormMotes);
  }

  ensureBaseVisuals(sideId) {
    if (this.bases[sideId]) return this.bases[sideId];
    const meta = FACTION_META[sideId];
    if (!meta) return null;
    const vis = this.createSideVisuals(sideId, 0, 0, meta.colorHex, meta.accentHex, 1);
    vis.root.visible = false;
    this.bases[sideId] = vis;
    return vis;
  }

  setArenaLayout(playerCount = 2) {
    this.playerCount = Math.max(2, Math.min(8, Number(playerCount) || 2));
    const activeIds = getSideIdsForCount(this.playerCount);
    activeIds.forEach((id) => this.ensureBaseVisuals(id));

    // Hide inactive factions cleanly
    SIDES_ALL.forEach((id) => {
      if (this.bases[id] && !activeIds.includes(id)) {
        this.bases[id].root.visible = false;
      }
    });

    if (this.playerCount === 2) {
      this.ringRadius = 38.5;
      this.bases.player.offsetX = -38.5;
      this.bases.player.offsetZ = 0;
      this.bases.player.root.position.set(-38.5, 0, 0);
      this.bases.player.root.rotation.y = 0;
      this.bases.player.root.visible = true;

      this.bases.ai.offsetX = 38.5;
      this.bases.ai.offsetZ = 0;
      this.bases.ai.root.position.set(38.5, 0, 0);
      this.bases.ai.root.rotation.y = 0;
      this.bases.ai.root.visible = true;

      if (this.divider2P) this.divider2P.visible = true;
      if (this.divider4P) this.divider4P.visible = false;
      this.scene.fog.density = 0.0046;
      this.controls.maxDistance = 185;
    } else if (this.playerCount === 4) {
      this.ringRadius = 54;
      const cfg = {
        player: { x: -38, z: 38, rotY: Math.PI * 0.25 },
        ai:     { x: 38, z: -38, rotY: Math.PI * 0.25 },
        gold:   { x: -38, z: -38, rotY: -Math.PI * 0.25 },
        green:  { x: 38, z: 38, rotY: Math.PI * 0.75 },
      };
      activeIds.forEach((id) => {
        const vis = this.bases[id];
        const p = cfg[id];
        vis.offsetX = p.x;
        vis.offsetZ = p.z;
        vis.root.position.set(p.x, 0, p.z);
        vis.root.rotation.y = p.rotY;
        vis.root.visible = true;
      });
      if (this.divider2P) this.divider2P.visible = false;
      if (this.divider4P) this.divider4P.visible = true;
      this.scene.fog.density = 0.0038;
      this.controls.maxDistance = 250;
    } else {
      // Dynamic Regular Polygon Ring Arena for 5, 6, 7, 8 Players!
      const radiusByCount = { 5: 56, 6: 65, 7: 75, 8: 85 };
      const R = radiusByCount[this.playerCount] || 85;
      this.ringRadius = R;
      const N = activeIds.length;

      activeIds.forEach((id, idx) => {
        const vis = this.bases[id];
        // Player (idx 0) sits front-and-center at South (0, +R); rivals ring evenly around the arena!
        const theta = Math.PI * 0.5 - (idx / N) * Math.PI * 2;
        const x = Math.cos(theta) * R;
        const z = Math.sin(theta) * R;
        const inwardRotY = Math.atan2(z, -x) + (vis.facingDir < 0 ? Math.PI : 0);
        vis.offsetX = x;
        vis.offsetZ = z;
        vis.root.position.set(x, 0, z);
        vis.root.rotation.y = inwardRotY;
        vis.root.visible = true;
      });

      if (this.divider2P) this.divider2P.visible = false;
      if (this.divider4P) this.divider4P.visible = true;
      this.scene.fog.density = 0.0024;
      this.controls.maxDistance = Math.round(R * 3.8);
    }

    if (!this.menuAutoOrbit) {
      this.setCameraPreset('overview');
    }
  }

  createSideVisuals(sideId, offsetX, offsetZ, teamColor, accentHex, facingDir) {
    const root = new THREE.Group();
    root.position.set(offsetX, 0, offsetZ);
    this.scene.add(root);

    const platform = createBasePlatform(teamColor, accentHex);
    root.add(platform);

    const charOffsets = [
      { x: -1.65, z: -1.85 },
      { x: 1.65, z: -1.85 },
      { x: -1.65, z: 1.85 },
      { x: 1.65, z: 1.85 },
    ];
    const chars = CORE_CHARS.map((ch, idx) => {
      const m = createCharMonolith(ch, teamColor, accentHex);
      m.scale.setScalar(1.25);
      m.position.set(charOffsets[idx].x, 0.1, charOffsets[idx].z);
      m.rotation.y = facingDir > 0 ? 0.22 : -0.22;
      root.add(m);
      return m;
    });

    const flags = FLAG_LOCAL_COORDS.map((fc) => {
      const f = createFlagModel(teamColor);
      f.scale.setScalar(1.22);
      f.position.set(fc.x * facingDir, 0.1, fc.z);
      root.add(f);
      return f;
    });

    const shield = createShieldDome(teamColor);
    root.add(shield);

    const trapBeacons = [-2.6, 2.6].map((zOff) => {
      const tb = createTrapBeaconModel(teamColor);
      tb.scale.setScalar(1.25);
      tb.position.set(7.4 * facingDir, 0.1, zOff);
      tb.visible = false;
      root.add(tb);
      return tb;
    });

    const garrisonGroup = new THREE.Group();
    root.add(garrisonGroup);

    const hazardGroup = createHazardWarningGroup();
    root.add(hazardGroup);

    return {
      sideId,
      offsetX,
      offsetZ,
      teamColor,
      accentHex,
      facingDir,
      root,
      platform,
      chars,
      flags,
      shield,
      trapBeacons,
      garrisonGroup,
      hazardGroup,
      garrisonCount: 0,
      prevShields: 0,
      eliminated: false,
      eliminationInProgress: false,
      wreckage: null,
      buildings: new Map(),
      rubble: new Map(),
    };
  }

  disposeObject3D(obj) {
    if (!obj) return;
    obj.traverse((child) => {
      if (child.geometry && typeof child.geometry.dispose === 'function') {
        child.geometry.dispose();
      }
      if (child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach((m) => {
          if (m && typeof m.dispose === 'function') m.dispose();
        });
      }
    });
  }

  // Frees ALL buildings, rubble craters, garrison soldiers & full platform of an eliminated faction,
  // replacing them with a single ultra-lightweight faction-colored wreckage marker (massive GPU/CPU savings!).
  convertBaseToWreckage(vis) {
    if (!vis) return;
    vis.eliminationInProgress = false;
    vis.eliminated = true;

    vis.platform.visible = false;
    vis.chars.forEach((c) => {
      c.visible = false;
    });
    vis.flags.forEach((f) => {
      f.visible = false;
    });
    vis.shield.visible = false;
    vis.trapBeacons.forEach((tb) => {
      tb.visible = false;
    });
    if (vis.hazardGroup) vis.hazardGroup.visible = false;

    for (const entry of vis.buildings.values()) {
      vis.root.remove(entry.mesh);
      this.disposeObject3D(entry.mesh);
    }
    vis.buildings.clear();

    for (const rubble of vis.rubble.values()) {
      vis.root.remove(rubble);
      this.disposeObject3D(rubble);
    }
    vis.rubble.clear();

    while (vis.garrisonGroup.children.length > 0) {
      const soldier = vis.garrisonGroup.children[0];
      vis.garrisonGroup.remove(soldier);
      this.disposeObject3D(soldier);
    }
    vis.garrisonCount = 0;

    vis.root.position.y = 0;
    vis.root.rotation.z = 0;

    if (!vis.wreckage) {
      vis.wreckage = createEliminatedWreckageModel(vis.teamColor);
      vis.root.add(vis.wreckage);
    }
  }

  restoreBaseFromWreckage(vis) {
    if (!vis) return;
    vis.eliminationInProgress = false;
    vis.eliminated = false;
    if (vis.wreckage) {
      vis.root.remove(vis.wreckage);
      this.disposeObject3D(vis.wreckage);
      vis.wreckage = null;
    }
    vis.platform.visible = true;
    vis.chars.forEach((c) => {
      c.visible = true;
    });
    vis.flags.forEach((f) => {
      f.visible = true;
    });
    vis.root.position.y = 0;
    vis.root.rotation.z = 0;
  }

  playBaseElimination(sideId) {
    const vis = this.bases[sideId];
    if (!vis || vis.wreckage || vis.eliminationInProgress) return;

    vis.eliminationInProgress = true;
    vis.eliminated = true;
    soundFX.playBaseElimination();

    const center = this.getBaseCenterWorld(sideId);
    if (this.onScreenEffect) {
      this.onScreenEffect('elim_banner', { sideId, accentHex: vis.accentHex });
    }
    this.spawnFloatingLabel(
      center.clone().add(new THREE.Vector3(0, 12, 0)),
      t('vfx.baseEliminated'),
      vis.accentHex
    );

    this.vfx.spawnBaseElimination(center, vis.teamColor, () => {
      // Only convert if the match hasn't been reset in the meantime!
      if (vis.eliminated && vis.eliminationInProgress) {
        this.convertBaseToWreckage(vis);
      }
    });
  }

  // Maintain visible animated patrolling 3D little soldiers (auto-scaled for 60fps in 5-8P rings!)
  syncGarrisonSoldiers(vis, barracksCount) {
    const perBarracks = this.playerCount >= 5 ? 2 : 4;
    const cap = this.playerCount >= 5 ? 12 : 36;
    const desired = Math.min(cap, barracksCount * perBarracks);
    if (vis.garrisonCount === desired) return;
    vis.garrisonCount = desired;

    while (vis.garrisonGroup.children.length > 0) {
      vis.garrisonGroup.remove(vis.garrisonGroup.children[0]);
    }
    for (let i = 0; i < desired; i++) {
      const tr = createSoldierMesh(vis.teamColor, vis.facingDir);
      const laneZ = ((i / Math.max(1, desired - 1)) - 0.5) * 32;
      const baseX = (17.8 - (i % 2) * 1.1) * vis.facingDir;
      tr.position.set(baseX, 0.16, laneZ);
      tr.userData.patrolOriginZ = laneZ;
      tr.userData.patrolPhase = i * 1.3;
      vis.garrisonGroup.add(tr);
    }
  }

  getSlotWorldPos(sideId, slotIndex) {
    const side = this.bases[sideId];
    const coord = BUILDING_SLOT_COORDS[slotIndex % BUILDING_SLOT_COORDS.length];
    side.root.updateMatrixWorld(true);
    return side.root.localToWorld(new THREE.Vector3(coord.x * side.facingDir, 0.8, coord.z));
  }

  getBaseCenterWorld(sideId) {
    const side = this.bases[sideId];
    return new THREE.Vector3(side.root.position.x, 2.2, side.root.position.z);
  }

  getShieldSurfacePoint(attackerId, defenderId) {
    const atkPos = this.getBaseCenterWorld(attackerId);
    const defPos = this.getBaseCenterWorld(defenderId);
    const dir = atkPos.clone().sub(defPos).normalize();
    const angleYaw = (Math.random() - 0.5) * 1.25;
    const elev = 0.2 + Math.random() * 0.48;
    dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), angleYaw);
    const r = 23.8;
    const hitPoint = new THREE.Vector3(
      defPos.x + dir.x * r * Math.cos(elev),
      0.8 + Math.sin(elev) * r * 0.55,
      defPos.z + dir.z * r * Math.cos(elev)
    );
    const normal = hitPoint.clone().sub(new THREE.Vector3(defPos.x, 0.8, defPos.z)).normalize();
    return { hitPoint, normal };
  }

  syncState(state, silent = false) {
    const sides = state.sideIds || ['player', 'ai'];
    sides.forEach((sideId) => {
      const sideState = state[sideId];
      const vis = this.bases[sideId];
      if (!sideState || !vis) return;

      // Clear old burning craters & reset wreckage/tilt on full silent reset
      if (silent) {
        for (const rubble of vis.rubble.values()) {
          vis.root.remove(rubble);
          this.disposeObject3D(rubble);
        }
        vis.rubble.clear();
        if (!sideState.eliminated) {
          this.restoreBaseFromWreckage(vis);
        }
        vis.root.rotation.z = 0;
        vis.prevShields = sideState.shields;
        vis.eliminated = Boolean(sideState.eliminated);
      } else if (!sideState.eliminated && (vis.wreckage || vis.eliminated)) {
        this.restoreBaseFromWreckage(vis);
      }

      // If faction is eliminated: keep ultra-lightweight wreckage only (or wait for active cataclysm swap!)
      if (sideState.eliminated) {
        vis.prevShields = 0;
        vis.eliminated = true;
        if (!vis.wreckage && !vis.eliminationInProgress) {
          this.convertBaseToWreckage(vis);
        }
        return;
      }

      // Dramatic Shield Shatter VFX when shields break from >0 to 0!
      if (!silent && vis.prevShields > 0 && sideState.shields === 0) {
        const center = this.getBaseCenterWorld(sideId);
        this.vfx.spawnShieldShatter(center, vis.teamColor);
        this.spawnFloatingLabel(
          center.clone().add(new THREE.Vector3(0, 10.5, 0)),
          t('vfx.shieldBreak'),
          '#7dd3fc'
        );
      }
      vis.prevShields = sideState.shields;
      vis.eliminated = false;

      sideState.chars.forEach((st, idx) => {
        const mesh = vis.chars[idx];
        const prev = mesh.userData.state;
        if (prev !== st) {
          mesh.userData.setVisualState(st);
          if (!silent && st === 'alive' && prev === 'unbuilt') {
            mesh.scale.set(0.01, 0.01, 0.01);
            this.animatePopIn(mesh, 1.25);
            this.vfx.spawnExplosion(
              mesh.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1.8, 0)),
              vis.teamColor,
              0.85
            );
          } else if (!silent && st === 'destroyed') {
            this.vfx.spawnGlyphShatter(mesh.getWorldPosition(new THREE.Vector3()), vis.teamColor);
          }
        }
      });

      let builtFlagsCount = 0;
      sideState.flags.forEach((st, idx) => {
        if (st !== 'unbuilt') builtFlagsCount++;
        const mesh = vis.flags[idx];
        const prev = mesh.userData.state;
        if (prev !== st) {
          mesh.userData.setVisualState(st);
          if (!silent && st === 'alive') {
            mesh.scale.set(0.01, 0.01, 0.01);
            this.animatePopIn(mesh, 1.22);
          } else if (!silent && st === 'destroyed') {
            this.vfx.spawnFlagSnap(mesh.getWorldPosition(new THREE.Vector3()), vis.teamColor);
          }
        }
      });

      // Critical low-defense warning strobes!
      const aliveFlagsNow = sideState.flags.filter((f) => f === 'alive').length;
      vis.hazardGroup.visible =
        !sideState.eliminated && sideState.phase >= 3 && (sideState.shields === 0 || aliveFlagsNow <= 1);

      vis.platform.userData.wings.forEach((wing, i) => {
        const shouldShow = i < builtFlagsCount;
        if (shouldShow && !wing.visible) {
          wing.visible = true;
          if (!silent) {
            wing.scale.set(0.01, 0.01, 0.01);
            this.animatePopIn(wing, 1.0);
          }
        } else if (!shouldShow) {
          wing.visible = false;
        }
      });

      vis.shield.userData.updateLevels(
        sideState.ironCurtain ? Math.max(10, sideState.shields) : sideState.shields,
        sideState.thorns
      );
      const shieldColor = sideState.ironCurtain ? 0xfacc15 : vis.teamColor;
      vis.shield.userData.domeMat.color.setHex(shieldColor);
      vis.shield.userData.domeMat.emissive.setHex(shieldColor);
      vis.shield.userData.wireMat.color.setHex(shieldColor);

      const trapCount = (sideState.traps || []).length;
      vis.trapBeacons.forEach((tb, i) => {
        const show = i < trapCount;
        if (show && !tb.visible) {
          tb.visible = true;
          if (!silent) {
            tb.scale.set(0.01, 0.01, 0.01);
            this.animatePopIn(tb, 1.25);
          }
        } else if (!show) {
          tb.visible = false;
        }
      });

      const activeSlots = new Set();
      const maxCharge = getNukeMaxCharge(sideState.doctrine);
      let barracksCount = 0;

      sideState.buildings.forEach((b) => {
        activeSlots.add(b.slot);
        if (b.type === 'barracks') barracksCount++;

        // Clear any burning rubble crater if rebuilding on this slot!
        if (vis.rubble.has(b.slot)) {
          vis.root.remove(vis.rubble.get(b.slot));
          vis.rubble.delete(b.slot);
        }

        const lvl = b.level || 1;
        const existing = vis.buildings.get(b.slot);
        if (!existing || existing.uid !== b.uid || existing.type !== b.type || existing.level !== lvl) {
          const wasUpgrade = existing && existing.uid === b.uid && existing.type === b.type && existing.level !== lvl;
          if (existing) vis.root.remove(existing.mesh);
          const coord = BUILDING_SLOT_COORDS[b.slot % BUILDING_SLOT_COORDS.length];
          const mesh = createBuildingModel(b.type, vis.teamColor, vis.facingDir, lvl);
          mesh.position.set(coord.x * vis.facingDir, 0.14, coord.z);
          if (!silent) {
            mesh.scale.set(0.01, 0.01, 0.01);
            this.animatePopIn(mesh, 1.0);
            if (wasUpgrade) {
              vis.root.updateMatrixWorld(true);
              const wPos = vis.root.localToWorld(new THREE.Vector3(coord.x * vis.facingDir, 2.0, coord.z));
              const isLv3 = lvl >= 3;
              this.vfx.spawnExplosion(wPos, isLv3 ? 0xe879f9 : 0xfacc15, isLv3 ? 1.05 : 0.85);
              this.spawnFloatingLabel(
                wPos.clone().add(new THREE.Vector3(0, 2.2, 0)),
                t(isLv3 ? 'vfx.upgradeLv3' : 'vfx.upgradeLv2'),
                isLv3 ? '#f0abfc' : '#facc15'
              );
            }
          }
          vis.root.add(mesh);
          vis.buildings.set(b.slot, { uid: b.uid, type: b.type, level: lvl, mesh });
        }

        const entry = vis.buildings.get(b.slot);
        if (entry && (b.type === 'nuke' || b.type === 'decoyNuke') && entry.mesh.userData.animParts.warhead) {
          const chargeRatio =
            b.type === 'decoyNuke'
              ? Math.min(1, ((state.round % maxCharge) + 1) / maxCharge)
              : Math.min(1, sideState.nukeCharge / maxCharge);
          entry.mesh.userData.animParts.warhead.position.y = 0.65 + chargeRatio * 0.95;
        }
        if (entry && b.type === 'ionCannon' && entry.mesh.userData.animParts.ionLens) {
          const ionMax = getIonMaxCharge(sideState.doctrine);
          const ratio = Math.min(1, (sideState.ionCharge || 0) / ionMax);
          entry.mesh.userData.animParts.ionLens.scale.setScalar(0.85 + ratio * 0.55);
        }
      });

      // Spawn collapse debris + secondary detonations + burning craters where buildings were destroyed!
      for (const [slot, entry] of vis.buildings.entries()) {
        if (!activeSlots.has(slot)) {
          if (!silent) {
            const wPos = entry.mesh.getWorldPosition(new THREE.Vector3());
            this.vfx.spawnBuildingCollapse(wPos, entry.type, vis.teamColor);

            const coord = BUILDING_SLOT_COORDS[slot % BUILDING_SLOT_COORDS.length];
            const rubble = createRubbleCraterModel();
            rubble.position.set(coord.x * vis.facingDir, 0.14, coord.z);
            vis.root.add(rubble);
            vis.rubble.set(slot, rubble);
          }
          vis.root.remove(entry.mesh);
          this.disposeObject3D(entry.mesh);
          vis.buildings.delete(slot);
        }
      }

      this.syncGarrisonSoldiers(vis, sideState.eliminated ? 0 : barracksCount);
    });

    // Dramatic 3D Weather & Battlefield Event visuals!
    const ev = state.activeEvent;
    this.activeEventType = ev ? ev.type : null;
    this.airdropCrate.visible = this.activeEventType === 'airdrop';
    this.windLines.visible = this.activeEventType === 'gale';
    this.stormMotes.visible = this.activeEventType === 'ionStorm';

    const bgHex =
      this.activeEventType === 'ionStorm'
        ? 0x13092c
        : this.activeEventType === 'gale'
        ? 0x091b29
        : 0x060b16;
    this.scene.background.setHex(bgHex);
    this.scene.fog.color.setHex(bgHex);
  }

  animatePopIn(obj, targetScale = 1.0) {
    let tElapsed = 0;
    const dur = 0.36;
    this.vfx.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / dur);
        const s = p < 1 ? 1 + Math.sin(p * Math.PI) * 0.16 * (1 - p) - (1 - p) * (1 - p) : 1;
        obj.scale.setScalar(Math.max(0.01, s * targetScale));
        return p < 1;
      },
    });
  }

  playAirdropClaim(winnerId) {
    const start = new THREE.Vector3(0, 8.5, 0);
    const end = this.getBaseCenterWorld(winnerId);
    this.vfx.spawnEmpWave(start, end, 0, () => {
      this.spawnFloatingLabel(
        end.clone().add(new THREE.Vector3(0, 7.5, 0)),
        t('vfx.airdropClaimed'),
        '#facc15'
      );
    });
  }

  playTrapEffect(sideId, labelKey, color = '#facc15') {
    const pos = this.getBaseCenterWorld(sideId);
    this.vfx.spawnExplosion(pos.clone().add(new THREE.Vector3(0, 3.0, 0)), 0xfacc15, 1.35);
    this.spawnFloatingLabel(pos.clone().add(new THREE.Vector3(0, 8.0, 0)), t(labelKey), color);
  }

  // Grand 千軍萬馬 Combined-Arms Assault!
  playAllOutFire(attackerId, defenderId, report) {
    const atkVis = this.bases[attackerId];
    const defCenter = this.getBaseCenterWorld(defenderId);
    const defVis = this.bases[defenderId];
    const hitShield = defVis.shield.visible;

    const aaOrigins = [];
    for (const entry of defVis.buildings.values()) {
      if (entry.type === 'aa') {
        aaOrigins.push(entry.mesh.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1.6, 0)));
      }
    }

    let delay = 0;
    let jetIndex = 0;
    let cannonCount = 0;

    for (const entry of atkVis.buildings.values()) {
      const origin = entry.mesh.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1.3, 0));

      const pickTarget = () => {
        if (hitShield) return this.getShieldSurfacePoint(attackerId, defenderId);
        return {
          hitPoint: defCenter.clone().add(
            new THREE.Vector3((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 18)
          ),
          normal: null,
        };
      };

      if (entry.type === 'cannon') {
        entry.mesh.userData.recoil = 1.0;
        const muzzleOrigin = origin.clone().add(new THREE.Vector3(0, 0.25, 0));
        // Double-round artillery storm (capped smoothly for 60fps when 15+ cannons fire!)
        const roundsPerCannon = cannonCount < 8 ? 2 : 1;
        for (let r = 0; r < roundsPerCannon; r++) {
          const { hitPoint, normal } = pickTarget();
          this.vfx.spawnCannonShell(muzzleOrigin, hitPoint, atkVis.teamColor, delay + r * 0.16, () => {
            if (hitShield && normal) {
              defVis.shield.userData.pulseFlash = 1.0;
              this.vfx.spawnShieldImpact(hitPoint, normal, defVis.teamColor);
            }
          });
        }
        cannonCount++;
        delay += 0.075;
      } else if (entry.type === 'barracks') {
        const { hitPoint, normal } = pickTarget();
        this.vfx.spawnTroopDropAssault({
          start: origin.clone().add(new THREE.Vector3(0, 0.6, 0)),
          target: hitPoint,
          teamColor: atkVis.teamColor,
          facingDir: atkVis.facingDir,
          delay: delay * 0.55,
          onImpact: () => {
            if (hitShield && normal) {
              defVis.shield.userData.pulseFlash = 0.9;
              this.vfx.spawnShieldImpact(hitPoint, normal, defVis.teamColor);
            }
          },
        });
        delay += 0.09;
      } else if (entry.type === 'airfield' && !report.jetsGrounded) {
        const { hitPoint, normal } = pickTarget();
        const isIntercepted = jetIndex < report.interceptedJets;
        const aaPos = aaOrigins.length > 0 ? aaOrigins[jetIndex % aaOrigins.length] : defCenter;
        this.vfx.spawnJetSortie({
          start: origin.clone().add(new THREE.Vector3(0, 0.4, 0)),
          target: hitPoint,
          teamColor: atkVis.teamColor,
          facingDir: atkVis.facingDir,
          isStealth: false,
          intercepted: isIntercepted,
          aaOrigin: aaPos,
          delay: delay * 0.65,
          onImpact: () => {
            if (!isIntercepted && hitShield && normal) {
              defVis.shield.userData.pulseFlash = 1.0;
              this.vfx.spawnShieldImpact(hitPoint, normal, defVis.teamColor);
            }
          },
        });
        jetIndex++;
        delay += 0.11;
      } else if (entry.type === 'emp') {
        this.vfx.spawnEmpWave(origin, defCenter, delay + 0.12, () => {
          if (defVis.shield.visible) defVis.shield.userData.pulseFlash = 1.4;
          if (report.empShred > 0) {
            this.spawnFloatingLabel(
              defCenter.clone().add(new THREE.Vector3(0, 6.2, 0)),
              t('vfx.empShred', { n: report.empShred }),
              '#c084fc'
            );
          }
        });
      }
    }

    setTimeout(() => {
      if (report.totalDamage > 0) {
        if (defenderId === 'player' && this.onScreenEffect) {
          this.onScreenEffect('hit_vignette');
        }
        this.spawnFloatingLabel(
          defCenter.clone().add(new THREE.Vector3(0, 8.2, 0)),
          t('vfx.salvoDmg', { n: report.totalDamage }),
          '#fb7185'
        );
      }
      if (report.thornsTriggered) {
        const atkCenter = this.getBaseCenterWorld(attackerId);
        this.vfx.spawnEmpWave(defCenter, atkCenter, 0, () => {
          this.spawnFloatingLabel(
            atkCenter.clone().add(new THREE.Vector3(0, 6.5, 0)),
            t('vfx.thornsCounter'),
            '#f59e0b'
          );
        });
      }
    }, 950);
  }

  playStealthStrike(attackerId, defenderId, report) {
    const atkVis = this.bases[attackerId];
    const defVis = this.bases[defenderId];
    const defCenter = this.getBaseCenterWorld(defenderId);

    const aaOrigins = [];
    for (const entry of defVis.buildings.values()) {
      if (entry.type === 'aa') {
        aaOrigins.push(entry.mesh.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1.5, 0)));
      }
    }

    let idx = 0;
    for (const entry of atkVis.buildings.values()) {
      if (entry.type === 'stealth') {
        const origin = entry.mesh.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1.6, 0));
        const intercepted = idx < report.intercepted;
        const captureIdx = idx;
        this.vfx.spawnJetSortie({
          start: origin,
          target: defCenter.clone().add(new THREE.Vector3((Math.random() - 0.5) * 10, 0, (Math.random() - 0.5) * 10)),
          teamColor: 0xa855f7,
          facingDir: atkVis.facingDir,
          isStealth: true,
          intercepted,
          aaOrigin: aaOrigins[idx % Math.max(1, aaOrigins.length)] || defCenter,
          delay: idx * 0.16,
          onImpact: () => {
            if (!intercepted && captureIdx === 0) {
              this.spawnFloatingLabel(
                defCenter.clone().add(new THREE.Vector3(0, 7.2, 0)),
                t('vfx.stealthHit'),
                '#d8b4fe'
              );
            }
          },
        });
        idx++;
      }
    }
  }

  playNukeStrike(attackerId, defenderId, report) {
    const atkVis = this.bases[attackerId];
    const defCenter = this.getBaseCenterWorld(defenderId);
    let siloPos = this.getBaseCenterWorld(attackerId);
    for (const entry of atkVis.buildings.values()) {
      if (entry.type === 'nuke') {
        siloPos = entry.mesh.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 2.2, 0));
        break;
      }
    }
    this.vfx.spawnNukeStrike(siloPos, defCenter, () => {
      this.spawnFloatingLabel(
        defCenter.clone().add(new THREE.Vector3(0, 10.5, 0)),
        t('vfx.nukeHit', { shields: report.shieldsLost }),
        '#facc15'
      );
    });
  }

  playAbmIntercept(attackerId, defenderId) {
    const atkVis = this.bases[attackerId];
    const defVis = this.bases[defenderId];
    let nukePos = this.getBaseCenterWorld(attackerId);
    for (const entry of atkVis.buildings.values()) {
      if (entry.type === 'nuke') {
        nukePos = entry.mesh.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 2.2, 0));
        break;
      }
    }
    let abmPos = this.getBaseCenterWorld(defenderId);
    for (const entry of defVis.buildings.values()) {
      if (entry.type === 'abm') {
        abmPos = entry.mesh.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 2.2, 0));
        break;
      }
    }
    this.vfx.spawnAbmIntercept(nukePos, abmPos, this.getBaseCenterWorld(defenderId));
  }

  playOrbitalIonStrike(attackerId, defenderId, report) {
    const defCenter = this.getBaseCenterWorld(defenderId);
    const hitPos = defCenter.clone().add(new THREE.Vector3((Math.random() - 0.5) * 10, 0, (Math.random() - 0.5) * 10));
    this.vfx.spawnOrbitalBeam(hitPos, () => {
      if (defenderId === 'player' && this.onScreenEffect) {
        this.onScreenEffect('hit_vignette');
      }
      this.spawnFloatingLabel(
        hitPos.clone().add(new THREE.Vector3(0, 9.5, 0)),
        report.crackedCurtain
          ? t('vfx.ionCrackCurtain')
          : t('vfx.ionBeamHit', { n: report.buildingsDestroyed }),
        '#38bdf8'
      );
    });
  }

  playShieldRecharge(sideId, gained) {
    const pos = this.getBaseCenterWorld(sideId);
    this.bases[sideId].shield.userData.pulseFlash = 1.0;
    this.vfx.spawnShieldPulse(pos, this.bases[sideId].teamColor);
    if (gained > 0) {
      this.spawnFloatingLabel(
        pos.clone().add(new THREE.Vector3(0, 7.5, 0)),
        t('vfx.shieldUp', { n: gained }),
        '#38bdf8'
      );
    }
  }

  spawnFloatingLabel(worldPos, text, color = '#ffffff') {
    if (!this.floatingLayerEl) return;
    const projected = worldPos.clone().project(this.camera);
    const x = (projected.x * 0.5 + 0.5) * this.container.clientWidth;
    const y = (-projected.y * 0.5 + 0.5) * this.container.clientHeight;

    const el = document.createElement('div');
    el.className = 'floating-toast';
    el.textContent = text;
    el.style.left = `${Math.max(80, Math.min(this.container.clientWidth - 80, x))}px`;
    el.style.top = `${Math.max(70, Math.min(this.container.clientHeight - 120, y))}px`;
    el.style.color = color;
    this.floatingLayerEl.appendChild(el);
    setTimeout(() => el.remove(), 1700);
  }

  setMenuMode(active) {
    this.menuAutoOrbit = active;
    if (!active) {
      this.setCameraPreset('overview');
    }
  }

  setCameraPreset(preset) {
    let endPos = new THREE.Vector3(0, 60, 82);
    let endTarget = new THREE.Vector3(0, 1.5, 0);

    if (preset === 'overview') {
      if (this.playerCount === 2) {
        endPos.set(0, 60, 82);
      } else if (this.playerCount === 4) {
        endPos.set(0, 96, 114);
      } else {
        const R = this.ringRadius || 75;
        endPos.set(0, R * 1.48 + 26, R * 1.62 + 36);
      }
    } else if (this.bases[preset] && this.bases[preset].root.visible) {
      const vis = this.bases[preset];
      const cx = vis.root.position.x;
      const cz = vis.root.position.z;
      endTarget.set(cx, 1.5, cz);
      if (this.playerCount === 2) {
        endPos.set(cx + (cx < 0 ? -18 : 18), 26, 38);
      } else {
        const out = new THREE.Vector3(cx, 0, cz);
        if (out.lengthSq() < 1) out.set(0, 0, 1);
        out.normalize();
        endPos.set(cx + out.x * 34, 32, cz + out.z * 34);
      }
    }

    this.cameraLerp = {
      startPos: this.camera.position.clone(),
      startTarget: this.controls.target.clone(),
      endPos,
      endTarget,
      t: 0,
    };
  }

  handleResize() {
    if (!this.container) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  animate() {
    requestAnimationFrame(() => this.animate());
    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;

    if (this.menuAutoOrbit) {
      const ang = elapsed * 0.1;
      this.camera.position.set(Math.sin(ang) * 92, 46 + Math.sin(elapsed * 0.28) * 4, Math.cos(ang) * 92);
      this.controls.target.set(0, 1.5, 0);
    }

    if (!this.menuAutoOrbit && this.cameraLerp) {
      this.cameraLerp.t = Math.min(1, this.cameraLerp.t + dt * 2.2);
      const ease = 1 - Math.pow(1 - this.cameraLerp.t, 3);
      this.camera.position.lerpVectors(this.cameraLerp.startPos, this.cameraLerp.endPos, ease);
      this.controls.target.lerpVectors(this.cameraLerp.startTarget, this.cameraLerp.endTarget, ease);
      if (this.cameraLerp.t >= 1) this.cameraLerp = null;
    }

    this.controls.update();

    if (this.shakeAmount > 0.01) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeAmount;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeAmount;
      this.shakeAmount *= Math.pow(0.04, dt);
    }

    const isGale = this.activeEventType === 'gale';
    const flagFreq = isGale ? 15.0 : 5.2;
    const flagAmp = isGale ? 0.34 : 0.14;

    Object.values(this.bases).forEach((vis, bIdx) => {
      if (!vis.root.visible) return;
      if (vis.eliminated) {
        if (vis.eliminationInProgress) {
          // Dying fortress violently shudders and tilts right before core detonation!
          vis.root.position.y += (-1.5 - vis.root.position.y) * Math.min(1, dt * 2.6);
          vis.root.rotation.z += (0.11 - vis.root.rotation.z) * Math.min(1, dt * 2.4);
        }
        // Static wreckage skips ALL per-frame flag, shield, soldier, rubble & building animation work!
        return;
      }
      vis.root.position.y = Math.sin(elapsed * 1.0 + bIdx * 1.7) * 0.28;

      if (vis.hazardGroup && vis.hazardGroup.visible) {
        const pulse = 0.25 + Math.abs(Math.sin(elapsed * 7.5)) * 0.75;
        vis.hazardGroup.userData.beaconMat.opacity = pulse;
      }

      vis.flags.forEach((f, i) => {
        if (f.userData.state !== 'alive') return;
        const posAttr = f.userData.cloth.geometry.attributes.position;
        const base = f.userData.basePositions;
        for (let v = 0; v < posAttr.count; v++) {
          const bx = base[v * 3];
          const wave = Math.sin(elapsed * flagFreq - bx * 2.8 + i) * flagAmp * (bx / 1.7);
          posAttr.setZ(v, wave);
        }
        posAttr.needsUpdate = true;
      });

      if (vis.shield.visible) {
        vis.shield.userData.wire.rotation.y = elapsed * 0.14 * vis.facingDir;
        if (vis.shield.userData.pulseFlash > 0) {
          vis.shield.userData.pulseFlash = Math.max(0, vis.shield.userData.pulseFlash - dt * 2.6);
          vis.shield.userData.domeMat.emissiveIntensity = 0.4 + vis.shield.userData.pulseFlash * 1.4;
        }
        if (vis.shield.userData.thornsGroup.visible) {
          vis.shield.userData.thornsGroup.rotation.y = -elapsed * 0.35 * vis.facingDir;
        }
      }

      vis.trapBeacons.forEach((tb, i) => {
        if (!tb.visible) return;
        tb.userData.cube.rotation.y = elapsed * 1.8 + i;
        tb.userData.cube.position.y = 1.45 + Math.sin(elapsed * 3.4 + i) * 0.16;
      });

      // Animate living patrolling 3D soldier army!
      vis.garrisonGroup.children.forEach((tr) => {
        const ph = elapsed * 2.2 + tr.userData.patrolPhase;
        tr.position.z = tr.userData.patrolOriginZ + Math.sin(ph * 0.5) * 1.4;
        const stride = Math.sin(ph * 3.5);
        if (tr.userData.leftLeg) tr.userData.leftLeg.rotation.z = stride * 0.45;
        if (tr.userData.rightLeg) tr.userData.rightLeg.rotation.z = -stride * 0.45;
      });

      // Flicker burning wreckage craters
      for (const rubble of vis.rubble.values()) {
        if (rubble.userData.ember) {
          const fl = 0.8 + Math.sin(elapsed * 12 + rubble.position.x) * 0.25;
          rubble.userData.ember.scale.set(1.2 * fl, 0.45 * fl, 1.2 * fl);
        }
      }

      for (const entry of vis.buildings.values()) {
        const p = entry.mesh.userData.animParts;
        if (p.spinner) p.spinner.rotation.y += dt * 2.4;
        if (p.radarDish) p.radarDish.rotation.y += dt * 1.6;
        if (p.orb) {
          p.orb.rotation.y += dt * 2.2;
          p.orb.position.y = 2.25 + Math.sin(elapsed * 3.5) * 0.12;
        }
        if (p.empOrb) {
          const sc = 0.9 + Math.sin(elapsed * 6) * 0.15;
          p.empOrb.scale.setScalar(sc);
        }
        if (p.stealthJet) {
          p.stealthJet.position.y = 1.45 + Math.sin(elapsed * 2.8) * 0.12;
        }
        if (p.hazardRing) {
          p.hazardRing.material.emissiveIntensity = 0.6 + Math.sin(elapsed * 5) * 0.4;
        }
        if (p.ionLens) {
          p.ionLens.rotation.y += dt * 3.0;
          p.ionLens.position.y = 1.95 + Math.sin(elapsed * 4.2) * 0.14;
        }
        if (p.squad) {
          for (let i = 0; i < p.squad.length; i++) {
            p.squad[i].position.y = 0.24 + Math.abs(Math.sin(elapsed * 3.8 + i * 1.7)) * 0.06;
          }
        }
        if (entry.mesh.userData.recoil > 0 && p.barrels) {
          entry.mesh.userData.recoil = Math.max(0, entry.mesh.userData.recoil - dt * 3.5);
          p.barrels.position.x = -entry.mesh.userData.recoil * 0.45 * vis.facingDir;
        }
      }
    });

    // Animate 3D Airdrop Crate & holographic ring
    if (this.airdropCrate && this.airdropCrate.visible) {
      this.airdropCrate.position.y = 8.5 + Math.sin(elapsed * 2.2) * 1.2;
      this.airdropCrate.userData.crate.rotation.y = elapsed * 0.9;
      if (this.airdropCrate.userData.holoRing) {
        this.airdropCrate.userData.holoRing.rotation.z = elapsed * 1.4;
      }
    }

    // Animate 3D High-Altitude Gale wind streaks!
    if (this.windLines.visible) {
      const arr = this.windLines.geometry.attributes.position.array;
      for (let i = 0; i < this.windData.length; i++) {
        const w = this.windData[i];
        w.x += w.spd * dt;
        if (w.x > 85) w.x = -85;
        arr[i * 6] = w.x;
        arr[i * 6 + 3] = w.x + w.len;
      }
      this.windLines.geometry.attributes.position.needsUpdate = true;
    }

    // Animate 3D Ion Storm swirling plasma motes + periodic jagged lightning strikes!
    if (this.stormMotes.visible) {
      this.stormMotes.rotation.y = elapsed * 0.25;
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = 1.6 + Math.random() * 1.8;
        const spread = this.playerCount >= 5 ? this.ringRadius * 1.9 : this.playerCount === 4 ? 95 : 45;
        this.vfx.spawnLightningBolt((Math.random() - 0.5) * Math.max(95, spread), (Math.random() - 0.5) * spread);
      }
    }

    if (this.stars) {
      this.stars.rotation.y = elapsed * 0.015;
    }

    this.vfx.update(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
