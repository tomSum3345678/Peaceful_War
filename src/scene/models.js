import * as THREE from 'three';

// Generate crisp glowing calligraphic monolith texture for 天 / 下 / 太 / 平
export function createCharTexture(char, accentHex, destroyed = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');

  // Background metallic tablet
  const grad = ctx.createLinearGradient(0, 0, 0, 384);
  if (destroyed) {
    grad.addColorStop(0, '#1e2028');
    grad.addColorStop(1, '#0d0e12');
  } else {
    grad.addColorStop(0, '#122238');
    grad.addColorStop(1, '#0a1220');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 384);

  // Subtle circuit grid
  ctx.strokeStyle = destroyed ? 'rgba(255,80,80,0.12)' : 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 2;
  for (let y = 24; y < 384; y += 32) {
    ctx.beginPath();
    ctx.moveTo(16, y);
    ctx.lineTo(240, y);
    ctx.stroke();
  }

  // Border frame
  ctx.strokeStyle = destroyed ? '#443333' : accentHex;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 228, 356);

  // Corner accents
  ctx.fillStyle = destroyed ? '#553333' : accentHex;
  const c = 22;
  ctx.fillRect(10, 10, c, 6);
  ctx.fillRect(10, 10, 6, c);
  ctx.fillRect(246 - c, 10, c, 6);
  ctx.fillRect(240, 10, 6, c);
  ctx.fillRect(10, 368, c, 6);
  ctx.fillRect(10, 374 - c, 6, c);
  ctx.fillRect(246 - c, 368, c, 6);
  ctx.fillRect(240, 374 - c, 6, c);

  // Character glyph
  ctx.save();
  ctx.font = '900 165px "Noto Sans TC", "PingFang HK", "Microsoft JhengHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (!destroyed) {
    ctx.shadowColor = accentHex;
    ctx.shadowBlur = 28;
    ctx.fillStyle = '#ffffff';
  } else {
    ctx.fillStyle = '#474752';
  }
  ctx.fillText(char, 128, 196);
  ctx.restore();

  // Crack lines when destroyed
  if (destroyed) {
    ctx.strokeStyle = '#ff3b3b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(45, 70);
    ctx.lineTo(118, 175);
    ctx.lineTo(95, 225);
    ctx.lineTo(205, 310);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createBasePlatform(teamColor, accentHex) {
  const group = new THREE.Group();

  // Main fortified hexagonal/octagonal citadel platform
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x1a2232,
    roughness: 0.55,
    metalness: 0.65,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: teamColor,
    emissive: teamColor,
    emissiveIntensity: 0.55,
    roughness: 0.3,
    metalness: 0.8,
  });
  const deckMat = new THREE.MeshStandardMaterial({
    color: 0x111927,
    roughness: 0.7,
    metalness: 0.4,
  });

  // Giant 38 x 38 fortified floating war continent (60-slot mega-citadel!)
  const slab = new THREE.Mesh(new THREE.BoxGeometry(38.0, 2.0, 38.0), baseMat);
  slab.position.y = -1.0;
  slab.receiveShadow = true;
  slab.castShadow = true;
  group.add(slab);

  // Tapered armored underbelly
  const belly = new THREE.Mesh(new THREE.CylinderGeometry(22.5, 10.5, 4.8, 8), baseMat);
  belly.position.y = -4.2;
  belly.rotation.y = Math.PI / 8;
  group.add(belly);

  // Glowing hover thruster core underneath
  const thruster = new THREE.Mesh(
    new THREE.CylinderGeometry(6.5, 4.0, 0.8, 16),
    new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 0.65 })
  );
  thruster.position.y = -6.8;
  group.add(thruster);

  // Inner citadel deck
  const innerDeck = new THREE.Mesh(new THREE.BoxGeometry(36.6, 0.16, 36.6), deckMat);
  innerDeck.position.y = 0.05;
  innerDeck.receiveShadow = true;
  group.add(innerDeck);

  // Armored corner bastion pillars (gives real Red Alert / AoE fortress silhouette!)
  [
    [-18.6, -18.6],
    [18.6, -18.6],
    [-18.6, 18.6],
    [18.6, 18.6],
  ].forEach(([cx, cz]) => {
    const bastion = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.6, 2.4), baseMat);
    bastion.position.set(cx, 0.6, cz);
    group.add(bastion);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.25, 2.5), trimMat);
    cap.position.set(cx, 1.95, cz);
    group.add(cap);
  });

  // Glowing perimeter walls
  const edges = [
    [0, 0.16, 18.9, 38.0, 0.22, 0.36],
    [0, 0.16, -18.9, 38.0, 0.22, 0.36],
    [18.9, 0.16, 0, 0.36, 0.22, 38.0],
    [-18.9, 0.16, 0, 0.36, 0.22, 38.0],
  ];
  edges.forEach(([x, y, z, w, h, d]) => {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), trimMat);
    bar.position.set(x, y, z);
    group.add(bar);
  });

  // Illuminated tactical cross-roads leading out from the central citadel
  const roadMat = new THREE.MeshBasicMaterial({
    color: teamColor,
    transparent: true,
    opacity: 0.16,
  });
  const roadX = new THREE.Mesh(new THREE.BoxGeometry(36.0, 0.06, 1.4), roadMat);
  roadX.position.y = 0.15;
  const roadZ = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.06, 36.0), roadMat);
  roadZ.position.y = 0.15;
  group.add(roadX, roadZ);

  // 4 giant expansion wings (expands continent to 46.4 x 46.4 as flags are planted!)
  const wingOffsets = [
    { x: 0, z: -21.2, w: 28.0, d: 4.2 },
    { x: 0, z: 21.2, w: 28.0, d: 4.2 },
    { x: -21.2, z: 0, w: 4.2, d: 28.0 },
    { x: 21.2, z: 0, w: 4.2, d: 28.0 },
  ];
  const wings = [];
  wingOffsets.forEach((wo) => {
    const wg = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.BoxGeometry(wo.w, 1.0, wo.d), baseMat);
    plate.position.set(wo.x, -0.5, wo.z);
    plate.receiveShadow = true;
    wg.add(plate);

    const glow = new THREE.Mesh(
      new THREE.BoxGeometry(wo.w - 0.4, 0.12, wo.d - 0.4),
      new THREE.MeshStandardMaterial({
        color: 0x162235,
        emissive: teamColor,
        emissiveIntensity: 0.24,
        roughness: 0.6,
        metalness: 0.5,
      })
    );
    glow.position.set(wo.x, 0.05, wo.z);
    wg.add(glow);

    wg.visible = false;
    group.add(wg);
    wings.push(wg);
  });

  // Crisp mega-grid lines across the 38x38 war continent
  const grid = new THREE.GridHelper(36.0, 12, teamColor, 0x26354d);
  grid.position.y = 0.16;
  grid.material.opacity = 0.28;
  grid.material.transparent = true;
  group.add(grid);

  group.userData = { wings, thruster, accentHex };
  return group;
}

