# Peaceful War 3D (天下太平 3D)

A 3D web strategy remake of **Tin Ha Tai Ping (天下太平)** — the classic Hong Kong schoolyard pen-and-paper Rock-Paper-Scissors battle game — built with Three.js.

Start from scratch by raising the four core monoliths (**天、下、太、平**), plant flags to expand your sprawling war continent, and command a **60-slot 3D military mega-base** with artillery batteries, patrolling 3D infantry platoons, V-formation fighter squadrons, stealth bombers, anti-air defenses, EMP cannons, and nuclear silos.

---

## Features

- **Classic 3-Phase Progression**:
  1. **Phase 1 — Raise the Four Glyphs**: Win Rock-Paper-Scissors to erect **天**, **下**, **太**, and **平**.
  2. **Phase 2 — Plant 4 Flags**: Expand your floating fortress deck and unlock full military construction.
  3. **Phase 3 — Uncapped Large-Scale Warfare**: Build freely across **60 base slots** with no per-turn build cap (spend all your energy every winning turn), stack shields, repair broken flags mid-battle, demolish & refund buildings (50% energy back), and unleash synchronized full-base firestorms.
- **5 Game Modes**:
  - **1v1 vs AI (Easy / Normal / Hard)**: Classic single-player battles against 3 AI difficulty tiers — from casual building up to adaptive counter-building and habit-reading tactics.
  - **4–8 Player Ring Brawl (vs 3–7 AI)**: Choose **4, 5, 6, 7, or 8 players** arranged in a giant regular-polygon ring arena (**Blue, Red, Gold, Green, Purple, Orange, Pink, Silver**) with multi-winner Rock-Paper-Scissors, clickable Rival Roster, a **Global Intelligence Network (`🛰️ Intel Net`)** with 3-tier Spy Infiltration (`0%` → `50%` structures & firepower → `100%` cracking enemy traps & decoy silos), a **Single-Nation Diplomacy Window (`🤝 Diplomacy`)** with embedded intel summaries, quick spy dispatch, voluntary mutual-consent Truces (with floating 1-click accept/decline alerts), Energy Gifts, Joint Target Bounties, and **Anti-Focus-Fire protection**.
  - **Endless Siege (Solo Waves & Bosses)**: Defend your 60-slot fortress against escalating enemy armadas and every-3rd-wave **Boss Fortresses**, unlocking 3-choice **Roguelike Siege Perks** every 2 cleared waves and tracking your best wave score.
  - **Online Multiplayer (2–8 Players)**: Host a live pre-game room (`PW-K7M9X2` or invite link) for **2, 4, 5, 6, 7, or 8 players** directly in the browser over secure cloud WebSocket relay (zero direct IP exposure, works across mobile 4G/5G & Wi-Fi). Empty seats automatically fill with AI Bots so friends can launch mixed human+AI ring brawls immediately, and if a guest disconnects mid-match, an AI commander seamlessly takes over their base without interrupting the match.
  - **Local Hotseat (2–8 Players)**: Take turns selecting hidden hands and commands on the same device across 2P duels or 4–8P ring brawls.
- **Standard & Late-Game Presets**: Play from the classic foundation phase or jump straight into fully developed fortresses.
- **Commander Doctrines**: Choose from 4 balanced playstyles before battle — **Iron Fortress** (flat `+2` shield repair & **free-action** `15⚡` 5-turn cooldown Iron Curtain), **Air Superiority** (cheaper aircraft, ignores 2 AA capacity, `+1` bonus damage per surviving jet & immune to Gale), **Armored Corps** (cheaper barracks, 1 free Barracks at Phase 3, `+2🛡️` shield-regenerating troop salvos & stronger flag push), or **Doomsday Tech** (4-turn ICBM & Ion Cannon, stronger EMP & 75% sell refund).
- **Balanced Uncapped Economy (Scaling Cost, Lv.3 Upgrades & Energy Boosts)**: Build freely across 60 slots with no rigid turn limit, balanced by **escalating marginal building costs** (`+1⚡` to `+6⚡` per existing copies). Pour surplus late-game energy into **Lv.2 Elite (Gold)** and **Lv.3 Supreme (Plasma Halo)** upgrades, or trigger instant non-turn-ending **Energy Boosts** (`Shield Capacitor +2🛡️`, `Overclock +3💥`, `Nuke Rush +1☢️`).
- **Grand-Scale Destruction & Battlefield Spectacle**: Watch articulated **3D patrolling soldiers** march along your frontlines (4 per Barracks), unleash **multi-shell artillery firestorms**, **V-formation 3-jet squadrons**, **6-soldier laser drop-pod charges**, **mid-air ABM nuclear interceptions**, and **sky-piercing Orbital Ion beams**. Experience **shattering 3D energy shields**, **collapsing steel debris & Reactor/Silo secondary detonations**, **snapped flying flags**, **shattering core monoliths**, **full-screen nuclear klaxon alarms**, and **multi-stage Fortress Annihilation cataclysms** that blast eliminated islands into lightweight faction-colored wreckage.
- **Covert Traps, Decoy Silos & Hand Seal**: Deploy hidden `?` traps (`15⚡` Mirror Reflector / EMP Jammer), a booby-trapped `7⚡` Decoy Silo (aborts stealth raids, destroys 1 Stealth Hangar & strips `2🛡️`), or spend `10⚡` (4-turn cooldown) to **Seal 1 locked rival's RPS hand** for the next round.
- **Immersive 3D Battlefield Events**: Periodic events visibly transform the 3D arena — fight for **Orbital Airdrop Crates** marked by a towering golden sky beacon (`+8⚡` & `+2🛡️`), weather **Ion Storms** with purple lightning strikes & thunder (`+50%` energy & jammed radar), or adapt to **High-Altitude Gales** with howling 3D wind streaks (grounding standard jets).
- **Custom Match Rules & Display Settings**: Toggle unlimited shield stacking, mid-battle flag repair, hand-type bonuses, advanced weapons (EMP / ICBM), and battlefield events before battle — plus live local Display Settings anytime for **Build Grid Layout (`6×2 Widescreen` / `4×3 Large Cards`)** and **UI Text Size (`Standard` / `Extra Large`)**.
- **4 Languages**: Switch seamlessly anytime between **Cantonese (粵語)**, **Traditional Chinese (繁體中文)**, **Simplified Chinese (简体中文)**, and **English**.

