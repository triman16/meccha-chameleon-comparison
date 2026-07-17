/* CAMO CHAMELEON — party multiplayer over WebRTC (PeerJS cloud broker).
   Host owns the lobby + phase timer; everyone streams their own transform + paint strokes. */
(function(){
  const N = {
    active: false, isHost: false, code: null,
    peer: null, conns: [],          // host: all guest conns; guest: [hostConn]
    selfId: null,
    onLobby: null, onStart: null, onMsg: null, onDrop: null,
    lobby: []                       // [{id,name,role}]
  };
  const PREFIX = 'camo-chameleon-v1-';
  const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

  function makeCode(){ let s=''; for(let i=0;i<5;i++) s+=LETTERS[Math.random()*LETTERS.length|0]; return s; }

  N.host = function(name, onReady, onFail){
    if (typeof Peer === 'undefined'){ onFail('Multiplayer library failed to load (offline?)'); return; }
    N.code = makeCode();
    N.isHost = true; N.selfId = 'host';
    try { N.peer = new Peer(PREFIX + N.code); } catch(e){ onFail('Could not start networking.'); return; }
    N.peer.on('open', ()=>{
      N.active = true;
      N.lobby = [{ id:'host', name, role:'hider' }];
      onReady(N.code);
    });
    N.peer.on('error', err=>{
      if (err.type === 'unavailable-id'){ N.code = makeCode(); N.peer.destroy(); N.host(name,onReady,onFail); }
      else if (!N.active) onFail('Network error: ' + err.type);
    });
    N.peer.on('connection', conn=>{
      conn.on('open', ()=>{
        N.conns.push(conn);
        conn.on('data', d=>hostOnData(conn, d));
        conn.on('close', ()=>{
          N.conns = N.conns.filter(c=>c!==conn);
          const gone = N.lobby.find(l=>l.id===conn.peer);
          N.lobby = N.lobby.filter(l=>l.id!==conn.peer);
          broadcast({ t:'lobby', lobby:N.lobby });
          if (N.onLobby) N.onLobby(N.lobby);
          if (N.onDrop && gone) N.onDrop(gone.id);
        });
      });
    });
  };

  N.join = function(code, name, onReady, onFail){
    if (typeof Peer === 'undefined'){ onFail('Multiplayer library failed to load (offline?)'); return; }
    N.isHost = false;
    try { N.peer = new Peer(); } catch(e){ onFail('Could not start networking.'); return; }
    let opened = false;
    N.peer.on('open', id=>{
      N.selfId = id;
      const conn = N.peer.connect(PREFIX + code.toUpperCase(), { reliable:true });
      const t = setTimeout(()=>{ if(!opened) onFail('No party found with that code.'); }, 8000);
      conn.on('open', ()=>{
        opened = true; clearTimeout(t);
        N.active = true; N.code = code.toUpperCase();
        N.conns = [conn];
        conn.send({ t:'hello', name });
        conn.on('data', d=>guestOnData(d));
        conn.on('close', ()=>{ if (N.onDrop) N.onDrop('host'); N.leave(); });
        onReady();
      });
      conn.on('error', ()=>{ if(!opened){ clearTimeout(t); onFail('Could not reach that party.'); } });
    });
    N.peer.on('error', err=>{
      if (!opened) onFail(err.type==='peer-unavailable' ? 'No party found with that code.' : 'Network error: '+err.type);
    });
  };

  function broadcast(msg, except){
    for (const c of N.conns) if (c !== except && c.open) c.send(msg);
  }
  N.broadcast = broadcast;

  /* host receives from a guest → apply + relay to others */
  function hostOnData(conn, d){
    if (d.t === 'hello'){
      const entry = { id: conn.peer, name: (d.name||'Guest').slice(0,14), role:'hider' };
      N.lobby.push(entry);
      broadcast({ t:'lobby', lobby:N.lobby });
      if (N.onLobby) N.onLobby(N.lobby);
      return;
    }
    d.from = conn.peer;
    broadcast(d, conn);                 // relay
    if (N.onMsg) N.onMsg(d);
  }
  function guestOnData(d){
    if (d.t === 'lobby'){ N.lobby = d.lobby; if (N.onLobby) N.onLobby(d.lobby); return; }
    if (d.t === 'start'){ if (N.onStart) N.onStart(d); return; }
    if (N.onMsg) N.onMsg(d);
  }

  /* anyone → everyone (guests route through host automatically) */
  N.send = function(msg){
    if (!N.active) return;
    if (N.isHost){ msg.from = 'host'; broadcast(msg); }
    else if (N.conns[0] && N.conns[0].open) N.conns[0].send(msg);
  };

  N.startMatch = function(cfg){
    // host assigns roles: first N seekers by lobby order preference — simple: host picks
    N.send({ t:'start', cfg, lobby:N.lobby });
  };

  N.leave = function(){
    N.active = false; N.isHost = false; N.code = null;
    try { N.peer && N.peer.destroy(); } catch(e){}
    N.peer = null; N.conns = []; N.lobby = [];
  };

  window.Net = N;
})();
