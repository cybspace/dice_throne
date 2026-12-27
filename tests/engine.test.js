/**
 * Headless unit, smart missing-hint, CP card, determinism, Commit-Reveal,
 * reconnect, room-codec, online SessionManager E2E, and AI balance tests
 * for Berserker vs Paladin.
 */

import { HEROES, HERO_LIST } from '../js/data/heroes.js';
import { ARENA_LIST, pickArenaForSeed } from '../js/data/arenas.js';
import {
  evaluateDefense,
  evaluateSkills,
  matchSkill,
  rankSkillsForPanel,
} from '../js/engine/combo-matcher.js';
import { ACTION_TYPES, PHASES, createAction, getExpectedActor } from '../js/engine/actions.js';
import { GameEngine, computeStateHash } from '../js/engine/game-engine.js';
import { createCommitSync, verifyCommitSync } from '../js/engine/commit-reveal.js';
import { deriveMatchSeedSync } from '../js/engine/rng.js';
import { decideAiAction } from '../js/engine/ai-bot.js';
import { TurnTimer } from '../js/engine/clock.js';
import { createRoomSpec, decodeRoomToken, encodeRoomToken } from '../js/net/room-codec.js';
import { RoomCrypto } from '../js/net/crypto-room.js';
import { SessionManager } from '../js/net/session-manager.js';
import { ChatLobbyDirectory, deriveChatLobbyChannel } from '../js/net/chat-lobby.js';
import {
  WssMultiRelayTransport,
  WS_CLOSE_SERVER_FULL,
  parseMqttStream,
} from '../js/net/transport-wss.js';

