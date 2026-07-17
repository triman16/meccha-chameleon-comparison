/* Blend Blitz — an original, offline mini game. No external art or assets required. */
(() => {
  "use strict";

  const canvas = document.querySelector("#gameCanvas");
  const ctx = canvas.getContext("2d");
  const menu = document.querySelector("#menu");
  const gameScreen = document.querySelector("#game");
  const partyScreen = document.querySelector("#party");
  const helpScreen = document.querySelector("#help");
  const result = document.querySelector("#result");
  const timerEl = document.querySelector("#timer");
  const objectiveLabel = document.querySelector("#objectiveLabel");
  const objectiveValue = document.querySelector("#objectiveValue");
  const readyBanner = document.querySelector("#readyBanner");
  const soundButton = document.querySelector("#soundButton");

  const ARENAS = [
    { id: "prism", name: "Prism Plaza", colors: ["#5cd8c7", "#e8f6d4", "#ffcf62", "#ff789d", "#8d77dc"], pattern: "tiles" },
    { id: "soda", name: "Soda Pop", colors: ["#ff7d94", "#ffcca0", "#6edccf", "#f9f3d7", "#a78bed"], pattern: "bubbles" },
    { id: "moss", name: "Mossy Maze", colors: ["#7ccfa3", "#d9e5a6", "#f2c176", "#5590bd", "#ec8099"], pattern: "maze" }
  ];
  const W = 1280, H = 720;
  let selectedArena = 0;
  let running = false, raf = 0, lastTime = 0;
  let audio = null, muted = false, room = null, channel = null, roomHost = false;
  const clientId = Math.random().toString(36).slice(2, 10);
  let state = null;
  const pointer = { x: W / 2, y: H / 2, down: false };
  const keys = new Set();

  function hexToRgb(color) {
    if (color.startsWith("rgb")) {
      const [r, g, b] = color.match(/\d+/g).map(Number);
      return { r, g, b };
    }
    const n = parseInt(color.slice(1), 16);
    return { r: n >> 16, g: (n >> 8) & 255, b: n & 255 };
  }
  function colorDistance(a, b) {
    const x = hexToRgb(a), y = hexToRgb(b);
    return Math.sqrt((x.r-y.r)**2 + (x.g-y.g)**2 + (x.b-y.b)**2);
  }
  function mixColor(from, to, amount) {
    const a = hexToRgb(from), b = hexToRgb(to);
    const f = (v) => Math.round(a[v] + (b[v] - a[v]) * amount);
    return `rgb(${f("r")}, ${f("g")}, ${f("b")})`;
  }
  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }
  function rand(min, max) { return min + Math.random() * (max - min); }
  function hash(x, y) { return Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1; }
  function sampleArena(x, y) {
    const arena = ARENAS[selectedArena];
    if (arena.pattern === "tiles") {
      const gx = Math.floor(x / 115), gy = Math.floor(y / 94);
      return arena.colors[(gx * 3 + gy * 5 + (gy % 2)) % arena.colors.length];
    }
    if (arena.pattern === "bubbles") {
      let best = 0, color = arena.colors[0];
      for (let i = 0; i < 38; i++) {
        const bx = (hash(i, 4) * W), by = hash(i, 5) * H, r = 58 + hash(i, 6) * 95;
        const inside = Math.max(0, 1 - Math.hypot(x-bx, y-by) / r);
        if (inside > best) { best = inside; color = arena.colors[i % arena.colors.length]; }
      }
      return best > .08 ? color : arena.colors[1];
    }
    const gx = Math.floor(x / 100), gy = Math.floor(y / 90);
    return ((gx + gy * 2) % 4 === 0 || (gx - gy) % 5 === 0) ? arena.colors[(gx + gy + 2) % arena.colors.length] : arena.colors[(gx * 2 + gy) % arena.colors.length];
  }

  function initArenaChoices() {
    const choices = document.querySelector("#mapChoices");
    choices.innerHTML = ARENAS.map((arena, index) => `<button class="map-choice ${index === selectedArena ? "selected" : ""}" style="--swatch:${arena.colors[0]}" data-arena="${index}"><i></i>${arena.name}</button>`).join("");
    choices.addEventListener("click", (event) => {
      const button = event.target.closest("[data-arena]");
      if (!button) return;
      selectedArena = Number(button.dataset.arena);
      document.querySelectorAll(".map-choice").forEach((el, i) => el.classList.toggle("selected", i === selectedArena));
      blip(300, .045, "triangle");
    });
  }

  function makeState(mode, partyMode = false) {
    const player = { x: W * .28, y: H * .52, vx: 0, vy: 0, color: "#fff9eb", targetColor: "#fff9eb", angle: 0, pose: 0, decoyCooldown: 0, moving: false, trail: [] };
    const bot = { x: W * .78, y: H * .5, vx: 0, vy: 0, angle: Math.PI, alert: 0, targetX: W * .74, targetY: H * .32, searchDelay: 4 };
    const hiders = Array.from({ length: 7 }, (_, i) => {
      const x = 270 + (i % 4) * 220 + rand(-45, 45), y = 110 + Math.floor(i / 4) * 350 + rand(-45, 45);
      return { x, y, color: sampleArena(x, y), offset: rand(0, 10), found: false, size: rand(19, 25) };
    });
    return { mode, player, bot, hiders, particles: [], decals: [], decoys: [], remotePlayers: new Map(), party: partyMode, partyHost: partyMode && roomHost, netTick: 0, time: mode === "spotter" ? 75 : 90, elapsed: 0, countdown: 3.2, ended: false, caughtMeter: 0, score: 0, shot: 0, lastPaint: 0 };
  }

  function startGame(mode, partyMode = false) {
    selectedArena = clamp(selectedArena, 0, ARENAS.length - 1);
    state = makeState(mode, partyMode);
    running = true; lastTime = performance.now();
    menu.classList.add("hidden"); partyScreen.classList.add("hidden"); helpScreen.classList.add("hidden"); gameScreen.classList.remove("hidden"); result.classList.add("hidden");
    readyBanner.textContent = partyMode ? "CO-OP HIDEOUT" : (mode === "spotter" ? "SPOT THE BLUFFS" : "HIDE AND BLEND");
    readyBanner.classList.remove("fade", "hidden");
    window.setTimeout(() => readyBanner.classList.add("fade"), 1400);
    window.setTimeout(() => readyBanner.classList.add("hidden"), 1850);
    blip(480, .13, "sine");
    cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
  }
  function endGame(won, title, copy) {
    if (!state || state.ended) return;
    state.ended = true; running = false;
    document.querySelector("#resultKicker").textContent = won ? "ROUND WON" : "ROUND OVER";
    document.querySelector("#resultTitle").textContent = title;
    document.querySelector("#resultCopy").textContent = copy;
    result.classList.remove("hidden");
    if (state.party && state.partyHost) sendParty({ type: "end", won, title, copy });
    blip(won ? 680 : 120, won ? .35 : .25, won ? "triangle" : "sawtooth");
  }
  function quitToMenu() {
    running = false; cancelAnimationFrame(raf); state = null;
    gameScreen.classList.add("hidden"); partyScreen.classList.add("hidden"); helpScreen.classList.add("hidden"); menu.classList.remove("hidden");
  }

  function update(dt) {
    const s = state;
    s.elapsed += dt;
    if (s.countdown > 0) { s.countdown -= dt; return; }
    if (!(s.party && !s.partyHost)) s.time -= dt;
    if (s.time <= 0 && !(s.party && !s.partyHost)) {
      if (s.mode === "spotter") endGame(false, "THE BLUFFS ESCAPED", `${s.hiders.filter(h => h.found).length}/${s.hiders.length} found. Give them another scan.`);
      else endGame(true, "BLEND MASTER!", `You stayed unseen for ${Math.ceil(s.elapsed)} seconds.`);
      return;
    }
    const p = s.player;
    let dx = (keys.has("d") || keys.has("arrowright") ? 1 : 0) - (keys.has("a") || keys.has("arrowleft") ? 1 : 0);
    let dy = (keys.has("s") || keys.has("arrowdown") ? 1 : 0) - (keys.has("w") || keys.has("arrowup") ? 1 : 0);
    const length = Math.hypot(dx, dy) || 1; dx /= length; dy /= length;
    const poseSlow = p.pose > 0 ? .56 : 1;
    p.vx += (dx * 270 * poseSlow - p.vx) * Math.min(1, dt * 13);
    p.vy += (dy * 270 * poseSlow - p.vy) * Math.min(1, dt * 13);
    p.x = clamp(p.x + p.vx * dt, 35, W - 35); p.y = clamp(p.y + p.vy * dt, 35, H - 35);
    p.moving = Math.hypot(p.vx, p.vy) > 40; p.angle = Math.atan2(pointer.y - p.y, pointer.x - p.x);
    p.pose = Math.max(0, p.pose - dt); p.decoyCooldown = Math.max(0, p.decoyCooldown - dt);
    p.color = mixColor(p.color, p.targetColor, Math.min(1, dt * 5.5));
    if (p.moving) p.trail.push({x:p.x, y:p.y, a:.4, color:p.color});
    p.trail = p.trail.filter(t => (t.a -= dt * 1.8) > 0).slice(-24);

    if (pointer.down && performance.now() - s.lastPaint > 90) paintPlayer();
    s.decoys = s.decoys.filter(d => (d.life -= dt) > 0);
    s.particles = s.particles.filter(part => { part.x += part.vx * dt; part.y += part.vy * dt; part.vy += 35 * dt; part.life -= dt; return part.life > 0; });
    s.decals = s.decals.filter(d => (d.life -= dt) > 0);

    if (s.mode === "blend") {
      if (!s.party || s.partyHost) updateSeeker(dt);
    } else {
      updateSpotter(dt);
    }
    updatePartyNetwork(dt);
    updateHud();
  }
  function paintPlayer() {
    const s = state, p = s.player;
    s.lastPaint = performance.now();
    p.targetColor = sampleArena(pointer.x, pointer.y);
    s.shot = .18;
    for (let i = 0; i < 13; i++) {
      const a = p.angle + rand(-.34, .34), speed = rand(100, 250);
      s.particles.push({ x:p.x + Math.cos(a)*28, y:p.y + Math.sin(a)*28, vx:Math.cos(a)*speed, vy:Math.sin(a)*speed, life:rand(.24,.6), size:rand(3,7), color:p.targetColor });
    }
    s.decals.push({ x:pointer.x, y:pointer.y, radius:rand(18, 35), color:p.targetColor, life:1.3 });
    blip(210 + Math.random()*70, .035, "square");
  }
  function useDecoy() {
    const s = state, p = s.player;
    if (!running || s.mode !== "blend" || p.decoyCooldown > 0 || s.countdown > 0) return;
    p.decoyCooldown = 8;
    const decoy = { x:p.x, y:p.y, life:4, pulse:0 };
    s.decoys.push(decoy);
    if (s.party) sendParty({ type: "decoy", decoy });
    for (let i=0; i<18; i++) { const a=rand(0,Math.PI*2), v=rand(35,160); s.particles.push({x:p.x,y:p.y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,life:rand(.25,.7),size:rand(3,7),color:"#ffd65a"}); }
    blip(110, .12, "sawtooth");
  }
  function updateSeeker(dt) {
    const s = state, b = s.bot, p = s.player;
    if (b.searchDelay > 0) { b.searchDelay -= dt; return; }
    const liveRemote = [...s.remotePlayers.values()].filter(remote => performance.now() - remote.updated < 4500);
    const candidates = [p, ...liveRemote];
    let target = p, closest = Infinity, chasingDecoy = false;
    for (const d of s.decoys) {
      const dist = Math.hypot(d.x-b.x, d.y-b.y);
      if (dist < closest && d.life > 1.2) { closest = dist; target = d; chasingDecoy = true; }
    }
    if (!chasingDecoy) {
      for (const candidate of candidates) {
        const candidateDistance = Math.hypot(candidate.x-b.x, candidate.y-b.y);
        const candidateBlend = 1 - clamp(colorDistance(candidate.color, sampleArena(candidate.x,candidate.y)) / 220, 0, 1);
        const candidateNotice = clamp(1 - candidateDistance / 285, 0, 1) * clamp((1-candidateBlend) * 1.17 + (candidate.moving ? .29 : 0) + (candidate.pose > 0 ? -.26 : 0), 0, 1);
        if (candidateNotice > closest || closest === Infinity) { closest = candidateNotice; target = candidate; }
      }
    }
    let tx = target.x, ty = target.y;
    const watched = chasingDecoy ? p : target;
    const dist = Math.hypot(watched.x-b.x, watched.y-b.y);
    const blend = 1 - clamp(colorDistance(watched.color, sampleArena(watched.x,watched.y)) / 220, 0, 1);
    const speed = 118 + Math.min(42, s.elapsed * 2.5);
    if (target === p && dist > 250 && Math.random() < dt*.65) { tx = b.targetX; ty = b.targetY; }
    if (Math.hypot(b.x-b.targetX, b.y-b.targetY) < 35 || Math.random() < dt*.24) { b.targetX = rand(100, W-100); b.targetY = rand(100,H-100); }
    const a = Math.atan2(ty-b.y, tx-b.x); b.angle = a;
    b.vx += (Math.cos(a)*speed-b.vx)*Math.min(1,dt*3.4); b.vy += (Math.sin(a)*speed-b.vy)*Math.min(1,dt*3.4);
    b.x=clamp(b.x+b.vx*dt,35,W-35);b.y=clamp(b.y+b.vy*dt,35,H-35);
    const visibility = clamp((1-blend) * 1.17 + (watched.moving ? .29 : 0) + (watched.pose > 0 ? -.26 : 0), 0, 1);
    const notice = clamp(1 - dist / 285, 0, 1) * visibility;
    if (!chasingDecoy && notice > .1) b.alert = clamp(b.alert + notice * dt * 1.6, 0, 1);
    else b.alert = clamp(b.alert - dt * .19, 0, 1);
    s.caughtMeter = b.alert;
    if (b.alert >= 1) endGame(false, "BUSTED!", "The seeker saw through your colour trick.");
  }
  function updateSpotter(dt) {
    const s = state;
    for (const h of s.hiders) {
      if (h.found) continue;
      h.x += Math.cos(s.elapsed*0.7+h.offset)*dt*8; h.y += Math.sin(s.elapsed*.9+h.offset)*dt*8;
      h.color = sampleArena(h.x, h.y);
    }
    s.caughtMeter = s.hiders.filter(h=>h.found).length / s.hiders.length;
  }
  function attemptSpot(x, y) {
    const s = state;
    if (!running || s.mode !== "spotter" || s.countdown > 0) return;
    let hit = false;
    for (const h of s.hiders) {
      if (!h.found && Math.hypot(x-h.x,y-h.y) < h.size+16) { h.found=true; s.score++; hit=true; for(let i=0;i<18;i++){const a=rand(0,6.28),v=rand(50,180);s.particles.push({x:h.x,y:h.y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,life:rand(.25,.75),size:rand(3,7),color:"#ffd65a"});} blip(660,.08,"triangle"); }
    }
    if (!hit) { s.time = Math.max(0, s.time - 2.5); blip(100,.045,"square"); }
    if (s.score === s.hiders.length) endGame(true, "EAGLE EYES!", `All ${s.score} bluffs found with ${Math.ceil(s.time)} seconds left.`);
  }
  function updateHud() {
    const s = state;
    const min = Math.floor(Math.max(0,s.time)/60), sec = Math.floor(Math.max(0,s.time)%60);
    timerEl.textContent = `${String(min).padStart(2,"0")}:${String(sec).padStart(2,"0")}`;
    if (s.mode === "blend") {
      const blend = Math.round((1-clamp(colorDistance(s.player.color,sampleArena(s.player.x,s.player.y))/220,0,1))*100);
      objectiveLabel.textContent = s.bot.searchDelay > 0 ? "SEEKER IN" : "BLEND METER";
      objectiveValue.textContent = s.bot.searchDelay > 0 ? `${Math.ceil(s.bot.searchDelay)}s` : `${blend}%`;
      objectiveValue.style.color = s.caughtMeter > .65 ? "#ff6c9e" : "#52dcc9";
    } else { objectiveLabel.textContent = "BLUFFS FOUND"; objectiveValue.textContent = `${s.score}/${s.hiders.length}`; objectiveValue.style.color = "#ffd65a"; }
  }

  function updatePartyNetwork(dt) {
    const s = state;
    if (!s.party || !channel) return;
    s.netTick += dt;
    if (s.netTick < .075) return;
    s.netTick = 0;
    const p = s.player;
    sendParty({ type: "player", player: { x:p.x, y:p.y, color:p.color, angle:p.angle, pose:p.pose, moving:p.moving } });
    if (s.partyHost) sendParty({ type: "world", time:s.time, bot:{ x:s.bot.x, y:s.bot.y, angle:s.bot.angle, alert:s.bot.alert }, countdown:s.countdown });
  }

  function draw() {
    const s = state; if (!s) return;
    ctx.clearRect(0,0,W,H); drawArena();
    for(const d of s.decals){ctx.globalAlpha=Math.min(.3,d.life*.25);ctx.fillStyle=d.color;ctx.beginPath();ctx.arc(d.x,d.y,d.radius,0,6.283);ctx.fill();}ctx.globalAlpha=1;
    if (s.mode === "spotter") drawHiders(); else drawSeeker();
    drawTrails(); drawPlayer(); drawDecoys(); drawParticles(); drawVignette();
  }
  function drawArena() {
    const a = ARENAS[selectedArena];
    ctx.fillStyle = a.colors[1];ctx.fillRect(0,0,W,H);
    if(a.pattern === "tiles") {
      for(let y=0;y<H;y+=94)for(let x=0;x<W;x+=115){const c=sampleArena(x+10,y+10);ctx.fillStyle=c;ctx.fillRect(x+2,y+2,111,90);ctx.fillStyle="rgba(255,255,255,.16)";ctx.fillRect(x+8,y+8,97,7);}
    } else if(a.pattern === "bubbles") {
      for(let i=0;i<38;i++){const x=hash(i,4)*W,y=hash(i,5)*H,r=58+hash(i,6)*95;ctx.fillStyle=a.colors[i%a.colors.length];ctx.beginPath();ctx.arc(x,y,r,0,6.283);ctx.fill();ctx.fillStyle="rgba(255,255,255,.18)";ctx.beginPath();ctx.arc(x-r*.25,y-r*.28,r*.2,0,6.283);ctx.fill();}
    } else {
      for(let y=0;y<H;y+=90)for(let x=0;x<W;x+=100){ctx.fillStyle=sampleArena(x+5,y+5);ctx.fillRect(x,y,100,90);if((Math.floor(x/100)+Math.floor(y/90))%3===0){ctx.fillStyle="rgba(255,255,255,.15)";ctx.fillRect(x+15,y+13,70,10);}}
    }
    ctx.fillStyle="rgba(23,19,43,.12)";ctx.fillRect(0,0,W,H);
  }
  function drawPlayer() {
    const p=state.player, match=1-clamp(colorDistance(p.color,sampleArena(p.x,p.y))/220,0,1), r=p.pose>0?20:27;
    ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.angle);ctx.globalAlpha=.24;ctx.fillStyle="#17132b";ctx.beginPath();ctx.ellipse(3,20,31,9,0,0,6.283);ctx.fill();ctx.globalAlpha=1;
    ctx.fillStyle=p.color;ctx.strokeStyle="rgba(255,249,235,.86)";ctx.lineWidth=3;ctx.beginPath();ctx.ellipse(0,0,r,p.pose>0?12:r,0,0,6.283);ctx.fill();ctx.stroke();
    ctx.fillStyle="#17132b";ctx.beginPath();ctx.arc(8,-6,3.3,0,6.283);ctx.fill();ctx.beginPath();ctx.arc(8,6,3.3,0,6.283);ctx.fill();
    ctx.fillStyle="#493a62";ctx.fillRect(17,-5,21,10);ctx.fillStyle="#ffd65a";ctx.fillRect(33,-3,12,6);
    ctx.restore();
    ctx.save();ctx.globalAlpha=.45;ctx.strokeStyle="#fff9eb";ctx.lineWidth=3;ctx.beginPath();ctx.arc(p.x,p.y,37,0,6.283*match);ctx.stroke();ctx.restore();
    for (const remote of state.remotePlayers.values()) drawRemotePlayer(remote);
  }
  function drawRemotePlayer(p) { ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.angle||0);ctx.globalAlpha=.95;ctx.fillStyle=p.color||"#fff9eb";ctx.strokeStyle="#ffd65a";ctx.lineWidth=3;ctx.beginPath();ctx.ellipse(0,0,p.pose>0?20:27,p.pose>0?12:27,0,0,6.283);ctx.fill();ctx.stroke();ctx.fillStyle="#17132b";ctx.beginPath();ctx.arc(8,-6,3.2,0,6.283);ctx.fill();ctx.beginPath();ctx.arc(8,6,3.2,0,6.283);ctx.fill();ctx.restore();ctx.save();ctx.fillStyle="#fff9eb";ctx.font="800 11px Nunito";ctx.textAlign="center";ctx.fillText("PARTNER",p.x,p.y-40);ctx.restore(); }
  function drawSeeker(){const b=state.bot;ctx.save();ctx.translate(b.x,b.y);ctx.rotate(b.angle);ctx.globalAlpha=.24;ctx.fillStyle="#17132b";ctx.beginPath();ctx.ellipse(3,23,34,10,0,0,6.283);ctx.fill();ctx.globalAlpha=1;ctx.fillStyle=b.alert>.45?"#ff6c9e":"#ffd65a";ctx.strokeStyle="#17132b";ctx.lineWidth=4;ctx.beginPath();ctx.arc(0,0,29,0,6.283);ctx.fill();ctx.stroke();ctx.fillStyle="#17132b";ctx.fillRect(13,-8,31,16);ctx.fillStyle="#fff9eb";ctx.beginPath();ctx.arc(9,-8,5,0,6.283);ctx.fill();ctx.beginPath();ctx.arc(9,8,5,0,6.283);ctx.fill();ctx.restore();if(b.alert>.05){ctx.save();ctx.globalAlpha=b.alert;ctx.strokeStyle="#ff6c9e";ctx.lineWidth=4;ctx.beginPath();ctx.arc(b.x,b.y,42+Math.sin(state.elapsed*10)*5,0,6.283);ctx.stroke();ctx.restore();}}
  function drawHiders(){for(const h of state.hiders){if(h.found)continue;ctx.save();ctx.translate(h.x,h.y);ctx.globalAlpha=.98;ctx.fillStyle=h.color;ctx.strokeStyle="rgba(255,249,235,.65)";ctx.lineWidth=2;ctx.beginPath();ctx.arc(0,0,h.size,0,6.283);ctx.fill();ctx.stroke();ctx.fillStyle="#31294e";ctx.beginPath();ctx.arc(6,-5,2.5,0,6.283);ctx.fill();ctx.beginPath();ctx.arc(6,5,2.5,0,6.283);ctx.fill();ctx.restore();}}
  function drawTrails(){for(const t of state.player.trail){ctx.save();ctx.globalAlpha=t.a*.2;ctx.fillStyle=t.color;ctx.beginPath();ctx.arc(t.x,t.y,16,0,6.283);ctx.fill();ctx.restore();}}
  function drawDecoys(){for(const d of state.decoys){ctx.save();const r=15+Math.sin((4-d.life)*11)*2;ctx.globalAlpha=Math.min(1,d.life);ctx.strokeStyle="#ffd65a";ctx.lineWidth=4;ctx.beginPath();ctx.arc(d.x,d.y,r+17,0,6.283);ctx.stroke();ctx.fillStyle="#ffd65a";ctx.beginPath();ctx.arc(d.x,d.y,r,0,6.283);ctx.fill();ctx.restore();}}
  function drawParticles(){for(const p of state.particles){ctx.save();ctx.globalAlpha=Math.min(1,p.life*2);ctx.fillStyle=p.color;ctx.beginPath();ctx.arc(p.x,p.y,p.size,0,6.283);ctx.fill();ctx.restore();}}
  function drawVignette(){const g=ctx.createRadialGradient(W/2,H/2,H*.3,W/2,H/2,H*.8);g.addColorStop(0,"rgba(23,19,43,0)");g.addColorStop(1,"rgba(23,19,43,.32)");ctx.fillStyle=g;ctx.fillRect(0,0,W,H);}
  function loop(now){if(!running)return;const dt=Math.min(.033,(now-lastTime)/1000);lastTime=now;update(dt);draw();raf=requestAnimationFrame(loop);}

  function ensureAudio(){if(muted)return null;if(!audio){try{audio=new(window.AudioContext||window.webkitAudioContext)();}catch{return null;}}if(audio.state==="suspended")audio.resume();return audio;}
  function blip(frequency,duration,type){const ac=ensureAudio();if(!ac)return;const osc=ac.createOscillator(),gain=ac.createGain();osc.type=type;osc.frequency.setValueAtTime(frequency,ac.currentTime);gain.gain.setValueAtTime(.026,ac.currentTime);gain.gain.exponentialRampToValueAtTime(.001,ac.currentTime+duration);osc.connect(gain).connect(ac.destination);osc.start();osc.stop(ac.currentTime+duration);}
  function createRoom(){room=Math.random().toString(36).slice(2,8).toUpperCase();document.querySelector("#roomCode").textContent=room;document.querySelector("#roomCard").classList.remove("hidden");connectRoom(room,true);}
  function sendParty(message) { if (channel) channel.postMessage({ ...message, sender:clientId }); }
  function connectRoom(code,isHost){if(channel)channel.close();room=code.toUpperCase();roomHost=isHost;channel=new BroadcastChannel(`blend-blitz-${room}`);channel.onmessage=(e)=>{const m=e.data;if(!m||m.sender===clientId)return;if(m.type==="hello"){document.querySelector("#roomStatus").textContent="Friend joined! You can start a co-op round.";return;}if(m.type==="start"){roomHost=false;startGame(m.mode||"blend",true);return;}if(!state?.party)return;if(m.type==="player"){state.remotePlayers.set(m.sender,{...m.player,updated:performance.now()});}if(m.type==="decoy"&&state.partyHost){state.decoys.push({...m.decoy,life:4});}if(m.type==="world"&&!state.partyHost){state.time=m.time;state.countdown=m.countdown;Object.assign(state.bot,m.bot);}if(m.type==="end"&&!state.ended){endGame(m.won,m.title,m.copy);}};sendParty({type:"hello",host:isHost});document.querySelector("#roomCode").textContent=room;document.querySelector("#roomCard").classList.remove("hidden");document.querySelector("#roomStatus").textContent=isHost?"Waiting for another tab…":"Joined! Tell the host you are ready.";}

  document.querySelectorAll("[data-start]").forEach(button=>button.addEventListener("click",()=>startGame(button.dataset.start)));
  document.querySelector("#partyButton").addEventListener("click",()=>partyScreen.classList.remove("hidden"));
  document.querySelector("#howToButton").addEventListener("click",()=>helpScreen.classList.remove("hidden"));
  document.querySelectorAll("[data-close]").forEach(button=>button.addEventListener("click",()=>document.querySelector(`#${button.dataset.close}`).classList.add("hidden")));
  document.querySelector("#createRoom").addEventListener("click",createRoom);
  document.querySelector("#joinRoom").addEventListener("click",()=>{const code=document.querySelector("#joinCode").value.trim();if(code.length>=4)connectRoom(code,false);else document.querySelector("#joinCode").focus();});
  document.querySelector("#partyStart").addEventListener("click",()=>{sendParty({type:"start",mode:"blend"});startGame("blend",true);});
  document.querySelector("#quitButton").addEventListener("click",quitToMenu);
  document.querySelector("#menuButton").addEventListener("click",quitToMenu);
  document.querySelector("#againButton").addEventListener("click",()=>startGame(state?.mode||"blend"));
  soundButton.addEventListener("click",()=>{muted=!muted;soundButton.classList.toggle("muted",muted);soundButton.textContent=muted?"♩":"♬";if(!muted)blip(420,.05,"sine");});
  window.addEventListener("keydown",e=>{const key=e.key.toLowerCase();if(["w","a","s","d","arrowup","arrowdown","arrowleft","arrowright"," ","q"].includes(key))e.preventDefault();keys.add(key);if(key===" ") {if(state)state.player.pose=.8;blip(330,.03,"triangle");}if(key==="q")useDecoy();});
  window.addEventListener("keyup",e=>keys.delete(e.key.toLowerCase()));
  function pointerPosition(e){const rect=canvas.getBoundingClientRect();return{x:(e.clientX-rect.left)*W/rect.width,y:(e.clientY-rect.top)*H/rect.height};}
  canvas.addEventListener("pointermove",e=>Object.assign(pointer,pointerPosition(e)));
  canvas.addEventListener("pointerdown",e=>{Object.assign(pointer,pointerPosition(e));pointer.down=true;ensureAudio();if(state?.mode==="spotter")attemptSpot(pointer.x,pointer.y);});
  window.addEventListener("pointerup",()=>pointer.down=false);
  canvas.addEventListener("contextmenu",e=>e.preventDefault());
  initArenaChoices();
})();
