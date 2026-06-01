const TCN = (() => {
  const d = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
  const f = 'qnrbkp';

  function decode(tcn) {
    const r = [];
    for (let t = 0; t < tcn.length; t += 2) {
      const o = {};
      const i = d.indexOf(tcn[t]);
      let a = d.indexOf(tcn[t + 1]);
      if (a > 63) {
        o.promotion = f[Math.floor((a - 64) / 3)];
        a = i + (i < 16 ? -8 : 8) + (a - 1) % 3 - 1;
      }
      if (i > 75) {
        o.drop = f[i - 79];
      } else {
        o.from = d[i % 8] + (Math.floor(i / 8) + 1);
      }
      o.to = d[a % 8] + (Math.floor(a / 8) + 1);
      r.push(o);
    }
    return r;
  }

  function encode(moves) {
    let r = '';
    for (let t = 0; t < moves.length; t++) {
      let i = d.indexOf(moves[t].from[0]) + (moves[t].from[1] - 1) * 8;
      let a = d.indexOf(moves[t].to[0]) + (moves[t].to[1] - 1) * 8;
      if (moves[t].promotion) {
        a = f.indexOf(moves[t].promotion) * 3 + 64 + (a < i ? 9 + a - i : a - i - 7);
      }
      r += d[i] + d[a];
    }
    return r;
  }

  return { decode, encode };
})();

if (typeof module !== 'undefined') module.exports = TCN;