export function createCharMonolith(char, teamColor, accentHex) {
  const group = new THREE.Group();

  const pedestal = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 0.4, 1.5),
    new THREE.MeshStandardMaterial({ color: 0x243146, metalness: 0.7, roughness: 0.4 })
  );
  pedestal.position.y = 0.2;
  pedestal.castShadow = true;
  pedestal.receiveShadow = true;
  group.add(pedestal);

  const aliveTex = createCharTexture(char, accentHex, false);
  const deadTex = createCharTexture(char, accentHex, true);

  const sideMat = new THREE.MeshStandardMaterial({
    color: 0x1d2b40,
    metalness: 0.75,
    roughness: 0.35,
  });
  const frontMat = new THREE.MeshStandardMaterial({
    map: aliveTex,
    emissive: teamColor,
    emissiveMap: aliveTex,
    emissiveIntensity: 0.45,
    roughness: 0.3,
    metalness: 0.4,
  });

  const tablet = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 2.65, 0.42),
    [sideMat, sideMat, sideMat, sideMat, frontMat, frontMat]
  );
  tablet.position.y = 1.72;
  tablet.castShadow = true;
  group.add(tablet);

  // Top beacon bar
  const crown = new THREE.Mesh(
    new THREE.BoxGeometry(1.85, 0.14, 0.5),
    new THREE.MeshStandardMaterial({
      color: teamColor,
      emissive: teamColor,
      emissiveIntensity: 1.0,
    })
  );
  crown.position.y = 3.12;
  group.add(crown);

  group.userData = {
    tablet,
    crown,
    frontMat,
    aliveTex,
    deadTex,
    state: 'unbuilt', // unbuilt | alive | destroyed
    setVisualState(st) {
      this.state = st;
      if (st === 'unbuilt') {
        group.visible = false;
      } else if (st === 'alive') {
        group.visible = true;
        frontMat.map = aliveTex;
        frontMat.emissiveMap = aliveTex;
        frontMat.emissiveIntensity = 0.45;
        frontMat.needsUpdate = true;
        tablet.scale.y = 1;
        tablet.position.y = 1.72;
        tablet.rotation.z = 0;
        crown.visible = true;
      } else {
        group.visible = true;
        frontMat.map = deadTex;
        frontMat.emissiveMap = deadTex;
        frontMat.emissiveIntensity = 0.08;
        frontMat.needsUpdate = true;
        tablet.scale.y = 0.65;
        tablet.position.y = 1.1;
        tablet.rotation.z = 0.14;
        crown.visible = false;
      }
    },
  };
  group.visible = false;
  return group;
}