---

## Structures & Arsenal

| Structure | Cost | Role |
| :--- | :---: | :--- |
| ⚡ **Fusion Reactor** | 3⚡ | Generates `+2⚡` passive energy every round (win, lose, or draw) |
| 🔫 **Twin Heavy Cannon** | 3⚡ | Adds `+1` firepower during All-Out Salvo |
| 🪖 **Infantry Barracks** | 4⚡ | Stations 4 visible patrolling 3D soldiers & deploys 6-soldier laser drop-pod squads (`+2` / `+3` / `+5` dmg, immune to AA, Thorns & Gale) |
| 🛡️ **Shield Generator** | 4⚡ | Boosts Shield & Repair (`+2` / `+4` / `+6` layers; Lv.2/3 also grant passive shields on RPS win, capped at `+5`/win) |
| ✈️ **Fighter Airfield** | 5⚡ | Launches high-burst 3D banking fighter jets (`+3` / `+5` / `+7` dmg; AA can intercept) |
| 🚀 **AA Missile Turret** | 4⚡ | Automatically intercepts 1 incoming fighter jet (2 at Lv.2, 3 at Lv.3) |
| 📡 **Tactical Radar** | 4⚡ | Detects stealth bombers for AA turrets and adds `+1⚡` energy per round (`+2⚡` at Lv.2) |
| 👻 **Stealth Hangar** | 8⚡ | Unlocks Stealth Strike — bypasses shields to hit flags, glyphs, or up to 3 enemy buildings |
| 💠 **EMP Pulse Cannon** | 8⚡ | Shreds 35% of enemy shields (50% at Lv.2, min. 2 layers) during All-Out Salvo |
| ☢️ **Nuclear Silo** | 12⚡ | Charges in 5 rounds (2 Silos charge `+2`/round); ignores traps and destroys 10 shields (14 at Lv.2), 2 buildings & 1 guaranteed flag/glyph |
| 🛡️ **ABM Interceptor** | 12⚡ | Max 1; single-use interceptor that shoots down an incoming ICBM mid-air to save all flags & buildings (airburst still strips 3 shields; 2 at Lv.2, 0 at Lv.3) |
| 🛰️ **Orbital Ion Cannon** | 14⚡ | Max 1; charges in 5 rounds — **FREE tactical action (does not end your turn!)** that cracks Iron Curtain or vaporizes priority enemy buildings (ABM / Silo / ShieldGen) so you can combo right into Salvo or ICBM |

---

## How to Play

1. **Rock-Paper-Scissors Clash**:
   - **✊ Rock**: Bonus `+1` Shield layer on win.
   - **✌️ Scissors**: Bonus `+2` Salvo firepower on win.
   - **🖐️ Paper**: Bonus `+3⚡` Energy and stronger Flag Repair on win.
   - **Draw**: Both sides still receive bonus energy and passive reactor income.
2. **Build, Demolish & Command**:
   - On a winning turn in Phase 3, construct multiple buildings with your available Energy, or demolish existing ones (via the `🔨` button on a card or by toggling **Sell Mode** and clicking a 3D building directly) for a 50% refund.
   - Choose one Tactical Order (`All-Out Salvo`, `Shield & Repair`, `Stealth Strike`, `Launch ICBM`, or `War Mobilization` for `+5 + 50% income` energy, `+1` superweapon charge & `+1🛡️`) to execute and end your turn — plus **free-action** commands like `Orbital Ion`, `Iron Curtain` (Fortress), `Thorns` (`8⚡`, max 4), Traps, and Energy Boosts that do not end your turn.
3. **Shield Gate & Comeback Supply**:
   - **Threshold Shield Gate & Overkill Bleed**: Breaking an opponent's shields when they had **3+ layers** absorbs up to **12 overflow damage** (protecting against early/mid-game wipeouts), while massive late-game armies exceeding 12 overkill bleed 1 structural hit through the shattered dome. Thin 1–2 layer shields are pierced normally.
   - **Underdog Supply**: Losing RPS rounds in Phase 3 still grants bonus energy (and an emergency shield on losing streaks) to keep comebacks alive.
4. **Victory Condition**:
   - Destroy **all 4 enemy flags AND all 4 core glyphs (天下太平)** to win.
5. **Camera Controls**:
   - **Drag** to orbit around the 3D battlefield, **scroll** to zoom, or use the top camera presets (**Overview / Blue / Red**).

---

## Running Locally

Requires **Node.js 18+**:

```bash
npm install
npm run dev
```

Open `http://localhost:5173/` in your browser.

### Optional: Enabling Online Multiplayer (Bring Your Own Supabase)

Single-player, Ring Brawl, Endless Siege, and Local Hotseat work out of the box with zero setup. To enable **2–8P Online Multiplayer** in your own fork/deployment without changing any code:

1. Create a free [Supabase](https://supabase.com/) project (no database tables required — only Realtime Broadcast + Presence is used).
2. Copy `.env.example` to `.env.local` (or add GitHub Actions secrets) and set `VITE_SUPABASE_URL` and your public `VITE_SUPABASE_ANON_KEY`.