const results = [];

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error(
      `${msg || 'Mismatch'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}

async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, error: err && err.stack ? err.stack : String(err) });
  }
}

export async function runAllTests() {
  // 1. Combo Matcher & Smart Missing-Dice Hints
  await test('Combo matcher & smart hints: Berserker & Paladin skills + hints', () => {
    const b = HEROES.berserker;
    const sampleDice = [1, 2, 4, 6, 1];
    const evals = evaluateSkills(b, sampleDice);

    const strike = evals.find((e) => e.skill.id === 'sword_strike');
    assert(strike.matched, '3 swords match Удар мечом');
    assertEq(strike.effect.damage, 5, 'Удар мечом deals 5 dmg');

    const fury = evals.find((e) => e.skill.id === 'berserk_fury');
    assert(!fury.matched, '3 swords do not match 4-sword Ярость берсерка');
    assertEq(fury.missingHint, 'Ещё 1 Меч', 'Smart hint for Ярость берсерка');

    const straight = evals.find((e) => e.skill.id === 'titan_wrath');
    assert(!straight.matched, '1,2,4,6,1 does not match 1-2-3-4-5');
    assertEq(straight.missingHint, 'Нужны 3 и 5', 'Smart hint for Гнев Титана');

    const top3 = rankSkillsForPanel(evals, 3);
    assertEq(top3[0].skill.id, 'sword_strike', 'Ready skill floats to top');

    const ult = matchSkill(b, b.skills[5], [4, 1, 5, 2, 3]);
    assert(ult.matched, 'Scrambled 1-2-3-4-5 matches Гнев Титана');
    assertEq(ult.effect.damage, 12, 'Гнев Титана deals 12 dmg');
    assert(ult.effect.ignoreArmor, 'Гнев Титана ignores armor');

    const p = HEROES.paladin;
    const pUlt = matchSkill(p, p.skills[5], [6, 3, 5, 2, 4]);
    assert(pUlt.matched, 'Scrambled 2-3-4-5-6 matches Кара Небес');
    assertEq(pUlt.effect.damage, 11, 'Кара Небес deals 11 dmg');
  });

  // 2. Defense calculator
  await test('Defense calculator: Berserker 3 dice & Paladin 4 dice', () => {
    const bDef = evaluateDefense(HEROES.berserker, [1, 4, 6]);
    assertEq(bDef.counter, 1, 'Berserker sword counter');
    assertEq(bDef.block, 3, 'Berserker fury(1) + axe(2) block');

    const pDef = evaluateDefense(HEROES.paladin, [1, 4, 5, 6]);
    assertEq(pDef.counter, 0, 'Paladin counter');
    assertEq(pDef.block, 4, 'Paladin 2 shields(2) + light(2) block');
    assertEq(pDef.heal, 1, 'Paladin light heals 1 HP');
  });

  // 3. Commit-Reveal & Seed derivation
  await test('Commit-Reveal validates authentic reveal and rejects tampered payload/salt', () => {
    const c1 = createCommitSync({ heroId: 'berserker' }, 'salt_aaa');
    assert(verifyCommitSync(c1.hash, { heroId: 'berserker' }, 'salt_aaa'), 'Valid reveal passes');
    assert(!verifyCommitSync(c1.hash, { heroId: 'paladin' }, 'salt_aaa'), 'Tampered hero fails');
    assert(!verifyCommitSync(c1.hash, { heroId: 'berserker' }, 'salt_bbb'), 'Tampered salt fails');

    const sA = deriveMatchSeedSync('nonceA', 'nonceB', 'room123');
    const sB = deriveMatchSeedSync('nonceA', 'nonceB', 'room123');
    const sC = deriveMatchSeedSync('nonceA', 'nonceX', 'room123');
    assertEq(sA, sB, 'Seed deterministic');
    assert(sA !== sC, 'Different nonce -> different seed');
  });

  // 4. Room codec
  await test('Room codec: Base64URL <= 512 chars and exact round-trip', () => {
    const spec = createRoomSpec('blitz');
    assert(spec.token.length > 0 && spec.token.length <= 512, 'Token length in bounds');
    assert(/^[A-Za-z0-9_-]+$/.test(spec.token), 'Strict Base64URL');

    const decoded = decodeRoomToken(spec.token);
    assert(decoded !== null, 'Decoded token valid');
    assertEq(decoded.roomId, spec.roomId, 'roomId roundtrip');
    assertEq(decoded.roomKeyHex, spec.roomKeyHex, 'roomKeyHex roundtrip');
    assertEq(decoded.presetId, 'blitz', 'presetId roundtrip');
    assertEq(encodeRoomToken(decoded), spec.token, 'Re-encoded identical');
    assertEq(decodeRoomToken('invalid!token'), null, 'Invalid chars rejected');
  });

  // 5. TurnTimer
  await test('TurnTimer counts down and honors grace buffer', () => {
    const timer = new TurnTimer();
    timer.start(10, 1000, 2000);
    assertEq(timer.sample(6000, true).remainingSec, 5, '5s left at +5000ms');
    assert(timer.sample(11500, false).expired, 'Expired without grace');
    assert(!timer.sample(11500, true).expired, 'Within grace');
    assert(timer.sample(13100, true).expired, 'Expired past grace');
  });

  // 6. Deterministic online replay + mid-match SYNC_STATE reconnect
  await test('Deterministic online replay: 2 GameEngine instances match stateHash on every seq', () => {
    const seed = deriveMatchSeedSync('alpha99', 'beta42', 'room-det-test');
    const engA = new GameEngine({ matchSeed: seed, presetId: 'classic', firstPlayer: 0 });
    const engB = new GameEngine({ matchSeed: seed, presetId: 'classic', firstPlayer: 0 });
    assertEq(engA.getStateHash(), engB.getStateHash(), 'Initial stateHash match');

    const actionLog = [];
    let guard = 0;
    while (engA.getState().phase !== PHASES.MATCH_END && guard < 450) {
      guard++;
      const st = engA.getState();
      const actor = getExpectedActor(st);
      const action = decideAiAction(st, actor, actor === 0 ? 'berserker' : 'paladin');
      assert(action !== null, 'AI produces legal action');
      const resA = engA.applyAction(action);
      const resB = engB.applyAction(action);
      assert(resA.ok && resB.ok, `Action failed: ${resA.reason || resB.reason}`);
      assertEq(resA.stateHash, resB.stateHash, `stateHash mismatch at seq ${action.seq}`);
      actionLog.push(action);
    }

    assertEq(engA.getState().phase, PHASES.MATCH_END, 'Match terminates cleanly');

    const splitIdx = Math.floor(actionLog.length / 2);
    const engMid = new GameEngine({ matchSeed: seed, presetId: 'classic', firstPlayer: 0 });
    for (let i = 0; i < splitIdx; i++) assert(engMid.applyAction(actionLog[i]).ok, 'Prefix ok');
    const snapshot = engMid.exportSnapshot();
    const engReconnected = new GameEngine({ matchSeed: 1, presetId: 'blitz', firstPlayer: 1 });
    engReconnected.importSnapshot(snapshot);
    assertEq(engReconnected.getStateHash(), engMid.getStateHash(), 'Snapshot hash matches');
    for (let i = splitIdx; i < actionLog.length; i++) {
      assert(engReconnected.applyAction(actionLog[i]).ok, 'Tail ok');
    }
    assertEq(engReconnected.getStateHash(), engA.getStateHash(), 'Reconnected end hash matches');
  });

  // 7. CP Tactical Card disruption in REACTION_WINDOW
  await test('Reaction Window: Defender plays shift_die (1 CP) to disrupt attacker Ultimate', () => {
    const eng = new GameEngine({ matchSeed: 12345, presetId: 'classic', firstPlayer: 0 });
    eng.applyAction(createAction(1, 0, ACTION_TYPES.SELECT_HERO, { heroId: 'berserker' }));
    eng.applyAction(createAction(2, 1, ACTION_TYPES.SELECT_HERO, { heroId: 'paladin' }));

    const snap = eng.exportSnapshot();
    snap.state.dice = [1, 2, 3, 4, 5];
    snap.state.rollsLeft = 1;
    snap.stateHash = computeStateHash(snap.state);
    eng.importSnapshot(snap);

    const sel = eng.applyAction(
      createAction(3, 0, ACTION_TYPES.SELECT_SKILL, { skillId: 'titan_wrath' })
    );
    assert(sel.ok, 'Selecting Гнев Титана succeeds');
    assertEq(eng.getState().phase, PHASES.REACTION_WINDOW, 'Defender has 1 CP -> REACTION_WINDOW');

    const disrupt = eng.applyAction(
      createAction(4, 1, ACTION_TYPES.PLAY_CARD, { cardId: 'shift_die', dieIndex: 0, delta: 1 })
    );
    assert(disrupt.ok, 'Defender shift_die card succeeds');
    assertEq(eng.getState().phase, PHASES.SKILL_SELECT, 'Disrupted ult returns to SKILL_SELECT');
    assertEq(eng.getState().players[1].cp, 0, 'Defender spent 1 CP');
    assertEq(eng.getState().players[1].cardCharges.shift_die, 1, 'shift_die charges decremented 2 -> 1');

    // Attacker MUST NOT be able to modify dice back after defender already reacted!
    const snap2 = eng.exportSnapshot();
    snap2.state.players[0].cp = 4;
    snap2.stateHash = computeStateHash(snap2.state);
    eng.importSnapshot(snap2);

    const lockedTry = eng.applyAction(
      createAction(5, 0, ACTION_TYPES.PLAY_CARD, { cardId: 'shift_die', dieIndex: 0, delta: -1 })
    );
    assert(
      !lockedTry.ok && lockedTry.reason === 'DICE_LOCKED_AFTER_REACTION',
      'Attacker cannot modify dice after defender reaction'
    );

    const fallback = eng.applyAction(
      createAction(5, 0, ACTION_TYPES.SELECT_SKILL, { skillId: 'sword_strike' })
    );
    assert(fallback.ok, 'Fallback Удар мечом works');
    assertEq(eng.getState().phase, PHASES.DEFENSE_ROLL, 'Proceeds to DEFENSE_ROLL');

    // Also verify single-use card exhaustion (aegis_ward has 1 charge) during normal offense
    const eng2 = new GameEngine({ matchSeed: 99999, presetId: 'classic', firstPlayer: 0 });
    eng2.applyAction(createAction(1, 0, ACTION_TYPES.SELECT_HERO, { heroId: 'berserker' }));
    eng2.applyAction(createAction(2, 1, ACTION_TYPES.SELECT_HERO, { heroId: 'paladin' }));
    const s2 = eng2.exportSnapshot();
    s2.state.players[0].cp = 4;
    s2.stateHash = computeStateHash(s2.state);
    eng2.importSnapshot(s2);

    const aegis1 = eng2.applyAction(createAction(3, 0, ACTION_TYPES.PLAY_CARD, { cardId: 'aegis_ward' }));
    assert(aegis1.ok, 'First aegis_ward succeeds');
    assertEq(eng2.getState().players[0].cardCharges.aegis_ward, 0, 'aegis_ward charges exhausted 1 -> 0');

    const aegis2 = eng2.applyAction(createAction(4, 0, ACTION_TYPES.PLAY_CARD, { cardId: 'aegis_ward' }));
    assert(!aegis2.ok && aegis2.reason === 'NO_CARD_CHARGES', 'Second aegis_ward rejected with NO_CARD_CHARGES');

    // Also verify aegis_ward cannot be wasted when Armor is already active (even if charges remain)
    const sArmor = eng2.exportSnapshot();
    sArmor.state.players[0].cardCharges.aegis_ward = 1;
    sArmor.state.players[0].cp = 4;
    sArmor.state.players[0].statuses.armor = 1;
    sArmor.stateHash = computeStateHash(sArmor.state);
    eng2.importSnapshot(sArmor);
    const aegisDup = eng2.applyAction(createAction(4, 0, ACTION_TYPES.PLAY_CARD, { cardId: 'aegis_ward' }));
    assert(!aegisDup.ok && aegisDup.reason === 'ARMOR_ALREADY_ACTIVE', 'aegis_ward rejected when armor active');

    // Verify AI can evaluate & play reroll_one in reaction to disrupt an Ultimate when shift_die is exhausted
    const engAi = new GameEngine({ matchSeed: 77777, presetId: 'classic', firstPlayer: 0 });
    engAi.applyAction(createAction(1, 0, ACTION_TYPES.SELECT_HERO, { heroId: 'berserker' }));
    engAi.applyAction(createAction(2, 1, ACTION_TYPES.SELECT_HERO, { heroId: 'paladin' }));
    const sAi = engAi.exportSnapshot();
    sAi.state.dice = [1, 2, 3, 4, 5];
    sAi.state.rollsLeft = 0;
    sAi.state.players[1].cp = 1;
    sAi.state.players[1].cardCharges.shift_die = 0;
    sAi.state.players[1].cardCharges.reroll_one = 2;
    sAi.stateHash = computeStateHash(sAi.state);
    engAi.importSnapshot(sAi);
    assert(engAi.applyAction(createAction(3, 0, ACTION_TYPES.SELECT_SKILL, { skillId: 'titan_wrath' })).ok, 'Ult selected');
    const aiReact = decideAiAction(engAi.getState(), 1);
    assertEq(aiReact.type, ACTION_TYPES.PLAY_CARD, 'AI plays card in reaction against Ultimate');
    assertEq(aiReact.payload.cardId, 'reroll_one', 'AI uses reroll_one when shift_die is unavailable');

    // Verify set_six flips 1..5 to 6 immediately and rejects a die that is already 6
    const s3 = eng2.exportSnapshot();
    s3.state.dice = [1, 2, 3, 4, 6];
    s3.state.rollsLeft = 2;
    s3.state.players[0].cp = 4;
    s3.stateHash = computeStateHash(s3.state);
    eng2.importSnapshot(s3);

    const badSix = eng2.applyAction(
      createAction(4, 0, ACTION_TYPES.PLAY_CARD, { cardId: 'set_six', dieIndex: 4 })
    );
    assert(!badSix.ok && badSix.reason === 'ALREADY_SIX', 'set_six rejects die already on 6');

    const okSix = eng2.applyAction(
      createAction(4, 0, ACTION_TYPES.PLAY_CARD, { cardId: 'set_six', dieIndex: 0 })
    );
    assert(okSix.ok, 'set_six flips non-6 die to 6');
    assertEq(eng2.getState().dice[0], 6, 'Die #1 turned into 6');
    assertEq(eng2.getState().players[0].cardCharges.set_six, 0, 'set_six charge spent 1 -> 0');
  });

  // 8. 4x4 Hero Roster Balance & New Statuses (Pyromancer & Shadow)
  await test('Pyromancer & Shadow mechanics: fire_mastery, poison, evasive, and defense status', () => {
    const pDef = evaluateDefense(HEROES.pyromancer, [1, 4, 6]);
    assertEq(pDef.counter, 1, 'Pyromancer spark counter');
    assertEq(pDef.block, 2, 'Pyromancer flame(1)+meteor(1) block');
    assertEq(pDef.selfStatuses.length, 1, 'Pyromancer meteor grants 1 selfStatus');
    assertEq(pDef.selfStatuses[0].id, 'fire_mastery', 'Pyromancer meteor grants fire_mastery');

    const sDef = evaluateDefense(HEROES.shadow, [1, 4, 6]);
    assertEq(sDef.counter, 1, 'Shadow dagger counter');
    assertEq(sDef.block, 3, 'Shadow shadow(1)+venom(2) block');
    assertEq(sDef.cp, 1, 'Shadow venom grants +1 CP');

    // Verify fire_mastery passive +1 and Supernova +2 consumption, plus persistent poison DoT
    const eng = new GameEngine({ matchSeed: 424242, presetId: 'classic', firstPlayer: 0 });
    eng.applyAction(createAction(1, 0, ACTION_TYPES.SELECT_HERO, { heroId: 'pyromancer' }));
    eng.applyAction(createAction(2, 1, ACTION_TYPES.SELECT_HERO, { heroId: 'shadow' }));

    const snap = eng.exportSnapshot();
    snap.state.players[0].statuses.fire_mastery = 2;
    snap.state.players[1].statuses.poison = 2;
    snap.state.players[1].cp = 0; // skip reaction window
    snap.state.dice = [1, 2, 3, 4, 5];
    snap.state.rollsLeft = 1;
    snap.stateHash = computeStateHash(snap.state);
    eng.importSnapshot(snap);

    const ult = eng.applyAction(createAction(3, 0, ACTION_TYPES.SELECT_SKILL, { skillId: 'supernova' }));
    assert(ult.ok, 'Pyromancer Supernova succeeds');
    const afterUlt = eng.getState();
    // 10 base + 2*2 consumed fire_mastery = 14 dmg -> 30 - 14 = 16 HP; then P1 upkeep: 2*3 burn (6) + 2 poison (2) = 8 -> 8 HP
    assertEq(afterUlt.players[0].statuses.fire_mastery || 0, 0, 'Supernova consumes all fire_mastery');
    assertEq(afterUlt.players[1].statuses.poison, 2, 'Poison persists without decaying');
    assertEq(afterUlt.players[1].hp, 8, 'Supernova + Burn + Poison damage calculated cleanly');

    // Verify Shadow Evasive triggers BEFORE Defense Roll on blockable attacks:
    // 5-6 avoids all damage and skips DEFENSE_ROLL; 1-4 consumes stack and opens DEFENSE_ROLL
    let dodgedBlockable = false;
    let missedToDefense = false;
    for (let seed = 1; seed <= 40 && (!dodgedBlockable || !missedToDefense); seed++) {
      const e3 = new GameEngine({ matchSeed: seed, presetId: 'classic', firstPlayer: 0 });
      e3.applyAction(createAction(1, 0, ACTION_TYPES.SELECT_HERO, { heroId: 'berserker' }));
      e3.applyAction(createAction(2, 1, ACTION_TYPES.SELECT_HERO, { heroId: 'shadow' }));
      const sp = e3.exportSnapshot();
      sp.state.players[1].statuses.evasive = 1;
      sp.state.players[1].cp = 0;
      sp.state.dice = [1, 2, 3, 4, 5]; // 3 swords -> sword_strike (5 blockable dmg)
      sp.state.rollsLeft = 1;
      sp.stateHash = computeStateHash(sp.state);
      e3.importSnapshot(sp);

      const events = [];
      e3.subscribe((ev) => events.push(ev));
      const hit = e3.applyAction(createAction(3, 0, ACTION_TYPES.SELECT_SKILL, { skillId: 'sword_strike' }));
      assert(hit.ok, 'sword_strike ok');
      const evEvt = events.find((ev) => ev.type === 'EVASION_ROLLED');
      assert(Boolean(evEvt), 'EVASION_ROLLED emitted before defense');
      const st3 = e3.getState();

      if (evEvt.payload.evaded) {
        dodgedBlockable = true;
        assert(st3.phase !== PHASES.DEFENSE_ROLL, 'Successful Evasion skips DEFENSE_ROLL');
        assertEq(st3.lastCombat.evaded, true, 'lastCombat marks evaded');
        assertEq(st3.lastCombat.finalDamage, 0, 'Evaded blockable attack deals 0 damage');
        assertEq(st3.players[1].hp, 30, 'Shadow takes 0 HP loss when evading');
        assertEq(st3.players[1].statuses.evasive || 0, 0, 'Evasive stack consumed');
      } else {
        missedToDefense = true;
        assertEq(st3.phase, PHASES.DEFENSE_ROLL, 'Failed Evasion proceeds to DEFENSE_ROLL');
        assertEq(st3.players[1].statuses.evasive || 0, 0, 'Evasive stack consumed before defense');
        assertEq(st3.pendingSkill.evasionResult.roll, evEvt.payload.roll, 'Evade roll stored on pendingSkill');
      }
    }
    assert(dodgedBlockable && missedToDefense, 'Evasive pre-defense tested for both dodge (5-6) and miss->defense (1-4)');

    // Also verify Evasive dodges unblockable non-ultimate attacks (Shieldbreaker)
    let dodgedOnce = false;
    for (let seed = 1; seed <= 30 && !dodgedOnce; seed++) {
      const e2 = new GameEngine({ matchSeed: seed, presetId: 'classic', firstPlayer: 0 });
      e2.applyAction(createAction(1, 0, ACTION_TYPES.SELECT_HERO, { heroId: 'berserker' }));
      e2.applyAction(createAction(2, 1, ACTION_TYPES.SELECT_HERO, { heroId: 'shadow' }));
      const sp = e2.exportSnapshot();
      sp.state.players[1].statuses.evasive = 1;
      sp.state.players[1].cp = 0;
      sp.state.dice = [6, 6, 6, 1, 2]; // shieldbreaker: 9 unblockable (non-ultimate)
      sp.state.rollsLeft = 1;
      sp.stateHash = computeStateHash(sp.state);
      e2.importSnapshot(sp);
      const hit = e2.applyAction(createAction(3, 0, ACTION_TYPES.SELECT_SKILL, { skillId: 'shieldbreaker' }));
      assert(hit.ok, 'Shieldbreaker ok');
      const st2 = e2.getState();
      if (st2.lastCombat.evaded) {
        dodgedOnce = true;
        assertEq(st2.lastCombat.finalDamage, 0, 'Evaded attack deals 0 damage');
        assertEq(st2.players[1].hp, 30, 'Shadow takes 0 HP loss when evading');
        assertEq(st2.players[1].statuses.evasive || 0, 0, 'Evasive stack consumed');
      }
    }
    assert(dodgedOnce, 'Shadow Evasive successfully triggers within 30 deterministic seeds');
  });

  // 9. 4x4 AI vs AI Balance & Stability Matrix (6 pairs x 60 matches = 360 matches)
  await test('Balance & stability: 4x4 AI vs AI matrix (360 matches across all 6 hero pairs)', () => {
    const ids = HERO_LIST.map((h) => h.id);
    assertEq(ids.length, 4, '4 active heroes in roster');
    const totals = Object.fromEntries(ids.map((id) => [id, { w: 0, l: 0, d: 0 }]));
    const perPair = 60;

    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i];
        const b = ids[j];
        let aWins = 0;
        let bWins = 0;
        let draws = 0;
        let totalTurns = 0;

        for (let m = 0; m < perPair; m++) {
          const firstPlayer = m % 2 === 0 ? 0 : 1;
          const eng = new GameEngine({
            matchSeed: (0x51a70001 + i * 100003 + j * 10007 + m * 7919) >>> 0,
            presetId: 'classic',
            firstPlayer,
          });
          let steps = 0;
          while (eng.getState().phase !== PHASES.MATCH_END && steps < 450) {
            steps++;
            const st = eng.getState();
            const actor = getExpectedActor(st);
            const action = decideAiAction(st, actor, actor === 0 ? a : b);
            const res = eng.applyAction(action);
            assert(res.ok, `Sim ${a} vs ${b} m=${m} step=${steps} failed: ${res.reason}`);
          }
          const end = eng.getState();
          assertEq(end.phase, PHASES.MATCH_END, `Match ${a} vs ${b} m=${m} must terminate`);
          totalTurns += end.turnNumber;
          if (end.draw) {
            draws++;
            totals[a].d++;
            totals[b].d++;
          } else if (end.winner === 0) {
            aWins++;
            totals[a].w++;
            totals[b].l++;
          } else {
            bWins++;
            totals[b].w++;
            totals[a].l++;
          }
        }
        const avgTurns = (totalTurns / perPair).toFixed(1);
        results.push({
          name: `  -> ${a} vs ${b}: ${aWins}-${bWins} (draws=${draws}, avgTurns=${avgTurns})`,
          ok: true,
        });
      }
    }

    for (const id of ids) {
      const t = totals[id];
      const wr = Math.round((t.w / Math.max(1, t.w + t.l)) * 100);
      results.push({ name: `  -> Overall ${id}: ${t.w}W/${t.l}L/${t.d}D (${wr}%)`, ok: true });
      assert(wr >= 40 && wr <= 60, `Overall winrate skewed for ${id}: ${wr}%`);
    }
  });

  // 9. Online SessionManager E2E
  await test('Online SessionManager E2E: P1 + P2 Commit-Reveal, blind pick, sync, Chat & Spectator', async () => {
    const bus = [];
    function makeMockTransport() {
      const msgCbs = new Set();
      const statusCbs = new Set();
      let crypto = null;
      let roomId = '';
      const entry = {
        async deliverRaw(raw) {
          if (!crypto) return;
          const env = await crypto.decrypt(raw);
          if (!env || env.roomId !== roomId) return;
          for (const cb of msgCbs) cb(env);
        },
      };
      bus.push(entry);
      return {
        onMessage: (cb) => { msgCbs.add(cb); return () => msgCbs.delete(cb); },
        onStatus: (cb) => { statusCbs.add(cb); return () => statusCbs.delete(cb); },
        async connect(room) {
          roomId = room.roomId;
          crypto = new RoomCrypto(room.roomKeyHex);
          for (const cb of statusCbs) cb({ status: 'online', connectedRelays: 1 });
        },
        async send(env) {
          const raw = await crypto.encrypt(env);
          setTimeout(() => {
            for (const peer of bus) peer.deliverRaw(raw);
          }, 5);
        },
        close() {},
      };
    }

    const memStore = new Map();
    const mockSaveStore = {
      saveMatch: (id, p) => memStore.set(`${id}_${p.localUserId}`, p),
      loadMatch: (id, uid) => memStore.get(`${id}_${uid}`) || null,
    };

    const spec = createRoomSpec('classic');
    let p1Live = false;
    let p2Live = false;
    let specLive = false;
    let p2ChatReceived = null;

    const s1 = new SessionManager({
      transport: makeMockTransport(),
      saveStore: mockSaveStore,
      localUser: { id: 'user_p1', name: 'Dima' },
      callbacks: { onMatchLive: () => { p1Live = true; } },
    });
    const s2 = new SessionManager({
      transport: makeMockTransport(),
      saveStore: mockSaveStore,
      localUser: { id: 'user_p2', name: 'Vlad' },
      callbacks: {
        onMatchLive: () => { p2Live = true; },
        onChatMessage: (m) => { p2ChatReceived = m; },
      },
    });
    const s3 = new SessionManager({
      transport: makeMockTransport(),
      saveStore: mockSaveStore,
      localUser: { id: 'user_spec', name: 'Viewer' },
      callbacks: { onMatchLive: () => { specLive = true; } },
    });

    const waitUntil = async (pred, timeoutMs = 2000) => {
      const start = Date.now();
      while (!pred()) {
        if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for online state');
        await new Promise((r) => setTimeout(r, 20));
      }
    };

    await s1.hostRoom(spec);
    await s2.joinRoom(spec);
    await waitUntil(() => s1.matchSeed !== null && s2.matchSeed !== null);
    assertEq(s1.matchSeed, s2.matchSeed, 'Identical matchSeed');

    await s1.pickHero('berserker');
    await s2.pickHero('paladin');
    await waitUntil(() => p1Live && p2Live);
    assertEq(s1.engine.getStateHash(), s2.engine.getStateHash(), 'Post-pick hash match');

    // Pre-match briefing readiness sync: P1 skips early -> stays paused until P2 finishes
    assert(!s1.isBriefingBothReady() && !s2.isBriefingBothReady(), 'Briefing initially not ready');
    s1.markBriefingReady();
    await waitUntil(() => s2.getBriefingState().peerReady === true);
    assert(!s1.isBriefingBothReady(), 'P1 waits for P2 briefing');
    assert(!s2.isBriefingBothReady(), 'P2 still reading briefing');
    s2.markBriefingReady();
    await waitUntil(() => s1.isBriefingBothReady() && s2.isBriefingBothReady());

    await s3.joinRoom(spec);
    await waitUntil(() => s3.role === 'Spectator' && specLive);
    assertEq(s3.engine.getStateHash(), s1.engine.getStateHash(), 'Spectator synced');
    assert(s3.isBriefingBothReady(), 'Spectator receives synced briefingReady state');

    const active = s1.engine.getState().activePlayer;
    const roller = active === 0 ? s1 : s2;
    assert(roller.sendAction(ACTION_TYPES.ROLL_DICE, { held: [false, false, false, false, false] }).ok, 'Roll ok');
    await waitUntil(
      () => s1.engine.getState().seq === 3 && s2.engine.getState().seq === 3 && s3.engine.getState().seq === 3
    );
    assertEq(s1.engine.getStateHash(), s2.engine.getStateHash(), 'Roll hash P1==P2');
    assertEq(s1.engine.getStateHash(), s3.engine.getStateHash(), 'Roll hash P1==Spectator');

    s1.sendChat('Удачи!');
    await waitUntil(() => p2ChatReceived && p2ChatReceived.text === 'Удачи!');

    // Verify spectator count does not inflate on repeated HELLO and spoofed actions are ignored
    s3._sendHello();
    await new Promise((r) => setTimeout(r, 40));
    assertEq(s1.spectatorCount, 1, 'Spectator count deduplicated by user.id');

    const seqBeforeSpoof = s1.engine.peekState().seq;
    s3._send('ACTION', {
      action: createAction(seqBeforeSpoof + 1, 0, ACTION_TYPES.RESIGN, {}),
    });
    await new Promise((r) => setTimeout(r, 40));
    assertEq(s1.engine.peekState().seq, seqBeforeSpoof, 'Spectator spoofed ACTION rejected');

    // Verify waiting peer can advance stalled opponent turn via sendTimeoutAuto
    const curActive = s1.engine.peekState().activePlayer;
    const waiter = curActive === 0 ? s2 : s1;
    const prevSeq = s1.engine.peekState().seq;
    assert(waiter.sendTimeoutAuto(curActive).ok, 'Waiting peer sends deterministic TIMEOUT_AUTO');
    await waitUntil(() => s1.engine.peekState().seq === prevSeq + 1 && s2.engine.peekState().seq === prevSeq + 1);
    assertEq(s1.engine.getStateHash(), s2.engine.getStateHash(), 'Post-timeout hash P1==P2');

    s1.leaveRoom();
    s2.leaveRoom();
    s3.leaveRoom();
  });

  // 11. MQTT stream reassembly for fragmented WebSocket frames
  await test('MQTT stream parser reassembles fragmented PUBLISH packets cleanly', () => {
    const topic = 'dtl/v1/test';
    const payload = JSON.stringify({ e: 1, ct: 'x'.repeat(300) });
    const topicBytes = new TextEncoder().encode(topic);
    const payloadBytes = new TextEncoder().encode(payload);
    const remLen = 2 + topicBytes.length + payloadBytes.length;
    const lenBytes = [];
    let x = remLen;
    do {
      let d = x % 128;
      x = Math.floor(x / 128);
      if (x > 0) d |= 0x80;
      lenBytes.push(d);
    } while (x > 0);
    const frame = new Uint8Array(1 + lenBytes.length + remLen);
    frame[0] = 0x30;
    frame.set(lenBytes, 1);
    let p = 1 + lenBytes.length;
    frame[p++] = (topicBytes.length >> 8) & 0xff;
    frame[p++] = topicBytes.length & 0xff;
    frame.set(topicBytes, p);
    p += topicBytes.length;
    frame.set(payloadBytes, p);

    const part1 = frame.slice(0, 70);
    const part2 = frame.slice(70);
    const r1 = parseMqttStream(part1);
    assertEq(r1.packets.length, 0, 'First fragment yields 0 complete packets');
    assertEq(r1.remaining.length, 70, 'First fragment retained in remaining buffer');

    const combined = new Uint8Array(r1.remaining.length + part2.length);
    combined.set(r1.remaining, 0);
    combined.set(part2, r1.remaining.length);
    const r2 = parseMqttStream(combined);
    assertEq(r2.packets.length, 1, 'Combined buffer yields 1 complete PUBLISH');
    assertEq(r2.remaining.length, 0, 'No leftover bytes after reassembly');
    assertEq(r2.packets[0].topic, topic, 'Reassembled topic matches');
    assertEq(r2.packets[0].payload, payload, 'Reassembled payload matches');
  });

  // 12. Deterministic arena selection by matchSeed (identical table for both players)
  await test('Arenas: pickArenaForSeed is deterministic and covers all 4 themed tables', () => {
    assertEq(ARENA_LIST.length, 4, '4 themed arenas registered');
    const a1 = pickArenaForSeed(123456789);
    const a2 = pickArenaForSeed(123456789);
    assertEq(a1.id, a2.id, 'Same matchSeed always yields identical arena for P1 & P2');

    const seen = new Set();
    for (let s = 1; s <= 64; s++) {
      seen.add(pickArenaForSeed(s).id);
    }
    assertEq(seen.size, 4, 'Seeds distribute across all 4 arenas');
  });

  // 13. Group chat_instance open-table directory (ChatLobbyDirectory)
  await test('ChatLobbyDirectory: isolated chat_instance channel, advert/query/close & token validation', async () => {
    const chA = deriveChatLobbyChannel('chat_group_alpha');
    const chB = deriveChatLobbyChannel('chat_group_beta');
    assert(chA && chB, 'Channels derived for valid chat_instance');
    assert(chA.roomId !== chB.roomId, 'Different groups get different opaque roomIds');
    assert(chA.roomKeyHex !== chB.roomKeyHex, 'Different groups get different AES keys');
    assertEq(deriveChatLobbyChannel(''), null, 'Empty chat_instance rejected');

    // In-memory encrypted bus shared by two peers in the same group
    const peers = new Set();
    function makeMockLobbyTransport() {
      let crypto = null;
      let roomId = null;
      const msgL = new Set();
      const statusL = new Set();
      const node = {
        onMessage: (cb) => {
          msgL.add(cb);
          return () => msgL.delete(cb);
        },
        onStatus: (cb) => {
          statusL.add(cb);
          return () => statusL.delete(cb);
        },
        async connect(spec) {
          roomId = spec.roomId;
          crypto = new RoomCrypto(spec.roomKeyHex);
          peers.add(node);
          statusL.forEach((cb) => cb({ status: 'online', connectedRelays: 1 }));
        },
        async send(env) {
          if (!crypto) return;
          const raw = await crypto.encrypt(env);
          for (const p of peers) {
            if (p !== node && p._roomId() === roomId) {
              p._deliver(raw);
            }
          }
        },
        close() {
          peers.delete(node);
          crypto = null;
        },
        _roomId: () => roomId,
        async _deliver(raw) {
          if (!crypto) return;
          const env = await crypto.decrypt(raw);
          if (env) msgL.forEach((cb) => cb(env));
        },
      };
      return node;
    }

    let guestTables = [];
    const hostDir = new ChatLobbyDirectory({
      transport: makeMockLobbyTransport(),
      localUser: { id: 'u_host', name: 'Хост' },
    });
    const guestDir = new ChatLobbyDirectory({
      transport: makeMockLobbyTransport(),
      localUser: { id: 'u_guest', name: 'Гость' },
      onUpdate: (tables) => {
        guestTables = tables;
      },
    });

    await hostDir.start('chat_group_alpha');
    const room = createRoomSpec('blitz');
    hostDir.startAdvertising(room);

    await guestDir.start('chat_group_alpha');
    await new Promise((r) => setTimeout(r, 40));

    assertEq(guestTables.length, 1, 'Guest discovers host open table via TABLE_QUERY/ADVERT');
    assertEq(guestTables[0].roomId, room.roomId, 'Discovered roomId matches');
    assertEq(guestTables[0].presetId, 'blitz', 'Discovered preset matches');
    assertEq(guestTables[0].hostName, 'Хост', 'Discovered hostName matches');
    assertEq(hostDir.getTables().length, 0, 'Host does not list its own table');

    // Forged/invalid token advert must be ignored
    guestDir._onEnvelope({
      roomId: chA.roomId,
      senderId: 'u_evil',
      type: 'TABLE_ADVERT',
      table: { roomId: 'deadbeef', token: 'invalid!token', hostId: 'u_evil', hostName: 'Evil' },
    });
    assertEq(guestDir.getTables().length, 1, 'Invalid token advert rejected');

    hostDir.stopAdvertising();
    await new Promise((r) => setTimeout(r, 40));
    assertEq(guestDir.getTables().length, 0, 'TABLE_CLOSED removes table from guest list');

    hostDir.stop();
    guestDir.stop();
  });

  // 14. Online resilience: dropped ACTION self-heals via PING/PONG & equal-seq conflict resolves to P1
  await test('SessionManager: dropped ACTION heals via PING/PONG and equal-seq split-brain resolves to P1', async () => {
    const room = createRoomSpec('classic');
    let partitioned = false;
    let dropKind = null;
    const peers = new Set();

    function makeFaultyTransport() {
      let crypto = null;
      const msgL = new Set();
      const statusL = new Set();
      const node = {
        onMessage: (cb) => {
          msgL.add(cb);
          return () => msgL.delete(cb);
        },
        onStatus: (cb) => {
          statusL.add(cb);
          return () => statusL.delete(cb);
        },
        async connect(r) {
          crypto = new RoomCrypto(r.roomKeyHex);
          peers.add(node);
          statusL.forEach((cb) => cb({ status: 'online', connectedRelays: 1 }));
        },
        ensureConnected() {},
        async send(env) {
          if (!crypto || partitioned) return;
          if (dropKind && env.kind === dropKind) {
            dropKind = null; // drop once
            return;
          }
          const raw = await crypto.encrypt(env);
          for (const p of peers) {
            if (p !== node) p._deliver(raw);
          }
        },
        close() {
          peers.delete(node);
          crypto = null;
        },
        async _deliver(raw) {
          if (!crypto) return;
          const env = await crypto.decrypt(raw);
          if (env) msgL.forEach((cb) => cb(env));
        },
      };
      return node;
    }

    function makeStore() {
      const m = new Map();
      return {
        saveMatch: (id, p) => m.set(id, p),
        loadMatch: (id) => m.get(id) || null,
      };
    }

    const waitUntil = async (fn, timeoutMs = 2500) => {
      const start = Date.now();
      while (!fn()) {
        if (Date.now() - start > timeoutMs) throw new Error('Resilience E2E timeout');
        await new Promise((r) => setTimeout(r, 15));
      }
    };

    const s1 = new SessionManager({
      transport: makeFaultyTransport(),
      saveStore: makeStore(),
      localUser: { id: 'p1_res', name: 'P1' },
      callbacks: {},
    });
    const s2 = new SessionManager({
      transport: makeFaultyTransport(),
      saveStore: makeStore(),
      localUser: { id: 'p2_res', name: 'P2' },
      callbacks: {},
    });

    try {
      await s1.hostRoom(room);
      await s2.joinRoom(room);
      await waitUntil(() => s1.engine && s2.engine);

      await s1.pickHero('berserker');
      await s2.pickHero('paladin');
      await waitUntil(() => s1.engine.peekState().seq === 2 && s2.engine.peekState().seq === 2);

      // 1) Drop the ACTION frame so actor is at seq=3 while peer stays stuck at seq=2
      const firstActor = s1.engine.peekState().activePlayer;
      const active = firstActor === 0 ? s1 : s2;
      const passive = firstActor === 0 ? s2 : s1;
      dropKind = 'ACTION';
      assert(
        active.sendAction(ACTION_TYPES.ROLL_DICE, { held: [false, false, false, false, false] }).ok,
        'Active rolls dice (packet intentionally dropped)'
      );
      await new Promise((r) => setTimeout(r, 40));
      assertEq(active.engine.peekState().seq, 3, 'Active advanced to seq=3');
      assertEq(passive.engine.peekState().seq, 2, 'Passive missed ACTION and is at seq=2');

      // Triggering PING immediately reconciles the missing ACTION via SYNC_STATE
      active._sendPing();
      await waitUntil(() => passive.engine.peekState().seq === 3);
      assertEq(s1.engine.getStateHash(), s2.engine.getStateHash(), 'Healed dropped ACTION hash P1==P2');

      // 2) Simulate equal-seq split-brain during a brief network partition
      partitioned = true;
      const turnActor = s1.engine.peekState().activePlayer;
      const p1Act =
        turnActor === 0
          ? s1.sendAction(ACTION_TYPES.ROLL_DICE, { held: [true, false, false, false, false] })
          : s1.sendTimeoutAuto(turnActor);
      assert(p1Act.ok, 'P1 advances locally to seq=4 during partition');
      const p2Act =
        turnActor === 1
          ? s2.sendAction(ACTION_TYPES.ROLL_DICE, { held: [false, true, false, false, false] })
          : s2.sendTimeoutAuto(turnActor);
      assert(p2Act.ok, 'P2 advances locally to a different seq=4 during partition');
      assertEq(s1.engine.peekState().seq, 4, 'P1 at seq=4');
      assertEq(s2.engine.peekState().seq, 4, 'P2 at seq=4');
      assert(s1.engine.getStateHash() !== s2.engine.getStateHash(), 'Hashes diverged during partition');

      const canonicalP1Hash = s1.engine.getStateHash();
      partitioned = false;
      s2._sendPing();
      await waitUntil(() => s2.engine.getStateHash() === canonicalP1Hash);
      assertEq(s1.engine.getStateHash(), canonicalP1Hash, 'P1 kept canonical state');
      assertEq(s2.engine.getStateHash(), canonicalP1Hash, 'P2 converged to P1 canonical state');
    } finally {
      s1.leaveRoom();
      s2.leaveRoom();
    }
  });

  // 15. MQTT stream parser handles PINGRESP and SUBACK control frames
  await test('MQTT stream parser decodes PINGRESP and SUBACK frames cleanly', () => {
    const chunk = new Uint8Array([
      0x90, 0x03, 0x00, 0x01, 0x00, // SUBACK
      0xd0, 0x00, // PINGRESP
    ]);
    const res = parseMqttStream(chunk);
    assertEq(res.packets.length, 2, 'Parsed 2 control frames');
    assertEq(res.packets[0].type, 'SUBACK', 'First frame is SUBACK');
    assertEq(res.packets[1].type, 'PINGRESP', 'Second frame is PINGRESP');
    assertEq(res.remaining.length, 0, 'No trailing bytes');
  });

  // 16. SessionManager APP_VERSION mismatch detection during HELLO/JOIN_ACCEPT handshake
  await test('SessionManager detects APP_VERSION mismatch during handshake and blocks match start', async () => {
    const spec = createRoomSpec('classic');
    const peers = [];
    const makeBusTransport = () => {
      const msgListeners = new Set();
      const statusListeners = new Set();
      let crypto = null;
      const t = {
        onMessage(cb) {
          msgListeners.add(cb);
          return () => msgListeners.delete(cb);
        },
        onStatus(cb) {
          statusListeners.add(cb);
          return () => statusListeners.delete(cb);
        },
        async connect(r) {
          crypto = new RoomCrypto(r.roomKeyHex);
          for (const cb of statusListeners) cb({ status: 'online', connectedRelays: 1 });
        },
        async send(env) {
          const cipher = await crypto.encrypt(env);
          queueMicrotask(async () => {
            for (const p of peers) {
              const dec = await p.crypto.decrypt(cipher);
              if (dec && dec.roomId === spec.roomId) {
                for (const cb of p.msgListeners) cb(dec);
              }
            }
          });
        },
        close() {},
        get crypto() {
          return crypto;
        },
        msgListeners,
      };
      peers.push(t);
      return t;
    };

    const memStore = {
      saveMatch() {},
      loadMatch() {
        return null;
      },
    };
    const p1Mismatches = [];
    const p2Mismatches = [];

    const s1 = new SessionManager({
      transport: makeBusTransport(),
      saveStore: memStore,
      localUser: { id: 'p1_ver', name: 'Host' },
      appVersion: 'v0.7.11',
      callbacks: {
        onAppVersionMismatch: (info) => p1Mismatches.push(info),
      },
    });
    const s2 = new SessionManager({
      transport: makeBusTransport(),
      saveStore: memStore,
      localUser: { id: 'p2_ver', name: 'Guest' },
      appVersion: 'v0.7.99',
      callbacks: {
        onAppVersionMismatch: (info) => p2Mismatches.push(info),
      },
    });

    try {
      await s1.hostRoom(spec);
      await s2.joinRoom(spec);
      const deadline = Date.now() + 1500;
      while ((p1Mismatches.length === 0 || p2Mismatches.length === 0) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assertEq(p1Mismatches.length, 1, 'P1 received APP_VERSION mismatch callback');
      assertEq(p2Mismatches.length, 1, 'P2 received APP_VERSION mismatch callback');
      assertEq(p1Mismatches[0].remoteVersion, 'v0.7.99', 'P1 saw P2 remote version');
      assertEq(p2Mismatches[0].remoteVersion, 'v0.7.11', 'P2 saw P1 remote version');
      assertEq(s1.matchSeed, null, 'P1 did not derive matchSeed on version mismatch');
      assertEq(s2.matchSeed, null, 'P2 did not derive matchSeed on version mismatch');
    } finally {
      s1.leaveRoom();
      s2.leaveRoom();
    }
  });

  // 17. WssMultiRelayTransport flood/oversize guard before AES-GCM decrypt & corrupt MQTT frame guard
  await test('WssMultiRelayTransport enforces payload size limit & rate-limit before AES-GCM decrypt', async () => {
    // Huge MQTT Remaining Length (> 256 KB) must be rejected immediately by parser
    const hugeFrame = new Uint8Array([0x30, 0x80, 0x80, 0x20, 0x00, 0x01, 0x61]); // remLen = 524288
    const parsedHuge = parseMqttStream(hugeFrame);
    assertEq(parsedHuge.packets.length, 0, 'Oversized MQTT frame produced 0 packets');
    assertEq(parsedHuge.remaining.length, 0, 'Oversized MQTT frame discarded cleanly');

    const transport = new WssMultiRelayTransport({
      relays: [],
      maxPayloadBytes: 64,
      rateLimitMax: 3,
      rateLimitWindowMs: 5000,
    });
    transport.closed = false;
    transport.roomId = 'room_guard';
    let decryptCalls = 0;
    transport.crypto = {
      async decrypt(raw) {
        decryptCalls += 1;
        return { roomId: 'room_guard', senderId: 'peer', msgId: raw };
      },
    };
    const delivered = [];
    transport.onMessage((env) => delivered.push(env));

    // Oversize payload dropped BEFORE decrypt
    await transport._handleEncryptedPayload('x'.repeat(65));
    assertEq(decryptCalls, 0, 'Oversize payload never reached AES-GCM decrypt');
    assertEq(transport.droppedOversizeCount, 1, 'Oversize drop counter incremented');

    // Duplicate ciphertext across relays does NOT consume rate limit or decrypt twice
    await transport._handleEncryptedPayload('pkt_1');
    await transport._handleEncryptedPayload('pkt_1');
    await transport._handleEncryptedPayload('pkt_1');
    assertEq(decryptCalls, 1, 'Duplicate raw ciphertext decrypted only once');

    // Unique packets up to rateLimitMax (3) pass; 4th & 5th are rate-limited BEFORE decrypt
    await transport._handleEncryptedPayload('pkt_2');
    await transport._handleEncryptedPayload('pkt_3');
    await transport._handleEncryptedPayload('pkt_4');
    await transport._handleEncryptedPayload('pkt_5');
    assertEq(decryptCalls, 3, 'Rate limit stopped excess packets before decrypt');
    assertEq(delivered.length, 3, 'Only 3 envelopes delivered');
    assertEq(transport.droppedRateLimitCount, 2, '2 flood packets dropped by rate limit');
    transport.close();
  });

  // 18. ChatLobbyDirectory caps tables per host and globally against fake table spam
  await test('ChatLobbyDirectory enforces 1 table per host and global maxTables cap', async () => {
    let onMsg = null;
    const mockTransport = {
      onMessage(cb) {
        onMsg = cb;
        return () => {};
      },
      onStatus() {
        return () => {};
      },
      async connect() {},
      async send() {},
      close() {},
    };
    const dir = new ChatLobbyDirectory({
      transport: mockTransport,
      localUser: { id: 'viewer', name: 'Viewer' },
      maxTables: 3,
    });
    await dir.start('spam_chat_group');
    const roomId = dir.channel.roomId;

    // Single spammer sending 5 different rooms -> only latest 1 kept
    for (let i = 0; i < 5; i++) {
      const spec = createRoomSpec('classic');
      onMsg({
        roomId,
        senderId: 'spammer_1',
        msgId: `s_${i}`,
        type: 'TABLE_ADVERT',
        table: { roomId: spec.roomId, token: spec.token, hostId: 'spammer_1', hostName: 'Spammer' },
      });
    }
    assertEq(dir.getTables().length, 1, 'Single host limited to 1 open table');

    // 4 distinct hosts -> global maxTables=3 caps total and protects existing tables
    for (let h = 2; h <= 5; h++) {
      const spec = createRoomSpec('blitz');
      onMsg({
        roomId,
        senderId: `host_${h}`,
        msgId: `h_${h}`,
        type: 'TABLE_ADVERT',
        table: { roomId: spec.roomId, token: spec.token, hostId: `host_${h}`, hostName: `Host ${h}` },
      });
    }
    assertEq(dir.getTables().length, 3, 'Directory capped at maxTables=3');
    assertEq(dir.droppedSpamTablesCount, 2, '2 excess fake tables rejected');
    dir.stop();
  });

  // 19. WssMultiRelayTransport & SessionManager handle custom close code 4029 (Server Full)
  await test('WssMultiRelayTransport stops reconnect backoff on 4029 Server Full and notifies SessionManager', () => {
    const relay = { url: 'wss://duel.example/ws' };
    const transport = new WssMultiRelayTransport({ relays: [relay] });
    transport.closed = false;
    transport.roomId = 'room_full';
    const statuses = [];
    transport.onStatus((info) => statuses.push(info));

    let serverFullEvents = 0;
    const session = new SessionManager({
      transport,
      saveStore: { saveMatch() {}, loadMatch() { return null; } },
      localUser: { id: 'u_full', name: 'Duelist' },
      callbacks: {
        onServerFull: () => {
          serverFullEvents += 1;
        },
      },
    });

    const fakeEntry = {
      ws: { close() {} },
      ready: false,
      relay,
      openedAt: Date.now(),
      lastRxAt: Date.now(),
      awaitingPongSince: 0,
      rxBuf: new Uint8Array(0),
    };
    transport.sockets.set(relay.url, fakeEntry);
    transport._handleRelayClose(relay, fakeEntry, { code: WS_CLOSE_SERVER_FULL, reason: 'Server Full' });

    assertEq(transport.serverFull, true, 'Transport flagged serverFull');
    assertEq(transport.reconnectTimers.size, 0, 'No reconnect backoff timer scheduled on 4029');
    assertEq(statuses[statuses.length - 1].status, 'server_full', 'Emitted server_full status');
    assertEq(statuses[statuses.length - 1].closeCode, 4029, 'Emitted closeCode 4029');
    assertEq(serverFullEvents, 1, 'SessionManager fired onServerFull callback');
    session.leaveRoom();
  });

  return results;
}

if (typeof document !== 'undefined') {
  runAllTests().then((res) => {
    const out = document.getElementById('test-output');
    const failed = res.filter((r) => !r.ok);
    const lines = res.map((r) => (r.ok ? `PASS: ${r.name}` : `FAIL: ${r.name}\n${r.error}`));
    lines.push('');
    lines.push(`Summary: ${res.length - failed.length}/${res.length} passed.`);
    if (out) out.textContent = lines.join('\n');
    document.title = failed.length === 0 ? 'TESTS_PASSED' : `TESTS_FAILED_${failed.length}`;
  });
}