export function createFlagModel(teamColor) {
  const group = new THREE.Group();

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.62, 0.35, 8),
    new THREE.MeshStandardMaterial({ color: 0x2b394f, metalness: 0.7, roughness: 0.4 })
  );
  base.position.y = 0.18;
  group.add(base);

  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.08, 3.8, 8),
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.85, roughness: 0.2 })
  );
  pole.position.y = 2.1;
  pole.castShadow = true;
  group.add(pole);

  const tip = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.18),
    new THREE.MeshStandardMaterial({
      color: teamColor,
      emissive: teamColor,
      emissiveIntensity: 1.2,
    })
  );
  tip.position.y = 4.08;
  group.add(tip);

  // Segmented cloth plane for wave animation
  const clothGeo = new THREE.PlaneGeometry(1.7, 0.95, 8, 2);
  clothGeo.translate(0.85, 0, 0);
  const clothMat = new THREE.MeshStandardMaterial({
    color: teamColor,
    emissive: teamColor,
    emissiveIntensity: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.45,
  });
  const cloth = new THREE.Mesh(clothGeo, clothMat);
  cloth.position.set(0.05, 3.45, 0);
  cloth.castShadow = true;
  group.add(cloth);

  group.userData = {
    cloth,
    pole,
    tip,
    basePositions: clothGeo.attributes.position.array.slice(),
    state: 'unbuilt',
    setVisualState(st) {
      this.state = st;
      if (st === 'unbuilt') {
        group.visible = false;
      } else if (st === 'alive') {
        group.visible = true;
        cloth.visible = true;
        tip.visible = true;
        pole.rotation.z = 0;
        pole.scale.y = 1;
        pole.position.y = 2.1;
      } else {
        // Broken snapped flag
        group.visible = true;
        cloth.visible = false;
        tip.visible = false;
        pole.scale.y = 0.4;
        pole.position.y = 0.85;
        pole.rotation.z = 0.45;
      }
    },
  };
  group.visible = false;
  return group;
}

