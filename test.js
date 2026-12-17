const P = require('./engine.js');
const assert = require('assert');
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok  ', name); }
  catch (e) { console.log('FAIL', name, '\n   ', e.stack.split('\n').slice(0, 3).join('\n    ')); process.exitCode = 1; }
}
const throws = (fn, re) => assert.throws(fn, re);

// helpers
function game(names, cfg, stacks) {
  let s = P.newGame(Object.assign({ sb: 5, bb: 10, start: 1000 }, cfg || {}));
  names.forEach((n) => { s = P.addPlayer(s, n); });
  if (stacks) names.forEach((n, i) => { if (stacks[i] != null) s = P.setStack(s, id(s, n), stacks[i]); });
  return s;
}
const id = (s, n) => s.players.find((p) => p.name === n).id;
const nm = (s, i) => s.players.find((p) => p.id === i).name;
const turn = (s) => s.hand && s.hand.toAct && nm(s, s.hand.toAct);
const stack = (s, n) => s.players.find((p) => p.name === n).stack;
function A(s, who, action, amt) {
  assert.strictEqual(turn(s), who, 'expected ' + who + ' to act, got ' + turn(s));
  return P.act(s, id(s, who), action, amt);
}
const T0 = P.total;

// ---------------- positions & order ----------------
test('3 players: button acts first preflop, SB first postflop', () => {
  let s = P.startHand(game(['A', 'B', 'C']), 0);
  const h = s.hand;
  assert.strictEqual(nm(s, h.button), 'A'); assert.strictEqual(nm(s, h.sbId), 'B'); assert.strictEqual(nm(s, h.bbId), 'C');
  assert.strictEqual(stack(s, 'B'), 995); assert.strictEqual(stack(s, 'C'), 990);
  s = A(s, 'A', 'call'); s = A(s, 'B', 'call');
  assert.strictEqual(turn(s), 'C'); // BB option
  s = A(s, 'C', 'check');
  assert.strictEqual(s.hand.phase, 'flop');
  assert.strictEqual(turn(s), 'B');
  s = A(s, 'B', 'check'); s = A(s, 'C', 'check'); s = A(s, 'A', 'check');
  assert.strictEqual(s.hand.phase, 'turn'); assert.strictEqual(turn(s), 'B');
});

test('6 players: UTG (left of BB) acts first preflop; postflop starts left of button', () => {
  let s = P.startHand(game(['A', 'B', 'C', 'D', 'E', 'F']), 0);
  assert.strictEqual(turn(s), 'D');
  s = A(s, 'D', 'fold'); s = A(s, 'E', 'call'); s = A(s, 'F', 'fold'); s = A(s, 'A', 'call');
  s = A(s, 'B', 'fold'); s = A(s, 'C', 'check');
  assert.strictEqual(s.hand.phase, 'flop');
  assert.strictEqual(turn(s), 'C'); // B (SB) folded, so BB is first left of button
});

test('Heads-up: button posts small blind and acts first preflop, BB acts first after', () => {
  let s = P.startHand(game(['A', 'B']), 0);
  assert.strictEqual(nm(s, s.hand.button), 'A'); assert.strictEqual(nm(s, s.hand.sbId), 'A'); assert.strictEqual(nm(s, s.hand.bbId), 'B');
  assert.strictEqual(turn(s), 'A');
  s = A(s, 'A', 'call'); s = A(s, 'B', 'check');
  assert.strictEqual(s.hand.phase, 'flop'); assert.strictEqual(turn(s), 'B');
  s = A(s, 'B', 'check'); assert.strictEqual(turn(s), 'A');
});

test('BB can raise when limped to; limpers then act again', () => {
  let s = P.startHand(game(['A', 'B', 'C']), 0);
  s = A(s, 'A', 'call'); s = A(s, 'B', 'call');
  const L = P.legal(s); assert(L.canRaise && L.canCheck); assert.strictEqual(L.minTo, 20);
  s = A(s, 'C', 'raise', 40);
  assert.strictEqual(turn(s), 'A'); s = A(s, 'A', 'call'); s = A(s, 'B', 'call');
  assert.strictEqual(s.hand.phase, 'flop');
  assert.strictEqual(P.potTotal(s.hand), 120);
});

