/* CAMO CHAMELEON — bot brains for hiders and seekers */
(function(){
  const BOT_NAMES = ['Blendy','Sneakle','Pigment','Dabster','MrSplat','Huey','Palettine',
    'Gecko77','CamoKid','Sgt.Spray','Lurko','Tinta','Brushko','Ochre','Vantablake','Dot'];

  const V3 = THREE.Vector3;
  const tmpA = new V3(), tmpB = new V3(), tmpF = new V3(), tmpO = new V3();
  const ray = new THREE.Raycaster();

  function hexToRgb(hex){
    return { r:parseInt(hex.slice(1,3),16), g:parseInt(hex.slice(3,5),16), b:parseInt(hex.slice(5,7),16) };
  }
  function jitterHex(hex, amt){
    const c = hexToRgb(hex);
    const j = v => Math.max(0, Math.min(255, v + (Math.random()*2-1)*amt))|0;
    return Picker.toHex(j(c.r), j(c.g), j(c.b));
  }
  function lerpAngle(a, b, t){
    let d = (b - a) % (Math.PI*2);
    if (d >  Math.PI) d -= Math.PI*2;
    if (d < -Math.PI) d += Math.PI*2;
    return a + d * Math.min(1, t);
  }

  function Bot(player){
    this.p = player;              // the shared player record from main.js
    this.state = 'idle';
    this.target = null;           // hiding spot
    this.repaintT = 0;
    this.wander = new V3();
    this.wanderT = 0;
    this.scanT = 0;
    this.suspicion = new Map();   // playerId -> heat
    this.shootT = 0;
    this.panic = 0;
  }

  Bot.names = (n)=>{
    const pool = [...BOT_NAMES];
    const out = [];
    while (out.length < n && pool.length) out.push(pool.splice(Math.random()*pool.length|0,1)[0]);
    return out;
  };

  /* ---------- shared movement ---------- */
  Bot.prototype.moveToward = function(dt, dest, speed){
    const p = this.p;
    tmpA.copy(dest).sub(p.pos); tmpA.y = 0;
    const d = tmpA.length();
    if (d < 0.22) return true;
    tmpA.normalize();
    // obstacle steering: probe ahead; if blocked, commit to one veer side for a while
    // (re-picking the side every frame makes bots vibrate against furniture)
    this.steerT = (this.steerT || 0) - dt;
    tmpB.copy(p.pos).addScaledVector(tmpA, 0.8);
    const bx = tmpB.x, bz = tmpB.z;
    World.collide(tmpB, 0.34);
    const blocked = (tmpB.x-bx)*(tmpB.x-bx) + (tmpB.z-bz)*(tmpB.z-bz) > 0.002;
    if (blocked){
      if (!this.veerSign || this.steerT <= 0){
        this.veerSign = Math.random() < 0.5 ? -1 : 1;
        this.steerT = 0.6 + Math.random()*0.4;
      }
      tmpA.addScaledVector(tmpB.set(-tmpA.z, 0, tmpA.x).multiplyScalar(this.veerSign), 0.9).normalize();
    } else if (this.steerT <= 0){
      this.veerSign = 0;
    }
    const slow = Math.min(1, d / 0.6);                    // ease in on arrival, no overshoot wiggle
    p.pos.addScaledVector(tmpA, speed*slow*dt);
    World.collide(p.pos, 0.34);
    p.yaw = lerpAngle(p.yaw, Math.atan2(tmpA.x, tmpA.z), dt*10);
    p.char.moving = true;
    return false;
  };

  /* ---------- hider behaviour ---------- */
  Bot.prototype.updateHider = function(dt, game){
    const p = this.p;
    p.char.moving = false;

    if (game.phase === 'HIDE'){
      if (!this.target){
        const spots = World.spots.filter(s=>!s.claimed);
        this.target = spots.length ? spots[Math.random()*spots.length|0]
                                   : { pos:new V3((Math.random()*2-1)*World.bounds.x*0.8, 0, (Math.random()*2-1)*World.bounds.z*0.8), color:'#888888', pose:'crouch' };
        this.target.claimed = true;
        this.paintColor = jitterHex(this.target.color, 26);
        this.paintProgress = 0;
      }
      // running out of time and still not there? paint right where we stand
      if (this.state === 'idle' && game.tLeft < 14){
        const s = game.surfaceColorNear(p);
        this.paintColor = s ? jitterHex(Picker.toHex(s.r,s.g,s.b), 16) : this.paintColor;
        this.state = 'painting'; this.paintProgress = 0;
        p.char.setPose(Math.random()<0.5 ? 'crouch' : 'lie');
      }
      if (this.state === 'idle'){
        if (this.moveToward(dt, this.target.pos, 3.0)){
          this.state = 'painting';
          if (p.char.pose !== this.target.pose) p.char.setPose(this.target.pose);
        }
      }
      if (this.state === 'painting'){
        this.repaintT -= dt;
        if (this.repaintT <= 0){
          this.repaintT = 0.05;
          // spray a few blobs per tick until covered — looks organic if you watch them
          for (let k=0;k<3;k++){
            const part = Math.random()*p.char.parts.length|0;
            p.char.paint(part, Math.random(), Math.random(), 16+Math.random()*14, jitterHex(this.paintColor, 14));
          }
          if ((this.paintProgress += 1) > 60) this.state = 'settled';
        }
      }
    }
    else if (game.phase === 'SEEK'){
      // hold still... unless a seeker gets scary-close and is looking right at us
      const threat = game.players.find(q => q.role==='seeker' && !q.out &&
        q.pos.distanceTo(p.pos) < 2.2);
      if (threat) this.panic = Math.min(1, this.panic + dt*0.7); else this.panic = Math.max(0, this.panic - dt*0.4);
      if (this.panic > 0.85 && threat){
        if (p.char.pose !== 'stand') p.char.setPose('stand');
        tmpA.copy(p.pos).sub(threat.pos).setY(0).normalize();
        tmpB.copy(p.pos).addScaledVector(tmpA, 3);
        this.moveToward(dt, tmpB, 4.4);
      }
    }
  };

  /* ---------- seeker behaviour ---------- */
  Bot.prototype.updateSeeker = function(dt, game){
    const p = this.p;
    p.char.moving = false;
    if (game.phase !== 'SEEK') return;

    // roam
    this.wanderT -= dt;
    if (this.wanderT <= 0 || this.wander.length() === 0){
      this.wanderT = 3 + Math.random()*3;
      this.wander.set((Math.random()*2-1)*World.bounds.x*0.85, 0, (Math.random()*2-1)*World.bounds.z*0.85);
    }
    const chasing = this.chase && !this.chase.out && this.chase.role === 'hider';
    const chaseDist = chasing ? p.pos.distanceTo(this.chase.pos) : 99;
    if (!chasing || chaseDist > 2.4)
      this.moveToward(dt, chasing ? this.chase.pos : this.wander, chasing ? 4.6 : 3.2);

    // scan for hiders every 0.35 s
    this.scanT -= dt;
    if (this.scanT <= 0){
      this.scanT = 0.35;
      const fwd = tmpF.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
      for (const q of game.players){
        if (q.role !== 'hider' || q.out) continue;
        tmpB.copy(q.pos).sub(p.pos); const dist = tmpB.length(); tmpB.normalize();
        if (dist > 11) continue;
        const inFov = fwd.dot(tmpB) > 0.45 || dist < 1.8;
        if (!inFov) continue;
        // line of sight: eye → target chest, stopping just short of the target
        tmpO.copy(p.pos).setY(1.45);
        tmpB.copy(q.pos).setY(0.95).sub(tmpO);
        const losDist = tmpB.length(); tmpB.normalize();
        ray.set(tmpO, tmpB);
        ray.far = Math.max(0.1, losDist - 0.45);
        if (ray.intersectObjects(World.meshes, false).length) continue;
        // camouflage check: compare body avg color to the surface behind them
        let diff = 1;
        const surf = game.surfaceColorNear(q);
        if (surf){
          const a = q.char.avg;
          diff = (Math.abs(a.r-surf.r)+Math.abs(a.g-surf.g)+Math.abs(a.b-surf.b)) / 765;
        }
        let heat = this.suspicion.get(q.id) || 0;
        const moving = q.char.moving ? 2.2 : 0;
        const closeness = Math.max(0, 1 - dist/11);
        // good camouflage (low diff) is nearly invisible; silhouette still matters
        let quality = Math.max(0, diff*2.4 - 0.2 + moving + (dist < 2 ? 0.5 : 0));
        if (q.char.pose === 'lie') quality *= 0.7;                 // lying flat helps
        else if (q.char.pose === 'crouch') quality *= 0.9;
        else quality += 0.15;                                       // standing up is conspicuous
        heat += 2.1 * quality * (0.3 + closeness);
        this.suspicion.set(q.id, Math.min(6, Math.max(0, heat)));
      }
      // decay
      for (const [id,h] of this.suspicion) this.suspicion.set(id, h*0.88);
      // stick with the current target; otherwise lock onto the hottest suspect
      if (this.chase && (this.chase.out || this.chase.role !== 'hider' ||
          (this.suspicion.get(this.chase.id)||0) < 0.8)) this.chase = null;
      if (!this.chase){
        let best = null, bh = 2.6;
        for (const q of game.players){
          if (q.role !== 'hider' || q.out) continue;
          const h = this.suspicion.get(q.id)||0;
          if (h > bh){ bh = h; best = q; }
        }
        if (best) this.chase = best;
      }
    }

    // shoot when chasing and close
    if (chasing){
      const dist = chaseDist;
      p.yaw = Math.atan2(this.chase.pos.x-p.pos.x, this.chase.pos.z-p.pos.z);
      this.shootT -= dt;
      if (dist < 1.1){                       // close enough to touch — found!
        game.tagFound(this.chase, p);
        this.chase = null;
      } else if (dist < 7 && this.shootT <= 0){
        this.shootT = 0.55 + Math.random()*0.4;
        const from = p.pos.clone().setY(1.45);
        // aim at the actual torso (crouching/lying targets sit much lower)
        const aim = this.chase.char.parts[1].mesh.getWorldPosition(new V3());
        aim.x += (Math.random()*2-1)*0.25;
        aim.y += (Math.random()*2-1)*0.2;
        aim.z += (Math.random()*2-1)*0.25;
        game.fireBlob(p, from, aim.sub(from).normalize());
      }
      if (this.chase && (dist > 13 || this.chase.out)){ this.chase = null; }
    }
  };

  Bot.prototype.update = function(dt, game){
    if (this.p.out) return;
    if (this.p.role === 'seeker') this.updateSeeker(dt, game);
    else this.updateHider(dt, game);
  };

  window.Bots = { Bot };
})();