export function createShieldDome(teamColor) {
  const group = new THREE.Group();

  const domeGeo = new THREE.IcosahedronGeometry(24.0, 2);
  const domeMat = new THREE.MeshPhysicalMaterial({
    color: teamColor,
    emissive: teamColor,
    emissiveIntensity: 0.25,
    transparent: true,
    opacity: 0.12,
    roughness: 0.15,
    metalness: 0.1,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.scale.y = 0.55;
  dome.position.y = 0.8;
  group.add(dome);

  const wireMat = new THREE.MeshBasicMaterial({
    color: teamColor,
    wireframe: true,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const wire = new THREE.Mesh(new THREE.IcosahedronGeometry(24.18, 1), wireMat);
  wire.scale.y = 0.55;
  wire.position.y = 0.8;
  group.add(wire);

  // Equatorial energy ring
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(23.95, 0.22, 8, 64),
    new THREE.MeshBasicMaterial({
      color: teamColor,
      transparent: true,
      opacity: 0.55,
    })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.45;
  group.add(ring);

  // Thorns armor spikes ring (only visible when thorns > 0)
  const thornsGroup = new THREE.Group();
  const spikeGeo = new THREE.ConeGeometry(0.55, 2.35, 5);
  const spikeMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.85,
    metalness: 0.7,
    roughness: 0.25,
  });
  const spikeCount = 28;
  for (let i = 0; i < spikeCount; i++) {
    const ang = (i / spikeCount) * Math.PI * 2;
    const spike = new THREE.Mesh(spikeGeo, spikeMat);
    spike.position.set(Math.cos(ang) * 24.8, 1.8, Math.sin(ang) * 24.8);
    spike.rotation.z = -Math.PI / 2;
    spike.rotation.y = -ang;
    thornsGroup.add(spike);
  }
  thornsGroup.visible = false;
  group.add(thornsGroup);

  group.visible = false;
  group.userData = {
    dome,
    domeMat,
    wire,
    wireMat,
    ring,
    thornsGroup,
    pulseFlash: 0,
    updateLevels(shieldCount, thornsCount) {
      group.visible = shieldCount > 0;
      if (shieldCount > 0) {
        const intensity = Math.min(1, 0.22 + shieldCount * 0.06);
        domeMat.opacity = Math.min(0.36, 0.1 + shieldCount * 0.022);
        wireMat.opacity = Math.min(0.65, 0.22 + shieldCount * 0.035);
        domeMat.emissiveIntensity = intensity;
        ring.scale.setScalar(1 + Math.min(0.08, shieldCount * 0.006));
      }
      thornsGroup.visible = shieldCount > 0 && thornsCount > 0;
    },
  };
  return group;
}

// Procedural 3D military & economic buildings (supports Lv.1 & Elite Lv.2 + decoyNuke!)
export function createBuildingModel(type, teamColor, facingDir = 1, level = 1) {
  const visualType = type === 'decoyNuke' ? 'nuke' : type;
  const group = new THREE.Group();
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x263244,
    metalness: 0.72,
    roughness: 0.38,
  });
  const lightMetal = new THREE.MeshStandardMaterial({
    color: level >= 2 ? 0x94a3b8 : 0x64748b,
    metalness: 0.78,
    roughness: 0.28,
  });
  const teamMat = new THREE.MeshStandardMaterial({
    color: teamColor,
    emissive: teamColor,
    emissiveIntensity: level >= 2 ? 0.9 : 0.65,
    metalness: 0.5,
    roughness: 0.3,
  });

  // Base pad shared by all buildings
  const pad = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.24, 2.25), darkMetal);
  pad.position.y = 0.12;
  pad.receiveShadow = true;
  pad.castShadow = true;
  group.add(pad);

  // Elite Lv.2 golden trim ring + Supreme Lv.3 radiant plasma crown!
  if (level >= 2) {
    const isLv3 = level >= 3;
    const trimMat = new THREE.MeshStandardMaterial({
      color: isLv3 ? 0xe879f9 : 0xfacc15,
      emissive: isLv3 ? 0xc026d3 : 0xeab308,
      emissiveIntensity: isLv3 ? 1.35 : 0.95,
      metalness: 0.88,
      roughness: 0.16,
    });
    const goldRim = new THREE.Mesh(new THREE.BoxGeometry(2.44, isLv3 ? 0.16 : 0.12, 2.44), trimMat);
    goldRim.position.y = 0.16;
    group.add(goldRim);

    if (isLv3) {
      // Corner plasma pylons + floating halo ring so Lv.3 Supreme monuments stand out clearly!
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(1.32, 0.06, 6, 20),
        new THREE.MeshBasicMaterial({ color: 0xf0abfc, transparent: true, opacity: 0.85 })
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.y = 0.42;
      group.add(halo);
    }
  }

  const animParts = {};

  if (visualType === 'reactor') {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.92, 0.5, 10), darkMetal);
    ring.position.y = 0.45;
    group.add(ring);

    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.46, 1.75, 12),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 1.4,
        roughness: 0.15,
      })
    );
    core.position.y = 1.3;
    group.add(core);

    const spinner = new THREE.Group();
    spinner.position.y = 1.35;
    for (let i = 0; i < 3; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.16, 0.22), teamMat);
      fin.rotation.y = (i * Math.PI) / 3;
      spinner.add(fin);
    }
    group.add(spinner);
    animParts.spinner = spinner;
  } else if (visualType === 'cannon') {
    const turretBase = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.88, 0.55, 8), darkMetal);
    turretBase.position.y = 0.5;
    group.add(turretBase);

    const head = new THREE.Group();
    head.position.y = 0.95;

    const housing = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.62, 1.15), lightMetal);
    housing.castShadow = true;
    head.add(housing);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.16, 0.45), teamMat);
    stripe.position.y = 0.2;
    head.add(stripe);

    const barrels = new THREE.Group();
    const zOffsets = level >= 2 ? [-0.32, 0, 0.32] : [-0.24, 0.24];
    zOffsets.forEach((zOff) => {
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.14, level >= 2 ? 1.95 : 1.75, 10),
        darkMetal
      );
      barrel.rotation.z = -Math.PI / 2;
      barrel.position.set((level >= 2 ? 1.05 : 0.95) * facingDir, 0.08, zOff);
      barrel.castShadow = true;
      barrels.add(barrel);

      const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.2, 10), teamMat);
      muzzle.rotation.z = -Math.PI / 2;
      muzzle.position.set((level >= 2 ? 1.98 : 1.78) * facingDir, 0.08, zOff);
      barrels.add(muzzle);
    });
    head.add(barrels);
    group.add(head);
    animParts.turretHead = head;
    animParts.barrels = barrels;
  } else if (visualType === 'barracks') {
    // Fortified Infantry Barracks bunker + 3 animated 3D soldiers (upgraded to golden Mechs at Lv.2!)
    const bunker = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.92, 1.85), lightMetal);
    bunker.position.set(-0.22 * facingDir, 0.68, 0);
    bunker.castShadow = true;
    group.add(bunker);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.18, 2.0), darkMetal);
    roof.position.set(-0.22 * facingDir, 1.2, 0);
    group.add(roof);

    const doorGlow = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.58, 0.72), teamMat);
    doorGlow.position.set(0.56 * facingDir, 0.54, 0);
    group.add(doorGlow);

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.9, 6), lightMetal);
    antenna.position.set(-0.65 * facingDir, 1.65, -0.6);
    group.add(antenna);

    const squad = [];
    [-0.58, 0, 0.58].forEach((zOff, i) => {
      const trooper = createSoldierMesh(level >= 2 ? 0xfacc15 : teamColor, facingDir);
      if (level >= 2) trooper.scale.setScalar(1.36);
      trooper.position.set((0.88 + (i === 1 ? 0.18 : 0)) * facingDir, 0.24, zOff);
      group.add(trooper);
      squad.push(trooper);
    });
    animParts.squad = squad;
  } else if (visualType === 'airfield') {
    // Runway markings
    const runway = new THREE.Mesh(
      new THREE.BoxGeometry(2.15, 0.06, 1.6),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.8 })
    );
    runway.position.y = 0.26;
    group.add(runway);

    [-0.65, 0.65].forEach((zOff) => {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.04, 0.08), teamMat);
      strip.position.set(0, 0.3, zOff);
      group.add(strip);
    });

    // Parked 3D Fighter Jet!
    const jet = createJetMesh(teamColor, facingDir, false);
    jet.position.set(0, 0.62, 0);
    group.add(jet);
    animParts.jet = jet;
  } else if (visualType === 'shieldGen') {
    const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.72, 1.2, 6), darkMetal);
    pylon.position.y = 0.8;
    group.add(pylon);

    const coil1 = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.09, 8, 20), teamMat);
    coil1.rotation.x = Math.PI / 2;
    coil1.position.y = 1.2;
    group.add(coil1);

    const coil2 = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.08, 8, 20), teamMat);
    coil2.rotation.x = Math.PI / 2;
    coil2.position.y = 1.65;
    group.add(coil2);

    const orb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.35),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: teamColor,
        emissiveIntensity: 1.8,
      })
    );
    orb.position.y = 2.25;
    group.add(orb);
    animParts.orb = orb;
  } else if (visualType === 'aa') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.78, 0.6, 8), darkMetal);
    base.position.y = 0.5;
    group.add(base);

    const podGroup = new THREE.Group();
    podGroup.position.y = 1.15;

    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.75, 1.05), lightMetal);
    pod.rotation.z = 0.55 * facingDir;
    podGroup.add(pod);

    // 4 missile tips
    const tipMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.9,
    });
    [
      [-0.2, -0.22],
      [-0.2, 0.22],
      [0.2, -0.22],
      [0.2, 0.22],
    ].forEach(([dy, dz]) => {
      const m = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.36, 6), tipMat);
      m.position.set(0.46 * facingDir, dy + 0.28, dz);
      m.rotation.z = -0.95 * facingDir;
      podGroup.add(m);
    });

    group.add(podGroup);
    animParts.aaPod = podGroup;
  } else if (visualType === 'radar') {
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.55, 1.4, 8), darkMetal);
    tower.position.y = 0.9;
    group.add(tower);

    const dishGroup = new THREE.Group();
    dishGroup.position.y = 1.85;

    const dish = new THREE.Mesh(
      new THREE.SphereGeometry(0.85, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.42),
      lightMetal
    );
    dish.rotation.x = Math.PI * 0.72;
    dish.material.side = THREE.DoubleSide;
    dishGroup.add(dish);

    const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.8, 6), teamMat);
    needle.position.set(0, 0.25, 0.35);
    needle.rotation.x = Math.PI * 0.3;
    dishGroup.add(needle);

    group.add(dishGroup);
    animParts.radarDish = dishGroup;
  } else if (visualType === 'stealth') {
    // Sleek dark stealth hangar arch
    const arch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.92, 1.0, 1.9, 6, 1, false, 0, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.85, roughness: 0.22 })
    );
    arch.rotation.z = Math.PI / 2;
    arch.rotation.y = Math.PI / 2;
    arch.position.y = 0.28;
    group.add(arch);

    const stealthJet = createJetMesh(0xa855f7, facingDir, true);
    stealthJet.position.set(0, 1.45, 0);
    group.add(stealthJet);
    animParts.stealthJet = stealthJet;
  } else if (visualType === 'emp') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.9, 0.55, 8), darkMetal);
    base.position.y = 0.5;
    group.add(base);

    const railMat = new THREE.MeshStandardMaterial({
      color: 0xc084fc,
      emissive: 0x9333ea,
      emissiveIntensity: 1.2,
      metalness: 0.6,
      roughness: 0.2,
    });
    [-0.28, 0.28].forEach((zOff) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.2, 0.16), lightMetal);
      rail.position.set(0.45 * facingDir, 1.15, zOff);
      group.add(rail);
    });
    const plasma = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 12), railMat);
    plasma.position.set(0.55 * facingDir, 1.15, 0);
    group.add(plasma);
    animParts.empOrb = plasma;
  } else if (visualType === 'nuke') {
    // Octagonal reinforced nuclear missile silo!
    const bunker = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 1.15, 0.95, 8), darkMetal);
    bunker.position.y = 0.68;
    group.add(bunker);

    const hazardRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.86, 0.1, 8, 16),
      new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0xeab308,
        emissiveIntensity: 0.9,
      })
    );
    hazardRing.rotation.x = Math.PI / 2;
    hazardRing.position.y = 1.16;
    group.add(hazardRing);

    // Rising warhead nosecone inside silo
    const warhead = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 1.5, 10), lightMetal);
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.72, 10),
      new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0xdc2626,
        emissiveIntensity: 1.0,
      })
    );
    nose.position.y = 1.1;
    warhead.add(body, nose);
    warhead.position.y = 0.75;
    group.add(warhead);

    animParts.warhead = warhead;
    animParts.hazardRing = hazardRing;
  } else if (visualType === 'abm') {
    // Anti-Ballistic Missile Interceptor Silo (armored white/cyan launcher!)
    const bunker = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.12, 0.72, 8), darkMetal);
    bunker.position.y = 0.56;
    group.add(bunker);

    const shieldRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.88, 0.09, 8, 16),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 1.1,
      })
    );
    shieldRing.rotation.x = Math.PI / 2;
    shieldRing.position.y = 0.96;
    group.add(shieldRing);

    const interceptor = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.24, 1.55, 8),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.7, roughness: 0.25 })
    );
    const tip = new THREE.Mesh(
      new THREE.ConeGeometry(0.18, 0.58, 8),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.25 })
    );
    tip.position.y = 1.05;
    interceptor.add(body, tip);
    interceptor.position.y = 1.15;
    group.add(interceptor);
    animParts.hazardRing = shieldRing;
  } else if (visualType === 'ionCannon') {
    // Skyward-pointing Orbital Ion Cannon Uplink Array!
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.15, 0.65, 8), darkMetal);
    ped.position.y = 0.52;
    group.add(ped);

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.55, 0.22), lightMetal);
      pylon.position.set(Math.cos(ang) * 0.76, 1.35, Math.sin(ang) * 0.76);
      pylon.rotation.z = Math.cos(ang) * 0.22;
      pylon.rotation.x = -Math.sin(ang) * 0.22;
      group.add(pylon);
    }

    const ionLens = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.46, 0),
      new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x06b6d4,
        emissiveIntensity: 1.45,
        metalness: 0.3,
        roughness: 0.1,
      })
    );
    ionLens.position.y = 1.95;
    group.add(ionLens);
    animParts.ionLens = ionLens;
  }

  group.userData = {
    type,
    level,
    animParts,
    recoil: 0,
    spawnProgress: 0,
  };
  return group;
}