test('Button rotates each hand; blinds follow', () => {
  let s = game(['A', 'B', 'C', 'D']);
  const seen = [];
  for (let i = 0; i < 5; i++) {
    s = P.startHand(s, 0);
    seen.push([nm(s, s.hand.button), nm(s, s.hand.sbId), nm(s, s.hand.bbId)].join(''));
    // everyone folds to BB
    while (s.hand) s = P.act(s, s.hand.toAct, 'fold');
  }
  assert.deepStrictEqual(seen, ['ABC', 'BCD', 'CDA', 'DAB', 'ABC']);
});

test('Choose who deals first', () => {
  let s = game(['A', 'B', 'C', 'D']);
  s = P.setButton(s, id(s, 'C'));
  s = P.startHand(s, 0);
  assert.strictEqual(nm(s, s.hand.button), 'C'); assert.strictEqual(nm(s, s.hand.sbId), 'D'); assert.strictEqual(nm(s, s.hand.bbId), 'A');
});

// ---------------- bet sizing ----------------
test('Min bet is the big blind; min raise is the size of the last raise', () => {
  let s = P.startHand(game(['A', 'B', 'C']), 0);
  throws(() => A(s, 'A', 'raise', 15), /Minimum raise to is 20/);
  s = A(s, 'A', 'raise', 30); // raise of 20
  throws(() => A(s, 'B', 'raise', 45), /Minimum raise to is 50/);
  s = A(s, 'B', 'raise', 50);
  assert.strictEqual(P.legal(s).minTo, 70);
  s = A(s, 'C', 'raise', 150); // raise of 100
  assert.strictEqual(P.legal(s).minTo, 250);
  s = A(s, 'A', 'fold'); s = A(s, 'B', 'call');
  assert.strictEqual(s.hand.phase, 'flop');
  throws(() => A(s, 'B', 'raise', 5), /Minimum bet is 10/);
  s = A(s, 'B', 'raise', 10);
  assert.strictEqual(P.legal(s).minTo, 20);
});

test('Can’t check facing a bet; can’t call when nothing to call; folding is always allowed', () => {
  let s = P.startHand(game(['A', 'B', 'C']), 0);
  throws(() => A(s, 'A', 'check'), /call 10/);
  s = A(s, 'A', 'call'); s = A(s, 'B', 'call');
  throws(() => A(s, 'C', 'call'), /check/);
  throws(() => P.act(s, id(s, 'A'), 'check'), /C’s turn/);
});

test('Short all-in raise does NOT reopen betting for players who already acted', () => {
  // blinds 50/100. A raises to 300. B all in for 450 (raise of only 150). C calls. A may only call or fold.
  let s = P.startHand(game(['X', 'A', 'B', 'C'], { sb: 50, bb: 100 }, [5000, 5000, 450, 5000]), 0);
  // button X, SB A, BB B, C is first... rearrange: use order
  s = A(s, 'C', 'fold');
  s = A(s, 'X', 'raise', 300);
  s = A(s, 'A', 'fold');
  s = A(s, 'B', 'allin'); // 450 total
  assert.strictEqual(s.hand.currentBet, 450);
  const L = P.legal(s); assert.strictEqual(turn(s), 'X'); assert.strictEqual(L.canRaise, false); assert.strictEqual(L.toCall, 150);
  throws(() => A(s, 'X', 'raise', 1000), /can’t raise/);
  s = A(s, 'X', 'call');
  assert.strictEqual(s.hand.phase, 'showdown'); // B all-in, X only one left with chips
});

test('Short all-in: a player who has NOT acted yet may still raise (min is last full raise)', () => {
  let s = P.startHand(game(['A', 'B', 'C', 'D'], { sb: 50, bb: 100 }, [5000, 5000, 5000, 350]), 0);
  // button A, SB B, BB C, D first
  s = A(s, 'D', 'allin'); // 350: a full raise of 250
  assert.strictEqual(s.hand.minRaise, 250);
  s = A(s, 'A', 'call');
  s = A(s, 'B', 'raise', 600); // full raise of 250
  s = A(s, 'C', 'call');
  assert.strictEqual(turn(s), 'A'); assert(P.legal(s).canRaise);
});

