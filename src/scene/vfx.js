import * as THREE from 'three';
import { createJetMesh, createSoldierMesh } from './models.js';
import { soundFX } from '../audio.js';
import { t } from '../i18n.js';

// Shared low-poly geometries allocated ONCE (zero per-effect GPU geometry uploads!)
const GEO = {
  sphereLow: new THREE.SphereGeometry(1, 8, 8),
  sphereMid: new THREE.SphereGeometry(1, 12, 10),
  dodeca: new THREE.DodecahedronGeometry(1, 0),
  torus: new THREE.TorusGeometry(1, 0.13, 6, 22),
  torusThick: new THREE.TorusGeometry(1, 0.2, 8, 28),
  hexRingInner: new THREE.RingGeometry(0.42, 0.85, 6),
  hexRingOuter: new THREE.RingGeometry(0.92, 1.32, 6),
  spark: new THREE.BoxGeometry(0.15, 0.15, 0.38),
  boltCore: new THREE.CylinderGeometry(0.1, 0.14, 1.05, 6),
  boltHalo: new THREE.CylinderGeometry(0.22, 0.26, 1.3, 6),
  coneMissile: new THREE.ConeGeometry(0.14, 0.9, 6),
  nukeStem: new THREE.CylinderGeometry(0.95, 2.0, 7.8, 12),
  shard: new THREE.OctahedronGeometry(1, 0),
  debrisBox: new THREE.BoxGeometry(0.55, 0.25, 0.65),
  beamCyl: new THREE.CylinderGeometry(1, 1, 1, 12, 1, true),
};

export class VFXManager {
  constructor(scene, camera, onShake, onFloatingText, onScreenEffect = null) {
    this.scene = scene;
    this.camera = camera;
    this.onShake = onShake;
    this.onFloatingText = onFloatingText;
    this.onScreenEffect = onScreenEffect;
    this.activeEffects = [];

    // Pre-allocated pool of 2 PointLights permanently in the scene (intensity = 0 when idle).
    // Moving & pulsing existing lights NEVER triggers WebGL shader recompilation -> 0 stutter!
    this.flashPool = [0, 1].map(() => {
      const light = new THREE.PointLight(0xff9933, 0, 26);
      light.position.set(0, -50, 0);
      this.scene.add(light);
      return { light, timeLeft: 0, duration: 0.35, maxIntensity: 0 };
    });
    this.nextFlashIdx = 0;
  }

  triggerFlashLight(pos, color = 0xff9933, intensity = 38, distance = 24, duration = 0.36) {
    const slot = this.flashPool[this.nextFlashIdx];
    this.nextFlashIdx = (this.nextFlashIdx + 1) % this.flashPool.length;
    slot.light.color.setHex(color);
    slot.light.distance = distance;
    slot.light.position.copy(pos);
    slot.light.intensity = intensity;
    slot.maxIntensity = intensity;
    slot.duration = duration;
    slot.timeLeft = duration;
  }