// Secret Trap "?" Holographic Beacon (shown on fortress flank when covert trap is armed)
export function createTrapBeaconModel(teamColor) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.72, 0.4, 6),
    new THREE.MeshStandardMaterial({ color: 0x1e1b4b, metalness: 0.75, roughness: 0.3 })
  );
  base.position.y = 0.2;
  g.add(base);

  // Canvas "?" holographic card
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 112, 112);
  ctx.fillStyle = '#facc15';
  ctx.font = '900 84px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 64, 68);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.95, 0.95),
    new THREE.MeshStandardMaterial({
      map: tex,
      emissive: 0xeab308,
      emissiveIntensity: 0.45,
      roughness: 0.25,
    })
  );
  cube.position.y = 1.45;
  g.add(cube);

  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.72, 0.06, 6, 18),
    new THREE.MeshBasicMaterial({ color: teamColor })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.55;
  g.add(ring);

  g.userData = { cube };
  return g;
}

// Dramatic Orbital Airdrop Supply Crate with glowing sky pillar & rotating radar rings!
export function createAirdropCrateModel() {
  const g = new THREE.Group();
  const crate = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 3.2, 3.2),
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xeab308,
      emissiveIntensity: 0.72,
      metalness: 0.55,
      roughness: 0.25,
    })
  );
  g.add(crate);

  const trim = new THREE.Mesh(
    new THREE.BoxGeometry(3.4, 0.5, 3.4),
    new THREE.MeshBasicMaterial({ color: 0xfef08a })
  );
  g.add(trim);

  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(4.0, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.48),
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      side: THREE.DoubleSide,
    })
  );
  canopy.position.y = 4.6;
  g.add(canopy);

  // Towering sky-high orbital beacon pillar
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 2.4, 58, 12, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  beam.position.y = 18;
  g.add(beam);

  // Rotating holographic target ring around crate
  const holoRing = new THREE.Mesh(
    new THREE.TorusGeometry(5.8, 0.16, 6, 32),
    new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.75 })
  );
  holoRing.rotation.x = Math.PI / 2;
  holoRing.position.y = -2.2;
  g.add(holoRing);

  g.visible = false;
  g.userData = { crate, canopy, holoRing };
  return g;
}