test('Cumulative short all-ins that add up to a full raise DO reopen betting', () => {
  // 50/100. A raises to 300 (raise 200). B all-in 450 (+150), C all-in 550 (+100). A faces +250 >= 200: can re-raise
  let s = P.startHand(game(['A', 'B', 'C', 'D', 'E'], { sb: 50, bb: 100 }, [5000, 450, 550, 5000, 5000]), 0);
  s = P.undo(s); s = P.setButton(s, id(s, 'C')); s = P.startHand(s, 0); // button C, SB D, BB E, A first
  s = A(s, 'A', 'raise', 300);
  s = A(s, 'B', 'allin'); s = A(s, 'C', 'allin');
  s = A(s, 'D', 'fold'); s = A(s, 'E', 'fold');
  assert.strictEqual(turn(s), 'A'); assert.strictEqual(P.legal(s).canRaise, false); // nobody left to raise against
  assert.strictEqual(P.legal(s).toCall, 250);
});

test('Cumulative short all-ins reopen when someone with chips is still in', () => {
  let s = game(['A', 'B', 'C', 'D', 'E'], { sb: 50, bb: 100 }, [5000, 450, 550, 5000, 5000]);
  s = P.setButton(s, id(s, 'C')); s = P.startHand(s, 0);
  s = A(s, 'A', 'raise', 300);
  s = A(s, 'B', 'allin'); s = A(s, 'C', 'allin');
  s = A(s, 'D', 'call'); s = A(s, 'E', 'fold');
  assert.strictEqual(turn(s), 'A'); const L = P.legal(s);
  assert.strictEqual(L.canRaise, true); assert.strictEqual(L.minTo, 750); // 550 + last full raise 200
});

test('Short all-in on one player keeps re-raise rights for those who haven’t faced a full raise', () => {
  // 50/100: A bets... postflop: A bets 200, B all in 300 (short), C (not yet acted) may raise
  let s = game(['A', 'B', 'C', 'D'], { sb: 50, bb: 100 }, [5000, 400, 5000, 5000]);
  s = P.setButton(s, id(s, 'D')); s = P.startHand(s, 0); // SB A, BB B, C first
  s = A(s, 'C', 'call'); s = A(s, 'D', 'call'); s = A(s, 'A', 'call'); s = A(s, 'B', 'check');
  assert.strictEqual(s.hand.phase, 'flop'); assert.strictEqual(turn(s), 'A');
  s = A(s, 'A', 'raise', 200);  // bet 200
  s = A(s, 'B', 'allin'); // 300
  assert(P.legal(s).canRaise); assert.strictEqual(P.legal(s).minTo, 500);
  s = A(s, 'C', 'call'); s = A(s, 'D', 'call');
  assert.strictEqual(turn(s), 'A'); assert.strictEqual(P.legal(s).canRaise, false);
});

// ---------------- blinds edge cases ----------------
test('Short big blind: callers still owe the full big blind', () => {
  let s = game(['A', 'B', 'C'], {}, [1000, 1000, 4]);
  s = P.startHand(s, 0); // BB C has 4
  assert(s.hand.allIn[id(s, 'C')]);
  assert.strictEqual(P.legal(s).toCall, 10);
  s = A(s, 'A', 'call'); s = A(s, 'B', 'call');
  // C all in, A and B still to bet postflop
  assert.strictEqual(s.hand.phase, 'flop'); assert.strictEqual(turn(s), 'B');
  s = A(s, 'B', 'check'); s = A(s, 'A', 'check'); s = A(s, 'B', 'check'); s = A(s, 'A', 'check'); s = A(s, 'B', 'check'); s = A(s, 'A', 'check');
  assert.strictEqual(s.hand.phase, 'showdown');
  assert.deepStrictEqual(s.hand.pots.map((p) => p.amt), [12, 12]);
  assert.strictEqual(s.hand.pots[0].elig.length, 3); assert.strictEqual(s.hand.pots[1].elig.length, 2);
});

test('Everyone folds to the big blind: BB wins, no extra action', () => {
  let s = P.startHand(game(['A', 'B', 'C']), 0);
  s = A(s, 'A', 'fold'); s = A(s, 'B', 'fold');
  assert.strictEqual(s.hand, null);
  assert.strictEqual(stack(s, 'C'), 1005); assert.strictEqual(stack(s, 'B'), 995);
});

test('Lone player vs a short all-in does not have to add more than the all-in', () => {
  // heads-up: BB has only 3 chips, SB/button posted 5 — no action needed, 2 returned
  let s = game(['A', 'B'], {}, [1000, 3]);
  s = P.startHand(s, 0);
  assert.strictEqual(s.hand.phase, 'showdown');
  assert.strictEqual(P.potTotal(s.hand), 6); assert.strictEqual(stack(s, 'A'), 997);
});