  // Lightweight volumetric explosion: white-hot core + fireball + rising smoke + sparks + pooled flash!
  spawnExplosion(pos, color = 0xff7b29, scale = 1.0) {
    const group = new THREE.Group();
    group.position.copy(pos);

    this.triggerFlashLight(
      pos.clone().add(new THREE.Vector3(0, 0.9, 0)),
      color,
      34 * scale,
      18 * scale,
      0.32 + scale * 0.1
    );

    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1 });
    const core = new THREE.Mesh(GEO.sphereLow, coreMat);
    core.scale.setScalar(0.5 * scale);
    group.add(core);

    const fireMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 });
    const fireball = new THREE.Mesh(GEO.dodeca, fireMat);
    fireball.scale.setScalar(0.85 * scale);
    group.add(fireball);

    const ringMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.85 });
    const ring = new THREE.Mesh(GEO.torus, ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.scale.setScalar(0.95 * scale);
    group.add(ring);

    // 3 stylized rising dark smoke puffs (shared material + shared low-poly geo = tiny cost)
    const smokeMat = new THREE.MeshBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.62 });
    const smokes = [];
    for (let i = 0; i < 3; i++) {
      const sm = new THREE.Mesh(GEO.dodeca, smokeMat);
      sm.scale.setScalar(0.46 * scale);
      sm.position.set((Math.random() - 0.5) * 0.8 * scale, 0.25 * scale, (Math.random() - 0.5) * 0.8 * scale);
      sm.userData.vel = new THREE.Vector3(
        (Math.random() - 0.5) * 1.2 * scale,
        (1.7 + Math.random() * 1.6) * scale,
        (Math.random() - 0.5) * 1.2 * scale
      );
      group.add(sm);
      smokes.push(sm);
    }

    // 6 bright sparks sharing ONE material
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 1 });
    const sparks = [];
    const sparkCount = Math.min(8, Math.max(4, Math.floor(6 * scale)));
    for (let i = 0; i < sparkCount; i++) {
      const m = new THREE.Mesh(GEO.spark, sparkMat);
      m.scale.setScalar(scale);
      const theta = (i / sparkCount) * Math.PI * 2 + Math.random() * 0.5;
      const spd = (3.0 + Math.random() * 5.2) * scale;
      m.userData.vel = new THREE.Vector3(
        Math.cos(theta) * spd,
        (2.8 + Math.random() * 5.0) * scale,
        Math.sin(theta) * spd
      );
      group.add(m);
      sparks.push(m);
    }

    this.scene.add(group);
    const duration = 0.72 + scale * 0.18;
    let tElapsed = 0;

    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / duration);

        core.scale.setScalar(0.5 * scale * (1 + p * 1.8));
        coreMat.opacity = Math.max(0, 1 - p * 2.7);

        fireball.scale.setScalar(0.85 * scale * (1 + p * 2.2));
        fireball.rotation.y += dt * 2.6;
        fireMat.opacity = Math.max(0, (1 - p * 1.35) * 0.9);

        ring.scale.setScalar(0.95 * scale * (1 + p * 3.8));
        ringMat.opacity = Math.max(0, (1 - p * 1.25) * 0.85);

        smokeMat.opacity = Math.max(0, 0.62 * (1 - p));
        for (let i = 0; i < smokes.length; i++) {
          const sm = smokes[i];
          sm.position.addScaledVector(sm.userData.vel, dt);
          sm.scale.setScalar(0.46 * scale * (1 + p * 1.9));
        }

        sparkMat.opacity = Math.max(0, 1 - p * 1.15);
        for (let i = 0; i < sparks.length; i++) {
          const s = sparks[i];
          s.position.addScaledVector(s.userData.vel, dt);
          s.userData.vel.y -= 12 * dt;
        }

        if (p >= 1) {
          this.scene.remove(group);
          coreMat.dispose();
          fireMat.dispose();
          ringMat.dispose();
          smokeMat.dispose();
          sparkMat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  // Crisp 6-sided hexagonal shield surface impact ripple (ultra cheap: 2 flat rings + pooled flash!)
  spawnShieldImpact(hitPoint, normal, color = 0x38bdf8) {
    const group = new THREE.Group();
    group.position.copy(hitPoint);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    group.quaternion.copy(quat);

    const m1 = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.95 });
    const m2 = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.82 });
    const ring1 = new THREE.Mesh(GEO.hexRingInner, m1);
    const ring2 = new THREE.Mesh(GEO.hexRingOuter, m2);
    group.add(ring1, ring2);
    this.scene.add(group);
    this.triggerFlashLight(hitPoint, color, 26, 14, 0.28);

    let tElapsed = 0;
    const dur = 0.52;
    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / dur);
        ring1.scale.setScalar(1 + p * 3.0);
        m1.opacity = 1 - p;
        ring2.scale.setScalar(1 + p * 4.2);
        m2.opacity = (1 - p) * 0.82;
        if (p >= 1) {
          this.scene.remove(group);
          m1.dispose();
          m2.dispose();
          return false;
        }
        return true;
      },
    });
  }

  // Helper for lightweight throttled trail puff (shared geometry, auto-disposed material)
  spawnTrailPuff(pos, color, size = 0.15, life = 0.28, growRate = 1.8) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.68 });
    const puff = new THREE.Mesh(GEO.sphereLow, mat);
    puff.scale.setScalar(size);
    puff.position.copy(pos);
    this.scene.add(puff);

    let tElapsed = 0;
    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / life);
        mat.opacity = 0.68 * (1 - p);
        puff.scale.setScalar(size * (1 + p * growRate));
        if (p >= 1) {
          this.scene.remove(puff);
          mat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  // Directional plasma tracer shell with throttled trail & muzzle flash
  spawnCannonShell(start, end, color = 0x38bdf8, delay = 0, onHit = null) {
    let elapsed = -delay;
    const duration = 0.6;
    let shellGroup = null;
    let coreMat = null;
    let haloMat = null;
    let puffTimer = 0;

    const mid = start.clone().lerp(end, 0.5);
    mid.y += 10.5 + Math.random() * 4.5;
    const upAxis = new THREE.Vector3(0, 1, 0);

    this.activeEffects.push({
      update: (dt) => {
        elapsed += dt;
        if (elapsed < 0) return true;

        if (!shellGroup) {
          soundFX.playCannon();
          shellGroup = new THREE.Group();
          coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
          haloMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.68 });
          shellGroup.add(new THREE.Mesh(GEO.boltCore, coreMat), new THREE.Mesh(GEO.boltHalo, haloMat));
          shellGroup.position.copy(start);
          this.scene.add(shellGroup);
          this.spawnExplosion(start, 0xfbbf24, 0.4);
        }

        const p = Math.min(1, elapsed / duration);
        const inv = 1 - p;
        const nextPos = new THREE.Vector3(
          inv * inv * start.x + 2 * inv * p * mid.x + p * p * end.x,
          inv * inv * start.y + 2 * inv * p * mid.y + p * p * end.y,
          inv * inv * start.z + 2 * inv * p * mid.z + p * p * end.z
        );

        const dir = nextPos.clone().sub(shellGroup.position);
        if (dir.lengthSq() > 0.0001) {
          shellGroup.quaternion.setFromUnitVectors(upAxis, dir.normalize());
        }
        shellGroup.position.copy(nextPos);

        // Throttled contrail (max ~10 puffs per shell -> super light!)
        puffTimer += dt;
        if (puffTimer >= 0.065) {
          puffTimer = 0;
          this.spawnTrailPuff(nextPos, color, 0.14, 0.24, 1.4);
        }

        if (p >= 1) {
          this.scene.remove(shellGroup);
          coreMat.dispose();
          haloMat.dispose();
          soundFX.playExplosion(1.0);
          this.spawnExplosion(end, color, 1.0);
          this.onShake(0.28);
          if (onHit) onHit();
          return false;
        }
        return true;
      },
    });
  }

  // Smooth 3D curved banking Fighter Jet / Stealth Bomber (takeoff -> wide bank -> dive twin missiles -> pull-up!)
  spawnJetSortie({
    start,
    target,
    teamColor,
    facingDir,
    isStealth = false,
    intercepted = false,
    aaOrigin = null,
    delay = 0,
    onImpact = null,
  }) {
    let elapsed = -delay;
    const duration = intercepted ? 1.2 : 2.0;
    let jet = null;
    let firedBomb = false;
    let aaLaunched = false;
    let puffTimer = 0;

    const cruiseY = isStealth ? 13.5 : 11.2;
    const lateral = (Math.random() > 0.5 ? 1 : -1) * (9.5 + Math.random() * 8.5);

    // Compute true 3D horizontal forward & lateral basis so 4-corner diagonal raids fly naturally!
    const fwd = new THREE.Vector3(target.x - start.x, 0, target.z - start.z);
    if (fwd.lengthSq() < 0.01) fwd.set(facingDir || 1, 0, 0);
    fwd.normalize();
    const latVec = new THREE.Vector3(-fwd.z, 0, fwd.x);

    const curve = new THREE.CatmullRomCurve3([
      start.clone(),
      start.clone().addScaledVector(fwd, 8.5).addScaledVector(latVec, lateral * 0.45).add(new THREE.Vector3(0, 5.5, 0)),
      start.clone().lerp(target, 0.52).addScaledVector(latVec, lateral).add(new THREE.Vector3(0, cruiseY, 0)),
      target.clone().addScaledVector(fwd, -3.0).addScaledVector(latVec, lateral * 0.12).add(new THREE.Vector3(0, cruiseY * 0.65, 0)),
      target.clone().addScaledVector(fwd, 11.5).addScaledVector(latVec, -lateral * 0.85).add(new THREE.Vector3(0, cruiseY + 3.8, 0)),
      start.clone().addScaledVector(fwd, -4.0).addScaledVector(latVec, -lateral * 0.9).add(new THREE.Vector3(0, cruiseY + 1.5, 0)),
    ]);

    const worldUp = new THREE.Vector3(0, 1, 0);
    const turnCross = new THREE.Vector3();
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const rotMat = new THREE.Matrix4();

    this.activeEffects.push({
      update: (dt) => {
        elapsed += dt;
        if (elapsed < 0) return true;

        if (!jet) {
          soundFX.playJet();
          // V-Formation 3-Jet Squadron (1 Lead + 2 Wingmen) for grand 千軍萬馬 air raids!
          jet = new THREE.Group();
          const lead = createJetMesh(teamColor, 1, isStealth);
          lead.scale.setScalar(1.38);
          jet.add(lead);

          if (!isStealth) {
            [-1, 1].forEach((side) => {
              const wingman = createJetMesh(teamColor, 1, false);
              wingman.scale.setScalar(1.1);
              wingman.position.set(-1.9, -0.18, side * 2.3);
              jet.add(wingman);
            });
          }
          jet.position.copy(start);
          this.scene.add(jet);
        }

        const p = Math.min(1, elapsed / duration);
        const curveT = intercepted ? p * 0.46 : p;
        const pos = curve.getPoint(curveT);
        const forward = curve.getTangent(curveT).normalize();
        const nextTangent = curve.getTangent(Math.min(1, curveT + 0.04)).normalize();

        // Natural aerodynamic nose pitch + bank roll into the curve (costs microseconds!)
        turnCross.crossVectors(forward, nextTangent);
        const bankAngle = THREE.MathUtils.clamp(turnCross.y * 14, -1.05, 1.05);

        right.crossVectors(forward, worldUp).normalize();
        up.crossVectors(right, forward).normalize();

        rotMat.makeBasis(forward, up, right);
        jet.quaternion.setFromRotationMatrix(rotMat);
        jet.rotateX(bankAngle);
        jet.position.copy(pos);

        // Throttled glowing afterburner contrail (~15 puffs per second)
        puffTimer += dt;
        if (puffTimer >= 0.065) {
          puffTimer = 0;
          const tailPos = pos.clone().addScaledVector(forward, -0.95);
          this.spawnTrailPuff(
            tailPos,
            isStealth ? 0xc084fc : 0xfb923c,
            isStealth ? 0.12 : 0.15,
            0.32,
            1.6
          );
        }

        if (intercepted) {
          if (!aaLaunched && p > 0.35 && aaOrigin) {
            aaLaunched = true;
            this.spawnAAMissile(aaOrigin, curve.getPoint(0.46));
          }
          if (p >= 1) {
            this.scene.remove(jet);
            soundFX.playExplosion(1.25);
            this.spawnExplosion(pos, 0xf59e0b, 1.2);
            this.onFloatingText(pos, t('vfx.aaIntercept'), '#fbbf24');
            if (onImpact) onImpact();
            return false;
          }
          return true;
        }

        // Fire twin air-to-ground missiles at dive peak
        if (!firedBomb && curveT >= 0.53) {
          firedBomb = true;
          const m1 = pos.clone().addScaledVector(right, 0.52);
          const m2 = pos.clone().addScaledVector(right, -0.52);
          this.spawnCannonShell(
            m1,
            target.clone().add(new THREE.Vector3(0.4, 0, 0.4)),
            isStealth ? 0xc084fc : 0xf97316,
            0,
            onImpact
          );
          this.spawnCannonShell(
            m2,
            target.clone().add(new THREE.Vector3(-0.4, 0, -0.4)),
            isStealth ? 0xc084fc : 0xfbbf24,
            0.09
          );
        }

        if (p >= 1) {
          this.scene.remove(jet);
          return false;
        }
        return true;
      },
    });
  }

  spawnAAMissile(start, end) {
    let tElapsed = 0;
    let puffTimer = 0;
    const duration = 0.42;
    const mat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const missile = new THREE.Mesh(GEO.coneMissile, mat);
    missile.position.copy(start);
    this.scene.add(missile);

    const mid = start.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 2.0, (Math.random() - 0.5) * 2.2));
    const upAxis = new THREE.Vector3(0, 1, 0);

    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / duration);
        const inv = 1 - p;
        const prev = missile.position.clone();
        const nextPos = new THREE.Vector3(
          inv * inv * start.x + 2 * inv * p * mid.x + p * p * end.x,
          inv * inv * start.y + 2 * inv * p * mid.y + p * p * end.y,
          inv * inv * start.z + 2 * inv * p * mid.z + p * p * end.z
        );
        const dir = nextPos.clone().sub(prev);
        if (dir.lengthSq() > 0.0001) {
          missile.quaternion.setFromUnitVectors(upAxis, dir.normalize());
        }
        missile.position.copy(nextPos);

        puffTimer += dt;
        if (puffTimer >= 0.055) {
          puffTimer = 0;
          this.spawnTrailPuff(prev, 0xe2e8f0, 0.12, 0.28, 1.8);
        }

        if (p >= 1) {
          this.scene.remove(missile);
          mat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  spawnEmpWave(start, end, delay = 0, onHit = null) {
    let elapsed = -delay;
    const travelDur = 0.52;
    let bolt = null;
    let boltMat = null;

    this.activeEffects.push({
      update: (dt) => {
        elapsed += dt;
        if (elapsed < 0) return true;
        if (!bolt) {
          soundFX.playEmp();
          boltMat = new THREE.MeshBasicMaterial({ color: 0xe879f9 });
          bolt = new THREE.Mesh(GEO.sphereLow, boltMat);
          bolt.scale.setScalar(0.6);
          bolt.position.copy(start);
          this.scene.add(bolt);
          this.triggerFlashLight(start, 0xc084fc, 32, 16, 0.28);
        }
        const p = Math.min(1, elapsed / travelDur);
        bolt.position.lerpVectors(start, end, p);
        bolt.position.y += Math.sin(p * Math.PI) * 3.6;

        if (p >= 1) {
          this.scene.remove(bolt);
          boltMat.dispose();
          this.triggerFlashLight(end.clone().add(new THREE.Vector3(0, 2, 0)), 0xa855f7, 58, 26, 0.5);

          [0, 0.14].forEach((dOffset) => {
            const rMat = new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.95 });
            const ring = new THREE.Mesh(GEO.torus, rMat);
            ring.rotation.x = Math.PI / 2;
            ring.scale.setScalar(2.2);
            ring.position.copy(end).add(new THREE.Vector3(0, 1.4, 0));
            this.scene.add(ring);

            let rt = -dOffset;
            this.activeEffects.push({
              update: (dt2) => {
                rt += dt2;
                if (rt < 0) return true;
                const rp = Math.min(1, rt / 0.72);
                ring.scale.setScalar(2.2 * (1 + rp * 4.5));
                rMat.opacity = 1 - rp;
                if (rp >= 1) {
                  this.scene.remove(ring);
                  rMat.dispose();
                  return false;
                }
                return true;
              },
            });
          });

          this.onShake(0.45);
          if (onHit) onHit();
          return false;
        }
        return true;
      },
    });
  }

  // Lightweight cinematic ICBM Nuclear Strike (Full-screen klaxon alarm + white-out flash + towering mushroom cloud!)
  spawnNukeStrike(start, end, onImpact = null) {
    soundFX.playNukeSiren();
    if (this.onScreenEffect) this.onScreenEffect('nuke_alarm');
    this.spawnExplosion(start.clone().add(new THREE.Vector3(0, -0.5, 0)), 0xf97316, 1.5);

    const icbm = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.58, 3.8, 10),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.65, roughness: 0.3 })
    );
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(0.45, 1.35, 10),
      new THREE.MeshBasicMaterial({ color: 0xef4444 })
    );
    nose.position.y = 2.55;
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.62, 2.6, 8),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    flame.rotation.x = Math.PI;
    flame.position.y = -3.0;
    icbm.add(body, nose, flame);
    icbm.position.copy(start);
    this.scene.add(icbm);

    const curve = new THREE.CatmullRomCurve3([
      start.clone(),
      start.clone().add(new THREE.Vector3(0, 16, 0)),
      start.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 36, 0)),
      end.clone().add(new THREE.Vector3(0, 16, 0)),
      end.clone(),
    ]);

    const upAxis = new THREE.Vector3(0, 1, 0);
    let tElapsed = 0;
    let puffTimer = 0;
    const flightDur = 2.0;

    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / flightDur);
        const nextPos = curve.getPoint(p);
        const tangent = curve.getTangent(p).normalize();
        icbm.quaternion.setFromUnitVectors(upAxis, tangent);
        icbm.position.copy(nextPos);
        flame.scale.y = 0.85 + Math.random() * 0.65;

        puffTimer += dt;
        if (puffTimer >= 0.065) {
          puffTimer = 0;
          const tail = nextPos.clone().addScaledVector(tangent, -2.8);
          this.spawnTrailPuff(tail, Math.random() < 0.45 ? 0xf97316 : 0xcbd5e1, 0.52, 0.8, 1.9);
        }

        if (p >= 1) {
          this.scene.remove(icbm);
          soundFX.playExplosion(4.0);
          this.onShake(2.2);
          if (this.onScreenEffect) this.onScreenEffect('nuke_flash');
          this.spawnMushroomCloud(end);
          if (onImpact) onImpact();
          return false;
        }
        return true;
      },
    });
  }

  spawnMushroomCloud(pos) {
    const group = new THREE.Group();
    group.position.copy(pos);
    const S = 1.7; // Grand scale for 38x38 war continent!

    this.triggerFlashLight(pos.clone().add(new THREE.Vector3(0, 8, 0)), 0xfff7ed, 200, 110, 1.5);

    const flashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1 });
    const flash = new THREE.Mesh(GEO.sphereMid, flashMat);
    flash.scale.setScalar(2.8 * S);
    group.add(flash);

    const stemMat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.92 });
    const stem = new THREE.Mesh(GEO.nukeStem, stemMat);
    stem.position.y = 3.8 * S;
    group.add(stem);

    const capGroup = new THREE.Group();
    const mainCapMat = new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.92 });
    const mainCap = new THREE.Mesh(GEO.sphereMid, mainCapMat);
    mainCap.scale.set(5.2 * S, 2.6 * S, 5.2 * S);
    capGroup.add(mainCap);

    const innerCapMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.88 });
    const innerCap = new THREE.Mesh(GEO.sphereLow, innerCapMat);
    innerCap.scale.set(3.2 * S, 1.5 * S, 3.2 * S);
    innerCap.position.y = -0.35 * S;
    capGroup.add(innerCap);

    const collarMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7, transparent: true, opacity: 0.78 });
    const collar = new THREE.Mesh(GEO.torusThick, collarMat);
    collar.rotation.x = Math.PI / 2;
    collar.scale.setScalar(2.6 * S);
    collar.position.y = 4.4 * S;

    const shockMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.95 });
    const shockwave = new THREE.Mesh(GEO.torusThick, shockMat);
    shockwave.rotation.x = Math.PI / 2;
    shockwave.scale.setScalar(2.4 * S);
    shockwave.position.y = 0.8;

    group.add(collar, capGroup, shockwave);
    this.scene.add(group);

    let tElapsed = 0;
    const dur = 2.6;

    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / dur);
        flash.scale.setScalar(2.8 * S * (1 + p * 3.8));
        flashMat.opacity = Math.max(0, 1 - p * 3.0);

        const rise = Math.min(1, p * 2.0);
        const fade = Math.max(0, 1 - Math.max(0, (p - 0.38) / 0.62));

        stem.scale.set((0.55 + rise * 0.55) * S, rise * S, (0.55 + rise * 0.55) * S);
        stem.position.y = 3.8 * S * rise;
        stemMat.opacity = 0.92 * fade;

        capGroup.scale.setScalar(0.35 + rise * 1.0);
        capGroup.position.y = 2.2 * S + rise * 7.2 * S;
        capGroup.rotation.y += dt * 0.55;
        mainCapMat.opacity = 0.92 * fade;
        innerCapMat.opacity = 0.88 * fade;

        collar.scale.setScalar(2.6 * S * (0.7 + p * 2.0));
        collar.position.y = 2.5 * S + rise * 3.6 * S;
        collarMat.opacity = 0.78 * fade;

        shockwave.scale.setScalar(2.4 * S * (1 + p * 8.0));
        shockMat.opacity = Math.max(0, 1 - p * 1.3);

        if (p >= 1) {
          this.scene.remove(group);
          flashMat.dispose();
          stemMat.dispose();
          mainCapMat.dispose();
          innerCapMat.dispose();
          collarMat.dispose();
          shockMat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  spawnShieldPulse(basePos, color = 0x38bdf8) {
    soundFX.playShield();
    this.triggerFlashLight(basePos.clone().add(new THREE.Vector3(0, 3, 0)), color, 45, 36, 0.5);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 });
    const ring = new THREE.Mesh(GEO.torus, mat);
    ring.rotation.x = Math.PI / 2;
    ring.scale.setScalar(23.5);
    ring.position.set(basePos.x, 0.5, basePos.z);
    this.scene.add(ring);

    let tElapsed = 0;
    const dur = 0.78;
    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / dur);
        ring.position.y = 0.5 + p * 12.0;
        const s = Math.cos(p * Math.PI * 0.48);
        ring.scale.setScalar(23.5 * Math.max(0.15, s));
        mat.opacity = 1 - p;
        if (p >= 1) {
          this.scene.remove(ring);
          mat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  // Jagged 3D Ion Storm Lightning Bolt striking from sky to battlefield!
  spawnLightningBolt(x, z) {
    soundFX.playThunder();
    const pts = [];
    let cx = x;
    let cz = z;
    for (let i = 0; i <= 8; i++) {
      const y = 46 * (1 - i / 8);
      if (i > 0 && i < 8) {
        cx += (Math.random() - 0.5) * 4.5;
        cz += (Math.random() - 0.5) * 4.5;
      }
      pts.push(new THREE.Vector3(cx, y, cz));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color: 0xe9d5ff, transparent: true, opacity: 1 });
    const bolt = new THREE.Line(geo, mat);
    this.scene.add(bolt);
    this.triggerFlashLight(new THREE.Vector3(cx, 12, cz), 0xc084fc, 90, 55, 0.35);

    let tElapsed = 0;
    const dur = 0.32;
    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        mat.opacity = Math.max(0, 1 - tElapsed / dur);
        if (tElapsed >= dur) {
          this.scene.remove(bolt);
          geo.dispose();
          mat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  // Mass Infantry Drop-Pod Assault: 6 visible 3D little soldiers run forward & unleash rapid laser rifle crossfire!
  spawnTroopDropAssault({ start, target, teamColor, facingDir, delay = 0, onImpact = null }) {
    let elapsed = -delay;
    const dropDur = 0.65;
    const fightDur = 1.05;
    let pod = null;
    let podMat = null;
    let squadGroup = null;
    let landed = false;
    let burstTimer = 0;

    // Omnidirectional forward vector so drop-pod squads charge straight toward ANY enemy corner!
    const fwd = new THREE.Vector3(target.x - start.x, 0, target.z - start.z);
    if (fwd.lengthSq() < 0.01) fwd.set(facingDir || 1, 0, 0);
    fwd.normalize();
    const latVec = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const yawAngle = Math.atan2(-fwd.z, fwd.x);

    const lz = target
      .clone()
      .addScaledVector(fwd, -4.5)
      .addScaledVector(latVec, (Math.random() - 0.5) * 4.5)
      .add(new THREE.Vector3(0, 0.25, 0));
    const mid = start.clone().lerp(lz, 0.5);
    mid.y += 15.0;
    const upAxis = new THREE.Vector3(0, 1, 0);

    this.activeEffects.push({
      update: (dt) => {
        elapsed += dt;
        if (elapsed < 0) return true;

        if (!pod && !landed) {
          soundFX.playCannon();
          podMat = new THREE.MeshStandardMaterial({
            color: 0x334155,
            emissive: teamColor,
            emissiveIntensity: 0.7,
            metalness: 0.7,
            roughness: 0.3,
          });
          pod = new THREE.Mesh(GEO.dodeca, podMat);
          pod.scale.set(0.65, 1.05, 0.65);
          pod.position.copy(start);
          this.scene.add(pod);
        }

        if (!landed) {
          const p = Math.min(1, elapsed / dropDur);
          const inv = 1 - p;
          pod.position.set(
            inv * inv * start.x + 2 * inv * p * mid.x + p * p * lz.x,
            inv * inv * start.y + 2 * inv * p * mid.y + p * p * lz.y,
            inv * inv * start.z + 2 * inv * p * mid.z + p * p * lz.z
          );
          if (p >= 1) {
            landed = true;
            this.scene.remove(pod);
            podMat.dispose();
            pod = null;

            this.spawnExplosion(lz, teamColor, 0.75);
            squadGroup = new THREE.Group();
            squadGroup.position.copy(lz);
            squadGroup.rotation.y = yawAngle;
            // Deploy 6 visible little 3D soldiers charging out in a combat spread!
            [-2.2, -1.3, -0.45, 0.45, 1.3, 2.2].forEach((zOff, i) => {
              const tr = createSoldierMesh(teamColor, 1);
              tr.position.set(i % 2 === 0 ? -0.6 : 0.4, 0, zOff);
              squadGroup.add(tr);
            });
            this.scene.add(squadGroup);
          }
          return true;
        }

        const ft = elapsed - dropDur;
        // Charge forward along true target direction with swinging running legs!
        squadGroup.position.addScaledVector(fwd, dt * 2.4);
        squadGroup.children.forEach((tr, i) => {
          const stride = Math.sin(ft * 18 + i * 1.4);
          tr.position.y = Math.abs(stride) * 0.16;
          if (tr.userData.leftLeg) tr.userData.leftLeg.rotation.z = stride * 0.65;
          if (tr.userData.rightLeg) tr.userData.rightLeg.rotation.z = -stride * 0.65;
        });

        // Rapid laser rifle crossfire volleys!
        burstTimer += dt;
        if (burstTimer >= 0.11 && ft < fightDur - 0.12) {
          burstTimer = 0;
          if (Math.random() < 0.45) soundFX.playLaserRifle();
          const shooter = squadGroup.children[Math.floor(Math.random() * squadGroup.children.length)];
          const shotStart = shooter
            .getWorldPosition(new THREE.Vector3())
            .addScaledVector(fwd, 0.5)
            .add(new THREE.Vector3(0, 0.7, 0));
          const shotEnd = target.clone().add(
            new THREE.Vector3((Math.random() - 0.5) * 2.2, 0.7 + Math.random() * 1.8, (Math.random() - 0.5) * 2.2)
          );
          const dir = shotEnd.clone().sub(shotStart);
          const dist = dir.length();
          const laserMat = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 0.95 });
          const laser = new THREE.Mesh(GEO.boltCore, laserMat);
          laser.scale.set(0.75, dist / 1.05, 0.75);
          laser.position.copy(shotStart).lerp(shotEnd, 0.5);
          laser.quaternion.setFromUnitVectors(upAxis, dir.normalize());
          this.scene.add(laser);

          let lt = 0;
          this.activeEffects.push({
            update: (dt2) => {
              lt += dt2;
              laserMat.opacity = Math.max(0, 1 - lt / 0.14);
              if (lt >= 0.14) {
                this.scene.remove(laser);
                laserMat.dispose();
                return false;
              }
              return true;
            },
          });
        }

        if (ft >= fightDur) {
          soundFX.playExplosion(0.95);
          this.spawnExplosion(target, teamColor, 1.0);
          this.scene.remove(squadGroup);
          if (onImpact) onImpact();
          return false;
        }
        return true;
      },
    });
  }

  // Dramatic 3D Shield Shatter: 22 translucent energy shards burst outward from the dome + shockwave ring!
  spawnShieldShatter(center, color = 0x38bdf8) {
    soundFX.playShieldShatter();
    this.onShake(0.85);
    this.triggerFlashLight(center.clone().add(new THREE.Vector3(0, 6, 0)), color, 80, 48, 0.55);

    const group = new THREE.Group();
    group.position.copy(center);

    const shardMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const shards = [];
    for (let i = 0; i < 22; i++) {
      const m = new THREE.Mesh(GEO.shard, shardMat);
      const theta = (i / 22) * Math.PI * 2 + Math.random() * 0.25;
      const elev = 0.15 + Math.random() * 0.85;
      const r = 22.5;
      m.position.set(
        Math.cos(theta) * r * Math.cos(elev),
        Math.sin(elev) * r * 0.52,
        Math.sin(theta) * r * Math.cos(elev)
      );
      m.scale.set(1.3 + Math.random() * 1.1, 0.35, 1.3 + Math.random() * 1.1);
      m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      m.userData.vel = m.position
        .clone()
        .normalize()
        .multiplyScalar(14 + Math.random() * 14)
        .add(new THREE.Vector3(0, 4 + Math.random() * 6, 0));
      m.userData.rot = new THREE.Vector3(
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9
      );
      group.add(m);
      shards.push(m);
    }

    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 });
    const ring = new THREE.Mesh(GEO.torusThick, ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.scale.setScalar(22.0);
    group.add(ring);

    this.scene.add(group);
    let tElapsed = 0;
    const dur = 1.05;
    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / dur);
        shardMat.opacity = Math.max(0, (1 - p) * 0.92);
        ring.scale.setScalar(22.0 + p * 18.0);
        ringMat.opacity = Math.max(0, 1 - p * 1.6);

        for (let i = 0; i < shards.length; i++) {
          const s = shards[i];
          s.position.addScaledVector(s.userData.vel, dt);
          s.userData.vel.y -= 18 * dt;
          s.rotation.x += s.userData.rot.x * dt;
          s.rotation.y += s.userData.rot.y * dt;
          s.rotation.z += s.userData.rot.z * dt;
        }
        if (p >= 1) {
          this.scene.remove(group);
          shardMat.dispose();
          ringMat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  // Building collapse with flying steel plates + Reactor plasma burst / Nuke secondary mini-mushroom!
  spawnBuildingCollapse(pos, type, teamColor = 0xf97316) {
    const isReactor = type === 'reactor';
    const isSuper = type === 'nuke' || type === 'ionCannon';

    if (isReactor) {
      this.spawnExplosion(pos.clone().add(new THREE.Vector3(0, 1.4, 0)), 0x38bdf8, 1.75);
      soundFX.playEmp();
    } else if (isSuper) {
      this.spawnMushroomCloud(pos.clone(), 0.72);
      soundFX.playExplosion(2.0);
    } else {
      this.spawnExplosion(pos.clone().add(new THREE.Vector3(0, 1.1, 0)), 0xf97316, 1.25);
    }

    const group = new THREE.Group();
    group.position.copy(pos);
    const steelMat = new THREE.MeshBasicMaterial({ color: 0x475569, transparent: true, opacity: 0.95 });
    const emberMat = new THREE.MeshBasicMaterial({ color: isReactor ? 0x38bdf8 : teamColor, transparent: true, opacity: 1 });
    const chunks = [];
    for (let i = 0; i < 7; i++) {
      const m = new THREE.Mesh(GEO.debrisBox, i % 3 === 0 ? emberMat : steelMat);
      m.position.set((Math.random() - 0.5) * 1.2, 0.6, (Math.random() - 0.5) * 1.2);
      const ang = (i / 7) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 4.5 + Math.random() * 6.5;
      m.userData.vel = new THREE.Vector3(Math.cos(ang) * spd, 5.5 + Math.random() * 5.5, Math.sin(ang) * spd);
      m.userData.rot = new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
      group.add(m);
      chunks.push(m);
    }
    this.scene.add(group);

    let tElapsed = 0;
    const dur = 0.92;
    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / dur);
        steelMat.opacity = Math.max(0, 1 - p * 1.15);
        emberMat.opacity = Math.max(0, 1 - p * 1.25);
        for (let i = 0; i < chunks.length; i++) {
          const c = chunks[i];
          c.position.addScaledVector(c.userData.vel, dt);
          c.userData.vel.y -= 17 * dt;
          c.rotation.x += c.userData.rot.x * dt;
          c.rotation.y += c.userData.rot.y * dt;
        }
        if (p >= 1) {
          this.scene.remove(group);
          steelMat.dispose();
          emberMat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  // Flag snapped & launched spinning into the sky!
  spawnFlagSnap(pos, teamColor) {
    this.spawnExplosion(pos.clone().add(new THREE.Vector3(0, 2.0, 0)), 0xf97316, 1.1);
    const group = new THREE.Group();
    group.position.copy(pos).add(new THREE.Vector3(0, 2.4, 0));
    const poleMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 1 });
    const clothMat = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 1 });
    const pole = new THREE.Mesh(GEO.boltCore, poleMat);
    pole.scale.set(0.7, 2.2, 0.7);
    const cloth = new THREE.Mesh(GEO.debrisBox, clothMat);
    cloth.scale.set(2.4, 3.2, 0.25);
    cloth.position.set(0.8, 0.7, 0);
    group.add(pole, cloth);
    this.scene.add(group);

    const vel = new THREE.Vector3((Math.random() - 0.5) * 9, 13.5, (Math.random() - 0.5) * 9);
    let tElapsed = 0;
    const dur = 1.05;
    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / dur);
        group.position.addScaledVector(vel, dt);
        vel.y -= 20 * dt;
        group.rotation.x += dt * 8.5;
        group.rotation.z += dt * 6.5;
        poleMat.opacity = Math.max(0, 1 - p * 1.15);
        clothMat.opacity = Math.max(0, 1 - p * 1.15);
        if (p >= 1) {
          this.scene.remove(group);
          poleMat.dispose();
          clothMat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  // Core Monolith (天/下/太/平) shattered into glowing stone chunks!
  spawnGlyphShatter(pos, teamColor) {
    soundFX.playCrumble();
    this.onShake(0.95);
    this.spawnExplosion(pos.clone().add(new THREE.Vector3(0, 1.8, 0)), 0xef4444, 1.75);

    const group = new THREE.Group();
    group.position.copy(pos).add(new THREE.Vector3(0, 1.6, 0));
    const stoneMat = new THREE.MeshBasicMaterial({ color: 0x334155, transparent: true, opacity: 1 });
    const glowMat = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 1 });
    const pieces = [];
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(GEO.dodeca, i % 2 === 0 ? glowMat : stoneMat);
      m.scale.setScalar(0.42 + Math.random() * 0.38);
      const ang = (i / 10) * Math.PI * 2;
      const spd = 6 + Math.random() * 7;
      m.userData.vel = new THREE.Vector3(Math.cos(ang) * spd, 6 + Math.random() * 7, Math.sin(ang) * spd);
      group.add(m);
      pieces.push(m);
    }
    this.scene.add(group);

    let tElapsed = 0;
    const dur = 1.15;
    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / dur);
        stoneMat.opacity = Math.max(0, 1 - p);
        glowMat.opacity = Math.max(0, 1 - p);
        for (let i = 0; i < pieces.length; i++) {
          const pc = pieces[i];
          pc.position.addScaledVector(pc.userData.vel, dt);
          pc.userData.vel.y -= 17 * dt;
          pc.rotation.x += dt * 6;
          pc.rotation.y += dt * 7;
        }
        if (p >= 1) {
          this.scene.remove(group);
          stoneMat.dispose();
          glowMat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  // Mid-air Anti-Ballistic Missile (ABM) intercepting an incoming ICBM!
  spawnAbmIntercept(nukeStart, abmStart, defCenter, onIntercepted = null) {
    soundFX.playNukeSiren();
    if (this.onScreenEffect) this.onScreenEffect('nuke_alarm');

    const meetPoint = nukeStart.clone().lerp(defCenter, 0.72);
    meetPoint.y = 26;

    const nukeMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const nukeMesh = new THREE.Mesh(GEO.coneMissile, nukeMat);
    nukeMesh.scale.setScalar(2.4);
    nukeMesh.position.copy(nukeStart);
    this.scene.add(nukeMesh);

    const abmMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const abmMesh = new THREE.Mesh(GEO.coneMissile, abmMat);
    abmMesh.scale.setScalar(2.1);
    abmMesh.position.copy(abmStart);
    abmMesh.visible = false;
    this.scene.add(abmMesh);

    const nukeMid = nukeStart.clone().lerp(meetPoint, 0.5).add(new THREE.Vector3(0, 14, 0));
    const upAxis = new THREE.Vector3(0, 1, 0);
    let tElapsed = 0;
    let puffTimer = 0;
    const dur = 1.45;

    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / dur);
        const inv = 1 - p;

        const prevN = nukeMesh.position.clone();
        nukeMesh.position.set(
          inv * inv * nukeStart.x + 2 * inv * p * nukeMid.x + p * p * meetPoint.x,
          inv * inv * nukeStart.y + 2 * inv * p * nukeMid.y + p * p * meetPoint.y,
          inv * inv * nukeStart.z + 2 * inv * p * nukeMid.z + p * p * meetPoint.z
        );
        const ndir = nukeMesh.position.clone().sub(prevN);
        if (ndir.lengthSq() > 0.0001) nukeMesh.quaternion.setFromUnitVectors(upAxis, ndir.normalize());

        // Launch ABM interceptor halfway through flight
        if (p >= 0.4) {
          if (!abmMesh.visible) {
            abmMesh.visible = true;
            soundFX.playJet();
          }
          const ap = (p - 0.4) / 0.6;
          const prevA = abmMesh.position.clone();
          abmMesh.position.lerpVectors(abmStart, meetPoint, ap);
          abmMesh.position.y += Math.sin(ap * Math.PI) * 4;
          const adir = abmMesh.position.clone().sub(prevA);
          if (adir.lengthSq() > 0.0001) abmMesh.quaternion.setFromUnitVectors(upAxis, adir.normalize());
        }

        puffTimer += dt;
        if (puffTimer >= 0.065) {
          puffTimer = 0;
          this.spawnTrailPuff(nukeMesh.position, 0xfb923c, 0.25, 0.35, 1.5);
          if (abmMesh.visible) this.spawnTrailPuff(abmMesh.position, 0x38bdf8, 0.22, 0.3, 1.4);
        }

        if (p >= 1) {
          this.scene.remove(nukeMesh, abmMesh);
          nukeMat.dispose();
          abmMat.dispose();
          soundFX.playExplosion(2.1);
          this.onShake(1.0);
          this.spawnExplosion(meetPoint, 0x38bdf8, 2.5);
          this.spawnExplosion(meetPoint, 0xfacc15, 1.8);
          this.onFloatingText(meetPoint, t('vfx.abmIntercept'), '#38bdf8');
          if (onIntercepted) onIntercepted();
          return false;
        }
        return true;
      },
    });
  }

  // Towering Sky-to-Ground Orbital Ion Cannon Beam!
  spawnOrbitalBeam(targetPos, onImpact = null) {
    soundFX.playOrbitalBeam();
    const group = new THREE.Group();
    group.position.copy(targetPos);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.9,
    });

    const coreBeam = new THREE.Mesh(GEO.beamCyl, coreMat);
    coreBeam.scale.set(1.1, 95, 1.1);
    coreBeam.position.y = 47.5;

    const outerBeam = new THREE.Mesh(GEO.beamCyl, outerMat);
    outerBeam.scale.set(2.8, 95, 2.8);
    outerBeam.position.y = 47.5;

    const targetRing = new THREE.Mesh(GEO.torusThick, ringMat);
    targetRing.rotation.x = Math.PI / 2;
    targetRing.position.y = 0.6;
    targetRing.scale.setScalar(8.5);

    group.add(coreBeam, outerBeam, targetRing);
    this.scene.add(group);

    let tElapsed = 0;
    let struck = false;
    const dur = 1.45;

    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;
        const p = Math.min(1, tElapsed / dur);

        if (p < 0.35) {
          // Charge lock-on phase: contracting orbital ring
          const cp = p / 0.35;
          targetRing.scale.setScalar(8.5 - cp * 5.8);
          targetRing.rotation.z += dt * 5;
          outerMat.opacity = cp * 0.25;
        } else {
          // Full orbital plasma discharge!
          if (!struck) {
            struck = true;
            this.onShake(1.35);
            this.triggerFlashLight(targetPos.clone().add(new THREE.Vector3(0, 6, 0)), 0x38bdf8, 120, 56, 0.75);
            this.spawnExplosion(targetPos.clone().add(new THREE.Vector3(0, 1.5, 0)), 0x38bdf8, 2.2);
            if (onImpact) onImpact();
          }
          const fp = (p - 0.35) / 0.65;
          const beamWidth = Math.max(0.05, 1 - fp * 0.85);
          coreBeam.scale.set(1.3 * beamWidth, 95, 1.3 * beamWidth);
          outerBeam.scale.set(3.2 * beamWidth, 95, 3.2 * beamWidth);
          coreMat.opacity = Math.max(0, 1 - fp * 1.1);
          outerMat.opacity = Math.max(0, (1 - fp) * 0.68);
          targetRing.scale.setScalar(2.7 + fp * 12.0);
          ringMat.opacity = Math.max(0, 1 - fp * 1.3);
        }

        if (p >= 1) {
          this.scene.remove(group);
          coreMat.dispose();
          outerMat.dispose();
          ringMat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  // Epic multi-stage fortress annihilation animation (uses shared GEO + pooled PointLight = 60 FPS!).
  // Calls onSwapToWreckage() right inside the white-hot core detonation flash so intact base swaps cleanly to wreckage.
  spawnBaseElimination(centerPos, teamColor = 0xfb7185, onSwapToWreckage = null) {
    const chainOffsets = [
      { t: 0.04, x: -7.5, z: -5.5, s: 1.55, col: 0xff7b29 },
      { t: 0.24, x: 8.2, z: 4.8, s: 1.75, col: teamColor },
      { t: 0.44, x: -4.2, z: 7.4, s: 1.85, col: 0xf97316 },
      { t: 0.64, x: 5.8, z: -6.8, s: 2.0, col: teamColor },
      { t: 0.8, x: 0.0, z: 0.0, s: 2.35, col: 0xfef08a },
    ];
    let chainIdx = 0;
    let climaxFired = false;
    let tElapsed = 0;
    const climaxTime = 0.92;
    const totalDur = 2.75;

    const climaxGroup = new THREE.Group();
    climaxGroup.position.copy(centerPos);
    climaxGroup.visible = false;

    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1 });
    const core = new THREE.Mesh(GEO.sphereMid, coreMat);
    climaxGroup.add(core);

    const plasmaMat = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 0.88 });
    const plasma = new THREE.Mesh(GEO.dodeca, plasmaMat);
    climaxGroup.add(plasma);

    const pillarMat = new THREE.MeshBasicMaterial({
      color: teamColor,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pillar = new THREE.Mesh(GEO.beamCyl, pillarMat);
    pillar.position.y = 48;
    climaxGroup.add(pillar);

    const ring1Mat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.95 });
    const ring1 = new THREE.Mesh(GEO.torusThick, ring1Mat);
    ring1.rotation.x = Math.PI / 2;
    ring1.position.y = 0.8;
    climaxGroup.add(ring1);

    const ring2Mat = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 0.85 });
    const ring2 = new THREE.Mesh(GEO.torus, ring2Mat);
    ring2.rotation.x = Math.PI / 2;
    ring2.position.y = 2.2;
    climaxGroup.add(ring2);

    // 20 flying charred hull chunks & faction shards (2 shared materials = ultra-cheap!)
    const steelMat = new THREE.MeshBasicMaterial({ color: 0x334155, transparent: true, opacity: 1 });
    const emberMat = new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 1 });
    const debris = [];
    for (let i = 0; i < 20; i++) {
      const isEmber = i % 3 === 0;
      const chunk = new THREE.Mesh(isEmber ? GEO.shard : GEO.debrisBox, isEmber ? emberMat : steelMat);
      const sc = isEmber ? 0.75 + Math.random() * 0.75 : 1.15 + Math.random() * 1.45;
      chunk.scale.setScalar(sc);
      const ang = (i / 20) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = 8.5 + Math.random() * 14.5;
      chunk.position.set(Math.cos(ang) * 2.5, 1.0 + Math.random() * 2.2, Math.sin(ang) * 2.5);
      chunk.userData.vel = new THREE.Vector3(Math.cos(ang) * spd, 11 + Math.random() * 14, Math.sin(ang) * spd);
      chunk.userData.rot = new THREE.Vector3(
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9
      );
      climaxGroup.add(chunk);
      debris.push(chunk);
    }

    // 5 rising aftermath smoke clouds
    const smokeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.78 });
    const smokes = [];
    for (let i = 0; i < 5; i++) {
      const sm = new THREE.Mesh(GEO.dodeca, smokeMat);
      sm.scale.setScalar(2.4 + Math.random() * 1.4);
      sm.position.set((Math.random() - 0.5) * 9, 1.5, (Math.random() - 0.5) * 9);
      sm.userData.vel = new THREE.Vector3(
        (Math.random() - 0.5) * 2.5,
        4.2 + Math.random() * 3.8,
        (Math.random() - 0.5) * 2.5
      );
      climaxGroup.add(sm);
      smokes.push(sm);
    }

    this.scene.add(climaxGroup);

    this.activeEffects.push({
      update: (dt) => {
        tElapsed += dt;

        // Stage 1: Chain-reaction explosions ripping across the fortress
        while (chainIdx < chainOffsets.length && tElapsed >= chainOffsets[chainIdx].t) {
          const c = chainOffsets[chainIdx++];
          const p = centerPos.clone().add(new THREE.Vector3(c.x, 1.2, c.z));
          this.spawnExplosion(p, c.col, c.s);
          this.onShake(0.45 + chainIdx * 0.16);
        }

        // Stage 2: Climax core annihilation + instant swap to lightweight wreckage!
        if (tElapsed >= climaxTime) {
          if (!climaxFired) {
            climaxFired = true;
            climaxGroup.visible = true;
            this.onShake(2.15);
            this.triggerFlashLight(
              centerPos.clone().add(new THREE.Vector3(0, 7, 0)),
              teamColor,
              155,
              75,
              1.05
            );
            if (this.onScreenEffect) this.onScreenEffect('elim_flash');
            if (onSwapToWreckage) onSwapToWreckage();
          }

          const cp = Math.min(1, (tElapsed - climaxTime) / (totalDur - climaxTime));
          const easeOut = 1 - Math.pow(1 - cp, 3);

          core.scale.setScalar(1.8 + easeOut * 11.5);
          coreMat.opacity = Math.max(0, 1 - cp * 2.4);

          plasma.scale.setScalar(2.4 + easeOut * 16.5);
          plasma.rotation.y += dt * 1.6;
          plasmaMat.opacity = Math.max(0, (1 - cp * 1.35) * 0.85);

          const beamW = Math.max(0.15, (1 - cp) * 5.2);
          pillar.scale.set(beamW, 98, beamW);
          pillarMat.opacity = Math.max(0, (1 - cp * 1.25) * 0.85);

          ring1.scale.setScalar(2.2 + easeOut * 28.0);
          ring1Mat.opacity = Math.max(0, 1 - cp * 1.3);

          ring2.scale.setScalar(1.8 + easeOut * 23.0);
          ring2Mat.opacity = Math.max(0, (1 - cp * 1.15) * 0.85);

          for (let i = 0; i < debris.length; i++) {
            const d = debris[i];
            d.position.addScaledVector(d.userData.vel, dt);
            d.userData.vel.y -= 18 * dt;
            d.rotation.x += d.userData.rot.x * dt;
            d.rotation.y += d.userData.rot.y * dt;
            d.rotation.z += d.userData.rot.z * dt;
          }
          steelMat.opacity = Math.max(0, 1 - Math.max(0, cp - 0.45) * 2.1);
          emberMat.opacity = Math.max(0, 1 - cp * 1.3);

          for (let i = 0; i < smokes.length; i++) {
            const sm = smokes[i];
            sm.position.addScaledVector(sm.userData.vel, dt);
            sm.scale.multiplyScalar(1 + dt * 0.55);
          }
          smokeMat.opacity = Math.max(0, (1 - cp) * 0.72);
        }

        if (tElapsed >= totalDur) {
          this.scene.remove(climaxGroup);
          coreMat.dispose();
          plasmaMat.dispose();
          pillarMat.dispose();
          ring1Mat.dispose();
          ring2Mat.dispose();
          steelMat.dispose();
          emberMat.dispose();
          smokeMat.dispose();
          return false;
        }
        return true;
      },
    });
  }

  update(dt) {
    // Decay pooled flash lights smoothly
    for (let i = 0; i < this.flashPool.length; i++) {
      const slot = this.flashPool[i];
      if (slot.timeLeft > 0) {
        slot.timeLeft = Math.max(0, slot.timeLeft - dt);
        const ratio = slot.timeLeft / slot.duration;
        slot.light.intensity = slot.maxIntensity * ratio * ratio;
      }
    }
    // Snapshot current queue so child VFX spawned inside update() are preserved & updated cleanly
    const current = this.activeEffects;
    this.activeEffects = [];
    for (let i = 0; i < current.length; i++) {
      if (current[i].update(dt)) {
        this.activeEffects.push(current[i]);
      }
    }
  }
}