// Persistent charred burning wreckage crater left behind when a building is destroyed in war!
export function createRubbleCraterModel() {
  const g = new THREE.Group();
  const crater = new THREE.Mesh(
    new THREE.CylinderGeometry(1.15, 1.35, 0.22, 8),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.95 })
  );
  crater.position.y = 0.11;
  g.add(crater);

  const ember = new THREE.Mesh(
    new THREE.SphereGeometry(0.48, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.85 })
  );
  ember.scale.set(1.2, 0.45, 1.2);
  ember.position.y = 0.24;
  g.add(ember);

  const girderMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.5 });
  for (let i = 0; i < 3; i++) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.2 + i * 0.2, 0.18), girderMat);
    const a = (i / 3) * Math.PI * 2 + 0.4;
    beam.position.set(Math.cos(a) * 0.55, 0.55, Math.sin(a) * 0.55);
    beam.rotation.set(0.4 * Math.cos(a), i, 0.5 * Math.sin(a));
    g.add(beam);
  }

  g.userData = { ember };
  return g;
}

export function createJetMesh(colorHex, facingDir = 1, isStealth = false) {
  const jet = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: isStealth ? 0x1e1b4b : 0xdbeafe,
    emissive: isStealth ? 0x7e22ce : colorHex,
    emissiveIntensity: isStealth ? 0.55 : 0.32,
    metalness: 0.75,
    roughness: 0.25,
    transparent: isStealth,
    opacity: isStealth ? 0.82 : 1,
  });

  if (isStealth) {
    // Sleek B-2 flying wing silhouette
    const shape = new THREE.Shape();
    shape.moveTo(0.85, 0);
    shape.lineTo(-0.45, 1.15);
    shape.lineTo(-0.68, 0.75);
    shape.lineTo(-0.32, 0.25);
    shape.lineTo(-0.55, 0);
    shape.lineTo(-0.32, -0.25);
    shape.lineTo(-0.68, -0.75);
    shape.lineTo(-0.45, -1.15);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: false });
    geo.rotateX(Math.PI / 2);
    const wing = new THREE.Mesh(geo, bodyMat);
    wing.scale.x = facingDir;
    jet.add(wing);
  } else {
    // Swept-wing sci-fi fighter jet
    const fuselage = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.65, 6), bodyMat);
    fuselage.rotation.z = -Math.PI / 2 * facingDir;
    jet.add(fuselage);

    const wings = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.06, 1.75), bodyMat);
    wings.position.x = -0.15 * facingDir;
    jet.add(wings);

    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.42, 0.07), bodyMat);
    tail.position.set(-0.62 * facingDir, 0.22, 0);
    jet.add(tail);

    const cockpit = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 8, 8),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.9,
      })
    );
    cockpit.scale.set(1.5, 0.7, 0.85);
    cockpit.position.set(0.2 * facingDir, 0.12, 0);
    jet.add(cockpit);
  }

  // Thruster glow
  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(0.13, 6, 6),
    new THREE.MeshBasicMaterial({ color: isStealth ? 0xc084fc : 0xf97316 })
  );
  glow.position.set(-0.82 * facingDir, 0, 0);
  jet.add(glow);

  return jet;
}