test('Antes go in the pot and don’t count toward the bet', () => {
  let s = P.startHand(game(['A', 'B', 'C'], { ante: 1 }), 0);
  assert.strictEqual(P.potTotal(s.hand), 18);
  assert.strictEqual(P.legal(s).toCall, 10);
  assert.strictEqual(stack(s, 'C'), 989);
});

// ---------------- pots ----------------
test('Three all-ins make a main pot, a side pot, and return the uncalled chips', () => {
  let s = game(['A', 'B', 'C'], {}, [100, 300, 500]);
  s = P.startHand(s, 0); // btn A, SB B, BB C
  s = A(s, 'A', 'allin'); s = A(s, 'B', 'allin'); s = A(s, 'C', 'allin');
  const h = s.hand; assert.strictEqual(h.phase, 'showdown'); assert.strictEqual(h.runout, 'preflop');
  assert.deepStrictEqual(h.pots.map((p) => p.amt), [300, 400]);
  assert.deepStrictEqual(h.pots[1].elig.map((x) => nm(s, x)).sort(), ['B', 'C']);
  assert.strictEqual(stack(s, 'C'), 200); // 200 uncalled returned
  // A wins main, C wins side
  s = P.award(s, [[id(s, 'A')], [id(s, 'C')]]);
  assert.deepStrictEqual(['A', 'B', 'C'].map((n) => stack(s, n)), [300, 0, 600]);
  assert.strictEqual(s.players.find((p) => p.name === 'B').status, 'out');
});

test('Folded players’ chips stay in the pot but they can’t win', () => {
  let s = game(['A', 'B', 'C', 'D'], {}, [1000, 1000, 1000, 50]);
  s = P.setButton(s, id(s, 'A')); s = P.startHand(s, 0); // SB B BB C, D first
  s = A(s, 'D', 'allin'); s = A(s, 'A', 'raise', 200); s = A(s, 'B', 'fold'); s = A(s, 'C', 'call');
  s = A(s, 'C', 'raise', 100); s = A(s, 'A', 'fold');
  // A folded on flop; C wins side pot uncontested, main pot needs a decision between C and D
  assert.strictEqual(s.hand.phase, 'showdown');
  const pts = s.hand.pots;
  assert.strictEqual(pts.length, 2);
  assert.strictEqual(pts[0].amt, 50 * 3 + 5); // D, A, C 50 each + B's small blind
  assert.strictEqual(pts[1].amt, 150 + 150);   // A and C 150 more each
  assert.strictEqual(stack(s, 'C'), 800); // 100 bet returned as uncalled
  throws(() => P.award(s, [[id(s, 'A')], [id(s, 'C')]]), /isn’t in/);
  s = P.award(s, [[id(s, 'D')], [id(s, 'C')]]);
  assert.strictEqual(stack(s, 'D'), 155); assert.strictEqual(stack(s, 'C'), 1100);
});

test('Split pot: odd chip goes to the first winner left of the button', () => {
  let s = game(['A', 'B', 'C'], {}, [1000, 1000, 1000]);
  s = P.startHand(s, 0); // btn A SB B BB C
  s = A(s, 'A', 'raise', 21); s = A(s, 'B', 'fold'); s = A(s, 'C', 'call');
  // pot 21+21+5 = 47
  for (let i = 0; i < 3; i++) { s = A(s, 'C', 'check'); s = A(s, 'A', 'check'); }
  assert.strictEqual(P.potTotal(s.hand), 47);
  s = P.award(s, [[id(s, 'A'), id(s, 'C')]]);
  assert.strictEqual(stack(s, 'C'), 1000 - 21 + 24); // C is left of button: gets the odd chip
  assert.strictEqual(stack(s, 'A'), 1000 - 21 + 23);
});

test('Uncalled bet is returned when everyone folds', () => {
  let s = P.startHand(game(['A', 'B', 'C']), 0);
  s = A(s, 'A', 'raise', 500); s = A(s, 'B', 'fold'); s = A(s, 'C', 'fold');
  assert.strictEqual(stack(s, 'A'), 1015);
});

test('All-in for more than the caller: excess returned, runout to showdown', () => {
  let s = game(['A', 'B'], {}, [1000, 300]);
  s = P.startHand(s, 0);
  s = A(s, 'A', 'allin'); s = A(s, 'B', 'call');
  assert.strictEqual(s.hand.phase, 'showdown'); assert.strictEqual(stack(s, 'A'), 700);
  assert.deepStrictEqual(s.hand.pots.map((p) => p.amt), [600]);
});

