/* CAMO CHAMELEON — paintable white mannequin characters
   Each body part has its own canvas texture so spray paint lands exactly where you aim. */
(function(){
  const TEX = 128;               // per-part paint canvas size
  const PART_DEFS = [
    // name, builder, position, paint canvas aspect
    { n:'head',  make:()=>new THREE.SphereGeometry(0.165, 20, 16),          pos:[0, 1.54, 0] },
    { n:'torso', make:()=>new THREE.CapsuleGeometry(0.225, 0.46, 6, 16),    pos:[0, 1.02, 0] },
    { n:'armL',  make:()=>new THREE.CapsuleGeometry(0.068, 0.42, 4, 10),    pos:[-0.305, 1.06, 0] },
    { n:'armR',  make:()=>new THREE.CapsuleGeometry(0.068, 0.42, 4, 10),    pos:[ 0.305, 1.06, 0] },
    { n:'legL',  make:()=>new THREE.CapsuleGeometry(0.085, 0.5, 4, 10),     pos:[-0.115, 0.42, 0] },
    { n:'legR',  make:()=>new THREE.CapsuleGeometry(0.085, 0.5, 4, 10),     pos:[ 0.115, 0.42, 0] },
  ];
  const POSES = ['stand','crouch','lie'];

  function Character(name, opts){
    opts = opts || {};
    this.name = name;
    this.group = new THREE.Group();
    this.body  = new THREE.Group();          // parts live here (so we can lie the body down)
    this.group.add(this.body);
    this.parts = [];
    this.pose = 'stand';
    this.walkPhase = 0;
    this.moving = false;
    this.crouching = false;
    this.tagged = false;
    this.role = opts.role || 'hider';
    this.avg = {r:255,g:255,b:255};          // running average of body paint
    this._avgDirty = 0;

    for (const def of PART_DEFS){
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = TEX;
      const c2 = canvas.getContext('2d');
      c2.fillStyle = '#f4f4f2'; c2.fillRect(0,0,TEX,TEX);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace && (tex.colorSpace = THREE.SRGBColorSpace);
      const mat = new THREE.MeshStandardMaterial({ map:tex, roughness:0.74, metalness:0.0, side:THREE.DoubleSide });
      const mesh = new THREE.Mesh(def.make(), mat);
      mesh.position.set(...def.pos);
      mesh.castShadow = true;
      mesh.userData.part = this.parts.length;
      mesh.userData.character = this;
      this.body.add(mesh);
      this.parts.push({ name:def.n, mesh, canvas, c2, tex, home:def.pos.slice() });
    }
    this.meshes = this.parts.map(p=>p.mesh);

    // name tag sprite
    if (name){
      const cv = document.createElement('canvas'); cv.width=256; cv.height=64;
      this.tagCanvas = cv;
      this.tagTex = new THREE.CanvasTexture(cv);
      const mat = new THREE.SpriteMaterial({ map:this.tagTex, transparent:true, depthTest:false });
      this.tagSprite = new THREE.Sprite(mat);
      this.tagSprite.scale.set(1.5, 0.375, 1);
      this.tagSprite.position.y = 2.0;
      this.group.add(this.tagSprite);
      this.setTagColor('#ffffff');
    }
  }

  Character.prototype.setTagColor = function(color){
    const c = this.tagCanvas.getContext('2d');
    c.clearRect(0,0,256,64);
    c.font = 'bold 30px "Segoe UI", sans-serif';
    c.textAlign='center'; c.textBaseline='middle';
    c.shadowColor='rgba(0,0,0,.9)'; c.shadowBlur=6;
    c.fillStyle = color;
    c.fillText(this.name, 128, 32);
    this.tagTex.needsUpdate = true;
  };
  Character.prototype.showTag = function(v){ if (this.tagSprite) this.tagSprite.visible = v; };

  /* spray a soft blob at uv on part i. radius in px, hex color like '#aabbcc' */
  Character.prototype.paint = function(i, u, v, radius, hex, hard){
    const p = this.parts[i]; if (!p) return;
    const c = p.c2, x = u*TEX, y = (1-v)*TEX;
    c.save();
    for (const ox of [-TEX, 0, TEX]){           // wrap around seam in u
      const g = c.createRadialGradient(x+ox, y, 0, x+ox, y, radius);
      g.addColorStop(0, hex);
      g.addColorStop(hard?0.85:0.55, hex + 'cc');
      g.addColorStop(1, hex + '00');
      c.fillStyle = g;
      c.beginPath(); c.arc(x+ox, y, radius, 0, 7); c.fill();
    }
    c.restore();
    p.tex.needsUpdate = true;
    if (++this._avgDirty > 14){ this._avgDirty = 0; this.computeAvg(); }
  };

  Character.prototype.resetPaint = function(){
    for (const p of this.parts){ p.c2.fillStyle='#f4f4f2'; p.c2.fillRect(0,0,TEX,TEX); p.tex.needsUpdate=true; }
    this.avg = {r:255,g:255,b:255};
  };

  /* recompute average body color (cheap: draw torso+legs at 6x6) */
  const tiny = document.createElement('canvas'); tiny.width=tiny.height=6;
  const tctx = tiny.getContext('2d', { willReadFrequently:true });
  Character.prototype.computeAvg = function(){
    let r=0,g=0,b=0,n=0;
    for (const idx of [1,2,4]){
      tctx.drawImage(this.parts[idx].canvas,0,0,6,6);
      const d = tctx.getImageData(0,0,6,6).data;
      for (let i=0;i<d.length;i+=4){ r+=d[i]; g+=d[i+1]; b+=d[i+2]; n++; }
    }
    this.avg = { r:r/n, g:g/n, b:b/n };
  };

  Character.prototype.setMaterialParams = function(metal, rough){
    for (const p of this.parts){ p.mesh.material.metalness = metal; p.mesh.material.roughness = rough; }
  };

  Character.prototype.setPose = function(pose){
    this.pose = pose;
    const P = this.parts, B = this.body;
    // reset
    B.rotation.set(0,0,0); B.position.y = 0;
    P.forEach(p=>{ p.mesh.position.set(...p.home); p.mesh.rotation.set(0,0,0); });
    if (pose === 'crouch'){
      B.position.y = -0.42;
      P[0].mesh.position.y = 1.42;                     // head tucks
      P[2].mesh.rotation.x = P[3].mesh.rotation.x = -0.9;
      P[4].mesh.rotation.x = P[5].mesh.rotation.x = 1.5;
      P[4].mesh.position.set(-0.115, 0.62, 0.18);
      P[5].mesh.position.set( 0.115, 0.62, 0.18);
    } else if (pose === 'lie'){
      B.rotation.x = -Math.PI/2;                        // face-up on the floor
      B.position.y = 0.19;
      P[2].mesh.rotation.z =  0.5;
      P[3].mesh.rotation.z = -0.5;
    }
  };
  Character.prototype.cyclePose = function(){
    const i = (POSES.indexOf(this.pose)+1) % POSES.length;
    this.setPose(POSES[i]); return POSES[i];
  };

  /* walk-cycle limb swing */
  Character.prototype.animate = function(dt, speed){
    if (this.pose !== 'stand') return;
    if (this.moving){
      this.walkPhase += dt * (speed||6);
      const s = Math.sin(this.walkPhase)*0.55;
      this.parts[2].mesh.rotation.x =  s;
      this.parts[3].mesh.rotation.x = -s;
      this.parts[4].mesh.rotation.x = -s*0.9;
      this.parts[5].mesh.rotation.x =  s*0.9;
    } else {
      for (const i of [2,3,4,5]) this.parts[i].mesh.rotation.x *= Math.max(0, 1-dt*10);
    }
  };

  /* full-body blast when tagged: big splats of seeker paint everywhere */
  Character.prototype.splatAll = function(hex){
    for (let i=0;i<this.parts.length;i++)
      for (let k=0;k<5;k++)
        this.paint(i, Math.random(), Math.random(), 18+Math.random()*22, hex);
  };

  Character.prototype.serializePaint = function(){
    return this.parts.map(p=>p.canvas.toDataURL('image/jpeg', 0.5));
  };
  Character.prototype.loadPaint = function(urls){
    urls.forEach((u,i)=>{
      const img = new Image();
      img.onload = ()=>{ const p=this.parts[i]; p.c2.drawImage(img,0,0,TEX,TEX); p.tex.needsUpdate=true; };
      img.src = u;
    });
  };

  Character.prototype.dispose = function(){
    this.parts.forEach(p=>{ p.mesh.geometry.dispose(); p.mesh.material.map.dispose(); p.mesh.material.dispose(); });
  };

  /* ---------- first-person paint rifle / brush ---------- */
  function buildRifle(){
    const g = new THREE.Group();
    const cv = document.createElement('canvas'); cv.width=128; cv.height=32;
    const c = cv.getContext('2d');
    c.fillStyle='#8a5a33'; c.fillRect(0,0,128,32);
    c.fillStyle='#6f451f';
    for(let i=0;i<10;i++){ c.fillRect(Math.random()*128,0,3,32); }
    for(let i=0;i<26;i++){                    // rainbow paint smears on the wood
      c.fillStyle = `hsl(${Math.random()*360},85%,55%)`;
      c.beginPath(); c.ellipse(Math.random()*128, Math.random()*32, 2+Math.random()*7, 1+Math.random()*3, Math.random()*3, 0, 7); c.fill();
    }
    const woodTex = new THREE.CanvasTexture(cv);
    const wood = new THREE.MeshStandardMaterial({ map:woodTex, roughness:0.8 });
    const dark = new THREE.MeshStandardMaterial({ color:0x2b2b2b, roughness:0.5, metalness:0.6 });

    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.11, 0.34), wood);
    stock.position.set(0, -0.02, 0.22);
    stock.rotation.x = 0.12;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.075, 0.42), wood);
    body.position.set(0, 0.015, -0.1);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.5, 10), wood);
    barrel.rotation.x = Math.PI/2; barrel.position.set(0, 0.03, -0.5);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.06, 10), dark);
    tip.rotation.x = Math.PI/2; tip.position.set(0, 0.03, -0.76);
    const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.05, 0.02), dark);
    trigger.position.set(0, -0.05, 0.02);
    g.add(stock, body, barrel, tip, trigger);
    g.userData.muzzle = new THREE.Object3D();
    g.userData.muzzle.position.set(0, 0.03, -0.79);
    g.add(g.userData.muzzle);
    return g;
  }

  function buildBrush(colorHex){
    const g = new THREE.Group();
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.016, 0.42, 8),
      new THREE.MeshStandardMaterial({ color:0xb08a4f, roughness:0.7 }));
    handle.rotation.x = Math.PI/2; handle.position.z = -0.1;
    const ferrule = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.014, 0.05, 8),
      new THREE.MeshStandardMaterial({ color:0xcccccc, metalness:0.8, roughness:0.3 }));
    ferrule.rotation.x = Math.PI/2; ferrule.position.z = -0.33;
    const tipMat = new THREE.MeshStandardMaterial({ color:new THREE.Color(colorHex||'#ffffff'), roughness:0.4 });
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.07, 8), tipMat);
    tip.rotation.x = -Math.PI/2; tip.position.z = -0.39;
    g.add(handle, ferrule, tip);
    g.userData.tipMat = tipMat;
    return g;
  }

  window.Chameleon = { Character, buildRifle, buildBrush, POSES, TEX };
})();