// Visible, articulated low-poly 3D little soldier (with animated running legs & bright visor!)
export function createSoldierMesh(colorHex, facingDir = 1) {
  const s = new THREE.Group();
  const armorMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    metalness: 0.55,
    roughness: 0.4,
  });
  const teamMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: colorHex,
    emissiveIntensity: 0.9,
  });

  // Articulated legs (pivoted at hip so they swing visibly while marching/charging!)
  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 0.13), armorMat);
  leftLeg.position.set(0, 0.18, -0.1);
  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 0.13), armorMat);
  rightLeg.position.set(0, 0.18, 0.1);
  s.add(leftLeg, rightLeg);

  // Armored Torso + bright team chestplate & backpack
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.38, 0.36), armorMat);
  torso.position.y = 0.52;
  s.add(torso);

  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.2, 0.26), teamMat);
  chest.position.y = 0.56;
  s.add(chest);

  // Bright Helmet + Visor (reads clearly even from overview zoom!)
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.26), teamMat);
  head.position.y = 0.86;
  s.add(head);

  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.1, 0.24),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  visor.position.set(0.12 * facingDir, 0.87, 0);
  s.add(visor);

  // Pulse Rifle with glowing barrel tip
  const rifle = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.09, 0.09),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.8, roughness: 0.3 })
  );
  rifle.position.set(0.34 * facingDir, 0.54, 0.17);
  s.add(rifle);

  s.scale.setScalar(1.32);
  s.userData = { leftLeg, rightLeg };
  return s;
}

