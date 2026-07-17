/* CAMO CHAMELEON — main game: rendering, input, phases, shooting, HUD, menus, net glue */
(function(){
  const $ = id => document.getElementById(id);
  const V3 = THREE.Vector3;

  /* ================= renderer / scene ================= */
  let renderer, scene, camera, clock;
  const game = {
    phase: 'MENU',        // MENU LOBBY HIDE SEEK REVEAL RESULTS STUDIO
    tLeft: 0,
    mode: 'classic',
    map: 'mansion',
    players: [],          // {id,name,role,out,pos,yaw,char,bot,local,tags,score}
    blobs: [],
    decals: [],
    cfg: null,
    net: false,
  };
  window.game = game;     // (debug convenience)

  const SEEKER_PAINT = '#e23bb2';
  const input = { k:{}, pitch:0, yaw:0, locked:false };
  let me = null;                     // local player record
  let paintMode = false;
  let orbit = { yaw: 0.6, pitch: 0.35, dist: 2.6 };
  let rifle = null, brush = null;
  let sens = 8, showTags = true;
  let vy = 0, grounded = true;
  let bobT = 0, recoil = 0;
  let shootCd = 0, sprayingWorld = false, sprayingSelf = false;
  let lastPaintUv = null;
  let paintQueue = [];               // outgoing net strokes
  let netTimers = [];

  function initGL(){
    renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias:true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(innerWidth, innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(74, innerWidth/innerHeight, 0.05, 120);
    scene.add(camera);
    clock = new THREE.Clock();
    addEventListener('resize', ()=>{
      camera.aspect = innerWidth/innerHeight; camera.updateProjectionMatrix();
      renderer.setSize(innerWidth, innerHeight);
    });
  }

  /* ================= splat decals ================= */
  const splatTextures = [];
  function makeSplatTextures(){
    for (let v=0; v<3; v++){
      const cv = document.createElement('canvas'); cv.width=cv.height=64;
      const c = cv.getContext('2d');
      c.fillStyle = '#ffffff';
      c.beginPath(); c.arc(32,32,15,0,7); c.fill();
      for (let i=0;i<9;i++){
        const a = Math.random()*Math.PI*2, d = 12+Math.random()*15;
        c.beginPath(); c.arc(32+Math.cos(a)*d, 32+Math.sin(a)*d, 2.5+Math.random()*5.5, 0, 7); c.fill();
      }
      const t = new THREE.CanvasTexture(cv);
      splatTextures.push(t);
    }
  }
  function addDecal(point, normal, hex, size, silent){
    const tex = splatTextures[Math.random()*splatTextures.length|0];
    const mat = new THREE.MeshBasicMaterial({ map:tex, transparent:true, color:new THREE.Color(hex),
      depthWrite:false, polygonOffset:true, polygonOffsetFactor:-2 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    m.position.copy(point).addScaledVector(normal, 0.012);
    m.lookAt(point.clone().add(normal));
    m.rotateZ(Math.random()*Math.PI*2);
    scene.add(m);
    game.decals.push(m);
    if (game.decals.length > 160){
      const old = game.decals.shift();
      scene.remove(old); old.geometry.dispose(); old.material.dispose();
    }
    if (!silent) GameAudio.splat();
  }

  /* ================= players ================= */
  function addPlayer(id, name, role, isLocal, isBot){
    const char = new Chameleon.Character(name, { role });
    char.setPose('stand');
    scene.add(char.group);
    const p = {
      id, name, role, out:false, local:!!isLocal,
      pos: World.spawn.clone().add(new V3((Math.random()*2-1)*2, 0, (Math.random()*2-1)*2)),
      yaw: Math.PI, char, bot: null, tags: 0, score: 0
    };
    if (isBot) p.bot = new Bots.Bot(p);
    char.setTagColor(role==='seeker' ? '#ff8080' : '#ffffff');
    game.players.push(p);
    return p;
  }
  function clearPlayers(){
    for (const p of game.players){ scene.remove(p.char.group); p.char.dispose(); }
    game.players.length = 0;
    for (const b of game.blobs) scene.remove(b.mesh);
    game.blobs.length = 0;
    for (const d of game.decals){ scene.remove(d); d.geometry.dispose(); d.material.dispose(); }
    game.decals.length = 0;
  }
  const hiders  = () => game.players.filter(p=>p.role==='hider' && !p.out);
  const seekers = () => game.players.filter(p=>p.role==='seeker' && !p.out);

  /* ================= paint blobs (projectiles) ================= */
  const ray = new THREE.Raycaster();
  game.fireBlob = function(shooter, from, dir, colorHex, remote){
    const hex = colorHex || SEEKER_PAINT;
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(hex) }));
    mesh.position.copy(from);
    scene.add(mesh);
    game.blobs.push({ mesh, vel: dir.clone().multiplyScalar(17), owner: shooter, hex, life: 2, remote: !!remote });
    GameAudio.shoot();
    if (game.net && !remote && (shooter === me || (Net.isHost && shooter && shooter.bot)))
      Net.send({ t:'shoot', p: from.toArray(), dir: dir.toArray(), color: hex });
  };

  function stepBlobs(dt){
    for (let i=game.blobs.length-1; i>=0; i--){
      const b = game.blobs[i];
      b.life -= dt;
      b.vel.y -= 5.5*dt;
      const from = b.mesh.position.clone();
      const step = b.vel.clone().multiplyScalar(dt);
      const dist = step.length();
      ray.set(from, step.clone().normalize()); ray.far = dist + 0.06;

      // hit characters? (only the blob's owner decides tags — avoids double-tagging online)
      let hit = null, hitChar = null;
      const ownerIsLocalAuthority = !b.remote;
      if (ownerIsLocalAuthority && b.owner && b.owner.role === 'seeker'){
        const targets = [];
        for (const p of game.players)
          if (p !== b.owner && p.role === 'hider' && !p.out) targets.push(...p.char.meshes);
        const hits = ray.intersectObjects(targets, false);
        if (hits.length){ hit = hits[0]; hitChar = hit.object.userData.character; }
      }
      if (!hit){
        const wh = ray.intersectObjects(World.meshes, false);
        if (wh.length){ hit = wh[0]; }
      }
      if (hit){
        if (hitChar){
          const victim = game.players.find(p=>p.char === hitChar);
          if (victim) tagPlayer(victim, b.owner, true);
        } else {
          const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new V3(0,1,0);
          addDecal(hit.point, n, b.hex, 0.5+Math.random()*0.4);
          if (game.net && !b.remote) Net.send({ t:'decal', p: hit.point.toArray(), n: n.toArray(), c: b.hex, s: 0.6 });
        }
        scene.remove(b.mesh); game.blobs.splice(i,1); continue;
      }
      b.mesh.position.add(step);
      if (b.life <= 0){ scene.remove(b.mesh); game.blobs.splice(i,1); }
    }
  }

  /* ================= tagging ================= */
  function tagPlayer(victim, by, announce){
    if (victim.out || victim.role !== 'hider') return;
    victim.char.splatAll(SEEKER_PAINT);
    if (by) by.tags++;
    GameAudio.tag(); GameAudio.found();
    if (game.net && (!by || by === me || (by.bot && Net.isHost)))
      Net.send({ t:'tag', id: victim.id, by: by ? by.id : null });

    if (game.mode === 'infection'){
      toast(`${victim.name} joined the seekers!`, '増え鬼！');
      victim.role = 'seeker';
      victim.char.setTagColor('#ff8080');
      victim.char.setPose('stand');
      if (victim === me) becomeSeekerLocal();
    } else {
      victim.out = true;
      toast(`${victim.name} was found!`, '発見！');
      victim.char.setPose('stand');
      victim.char.parts.forEach(pt=>{ pt.mesh.material.transparent = true; pt.mesh.material.opacity = 0.25; });
      victim.char.showTag(false);
      if (victim === me) {
        setPaintMode(false);
        if (sprayingWorld){ sprayingWorld = false; GameAudio.sprayStop(); }
        toast('You were found! Spectating…', '見つかっちゃった…');
      }
    }
    refreshHud();
    checkEnd();
  }

  game.tagFound = tagPlayer;

  function becomeSeekerLocal(){
    setPaintMode(false);
    me.role = 'seeker';
    setHeldItem();
    toast('You are a SEEKER now — hunt them down!', '鬼になった！');
  }

  /* ================= surface color sampling (camouflage + eyedropper) ================= */
  const dirs = [new V3(1,0,0), new V3(-1,0,0), new V3(0,0,1), new V3(0,0,-1)];
  game.surfaceColorNear = function(p){
    // nearest wall within 1.5 m, else floor below
    let best = null, bestD = 1.5;
    const origin = p.pos.clone().setY(0.9);
    for (const d of dirs){
      ray.set(origin, d); ray.far = bestD;
      const h = ray.intersectObjects(World.meshes, false);
      if (h.length && h[0].distance < bestD){ bestD = h[0].distance; best = h[0]; }
    }
    if (!best){
      ray.set(p.pos.clone().setY(0.6), new V3(0,-1,0)); ray.far = 2;
      const h = ray.intersectObjects(World.meshes, false);
      if (h.length) best = h[0];
    }
    if (!best) return null;
    const hex = sampleHit(best);
    if (!hex) return null;
    return { r:parseInt(hex.slice(1,3),16), g:parseInt(hex.slice(3,5),16), b:parseInt(hex.slice(5,7),16) };
  };
  function sampleHit(hit){
    const s = hit.object.userData.sample;
    if (!s) return null;
    try { return s(hit.uv || {x:0,y:0}); } catch(e){ return null; }
  }

  function eyedrop(fromCenter, ev){
    let origin, dirV;
    if (fromCenter){
      origin = camera.getWorldPosition(new V3());
      dirV = camera.getWorldDirection(new V3());
    } else {
      const nx = (ev.clientX/innerWidth)*2-1, ny = -(ev.clientY/innerHeight)*2+1;
      ray.setFromCamera({x:nx,y:ny}, camera);
      origin = ray.ray.origin.clone(); dirV = ray.ray.direction.clone();
    }
    ray.set(origin, dirV); ray.far = 40;
    const hits = ray.intersectObjects(World.meshes, false);
    if (hits.length){
      const hex = sampleHit(hits[0]);
      if (hex){ Picker.setHex(hex, true); GameAudio.drop(); toast('', 'color sampled: ' + hex.toUpperCase(), 900); }
    }
  }

  /* ================= paint mode (spray your own body) ================= */
  function setPaintMode(on){
    if (on && (!me || me.out || (me.role !== 'hider' && game.phase !== 'STUDIO'))) return;
    if (on === paintMode) return;
    paintMode = on;
    $('painter').classList.toggle('hidden', !on);
    $('crosshair').classList.toggle('hidden', on);
    const pmBtn = $('bPaintMode');
    if (pmBtn){
      pmBtn.classList.toggle('on', on);
      pmBtn.textContent = on ? '🏃 Hide (F)' : '🎨 Paint (F)';
      pmBtn.blur();          // NEVER keep focus — Space/Enter would re-trigger the button
    }
    input.mouseDown = false;
    if (sprayingWorld){ sprayingWorld = false; GameAudio.sprayStop(); }
    if (on){
      document.exitPointerLock && document.exitPointerLock();
      me.char.meshes.forEach(m=>m.visible = true);
      me.char.showTag(false);
      orbit.yaw = me.yaw + Math.PI*0.85; orbit.pitch = 0.3; orbit.dist = 2.6;
      toast('', 'PAINT MODE — drag on your body to spray · F to go back', 1800);
    } else {
      lastPaintUv = null;
      GameAudio.sprayStop(); sprayingSelf = false;
      if (me) me.char.meshes.forEach(m=>m.visible = false);   // back to first person
      // hop straight back into the game without an extra click
      if (game.phase !== 'MENU' && game.phase !== 'RESULTS'){
        try {
          const r = renderer.domElement.requestPointerLock && renderer.domElement.requestPointerLock();
          if (r && r.catch) r.catch(()=>{});     // cooldown after a recent unlock — user just clicks
        } catch(e){}
      }
    }
  }

  function paintPointer(ev, isDown){
    if (!paintMode || !me) return;
    const nx = (ev.clientX/innerWidth)*2-1, ny = -(ev.clientY/innerHeight)*2+1;
    ray.setFromCamera({x:nx,y:ny}, camera);
    const hits = ray.intersectObjects(me.char.meshes, false);
    if (!hits.length){ lastPaintUv = null; return; }
    const h = hits[0], part = h.object.userData.part, uv = h.uv;
    if (!uv) return;
    const R = Picker.brush, hex = Picker.hex;
    const doSplat = (u,v)=>{
      me.char.paint(part, u, v, R, hex);
      if (game.net) paintQueue.push([part, +u.toFixed(3), +v.toFixed(3), R, hex]);
    };
    if (lastPaintUv && lastPaintUv.part === part){
      // interpolate for a smooth continuous stroke
      const du = uv.x-lastPaintUv.u, dv = uv.y-lastPaintUv.v;
      const steps = Math.min(14, Math.ceil(Math.hypot(du,dv) * Chameleon.TEX / (R*0.45)));
      for (let s=1; s<=steps; s++) doSplat(lastPaintUv.u + du*s/steps, lastPaintUv.v + dv*s/steps);
    } else doSplat(uv.x, uv.y);
    lastPaintUv = { part, u:uv.x, v:uv.y };
  }

  /* ================= held items ================= */
  function setHeldItem(){
    if (rifle){ camera.remove(rifle); rifle=null; }
    if (brush){ camera.remove(brush); brush=null; }
    if (!me) return;
    if (me.role === 'seeker'){
      rifle = Chameleon.buildRifle();
      rifle.position.set(0.3, -0.26, -0.25);
      rifle.rotation.y = 0.06;
      camera.add(rifle);
    } else {
      brush = Chameleon.buildBrush(Picker.hex);
      brush.position.set(0.28, -0.22, -0.3);
      camera.add(brush);
    }
    $('skPose').textContent = me.role==='seeker' ? 'pose' : 'pose';
  }

  /* ================= HUD ================= */
  function personIcon(color){
    return `<svg class="picon" viewBox="0 0 16 26"><circle cx="8" cy="4.4" r="3.6" fill="${color}"/><path d="M3 10 h10 l-1.5 9 h-2 l-0.5 6 h-2 l-0.5-6 h-2 z" fill="${color}"/></svg>`;
  }
  function refreshHud(){
    const hs = game.players.filter(p=>p.role==='hider');
    const ss = game.players.filter(p=>p.role==='seeker');
    $('hiderIcons').innerHTML = hs.map(p=>personIcon(p.out ? '#555' : '#f2f2f2')).join('');
    $('seekerIcons').innerHTML = ss.map(()=>personIcon('#e23b3b')).join('');
    $('remainN').textContent = hiders().length;
  }
  const PHASE_TEXT = {
    HIDE:   ['Paint & hide!', '探索開始まで'],
    SEEK:   ['Keep hiding!', '隠れつづけよう'],
    REVEAL: ['Answer check!', '答え合わせ'],
    STUDIO: ['Paint Studio', '自由にペイント'],
  };
  function hudPhase(){
    const t = PHASE_TEXT[game.phase] || ['',''];
    $('phaseLabel').textContent = t[0]; $('phaseLabelJp').textContent = t[1];
  }
  let toastT = null;
  function toast(main, sub, ms){
    $('toastMain').textContent = main||''; $('subtoast').textContent = sub||'';
    $('toast').style.opacity = 1;
    clearTimeout(toastT);
    toastT = setTimeout(()=>$('toast').style.opacity=0, ms||2200);
  }

  /* scoreboard (hold Tab) */
  let scoreEl = null;
  function showScore(on){
    if (!scoreEl){
      scoreEl = document.createElement('div');
      scoreEl.className = 'panel';
      scoreEl.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:36;width:340px;';
      document.body.appendChild(scoreEl);
    }
    if (on){
      scoreEl.innerHTML = '<h3 style="color:#d9ffb0;margin-bottom:8px;">Players</h3>' + game.players.map(p=>
        `<div class="lobbyRow"><span>${p.local?'▶ ':''}${p.name}${p.bot?' 🤖':''}</span>
         <span class="role ${p.role==='hider'?'h':''}">${p.out?'found':p.role}${p.tags?` · ${p.tags} tags`:''}</span></div>`).join('');
    }
    scoreEl.style.display = on ? 'block' : 'none';
  }

  /* ================= phases ================= */
  function setPhase(ph, tl){
    game.phase = ph;
    game.tLeft = tl;
    hudPhase();
    if (ph === 'HIDE'){
      GameAudio.whistle();
      toast(game.modeLabel, 'Hiders: paint yourselves and HIDE!');
      if (me.role === 'seeker'){ $('blind').classList.remove('hidden'); }
    }
    if (ph === 'SEEK'){
      $('blind').classList.add('hidden');
      GameAudio.whistle();
      toast('The seekers are coming!', '鬼が動き出した…');
      if (me.role === 'hider' && paintMode) { /* allowed to keep painting */ }
    }
    if (ph === 'REVEAL'){
      GameAudio.whistle();
      setPaintMode(false);
      const sv = hiders();
      toast(sv.length ? 'Survivors: ' + sv.map(p=>p.name).join(', ') : 'Nobody survived…', '答え合わせ');
      sv.forEach(p=>{ p.char.showTag(true); p.char.setTagColor('#8fe23a'); });
      setTimeout(()=>{ if (game.phase==='REVEAL') showResults(); }, 5000);
    }
    if (game.net && Net.isHost) Net.send({ t:'phase', ph, tl });
  }

  function checkEnd(){
    if (game.phase !== 'SEEK') return;
    if (hiders().length === 0) endRound();
  }
  function endRound(){
    if (game.phase === 'REVEAL' || game.phase === 'RESULTS') return;
    setPhase('REVEAL', 6);
  }

  function showResults(){
    game.phase = 'RESULTS';
    const sv = hiders();
    const meWon = (me.role==='hider' && !me.out && sv.length>0) || (me.role==='seeker' && sv.length===0);
    $('resTitle').textContent = sv.length ? 'HIDERS WIN!' : 'SEEKERS WIN!';
    $('resTitle').style.color = sv.length ? '#8fe23a' : '#ff6a6a';
    $('resSub').textContent = sv.length ? 'the chameleons were never seen…' : 'every last chameleon was found!';
    $('resList').innerHTML = game.players.map(p=>
      `<div class="lobbyRow"><span>${p.name}${p.bot?' 🤖':''}</span>
       <span class="role ${p.role==='hider'?'h':''}">${p.role==='hider' ? (p.out?'found':'SURVIVED 🏆') : `seeker · ${p.tags} tags`}</span></div>`).join('');
    $('results').classList.remove('hidden');
    document.exitPointerLock && document.exitPointerLock();
    (meWon ? GameAudio.win : GameAudio.lose)();
    $('resAgain').classList.toggle('hidden', game.net && !Net.isHost);
  }

  /* ================= match setup ================= */
  function startMatch(cfg){
    game.cfg = cfg;
    game.mode = cfg.mode; game.map = cfg.map;
    game.modeLabel = cfg.mode==='infection' ? 'MULTIPLYING ONI' : cfg.mode==='studio' ? 'PAINT STUDIO' : 'CLASSIC HIDE & SEEK';
    clearPlayers();
    World.build(scene, cfg.map);
    Picker.setHex('#ffffff');

    // roster
    if (cfg.roster){
      for (const r of cfg.roster){
        const p = addPlayer(r.id, r.name, r.role, r.id === cfg.selfId, r.bot);
        if (game.net && r.bot && !Net.isHost) p.bot = null;   // guests: bots are host-driven puppets
      }
      me = game.players.find(p=>p.local);
    } else {
      me = addPlayer('me', cfg.name, cfg.role, true, false);
      const names = Bots.Bot.names(cfg.bots);
      const needSeekerBot = cfg.role !== 'seeker';
      names.forEach((n,i)=> addPlayer('bot'+i, n, (needSeekerBot && i===0) ? 'seeker' : 'hider', false, true));
      if (cfg.mode === 'studio'){ game.players.forEach(p=>{ if(!p.local) { scene.remove(p.char.group); } }); game.players = [me]; }
    }
    me.pos.copy(World.spawn);
    me.yaw = Math.PI;
    input.yaw = Math.PI; input.pitch = 0;
    setHeldItem();
    me.char.meshes.forEach(m=>m.visible=false);
    me.char.showTag(false);

    $('menu').classList.add('hidden'); $('cfg').classList.add('hidden');
    $('party').classList.add('hidden'); $('results').classList.add('hidden');
    $('hud').classList.remove('hidden');
    GameAudio.musicStop();

    refreshHud();
    if (cfg.mode === 'studio'){ game.phase='STUDIO'; game.tLeft=0; hudPhase(); toast('Paint Studio','spray away! F = paint mode, Esc+Q = quit'); }
    else setPhase('HIDE', cfg.hide);
    renderer.domElement.requestPointerLock && renderer.domElement.requestPointerLock();
  }

  function quitToMenu(){
    setPaintMode(false);
    $('hud').classList.add('hidden'); $('results').classList.add('hidden');
    $('blind').classList.add('hidden');
    $('menu').classList.remove('hidden');
    game.phase = 'MENU';
    clearPlayers();
    if (game.net){ Net.leave(); game.net=false; netTimers.forEach(clearInterval); netTimers=[]; }
    GameAudio.music();
  }

  /* ================= per-frame update ================= */
  function localMove(dt){
    if (!me || me.out || game.phase==='RESULTS') return;
    const frozenSeeker = me.role==='seeker' && game.phase==='HIDE';
    const k = input.k;
    const run = k['ShiftLeft']||k['ShiftRight'];
    const crouch = k['KeyC'];
    let speed = me.role==='seeker' ? 4.6 : 4.2;
    if (run) speed *= 1.5;
    if (crouch) speed *= 0.5;
    if (me.char.pose !== 'stand') speed *= 0.35;

    const f = new V3(Math.sin(input.yaw), 0, Math.cos(input.yaw));
    const r = new V3(f.z, 0, -f.x);
    const mv = new V3();
    if (k['KeyW']) mv.add(f); if (k['KeyS']) mv.sub(f);
    if (k['KeyA']) mv.add(r); if (k['KeyD']) mv.sub(r);
    const moving = mv.lengthSq() > 0 && !frozenSeeker && !paintMode;
    if (moving){
      mv.normalize();
      me.pos.addScaledVector(mv, speed*dt);
      World.collide(me.pos, 0.34);
      if (me.char.pose !== 'stand') me.char.setPose('stand');
    }
    me.char.moving = moving;
    me.yaw = input.yaw;

    // jump
    if (k['Space'] && grounded && !frozenSeeker && !paintMode){ vy = 3.6; grounded = false; GameAudio.pop(); }
    if (!grounded){ vy -= 9.8*dt; me.pos.y += vy*dt; if (me.pos.y <= 0){ me.pos.y = 0; vy=0; grounded=true; } }

    // camera
    if (paintMode){
      const c = me.pos.clone().add(new V3(0, 0.95, 0));
      camera.position.set(
        c.x + Math.sin(orbit.yaw)*Math.cos(orbit.pitch)*orbit.dist,
        c.y + Math.sin(orbit.pitch)*orbit.dist,
        c.z + Math.cos(orbit.yaw)*Math.cos(orbit.pitch)*orbit.dist);
      camera.lookAt(c);
    } else {
      bobT += dt * (moving ? (run?11:7) : 0);
      const eye = crouch ? 1.02 : 1.58;
      camera.position.set(me.pos.x, me.pos.y + eye + Math.sin(bobT)*0.03*(moving?1:0), me.pos.z);
      camera.rotation.set(input.pitch, input.yaw, 0, 'YXZ');
    }

    // held item bob + recoil
    recoil = Math.max(0, recoil - dt*6);
    const held = rifle || brush;
    if (held){
      held.visible = !paintMode;
      held.position.z = (rifle? -0.25 : -0.3) + recoil*0.09;
      held.position.y = (rifle? -0.26 : -0.22) + Math.sin(bobT)*0.008;
    }

    // continuous actions
    shootCd -= dt;
    if (input.mouseDown && !paintMode && !frozenSeeker){
      if (me.role === 'seeker'){
        if (shootCd <= 0 && game.phase === 'SEEK'){
          shootCd = 0.45; recoil = 1;
          const from = camera.getWorldPosition(new V3()).addScaledVector(camera.getWorldDirection(new V3()), 0.4);
          game.fireBlob(me, from, camera.getWorldDirection(new V3()));
        }
      } else {
        // hider: spray touch-up decals onto the world
        if (!sprayingWorld){ sprayingWorld = true; GameAudio.sprayStart(); }
        if (shootCd <= 0){
          shootCd = 0.05;
          const from = camera.getWorldPosition(new V3());
          const d = camera.getWorldDirection(new V3());
          ray.set(from, d); ray.far = 3.2;
          const h = ray.intersectObjects(World.meshes, false);
          if (h.length){
            const n = h[0].face ? h[0].face.normal.clone().transformDirection(h[0].object.matrixWorld) : new V3(0,1,0);
            addDecal(h[0].point.clone().add(new V3((Math.random()-0.5)*0.08,(Math.random()-0.5)*0.08,(Math.random()-0.5)*0.08)), n, Picker.hex, 0.16+Math.random()*0.12, true);
            if (game.net) Net.send({ t:'decal', p:h[0].point.toArray(), n:n.toArray(), c:Picker.hex, s:0.2 });
          }
        }
      }
    } else if (sprayingWorld){ sprayingWorld = false; GameAudio.sprayStop(); }
  }

  function lerpAngle(a, b, t){
    let d = (b - a) % (Math.PI*2);
    if (d >  Math.PI) d -= Math.PI*2;
    if (d < -Math.PI) d += Math.PI*2;
    return a + d * Math.min(1, t);
  }

  function updateChars(dt){
    for (const p of game.players){
      // remote players stream at ~12 Hz — glide toward the latest snapshot
      if (p.tpos){
        p.pos.lerp(p.tpos, Math.min(1, dt*12));
        p.yaw = lerpAngle(p.yaw, p.tyaw, dt*12);
        if (p.pos.distanceToSquared(p.tpos) < 0.0001){ p.pos.copy(p.tpos); p.yaw = p.tyaw; }
      }
      p.char.group.position.copy(p.pos);
      p.char.group.rotation.y = p.yaw + Math.PI;   // model faces +z; flip to face camera dir
      p.char.animate(dt);
      if (p.char.tagSprite) p.char.tagSprite.visible = showTags && !p.local && !p.out &&
        (game.phase!=='SEEK' || p.role==='seeker' || p===me || game.phase==='REVEAL');
    }
    if (me) me.char.group.rotation.y = me.yaw + Math.PI;
  }

  let secAcc = 0;
  function tickTimer(dt){
    if (!['HIDE','SEEK','REVEAL'].includes(game.phase)) return;
    const authority = !game.net || Net.isHost;
    if (authority){
      game.tLeft -= dt;
      secAcc += dt;
      if (secAcc >= 1){
        secAcc = 0;
        if (game.net) Net.send({ t:'phase', ph: game.phase, tl: game.tLeft });
        if (game.tLeft <= 10 && game.tLeft > 0 && game.phase==='SEEK') GameAudio.tick();
      }
      if (game.tLeft <= 0){
        if (game.phase === 'HIDE') setPhase('SEEK', game.cfg.seek);
        else if (game.phase === 'SEEK') endRound();
        else if (game.phase === 'REVEAL') { /* handled by timeout */ }
      }
    }
    $('timeLeft').textContent = Math.max(0, Math.ceil(game.tLeft));
    if (me && me.role==='seeker' && game.phase==='HIDE') $('blindN').textContent = Math.max(0,Math.ceil(game.tLeft));
  }

  let skipRender = false;
  function tick(dtIn){
    const dt = dtIn !== undefined ? dtIn : Math.min(clock.getDelta(), 0.05);
    if (game.phase === 'MENU') { if (!skipRender) renderer.render(scene, camera); return; }

    localMove(dt);
    const botsActive = !game.net || Net.isHost;
    if (botsActive) for (const p of game.players) if (p.bot) p.bot.update(dt, game);
    stepBlobs(dt);
    updateChars(dt);
    tickTimer(dt);
    if (!skipRender) renderer.render(scene, camera);
  }
  function frame(){
    requestAnimationFrame(frame);
    tick(Math.min(clock.getDelta(), 0.05));
  }
  // keep the simulation alive while the tab is hidden (e.g. a party host alt-tabs).
  // hidden tabs throttle timers to ~1 Hz, so catch up with sub-steps of real elapsed time.
  setInterval(()=>{
    if (!document.hidden || !renderer) return;
    const dt = clock.getDelta();
    const steps = Math.max(1, Math.min(30, Math.ceil(dt/0.05)));
    for (let i=0;i<steps;i++) tick(dt/steps);
  }, 250);
  game.step = (n, dt)=>{ skipRender = true; try { for (let i=0;i<(n||1);i++) tick(dt||0.05); } finally { skipRender = false; } };

  /* ================= input ================= */
  function bindInput(){
    const cv = renderer.domElement;
    cv.addEventListener('click', ()=>{
      GameAudio.unlock();
      if (game.phase!=='MENU' && !paintMode && !input.locked && game.phase!=='RESULTS')
        cv.requestPointerLock && cv.requestPointerLock();
    });
    document.addEventListener('pointerlockchange', ()=>{
      input.locked = document.pointerLockElement === cv;
      if (!input.locked && game.phase!=='MENU' && !paintMode && game.phase!=='RESULTS')
        toast('', 'click to play — press Q to quit to menu', 2600);
    });
    addEventListener('mousemove', e=>{
      // clamp: pointer-lock APIs can emit huge one-frame spikes (esp. on regain-focus)
      const dx = Math.max(-120, Math.min(120, e.movementX));
      const dy = Math.max(-120, Math.min(120, e.movementY));
      if (input.locked && !paintMode){
        const s = sens * 0.00028;
        input.yaw   -= dx * s;
        input.pitch -= dy * s;
        input.pitch = Math.max(-1.45, Math.min(1.45, input.pitch));
      } else if (paintMode && orbitDrag){
        orbit.yaw   -= dx * 0.006;
        orbit.pitch = Math.max(-1.2, Math.min(1.35, orbit.pitch + dy*0.006));
      }
    });
    let orbitDrag = false;
    addEventListener('mousedown', e=>{
      if (game.phase==='MENU') return;
      if (paintMode){
        if (e.target !== cv) return;                 // let the picker UI work
        if (e.button === 0){
          sprayingSelf = true; GameAudio.sprayStart();
          paintPointer(e, true);
        }
        if (e.button === 2) orbitDrag = true;
      } else {
        // only act when the mouse is captured — a click that re-locks must not spray/shoot
        if (e.button === 0 && input.locked) input.mouseDown = true;
        if (e.button === 2 && input.locked) eyedrop(true);
      }
    });
    addEventListener('mousemove', e=>{ if (paintMode && sprayingSelf) paintPointer(e, false); });
    addEventListener('mouseup', e=>{
      if (e.button === 0){ input.mouseDown = false; if (sprayingSelf){ sprayingSelf=false; lastPaintUv=null; GameAudio.sprayStop(); Picker.remember(Picker.hex);} }
      if (e.button === 2) orbitDrag = false;
    });
    addEventListener('wheel', e=>{
      if (paintMode) orbit.dist = Math.max(1.2, Math.min(5, orbit.dist + e.deltaY*0.002));
    });
    addEventListener('contextmenu', e=>{ if (game.phase!=='MENU') e.preventDefault(); });

    addEventListener('keydown', e=>{
      if (game.phase==='MENU' || e.target.tagName==='INPUT' || e.target.tagName==='SELECT') { input.k[e.code]=true; return; }
      // don't let a focused button swallow Space/Enter as a "click" mid-game
      if (e.target.tagName === 'BUTTON'){ e.target.blur(); if (e.code==='Space' || e.code==='Enter') e.preventDefault(); }
      input.k[e.code] = true;
      if (e.code === 'KeyF'){ setPaintMode(!paintMode); }
      // movement keys always win: walking out of paint mode just works
      if (paintMode && ['KeyW','KeyA','KeyS','KeyD','Space'].includes(e.code)) setPaintMode(false);
      if (e.code === 'Escape' && paintMode) setPaintMode(false);
      if (e.code === 'KeyR' && me && !me.out && me.role==='hider'){
        const p = me.char.cyclePose(); toast('', 'pose: '+p, 800); GameAudio.uiClick();
        if (game.net) sendState(true);
      }
      if (e.code === 'KeyQ' && !input.locked && game.phase!=='MENU'){ quitToMenu(); }
      if (e.code === 'AltLeft'){ e.preventDefault(); if (!paintMode && input.locked) eyedrop(true); }
      if (e.code === 'Tab'){ e.preventDefault(); showScore(true); }
      if (/^Digit[1-8]$/.test(e.code)){
        const i = +e.code.slice(5)-1;
        if (Picker.quick && Picker.quick[i]){ Picker.setHex(Picker.quick[i], true); GameAudio.uiClick(); }
      }
    });
    addEventListener('keyup', e=>{
      input.k[e.code] = false;
      if (e.code === 'Tab') showScore(false);
    });
    $('bDrop').onclick = ()=> toast('', 'aim at anything and right-click (or Alt) to steal its color', 2200);
    $('bReset').onclick = ()=>{ if (me){ me.char.resetPaint(); GameAudio.pop(); } };
    const pmb = $('bPaintMode');
    if (pmb) pmb.onclick = ()=>{ GameAudio.unlock(); setPaintMode(!paintMode); pmb.blur(); };
    // stuck-key safety: releasing focus (alt-tab etc.) clears all held keys
    addEventListener('blur', ()=>{ input.k = {}; input.mouseDown = false;
      if (sprayingWorld){ sprayingWorld = false; GameAudio.sprayStop(); } });
  }

  /* ================= picker glue ================= */
  function bindPicker(){
    Picker.onChange = hex => { if (brush) brush.userData.tipMat.color.set(hex); };
    Picker.onMaterial = ()=>{ if (me) me.char.setMaterialParams(Picker.metal, Picker.rough); };
  }

  /* ================= networking glue ================= */
  function sendState(force){
    if (!game.net || !me) return;
    Net.send({ t:'state', id: game.selfNetId, x:+me.pos.x.toFixed(2), y:+me.pos.y.toFixed(2), z:+me.pos.z.toFixed(2),
      yaw:+me.yaw.toFixed(2), pose: me.char.pose, mv: me.char.moving?1:0 });
  }
  let botPaintQueue = [];
  function hookBotPaint(p){
    const orig = p.char.paint.bind(p.char);
    p.char.paint = (i,u,v,r,hex,hard)=>{
      orig(i,u,v,r,hex,hard);
      botPaintQueue.push([p.id, i, +u.toFixed(3), +v.toFixed(3), r|0, hex]);
    };
  }
  function startNetLoops(){
    netTimers.forEach(clearInterval); netTimers = [];
    botPaintQueue = []; paintQueue = [];
    if (Net.isHost) game.players.filter(p=>p.bot).forEach(hookBotPaint);
    netTimers.push(setInterval(()=>sendState(), 85));
    netTimers.push(setInterval(()=>{
      if (paintQueue.length){
        Net.send({ t:'paint', id: game.selfNetId, s: paintQueue.splice(0, 60) });
      }
    }, 120));
    if (Net.isHost){
      netTimers.push(setInterval(()=>{
        const bots = game.players.filter(p=>p.bot);
        if (bots.length)
          Net.send({ t:'bots', s: bots.map(p=>[p.id, +p.pos.x.toFixed(2), +p.pos.z.toFixed(2), +p.yaw.toFixed(2), p.char.pose, p.char.moving?1:0]) });
        if (botPaintQueue.length)
          Net.send({ t:'bpaint', s: botPaintQueue.splice(0, 120) });
      }, 100));
    }
  }
  function netApply(d){
    const find = id => game.players.find(p=>p.id===id);
    if (d.t === 'state'){
      const p = find(d.id); if (!p || p.local) return;
      if (!p.tpos){ p.tpos = new V3(d.x, d.y, d.z); p.pos.copy(p.tpos); p.tyaw = d.yaw; }
      else p.tpos.set(d.x, d.y, d.z);
      p.tyaw = d.yaw; p.char.moving = !!d.mv;
      if (p.char.pose !== d.pose) p.char.setPose(d.pose);
    }
    else if (d.t === 'paint'){
      const p = find(d.id); if (!p || p.local) return;
      for (const s of d.s) p.char.paint(s[0], s[1], s[2], s[3], s[4]);
    }
    else if (d.t === 'bots'){
      for (const s of d.s){
        const p = find(s[0]); if (!p) continue;
        if (!p.tpos){ p.tpos = new V3(s[1], 0, s[2]); p.pos.copy(p.tpos); p.tyaw = s[3]; }
        else p.tpos.set(s[1], 0, s[2]);
        p.tyaw = s[3];
        if (p.char.pose!==s[4]) p.char.setPose(s[4]); p.char.moving = !!s[5];
      }
    }
    else if (d.t === 'bpaint'){
      for (const s of d.s){
        const p = find(s[0]);
        if (p && !p.local) p.char.paint(s[1], s[2], s[3], s[4], s[5]);
      }
    }
    else if (d.t === 'decal'){
      addDecal(new V3().fromArray(d.p), new V3().fromArray(d.n), d.c, d.s, true);
    }
    else if (d.t === 'tag'){
      const v = find(d.id);
      if (v && !v.out && v.role==='hider') tagPlayer(v, find(d.by), false);
    }
    else if (d.t === 'phase'){
      if (!Net.isHost){
        if (d.ph !== game.phase) setPhase(d.ph, d.tl);
        else game.tLeft = d.tl;
      }
    }
  }
  /* ================= menus ================= */
  let pendingFlow = 'solo';    // 'solo' | 'host'
  function bindMenus(){
    const show = id => { ['cfg','party','join','help','settings'].forEach(x=>$(x).classList.add('hidden')); if(id) $(id).classList.remove('hidden'); };
    $('bSolo').onclick = ()=>{ GameAudio.unlock(); GameAudio.music(); pendingFlow='solo'; $('cfgTitle').textContent='Solo Match'; $('rowBots').style.display='flex'; show('cfg'); };
    $('bHost').onclick = ()=>{ GameAudio.unlock(); GameAudio.music(); pendingFlow='host'; $('cfgTitle').textContent='Party Setup'; $('rowBots').style.display='flex'; show('cfg'); };
    $('bJoin').onclick = ()=>{ GameAudio.unlock(); GameAudio.music(); show('join'); };
    $('bHelp').onclick = ()=>show('help');
    $('bSettings').onclick = ()=>show('settings');
    $('cfgBack').onclick = $('helpBack').onclick = $('setBack').onclick = $('joinBack').onclick = ()=>show(null);

    $('setVol').oninput = e=>GameAudio.setVolume(e.target.value/100);
    $('setSens').oninput = e=>sens = +e.target.value;
    $('setMusic').onchange = e=>GameAudio.setMusic(e.target.checked);
    $('setTags').onchange = e=>showTags = e.target.checked;

    $('cfgGo').onclick = ()=>{
      const cfg = {
        name: $('cfgName').value.trim() || 'Player',
        mode: $('cfgMode').value, map: $('cfgMap').value, role: $('cfgRole').value,
        bots: +$('cfgBots').value, hide: +$('cfgHide').value, seek: +$('cfgSeek').value
      };
      localStorage.setItem('camoName', cfg.name);
      if (pendingFlow === 'solo'){ game.net = false; startMatch(cfg); }
      else hostParty(cfg);
    };

    $('joinGo').onclick = ()=>{
      const code = $('joinCode').value.trim().toUpperCase();
      const name = $('joinName').value.trim() || 'Player';
      if (code.length !== 5){ $('joinStatus').textContent = 'Code must be 5 letters.'; return; }
      $('joinStatus').textContent = 'Connecting…';
      Net.join(code, name, ()=>{
        show('party');
        $('partyTitle').textContent = 'Party — waiting for host';
        $('partyHint').textContent = 'Connected! The host will start the match.';
        $('partyCode').textContent = code;
        $('partyStart').classList.add('hidden');
        wireNetCallbacks();
      }, err=>{ $('joinStatus').textContent = err; });
    };

    $('partyLeave').onclick = ()=>{ Net.leave(); game.net=false; show(null); };
    $('partyStart').onclick = ()=>{
      const cfg = game.pendingHostCfg;
      // build roster: lobby members + bots (host-run)
      const roster = Net.lobby.map(l=>({ id:l.id, name:l.name, role:'hider', bot:false }));
      // role: host's chosen role; ensure ≥1 seeker
      const hostEntry = roster.find(r=>r.id==='host');
      hostEntry.role = cfg.role;
      if (cfg.role !== 'seeker'){
        const guests = roster.filter(r=>r.id!=='host');
        if (guests.length && cfg.mode!=='studio') guests[Math.random()*guests.length|0].role = 'seeker';
      }
      const botNames = Bots.Bot.names(cfg.bots);
      const needSeeker = !roster.some(r=>r.role==='seeker') && cfg.mode!=='studio';
      botNames.forEach((n,i)=>roster.push({ id:'bot'+i, name:n, role:(needSeeker&&i===0)?'seeker':'hider', bot:true }));
      const full = { ...cfg, roster };
      Net.send({ t:'start', cfg: full });
      beginNetMatch(full, 'host');
    };
    $('resMenu').onclick = quitToMenu;
    $('resAgain').onclick = ()=>{
      $('results').classList.add('hidden');
      if (game.net && Net.isHost){ $('partyStart').onclick(); }
      else if (!game.net) startMatch(game.cfg);
    };
  }

  function hostParty(cfg){
    $('cfg').classList.add('hidden');
    $('party').classList.remove('hidden');
    $('partyTitle').textContent = 'Party Lobby (you are host)';
    $('partyCode').textContent = '·····';
    $('partyStatus').textContent = 'Creating party…';
    game.pendingHostCfg = cfg;
    Net.host(cfg.name, code=>{
      $('partyCode').textContent = code;
      $('partyStatus').textContent = 'Waiting for players — you can start any time (bots fill in).';
      $('partyStart').classList.remove('hidden');
      renderLobby(Net.lobby);
      wireNetCallbacks();
    }, err=>{ $('partyStatus').textContent = '⚠ ' + err; });
  }
  function renderLobby(lobby){
    $('lobbyList').innerHTML = lobby.map(l=>
      `<div class="lobbyRow"><span>${l.name}${l.id==='host'?' 👑':''}</span><span class="role h">ready</span></div>`).join('');
  }
  function wireNetCallbacks(){
    Net.onLobby = renderLobby;
    Net.onStart = d => beginNetMatch(d.cfg, Net.peer ? Net.selfId : null);
    Net.onMsg = d => {
      if (d.t === 'shoot'){
        const shooter = game.players.find(p=>p.id===d.from) || null;
        game.fireBlob(shooter, new V3().fromArray(d.p), new V3().fromArray(d.dir), d.color, true);
        return;
      }
      netApply(d);
    };
    Net.onDrop = id => {
      const p = game.players.find(q=>q.id===id);
      if (p){ toast('', p.name + ' left the party'); p.out = true; p.char.group.visible = false; refreshHud(); }
    };
  }
  function beginNetMatch(cfg, selfNetId){
    game.net = true;
    game.selfNetId = Net.isHost ? 'host' : Net.selfId;
    cfg.selfId = game.selfNetId;
    startMatch(cfg);
    startNetLoops();
  }

  /* ================= boot ================= */
  function boot(){
    if (typeof THREE === 'undefined'){
      $('loadMsg').textContent = '⚠ Could not load the 3D engine. Check your internet connection and reload.';
      return;
    }
    initGL();
    makeSplatTextures();
    Picker.init();
    bindPicker();
    bindInput();
    bindMenus();
    const saved = localStorage.getItem('camoName');
    if (saved){ $('cfgName').value = saved; $('joinName').value = saved; }
    // pretty menu backdrop
    World.build(scene, 'mansion');
    camera.position.set(0, 2.2, 8.5); camera.lookAt(0, 1.4, 0);
    $('loading').classList.add('hidden');
    $('menu').classList.remove('hidden');
    frame();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
