/* No-Limit Texas Hold'em chip engine. Pure functions: every action takes a
   state object and returns a NEW state (or throws an Error with a plain
   message). No cards: players decide hands at the real table. */
(function (root) {
  'use strict';
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const SEATS = 10;
  const HIST = 12;

  // ---------- setup ----------
  const MULT = [1, 2, 3, 4, 6, 8, 10, 15, 20, 30, 40, 60, 80, 100, 150, 200];
  function makeLevels(sb, bb, ante) {
    return MULT.map((m) => {
      const B = roundNice(bb * m);
      const S = m === 1 ? sb : (B % 2 === 0 ? B / 2 : roundNice(B / 2));
      const A = ante ? roundNice(ante * m) : 0;
      return [S, B, A];
    });
  }
  function roundNice(x) {
    if (x < 10) return Math.max(1, Math.round(x));
    const p = Math.pow(10, Math.floor(Math.log10(x)) - 1);
    return Math.round(x / (5 * p)) * 5 * p || Math.round(x);
  }

  function newGame(cfg) {
    const c = Object.assign(
      { sb: 5, bb: 10, ante: 0, start: 1000, rebuy: false, rebuyAmount: null, levelMins: 0, dir: 'ccw' },
      cfg || {}
    );
    c.sb = int(c.sb, 'small blind'); c.bb = int(c.bb, 'big blind');
    c.ante = int(c.ante || 0, 'ante', true); c.start = int(c.start, 'starting stack');
    if (c.sb > c.bb) throw new Error('Small blind can’t be bigger than the big blind');
    c.rebuyAmount = c.rebuyAmount ? int(c.rebuyAmount, 'rebuy') : c.start;
    c.levelMins = Math.max(0, Number(c.levelMins) || 0);
    if (!Array.isArray(c.levels) || !c.levels.length) c.levels = makeLevels(c.sb, c.bb, c.ante);
    return {
      v: 0, cfg: c, players: [], nextId: 1,
      buttonSeat: null, buttonExplicit: true,
      level: 0, levelStart: null,
      handNo: 0, hand: null, last: null, log: [], hist: []
    };
  }
  function int(x, what, zeroOk) {
    const n = Math.floor(Number(x));
    if (!Number.isFinite(n) || n < (zeroOk ? 0 : 1)) throw new Error('Enter a valid ' + what);
    return n;
  }

  // Wrap every mutation: copy, keep undo history, bump version.
  function mutate(s, fn) {
    const prev = clone(s); delete prev.hist;
    const n = clone(s);
    fn(n);
    n.hist = (s.hist || []).concat([prev]).slice(-HIST);
    n.v = (s.v || 0) + 1;
    return n;
  }
  function undo(s) {
    if (!s.hist || !s.hist.length) throw new Error('Nothing to undo');
    const n = clone(s.hist[s.hist.length - 1]);
    n.hist = s.hist.slice(0, -1);
    n.v = (s.v || 0) + 1;
    return n;
  }
  function log(s, msg) { s.log = (s.log || []).concat([msg]).slice(-40); }

  const P = (s, id) => s.players.find((p) => p.id === id);
  const name = (s, id) => (P(s, id) || {}).name || '?';
  const bySeat = (s) => s.players.slice().sort((a, b) => a.seat - b.seat);

  // Seats are numbered 0..n-1 in turn order (the direction the button moves).
  function reseat(n, ordered) {
    const btnP = n.buttonSeat == null ? null : n.players.find((p) => p.seat === n.buttonSeat);
    const oldBtn = n.buttonSeat;
    const old = new Map(ordered.map((p) => [p, p.seat]));
    ordered.forEach((p, i) => { p.seat = i; });
    if (btnP) n.buttonSeat = btnP.seat;
    else if (oldBtn != null) {
      // button player has left: keep the button just before the next player in line
      const nxt = ordered.find((p) => old.get(p) > oldBtn) || ordered[0];
      n.buttonSeat = nxt ? nxt.seat - 0.5 : null;
    }
  }
  function addPlayer(s, nm, afterId) {
    nm = String(nm || '').trim().slice(0, 14);
    if (!nm) throw new Error('Enter a name');
    if (s.players.some((p) => p.name.toLowerCase() === nm.toLowerCase())) throw new Error('That name is taken');
    if (s.players.length >= SEATS) throw new Error('The table is full (10 seats)');
    if (afterId && !P(s, afterId)) throw new Error('No such player');
    return mutate(s, (n) => {
      const id = 'p' + n.nextId++;
      const p = { id, name: nm, seat: 0, stack: n.cfg.start, status: 'in', buyins: 1 };
      const list = bySeat(n);
      const at = afterId ? list.findIndex((x) => x.id === afterId) + 1 : list.length;
      list.splice(at, 0, p);
      n.players.push(p);
      reseat(n, list);
      log(n, nm + ' sat down with ' + n.cfg.start);
    });
  }
  function moveSeat(s, id, afterId) {
    if (!P(s, id)) throw new Error('No such player');
    if (id === afterId) throw new Error('Pick someone else');
    return mutate(s, (n) => {
      const list = bySeat(n).filter((p) => p.id !== id);
      const at = afterId ? list.findIndex((x) => x.id === afterId) + 1 : 0;
      list.splice(at, 0, P(n, id));
      reseat(n, list);
      log(n, P(n, id).name + ' moved seats');
    });
  }
  function inHand(s, id) {
    return !!(s.hand && s.hand.order.includes(id));
  }
  function removePlayer(s, id) {
    const p = P(s, id); if (!p) throw new Error('No such player');
    if (inHand(s, id)) throw new Error('Wait until this hand is over');
    return mutate(s, (n) => {
      const list = bySeat(n).filter((x) => x.id !== id);
      n.players = n.players.filter((x) => x.id !== id);
      reseat(n, list);
      log(n, p.name + ' left the table with ' + p.stack);
    });
  }
  function rebuy(s, id) {
    const p = P(s, id); if (!p) throw new Error('No such player');
    if (!s.cfg.rebuy) throw new Error('Rebuys are off for this game');
    if (inHand(s, id)) throw new Error('You can’t add chips during a hand you’re in');
    if (p.stack > 0) throw new Error('Rebuy is only for players who are out of chips');
    return mutate(s, (n) => {
      const q = P(n, id); q.stack += n.cfg.rebuyAmount; q.buyins++; q.status = 'in';
      log(n, q.name + ' rebought for ' + n.cfg.rebuyAmount);
    });
  }
  function setStack(s, id, amt) {
    const p = P(s, id); if (!p) throw new Error('No such player');
    if (inHand(s, id)) throw new Error('Wait until this hand is over');
    amt = int(amt, 'chip amount', true);
    return mutate(s, (n) => {
      const q = P(n, id); q.stack = amt;
      if (amt === 0) q.status = 'out'; else if (q.status === 'out') q.status = 'in';
      log(n, q.name + '’s stack set to ' + amt);
    });
  }
  function setAway(s, id, away) {
    const p = P(s, id); if (!p) throw new Error('No such player');
    return mutate(s, (n) => {
      const q = P(n, id);
      if (away) { if (q.status === 'in') q.status = 'away'; }
      else if (q.status === 'away') q.status = q.stack > 0 ? 'in' : 'out';
    });
  }
  function setButton(s, id) {
    if (s.hand) throw new Error('Wait until this hand is over');
    const p = P(s, id); if (!p) throw new Error('No such player');
    return mutate(s, (n) => { n.buttonSeat = p.seat; n.buttonExplicit = true; log(n, p.name + ' has the dealer button'); });
  }
  function setLevel(s, lvl, now) {
    return mutate(s, (n) => {
      n.level = Math.max(0, Math.min(n.cfg.levels.length - 1, lvl | 0));
      n.levelStart = now;
      const L = n.cfg.levels[n.level];
      log(n, 'Blinds now ' + L[0] + '/' + L[1] + (L[2] ? ' ante ' + L[2] : '') + (n.hand ? ' (from next hand)' : ''));
    });
  }
  function updateCfg(s, patch) {
    return mutate(s, (n) => {
      const keep = n.cfg;
      const c = newGame(Object.assign({}, keep, patch, patch.sb || patch.bb || 'ante' in patch ? { levels: null } : {})).cfg;
      n.cfg = c;
      if (patch.sb || patch.bb || 'ante' in patch) n.level = 0;
    });
  }
  function blinds(s, now) {
    // level that applies to a hand starting at `now`
    let lvl = s.level || 0, start = s.levelStart;
    const L = s.cfg.levels, dur = s.cfg.levelMins * 60000;
    if (dur > 0 && start != null && now != null) {
      while (lvl < L.length - 1 && now - start >= dur) { lvl++; start += dur; }
    }
    return { lvl, start, sb: L[lvl][0], bb: L[lvl][1], ante: L[lvl][2] || 0 };
  }

  // ---------- hand ----------
  function eligible(s) { return bySeat(s).filter((p) => p.status === 'in' && p.stack > 0); }
  function nextFrom(list, seat, inclusive) {
    // first player in seat-ordered list at/after `seat` clockwise
    for (const p of list) if (inclusive ? p.seat >= seat : p.seat > seat) return p;
    return list[0];
  }

  function startHand(s, now) {
    if (s.hand) throw new Error('A hand is already in progress');
    const el = eligible(s);
    if (el.length < 2) throw new Error('Need at least 2 players with chips');
    return mutate(s, (n) => {
      const b = blinds(n, now);
      if (n.levelStart == null) n.levelStart = now == null ? null : now;
      else { n.level = b.lvl; n.levelStart = b.start; }
      const list = eligible(n);
      const btn = n.buttonSeat == null ? list[0] : nextFrom(list, n.buttonSeat, n.buttonExplicit);
      const i = list.indexOf(btn);
      const at = (k) => list[(i + k) % list.length];
      const heads = list.length === 2;
      const sbP = heads ? btn : at(1), bbP = heads ? at(1) : at(2);
      const h = {
        no: n.handNo + 1, phase: 'preflop', order: list.map((p) => p.id),
        button: btn.id, sbId: sbP.id, bbId: bbP.id, sb: b.sb, bb: b.bb, ante: b.ante,
        folded: {}, allIn: {}, acted: {}, faced: {}, bets: {}, contrib: {},
        currentBet: 0, minRaise: b.bb, toAct: null, lastAgg: null
      };
      list.forEach((p) => { h.bets[p.id] = 0; h.contrib[p.id] = 0; });
      n.hand = h; n.last = null;
      n.buttonSeat = btn.seat; n.buttonExplicit = false;
      log(n, 'Hand #' + h.no + ' — ' + btn.name + ' deals. Blinds ' + b.sb + '/' + b.bb + (b.ante ? ' ante ' + b.ante : ''));
      if (b.ante) list.forEach((p) => pay(n, p.id, b.ante, false));
      pay(n, sbP.id, b.sb, true);
      pay(n, bbP.id, b.bb, true);
      h.currentBet = b.bb; // callers owe the full big blind even if the BB is short
      h.toAct = findNext(n, bbP.id);
      if (h.toAct == null) endStreet(n);
    });
  }
  function pay(n, id, amt, toBet) {
    const h = n.hand, p = P(n, id);
    const x = Math.min(amt, p.stack);
    p.stack -= x; h.contrib[id] += x;
    if (toBet) h.bets[id] += x;
    if (p.stack === 0) h.allIn[id] = true;
    return x;
  }

  const live = (h) => h.order.filter((id) => !h.folded[id]);
  const actors = (h) => h.order.filter((id) => !h.folded[id] && !h.allIn[id]);
  function maxOtherBet(h, id) {
    let m = 0;
    for (const o of live(h)) if (o !== id && h.bets[o] > m) m = h.bets[o];
    return m;
  }
  function owes(h, id) {
    // what this player must put in to call
    let target = h.currentBet;
    if (actors(h).length === 1) target = Math.min(target, maxOtherBet(h, id)); // nobody left to bet against
    return Math.max(0, target - h.bets[id]);
  }
  function needsAct(h, id) {
    if (h.folded[id] || h.allIn[id]) return false;
    if (actors(h).length === 1) return owes(h, id) > 0;
    return !h.acted[id] || h.bets[id] < h.currentBet;
  }
  function findNext(n, fromId) {
    const h = n.hand, o = h.order, i = o.indexOf(fromId);
    for (let k = 1; k <= o.length; k++) {
      const id = o[(i + k) % o.length];
      if (needsAct(h, id)) return id;
    }
    return null;
  }

  function legal(s) {
    const h = s.hand;
    if (!h || !h.toAct) return null;
    const id = h.toAct, p = P(s, id);
    const toCall = Math.min(owes(h, id), p.stack);
    const maxTo = h.bets[id] + p.stack;
    const others = actors(h).filter((x) => x !== id).length;
    const reopened = !h.acted[id] || h.currentBet - (h.faced[id] || 0) >= h.minRaise;
    const canRaise = others > 0 && reopened && maxTo > h.currentBet;
    const minTo = Math.min(h.currentBet + h.minRaise, maxTo);
    return {
      id, toCall, canCheck: owes(h, id) === 0, canCall: owes(h, id) > 0,
      callAllIn: owes(h, id) >= p.stack, canRaise, minTo, maxTo,
      isBet: h.currentBet === 0, stack: p.stack, bet: h.bets[id]
    };
  }

  function act(s, id, action, amount) {
    const h = s.hand;
    if (!h || !h.toAct) throw new Error('No betting right now');
    if (h.toAct !== id) throw new Error('It’s ' + name(s, h.toAct) + '’s turn');
    const L = legal(s);
    let to = null;
    if (action === 'allin') {
      if (L.maxTo > h.currentBet && L.canRaise) { action = 'raise'; to = L.maxTo; }
      else if (L.canCall) action = 'call';
      else if (L.canCheck) action = 'check';
      else throw new Error('Can’t go all in now');
    }
    if (action === 'fold' && !L.canCall) throw new Error('No bet to fold to — you can check for free');
    if (action === 'check' && !L.canCheck) throw new Error('You need to call ' + L.toCall + ' or fold');
    if (action === 'call' && !L.canCall) throw new Error('Nothing to call — check instead');
    if (action === 'raise') {
      if (to == null) to = Math.floor(Number(amount));
      if (!L.canRaise) throw new Error('You can’t raise here — call or fold');
      if (!Number.isFinite(to)) throw new Error('Enter an amount');
      if (to > L.maxTo) throw new Error('You only have ' + L.maxTo + ' in total');
      if (to < L.minTo) throw new Error('Minimum ' + (L.isBet ? 'bet' : 'raise to') + ' is ' + L.minTo);
      if (to <= h.currentBet) throw new Error('Raise must be more than ' + h.currentBet);
    }
    if (!['fold', 'check', 'call', 'raise'].includes(action)) throw new Error('Unknown action');
    return mutate(s, (n) => {
      const h = n.hand, nm = name(n, id);
      if (action === 'fold') { h.folded[id] = true; log(n, nm + ' folds'); }
      else if (action === 'check') log(n, nm + ' checks');
      else if (action === 'call') {
        const x = pay(n, id, owes(h, id), true);
        log(n, nm + ' calls ' + x + (h.allIn[id] ? ' (all in)' : ''));
      } else {
        const wasBet = h.currentBet === 0;
        const inc = to - h.currentBet;
        pay(n, id, to - h.bets[id], true);
        if (inc >= h.minRaise) h.minRaise = inc; // full raise reopens action
        h.currentBet = to; h.lastAgg = id;
        log(n, nm + (wasBet ? ' bets ' : ' raises to ') + to + (h.allIn[id] ? ' (all in)' : ''));
      }
      h.acted[id] = true; h.faced[id] = h.currentBet;
      if (live(h).length === 1) return winUncontested(n);
      h.toAct = findNext(n, id);
      if (h.toAct == null) endStreet(n);
    });
  }

  function refundUncalled(n) {
    const h = n.hand;
    const ids = h.order.slice().sort((a, b) => h.contrib[b] - h.contrib[a]);
    const top = ids[0], second = ids[1];
    const extra = h.contrib[top] - (second ? h.contrib[second] : 0);
    if (extra > 0 && !h.folded[top]) {
      h.contrib[top] -= extra; h.bets[top] = Math.max(0, h.bets[top] - extra);
      P(n, top).stack += extra; if (P(n, top).stack > 0) delete h.allIn[top];
      log(n, extra + ' uncalled returned to ' + name(n, top));
    }
  }

  const NEXT = { preflop: 'flop', flop: 'turn', turn: 'river', river: 'showdown' };
  function endStreet(n) {
    const h = n.hand;
    refundUncalled(n);
    h.order.forEach((id) => { h.bets[id] = 0; });
    h.acted = {}; h.faced = {}; h.currentBet = 0; h.minRaise = h.bb; h.toAct = null;
    if (live(h).length === 1) return winUncontested(n);
    if (h.phase === 'river' || actors(h).length <= 1) {
      if (h.phase !== 'river') h.runout = h.phase; // all in: deal out the rest of the board
      h.phase = 'showdown';
      h.pots = pots(h);
      log(n, h.runout ? 'All in — deal the rest of the board, then choose the winner' : 'Showdown — choose the winner');
      return autoAward(n);
    }
    h.phase = NEXT[h.phase];
    const btn = h.order.indexOf(h.button);
    // postflop: first live player left of the button (heads-up: the big blind)
    for (let k = 1; k <= h.order.length; k++) {
      const id = h.order[(btn + k) % h.order.length];
      if (needsAct(h, id)) { h.toAct = id; break; }
    }
    log(n, 'Deal the ' + h.phase);
  }

  function pots(h) {
    const lv = [...new Set(live(h).map((id) => h.contrib[id]))].filter((x) => x > 0).sort((a, b) => a - b);
    const out = []; let prev = 0;
    lv.forEach((L, i) => {
      let amt = 0;
      for (const id of h.order) {
        const c = h.contrib[id];
        amt += Math.max(0, Math.min(c, L) - prev);
        if (i === lv.length - 1 && c > L) amt += c - L; // dead money above the top level
      }
      const elig = live(h).filter((id) => h.contrib[id] >= L);
      if (amt > 0) {
        const last = out[out.length - 1];
        if (last && last.elig.join() === elig.join()) last.amt += amt; else out.push({ amt, elig });
      }
      prev = L;
    });
    return out;
  }
  function potTotal(h) { return h ? h.order.reduce((a, id) => a + h.contrib[id], 0) : 0; }

  function winUncontested(n) {
    const h = n.hand, w = live(h)[0];
    const amt = potTotal(h);
    P(n, w).stack += amt;
    log(n, name(n, w) + ' wins ' + amt + ' (everyone else folded)');
    finish(n, [{ amt, winners: [w], shares: { [w]: amt } }]);
  }
  function autoAward(n) {
    const h = n.hand;
    if (h.pots.every((p) => p.elig.length === 1)) {
      return doAward(n, h.pots.map((p) => p.elig));
    }
  }

  function award(s, winnersPerPot) {
    const h = s.hand;
    if (!h || h.phase !== 'showdown') throw new Error('Not at showdown yet');
    if (!Array.isArray(winnersPerPot) || winnersPerPot.length !== h.pots.length) throw new Error('Pick a winner for every pot');
    winnersPerPot.forEach((ws, i) => {
      if (!ws || !ws.length) throw new Error('Pick a winner for ' + potName(i));
      ws.forEach((w) => { if (!h.pots[i].elig.includes(w)) throw new Error(name(s, w) + ' isn’t in ' + potName(i)); });
    });
    return mutate(s, (n) => doAward(n, winnersPerPot));
  }
  function potName(i) { return i === 0 ? 'the main pot' : 'side pot ' + i; }

  function doAward(n, winnersPerPot) {
    const h = n.hand, res = [];
    const btn = h.order.indexOf(h.button);
    // odd chips go to the first winner clockwise from the button
    const clockwise = (a, b) => ((h.order.indexOf(a) - btn - 1 + 99 * h.order.length) % h.order.length) -
      ((h.order.indexOf(b) - btn - 1 + 99 * h.order.length) % h.order.length);
    h.pots.forEach((pot, i) => {
      const ws = [...new Set(winnersPerPot[i])].sort(clockwise);
      const share = Math.floor(pot.amt / ws.length);
      let rem = pot.amt - share * ws.length;
      const shares = {};
      ws.forEach((w) => { const x = share + (rem-- > 0 ? 1 : 0); shares[w] = x; P(n, w).stack += x; });
      res.push({ amt: pot.amt, winners: ws, shares });
      log(n, ws.map((w) => name(n, w)).join(' & ') + (ws.length > 1 ? ' split ' : ' wins ') + potName(i) + ' (' + pot.amt + ')');
    });
    finish(n, res);
  }

  function finish(n, res) {
    const h = n.hand;
    n.last = { no: h.no, res, contrib: h.contrib };
    n.handNo = h.no; n.hand = null;
    n.players.forEach((p) => {
      if (p.stack === 0 && p.status === 'in') { p.status = 'out'; log(n, p.name + ' is out of chips'); }
    });
  }

  // chips on the table (for sanity checks)
  function total(s) { return s.players.reduce((a, p) => a + p.stack, 0) + potTotal(s.hand); }

  const api = {
    newGame, addPlayer, moveSeat, removePlayer, rebuy, setStack, setAway, setButton, setLevel, updateCfg,
    startHand, act, award, undo, legal, pots, potTotal, total, blinds, makeLevels, potName, SEATS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Poker = api;
})(typeof self !== 'undefined' ? self : this);