// Critical-damage base hazard beacons (pulsing crimson alert strobes)
export function createHazardWarningGroup() {
  const g = new THREE.Group();
  const beacons = [];
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0xef4444,
    transparent: true,
    opacity: 0.9,
  });
  const coords = [
    { x: 16.5, z: -16.5 },
    { x: 16.5, z: 16.5 },
    { x: -16.5, z: -16.5 },
    { x: -16.5, z: 16.5 },
  ];
  coords.forEach((c) => {
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 8), beaconMat);
    bulb.position.set(c.x, 1.6, c.z);
    g.add(bulb);
    beacons.push(bulb);
  });
  g.visible = false;
  g.userData = { beacons, beaconMat };
  return g;
}

// Ultra-lightweight static wreckage left behind after a faction is eliminated (~9 meshes, 0 per-frame animation cost!).
// Keeps clear faction-color trim & broken beacon ring so players can immediately recognize WHO died at a glance.
export function createEliminatedWreckageModel(teamColor) {
  const g = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    metalness: 0.72,
    roughness: 0.85,
  });
  const charMat = new THREE.MeshStandardMaterial({
    color: 0x090d16,
    roughness: 0.95,
    metalness: 0.35,
  });
  const factionDimMat = new THREE.MeshStandardMaterial({
    color: teamColor,
    emissive: teamColor,
    emissiveIntensity: 0.72,
    roughness: 0.55,
    metalness: 0.4,
  });

  // 3 broken, tilted charred continent hull slabs (replaces the entire 60-slot platform + wings + buildings)
  const slabs = [
    { w: 14, h: 1.3, d: 11, x: -3.6, y: -1.35, z: -2.5, rx: 0.14, ry: 0.18, rz: 0.12 },
    { w: 12, h: 1.1, d: 10, x: 4.8, y: -1.75, z: 3.4, rx: -0.16, ry: -0.25, rz: -0.14 },
    { w: 8.5, h: 0.95, d: 7.5, x: 4.2, y: -2.0, z: -5.8, rx: 0.18, ry: 0.4, rz: -0.1 },
  ];
  slabs.forEach((s) => {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(s.w, s.h, s.d), hullMat);
    slab.position.set(s.x, s.y, s.z);
    slab.rotation.set(s.rx, s.ry, s.rz);
    g.add(slab);
  });

  // Scorched central crater pit
  const crater = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 5.6, 0.75, 10), charMat);
  crater.position.set(-0.4, -1.25, 0.2);
  g.add(crater);

  // Broken glowing faction-colored hull ring so eliminated side's identity stays unmistakable from overview
  const idRing = new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.34, 6, 18, Math.PI * 1.45), factionDimMat);
  idRing.rotation.set(Math.PI / 2 + 0.08, 0.2, 0.35);
  idRing.position.set(0, -0.75, 0);
  g.add(idRing);

  // Cracked low-poly X-cross wreckage marker in faction color
  const crossGeo = new THREE.BoxGeometry(7.2, 0.28, 0.85);
  const crossA = new THREE.Mesh(crossGeo, factionDimMat);
  crossA.position.set(-0.4, -0.68, 0.2);
  crossA.rotation.set(0.08, Math.PI / 4, 0.05);
  const crossB = new THREE.Mesh(crossGeo, factionDimMat);
  crossB.position.set(-0.4, -0.68, 0.2);
  crossB.rotation.set(-0.06, -Math.PI / 4, -0.05);
  g.add(crossA, crossB);

  // 2 snapped steel girders jutting from the ruins
  const girderGeo = new THREE.BoxGeometry(0.5, 4.2, 0.5);
  const g1 = new THREE.Mesh(girderGeo, hullMat);
  g1.position.set(-5.2, 0.2, 2.4);
  g1.rotation.set(0.32, 0.2, -0.45);
  const g2 = new THREE.Mesh(girderGeo, hullMat);
  g2.position.set(5.4, -0.1, -1.8);
  g2.rotation.set(-0.28, 0.5, 0.38);
  g.add(g1, g2);

  return g;
}