test('Player who busts is skipped; button moves on; game goes heads-up correctly', () => {
  let s = game(['A', 'B', 'C'], {}, [1000, 1000, 50]);
  s = P.startHand(s, 0); // btn A sb B bb C
  s = A(s, 'A', 'raise', 100); s = A(s, 'B', 'fold'); s = A(s, 'C', 'allin'); // C 50
  s = P.award(s, [[id(s, 'A')]]);
  assert.strictEqual(s.players.find((p) => p.name === 'C').status, 'out');
  s = P.startHand(s, 0);
  // button moves to B; heads-up: B is button and SB; A is BB; B acts first
  assert.strictEqual(nm(s, s.hand.button), 'B'); assert.strictEqual(nm(s, s.hand.sbId), 'B'); assert.strictEqual(nm(s, s.hand.bbId), 'A');
  assert.strictEqual(turn(s), 'B');
});

test('Rebuys off by default; on when chosen', () => {
  let s = game(['A', 'B'], {}, [0, 1000]);
  throws(() => P.rebuy(s, id(s, 'A')), /off/);
  let t = game(['A', 'B'], { rebuy: true, rebuyAmount: 500 }, [0, 1000]);
  t = P.rebuy(t, id(t, 'A'));
  assert.strictEqual(stack(t, 'A'), 500);
});

test('Away players are dealt out; mid-hand joiners wait for next hand', () => {
  let s = game(['A', 'B', 'C']);
  s = P.setAway(s, id(s, 'B'), true);
  s = P.startHand(s, 0);
  assert.strictEqual(s.hand.order.length, 2);
  s = P.addPlayer(s, 'D');
  assert(!s.hand.order.includes(id(s, 'D')));
  throws(() => P.removePlayer(s, id(s, 'A')), /Wait/);
});

test('Blind levels go up on the timer, starting from the next hand', () => {
  let s = game(['A', 'B'], { levelMins: 20 });
  s = P.startHand(s, 0); while (s.hand) s = P.act(s, s.hand.toAct, 'fold');
  s = P.startHand(s, 19 * 60000); assert.strictEqual(s.hand.bb, 10); while (s.hand) s = P.act(s, s.hand.toAct, 'fold');
  s = P.startHand(s, 21 * 60000); assert.strictEqual(s.hand.bb, 20); while (s.hand) s = P.act(s, s.hand.toAct, 'fold');
  s = P.startHand(s, 65 * 60000); assert.strictEqual(s.hand.bb, 40);
});

test('Undo restores the previous state exactly', () => {
  let s = P.startHand(game(['A', 'B', 'C']), 0);
  const before = JSON.stringify(Object.assign({}, s, { hist: 0, v: 0 }));
  s = A(s, 'A', 'raise', 50);
  s = P.undo(s);
  assert.strictEqual(JSON.stringify(Object.assign({}, s, { hist: 0, v: 0 })), before);
});


test('Seating: add a player between two others, move seats, button survives', () => {
  let s = game(['A', 'B', 'C']);
  s = P.addPlayer(s, 'D', id(s, 'A')); // order A D B C
  assert.deepStrictEqual(s.players.slice().sort((a, b) => a.seat - b.seat).map((p) => p.name), ['A', 'D', 'B', 'C']);
  s = P.startHand(s, 0); assert.strictEqual(nm(s, s.hand.bbId), 'B'); while (s.hand) s = P.act(s, s.hand.toAct, 'fold');
  s = P.moveSeat(s, id(s, 'C'), id(s, 'A')); // order A C D B ; button was A
  s = P.startHand(s, 0); assert.strictEqual(nm(s, s.hand.button), 'C'); while (s.hand) s = P.act(s, s.hand.toAct, 'fold');
  // button player leaves: next hand the button goes to the next player in line
  s = P.removePlayer(s, id(s, 'C'));
  s = P.startHand(s, 0); assert.strictEqual(nm(s, s.hand.button), 'D');
});


