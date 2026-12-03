// PeerJS の薄いラッパー。ホスト1人＋ゲスト最大3人のスター型。
const Net = (function () {
  const PREFIX = "cloze-", ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let peer = null, hostConn = null, gen = 0;
  const makeCode = () => Array.from({ length: 5 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join("");

  function close() {
    gen++;
    try { if (hostConn) hostConn.close(); } catch (e) {}
    try { if (peer) peer.destroy(); } catch (e) {}
    peer = null; hostConn = null;
  }
  // ホスト：{t:"ready",code} {t:"conn",c} {t:"data",c,m} {t:"close",c} {t:"error",e}
  function host(cb) {
    close(); const my = gen, emit = e => { if (my === gen) cb(e); };
    const code = makeCode();
    peer = new Peer(PREFIX + code);
    peer.on("open", () => emit({ t: "ready", code }));
    peer.on("connection", c => {
      c.on("open", () => emit({ t: "conn", c }));
      c.on("data", m => emit({ t: "data", c, m }));
      c.on("close", () => emit({ t: "close", c }));
    });
    peer.on("error", e => emit({ t: "error", e }));
  }
  // ゲスト：{t:"open"} {t:"data",m} {t:"close"} {t:"error",e}
  function join(code, cb) {
    close(); const my = gen, emit = e => { if (my === gen) cb(e); };
    peer = new Peer();
    peer.on("open", () => {
      const c = peer.connect(PREFIX + code, { reliable: true }); hostConn = c;
      c.on("open", () => emit({ t: "open" }));
      c.on("data", m => emit({ t: "data", m }));
      c.on("close", () => emit({ t: "close" }));
    });
    peer.on("error", e => emit({ t: "error", e }));
  }
  const send = (c, m) => { if (c && c.open) c.send(m); };
  const toHost = m => send(hostConn, m);
  return { host, join, send, toHost, close };
})();
export default Net;