test('Elimination: blinds and button skip busted players; heads-up switch is correct', () => {
  let s = game(['A', 'B', 'C', 'D'], {}, [1000, 1000, 20, 1000]);
  s = P.startHand(s, 0); // btn A, sb B, bb C (20), D first
  s = A(s, 'D', 'raise', 100); s = A(s, 'A', 'fold'); s = A(s, 'B', 'fold'); s = A(s, 'C', 'allin');
  s = P.award(s, [[id(s, 'D')]]);
  assert.strictEqual(s.players.find((p) => p.name === 'C').status, 'out');
  s = P.startHand(s, 0); // btn B, sb D, bb A
  assert.deepStrictEqual([s.hand.button, s.hand.sbId, s.hand.bbId].map((x) => nm(s, x)), ['B', 'D', 'A']);
  assert.strictEqual(turn(s), 'B');
});

test('Check-around on every street goes to the winner screen', () => {
  let s = P.startHand(game(['A', 'B', 'C']), 0);
  s = A(s, 'A', 'call'); s = A(s, 'B', 'call'); s = A(s, 'C', 'check');
  for (const ph of ['flop', 'turn', 'river']) { assert.strictEqual(s.hand.phase, ph); s = A(s, 'B', 'check'); s = A(s, 'C', 'check'); s = A(s, 'A', 'check'); }
  assert.strictEqual(s.hand.phase, 'showdown'); assert.strictEqual(s.hand.pots[0].amt, 30);
});

test('Bet then folds ends the hand right away; folding when you could check also works', () => {
  let s = P.startHand(game(['A', 'B', 'C']), 0);
  s = A(s, 'A', 'call'); s = A(s, 'B', 'call'); s = A(s, 'C', 'check');
  s = A(s, 'B', 'fold'); // fold with no bet: allowed
  s = A(s, 'C', 'raise', 20); s = A(s, 'A', 'fold');
  assert.strictEqual(s.hand, null); assert.strictEqual(stack(s, 'C'), 1020);
});

test('Four different all-ins: 3 side pots, each paid to the right people, split works', () => {
  let s = game(['A', 'B', 'C', 'D', 'E'], {}, [50, 150, 300, 1000, 1000]);
  s = P.setButton(s, id(s, 'E')); s = P.startHand(s, 0); // sb A, bb B, C first
  s = A(s, 'C', 'allin'); s = A(s, 'D', 'call'); s = A(s, 'E', 'call'); s = A(s, 'A', 'allin'); s = A(s, 'B', 'allin');
  // D and E still have chips: flop betting continues between them
  assert.strictEqual(s.hand.phase, 'flop');
  s = A(s, 'D', 'check'); s = A(s, 'E', 'check'); s = A(s, 'D', 'check'); s = A(s, 'E', 'check'); s = A(s, 'D', 'check'); s = A(s, 'E', 'check');
  const pots = s.hand.pots.map((p) => [p.amt, p.elig.map((x) => nm(s, x)).sort().join('')]);
  assert.deepStrictEqual(pots, [[250, 'ABCDE'], [400, 'BCDE'], [450, 'CDE']]);
  // A wins main, B & D split side 1, E wins side 2
  s = P.award(s, [[id(s, 'A')], [id(s, 'B'), id(s, 'D')], [id(s, 'E')]]);
  assert.deepStrictEqual(['A', 'B', 'C', 'D', 'E'].map((n) => stack(s, n)), [250, 200, 0, 700 + 200, 700 + 450]);
});

// ---------------- fuzz ----------------
test('Fuzz: thousands of random hands, 2–10 players — chips always add up, action always ends', () => {
  let rnd = 12345; const R = (n) => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return rnd % n; };
  let hands = 0;
  for (let g = 0; g < 5000; g++) {
    const np = 2 + R(9);
    const names = Array.from({ length: np }, (_, i) => 'P' + i);
    let s = game(names, { sb: 1 + R(5), bb: 10, ante: R(4) === 0 ? R(3) : 0 }, names.map(() => 1 + R(400)));
    s.hist = [];
    const total = P.total(s);
    for (let k = 0; k < 60; k++) {
      if (s.players.filter((p) => p.status === 'in' && p.stack > 0).length < 2) break;
      if (R(8) === 0) { const p = s.players[R(s.players.length)]; s = P.setAway(s, p.id, p.status === 'in'); }
      if (R(12) === 0 && s.players.length > 2) { const a = s.players[R(s.players.length)], b = s.players[R(s.players.length)]; if (a !== b) s = P.moveSeat(s, a.id, b.id); }
      if (s.players.filter((p) => p.status === 'in' && p.stack > 0).length < 2) { s.players.forEach((p) => { if (p.status === 'away') s = P.setAway(s, p.id, false); }); }
      if (s.players.filter((p) => p.status === 'in' && p.stack > 0).length < 2) break;
      const prevBtn = s.buttonSeat;
      s = P.startHand(s, 0); hands++;
      { const h = s.hand, ord = h.order;
        assert(ord.length >= 2);
        // blinds: heads-up button is SB; otherwise SB is next after button, BB next after SB
        const bi = ord.indexOf(h.button);
        if (ord.length === 2) { assert.strictEqual(h.sbId, h.button); assert.strictEqual(h.bbId, ord[(bi + 1) % 2]); }
        else { assert.strictEqual(h.sbId, ord[(bi + 1) % ord.length]); assert.strictEqual(h.bbId, ord[(bi + 2) % ord.length]); }
        // button moved to the next seated player after the previous button
        if (prevBtn != null && k > 0) {
          const btnSeat = s.players.find((p) => p.id === h.button).seat;
          const seats = ord.map((x) => s.players.find((p) => p.id === x).seat);
          const exp = seats.find((x) => x > prevBtn); assert.strictEqual(btnSeat, exp == null ? seats[0] : exp, 'button skipped');
        }
      }
      let steps = 0;
      while (s.hand) {
        if (++steps > 500) throw new Error('hand did not end');
        assert.strictEqual(P.total(s), total, 'chips changed mid-hand');
        s.players.forEach((p) => assert(p.stack >= 0));
        const h = s.hand;
        if (h.phase === 'showdown') {
          assert.strictEqual(h.pots.reduce((a, p) => a + p.amt, 0), P.potTotal(h), 'pots != pot total');
          h.pots.forEach((p) => assert(p.elig.length >= 1));
          // independent check: each live player can win exactly sum(min(their stake, each stake))
          const live = h.order.filter((x) => !h.folded[x]);
          live.forEach((i) => {
            const want = h.order.reduce((a, j) => a + Math.min(h.contrib[j], h.contrib[i]), 0);
            const got = h.pots.filter((p) => p.elig.includes(i)).reduce((a, p) => a + p.amt, 0);
            const top = Math.max(...live.map((x) => h.contrib[x]));
            if (h.contrib[i] < top) assert.strictEqual(got, want, 'side pot eligibility wrong');
            else assert.strictEqual(got, P.potTotal(h), 'top stake should be eligible for everything');
          });
          // uncalled chips were returned: top stake is matched by someone
          const cs = h.order.map((x) => h.contrib[x]).sort((a, b) => b - a);
          assert.strictEqual(cs[0], cs[1], 'uncalled chips not returned');
          const w = h.pots.map((p) => {
            const c = p.elig.filter(() => R(2)); return c.length ? c : [p.elig[0]];
          });
          s = P.award(s, w);
          break;
        }
        const L = P.legal(s);
        assert(L, 'no legal actions during betting');
        { // first to act on each street is correct
          const o = h.order, start = h.phase === 'preflop' ? o.indexOf(h.bbId) : o.indexOf(h.button);
          if (Object.keys(h.acted).length === 0) {
            let exp = null; for (let k = 1; k <= o.length; k++) { const x = o[(start + k) % o.length]; if (!h.folded[x] && !h.allIn[x]) { exp = x; break; } }
            if (!(h.phase === 'preflop' && o.length === 2)) assert.strictEqual(L.id, exp, 'wrong first player on ' + h.phase);
            else assert.strictEqual(L.id, h.button, 'heads-up: button acts first preflop');
          }
        }
        const me = s.players.find((p) => p.id === L.id);
        assert(me.stack > 0 && !h.folded[L.id] && !h.allIn[L.id]);
        const opts = [];
        if (L.canCheck) opts.push(['check']); if (L.canCall) opts.push(['call'], ['fold']);
        if (L.canRaise) opts.push(['raise', L.minTo], ['raise', L.maxTo], ['raise', L.minTo + R(Math.max(1, L.maxTo - L.minTo + 1))]);
        const [a, amt] = opts[R(opts.length)];
        s = P.act(s, L.id, a, amt);
        s.hist = [];
      }
      assert.strictEqual(P.total(s), total, 'chips changed after hand');
      s.hist = [];
    }
  }
  console.log('      (' + hands + ' hands)');
});

console.log('\n' + passed + ' passed');
