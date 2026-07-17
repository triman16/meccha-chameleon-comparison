/* CAMO CHAMELEON — maps, procedural textures, collision, world color sampling */
(function(){
  const W = {};
  let scene;
  W.colliders = [];     // {min:Vector3,max:Vector3}
  W.meshes    = [];     // raycastable world meshes
  W.spots     = [];     // suggested hiding spots for bots: {pos, color, pose}
  W.spawn     = new THREE.Vector3(0,0,0);
  W.bounds    = { x: 14, z: 14 };

  /* ---------- procedural textures ---------- */
  function canvasTex(w, h, draw, repeat){
    const cv = document.createElement('canvas'); cv.width=w; cv.height=h;
    const c = cv.getContext('2d', { willReadFrequently:true });
    draw(c, w, h);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace && (tex.colorSpace = THREE.SRGBColorSpace);
    if (repeat){ tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(repeat[0], repeat[1]); }
    tex.userData = { canvas: cv, ctx: c };
    return tex;
  }
  function checkerTex(a, b, n){
    return canvasTex(256,256,(c)=>{
      const s=256/n;
      for(let y=0;y<n;y++)for(let x=0;x<n;x++){ c.fillStyle=(x+y)%2?a:b; c.fillRect(x*s,y*s,s,s); }
    });
  }
  function damaskTex(bg, fg){
    return canvasTex(256,256,(c)=>{
      c.fillStyle=bg; c.fillRect(0,0,256,256);
      c.fillStyle=fg; c.strokeStyle=fg; c.lineWidth=3;
      for(let gy=0;gy<2;gy++)for(let gx=0;gx<2;gx++){
        const cx=64+gx*128+(gy%2?32:0), cy=64+gy*128;
        c.beginPath(); c.ellipse(cx,cy,26,40,0,0,7); c.stroke();
        c.beginPath(); c.ellipse(cx,cy,12,22,0,0,7); c.fill();
        for(let k=0;k<5;k++){
          const a=k/5*Math.PI*2;
          c.beginPath(); c.ellipse(cx+Math.cos(a)*36, cy+Math.sin(a)*50, 7,13, a,0,7); c.fill();
        }
      }
    });
  }
  function woodTex(base, streak){
    return canvasTex(256,256,(c)=>{
      c.fillStyle=base; c.fillRect(0,0,256,256);
      for(let i=0;i<38;i++){
        c.strokeStyle=streak; c.globalAlpha=0.14+Math.random()*0.24; c.lineWidth=1+Math.random()*3;
        const y=Math.random()*256;
        c.beginPath(); c.moveTo(0,y);
        for(let x=0;x<=256;x+=32) c.lineTo(x, y+Math.sin(x*0.05+i)*4);
        c.stroke();
      }
      c.globalAlpha=1;
    });
  }
  function grassTex(){
    return canvasTex(256,256,(c)=>{
      c.fillStyle='#79b23c'; c.fillRect(0,0,256,256);
      for(let i=0;i<2600;i++){
        c.fillStyle=`hsl(${92+Math.random()*24},${45+Math.random()*25}%,${34+Math.random()*22}%)`;
        c.fillRect(Math.random()*256, Math.random()*256, 2, 2+Math.random()*3);
      }
    });
  }
  function cowTex(){
    return canvasTex(128,128,(c)=>{
      c.fillStyle='#f2f0ec'; c.fillRect(0,0,128,128);
      c.fillStyle='#1c1a18';
      for(let i=0;i<7;i++){
        c.beginPath();
        c.ellipse(Math.random()*128, Math.random()*128, 12+Math.random()*20, 9+Math.random()*15, Math.random()*3, 0, 7);
        c.fill();
      }
    });
  }
  function hayTex(){
    return canvasTex(128,128,(c)=>{
      c.fillStyle='#d9b34f'; c.fillRect(0,0,128,128);
      for(let i=0;i<300;i++){
        c.strokeStyle=`hsl(${42+Math.random()*14},${55+Math.random()*20}%,${40+Math.random()*28}%)`;
        c.lineWidth=1.4;
        const x=Math.random()*128, y=Math.random()*128, a=Math.random()*3;
        c.beginPath(); c.moveTo(x,y); c.lineTo(x+Math.cos(a)*14, y+Math.sin(a)*14); c.stroke();
      }
    });
  }
  function tileTex(base, line){
    return canvasTex(256,256,(c)=>{
      c.fillStyle=base; c.fillRect(0,0,256,256);
      c.strokeStyle=line; c.lineWidth=4;
      for(let i=0;i<=4;i++){
        c.beginPath(); c.moveTo(i*64,0); c.lineTo(i*64,256); c.stroke();
        c.beginPath(); c.moveTo(0,i*64); c.lineTo(256,i*64); c.stroke();
      }
    });
  }

  /* every world mesh gets a color sampler so the 3D eyedropper + bots can read it */
  function samplerFromTexture(tex){
    const cv = tex.userData.canvas, c = tex.userData.ctx;
    return function(uv){
      const rx = tex.repeat ? tex.repeat.x : 1, ry = tex.repeat ? tex.repeat.y : 1;
      const u = ((uv.x*rx)%1+1)%1, v = ((uv.y*ry)%1+1)%1;
      const d = c.getImageData(Math.min(cv.width-1,u*cv.width)|0, Math.min(cv.height-1,(1-v)*cv.height)|0, 1, 1).data;
      return Picker.toHex(d[0],d[1],d[2]);
    };
  }
  function samplerFromColor(color){
    const hex = '#'+color.getHexString();
    return ()=>hex;
  }

  function reg(mesh, opts){
    opts = opts||{};
    mesh.receiveShadow = true;
    if (opts.cast !== false) mesh.castShadow = true;
    scene.add(mesh);
    W.meshes.push(mesh);
    const m = mesh.material;
    mesh.userData.sample = m.map && m.map.userData && m.map.userData.canvas
        ? samplerFromTexture(m.map) : samplerFromColor(m.color || new THREE.Color('#888888'));
    if (opts.solid !== false){
      mesh.updateWorldMatrix(true,false);
      const bb = new THREE.Box3().setFromObject(mesh);
      W.colliders.push(bb);
    }
    return mesh;
  }
  function box(w,h,d, mat, x,y,z, ry, opts){
    const m = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), mat);
    m.position.set(x,y,z); if (ry) m.rotation.y = ry;
    return reg(m, opts);
  }

  function clear(){
    for (const m of W.meshes){ scene.remove(m); m.geometry.dispose(); }
    W.meshes.length = 0; W.colliders.length = 0; W.spots.length = 0;
    for (const l of W.lights||[]) scene.remove(l);
    W.lights = [];
  }

  function lights(ambIntensity, dirColor){
    const amb = new THREE.AmbientLight(0xffffff, ambIntensity);
    const hemi = new THREE.HemisphereLight(0xfff6e0, 0x445533, 0.5);
    const dir = new THREE.DirectionalLight(dirColor||0xfff2d0, 1.35);
    dir.position.set(6, 12, 4);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024,1024);
    dir.shadow.camera.left=-16; dir.shadow.camera.right=16;
    dir.shadow.camera.top=16; dir.shadow.camera.bottom=-16;
    scene.add(amb, hemi, dir);
    W.lights = [amb, hemi, dir];
  }

  /* =============== MAP: PARTY MANSION =============== */
  function buildMansion(){
    W.bounds = { x: 13.6, z: 9.6 };
    W.spawn.set(0, 0, 6);
    scene.background = new THREE.Color(0x1a130c);
    lights(0.55);

    const wallMat  = new THREE.MeshStandardMaterial({ map: damaskTex('#4d7a1f','#2f5210'), roughness:0.9 });
    wallMat.map.wrapS = wallMat.map.wrapT = THREE.RepeatWrapping; wallMat.map.repeat.set(6,2);
    const wainMat  = new THREE.MeshStandardMaterial({ map: woodTex('#5a3a22','#3c2412'), roughness:0.75 });
    const floorMat = new THREE.MeshStandardMaterial({ map: checkerTex('#e8e2d2','#17150f', 8), roughness:0.5 });
    floorMat.map.wrapS = floorMat.map.wrapT = THREE.RepeatWrapping; floorMat.map.repeat.set(7,5);
    const ceilMat  = new THREE.MeshStandardMaterial({ map: woodTex('#4a2f1a','#331e0e'), roughness:0.95 });

    box(28, 0.2, 20, floorMat, 0,-0.1,0, 0, {cast:false});
    box(28, 0.2, 20, ceilMat, 0, 5.1, 0, 0, {cast:false, solid:false});
    // walls (upper damask + lower wainscot)
    const mkWall=(w,x,z,ry)=>{ box(w,3.4,0.3, wallMat, x,3.2,z, ry); box(w,1.6,0.36, wainMat, x,0.8,z, ry); };
    mkWall(28, 0,-10, 0); mkWall(28, 0, 10, 0); mkWall(20, -14, 0, Math.PI/2); mkWall(20, 14, 0, Math.PI/2);

    // grand staircase
    const stairMat = new THREE.MeshStandardMaterial({ map: woodTex('#6a4423','#4a2c12'), roughness:0.7 });
    for (let i=0;i<8;i++) box(3.4, 0.32, 0.72, stairMat, -10.6, 0.16+i*0.32, -5.2-i*0.6);
    // piano-ish shape
    const black = new THREE.MeshStandardMaterial({ color:0x14100e, roughness:0.25, metalness:0.2 });
    box(2.4, 0.24, 1.5, black, -9.5, 1.05, 6.5, 0.4);
    box(0.14, 0.9, 0.14, black, -10.5, 0.45, 6.0, 0); box(0.14,0.9,0.14, black, -8.6, 0.45, 7.2, 0);
    box(2.2, 0.5, 0.5, new THREE.MeshStandardMaterial({color:0xf5f0e0, roughness:.5}), -9.4, 0.95, 7.25, 0.4);

    // round party tables with cloth + chairs
    const clothA = new THREE.MeshStandardMaterial({ color:0x5c2f38, roughness:0.9 });
    const clothB = new THREE.MeshStandardMaterial({ color:0xe9e4da, roughness:0.9 });
    const chairMat = new THREE.MeshStandardMaterial({ map: woodTex('#4c3018','#33200e'), roughness:0.8 });
    const tables = [[-3,-4,0],[3.5,-2,1],[7.5,3,0],[-1.5,4,1],[9,-5,1],[-6,1.5,0]];
    for (const [tx,tz,cb] of tables){
      const top = new THREE.Mesh(new THREE.CylinderGeometry(1.05,1.15,0.14,18), cb?clothB:clothA);
      top.position.set(tx,0.95,tz); reg(top);
      const skirt = new THREE.Mesh(new THREE.CylinderGeometry(1.1,0.72,0.9,18,1,true), cb?clothB:clothA);
      skirt.position.set(tx,0.5,tz); reg(skirt, {solid:false});
      for (let a=0;a<3;a++){
        const ang = a/3*Math.PI*2 + tx;
        box(0.46,0.5,0.46, chairMat, tx+Math.cos(ang)*1.7, 0.25, tz+Math.sin(ang)*1.7, -ang);
        box(0.46,0.72,0.1, chairMat, tx+Math.cos(ang)*1.93, 0.86, tz+Math.sin(ang)*1.93, -ang);
      }
      W.spots.push({ pos:new THREE.Vector3(tx+1.2, 0, tz+0.4), color: cb?'#e9e4da':'#5c2f38', pose:'crouch' });
    }

    // stacked cardboard boxes corner
    const cardMat = new THREE.MeshStandardMaterial({ map: canvasTex(128,128,(c)=>{
      c.fillStyle='#c89a58'; c.fillRect(0,0,128,128);
      c.fillStyle='#2b3f8c'; c.fillRect(0,54,128,20);
      c.strokeStyle='#8a6a38'; c.lineWidth=3; c.strokeRect(2,2,124,124);
    }), roughness:0.85 });
    [[11.5,0.5,7.5],[12.6,0.5,6.4],[11.9,1.5,7.0],[10.4,0.5,8.2],[12.7,0.6,8.4],[11.8,2.4,7.2]].forEach(p=>
      box(1.0,1.0,1.0, cardMat, p[0],p[1],p[2], Math.random()*0.5));
    W.spots.push({ pos:new THREE.Vector3(10.2,0,6.6), color:'#c89a58', pose:'crouch' });

    // chest of drawers + coat rack
    box(1.6,1.3,0.6, chairMat, 5.5, 0.65, -9.3);
    const rackMat = new THREE.MeshStandardMaterial({ color:0x5a3a22, roughness:0.8 });
    const rack = new THREE.Mesh(new THREE.CylinderGeometry(0.05,0.07,2.6,8), rackMat);
    rack.position.set(7.4,1.3,-9.0); reg(rack);
    W.spots.push({ pos:new THREE.Vector3(6.5,0,-8.6), color:'#4c3018', pose:'stand' });

    // gold-framed paintings
    const goldMat = new THREE.MeshStandardMaterial({ color:0xc9a227, metalness:0.75, roughness:0.35 });
    const artColors = ['#7a8c5a','#3a4c6a','#6a3a3a'];
    [[-4,-9.82],[2,-9.82],[8,-9.82]].forEach(([px,pz],i)=>{
      box(2.2,2.8,0.12, goldMat, px,3.1,pz, 0, {solid:false});
      const art = new THREE.MeshStandardMaterial({ map: canvasTex(64,64,(c)=>{
        c.fillStyle=artColors[i]; c.fillRect(0,0,64,64);
        c.fillStyle='rgba(255,255,255,.25)';
        for(let k=0;k<8;k++){c.beginPath();c.ellipse(Math.random()*64,Math.random()*64,8,4,1,0,7);c.fill();}
      }), roughness:0.9 });
      box(1.9,2.5,0.13, new THREE.MeshStandardMaterial({map:art.map,roughness:.9}), px,3.1,pz+0.01, 0, {solid:false});
    });

    // balloons + bunting
    const balloonColors = [0xe23b3b,0x2547e2,0x25a825,0xe2d43a,0xb625b6,0xe79b25];
    for (let i=0;i<16;i++){
      const col = balloonColors[i%balloonColors.length];
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.26,12,10),
        new THREE.MeshStandardMaterial({ color:col, roughness:0.25 }));
      b.scale.y = 1.15;
      b.position.set(-13+Math.random()*26, 4.1+Math.random()*0.7, -9.4+Math.random()*18.8);
      reg(b, {solid:false});
    }
    // a few floor balloons — classic decoys!
    for (let i=0;i<5;i++){
      const col = balloonColors[(i*2+1)%balloonColors.length];
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.3,12,10),
        new THREE.MeshStandardMaterial({ color:col, roughness:0.3 }));
      b.scale.y=1.12;
      b.position.set(-12+Math.random()*24, 0.31, -8+Math.random()*16);
      reg(b, {solid:false});
      W.spots.push({ pos:b.position.clone().add(new THREE.Vector3(0.5,-0.31,0.2)), color:'#'+new THREE.Color(col).getHexString(), pose:'crouch' });
    }
    const flagMat = i => new THREE.MeshStandardMaterial({ color:balloonColors[i%6], side:THREE.DoubleSide });
    for (let i=0;i<22;i++){
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.14,0.34,3), flagMat(i));
      f.rotation.x=Math.PI; f.rotation.y=Math.random();
      f.position.set(-12+i*1.1, 4.55+Math.sin(i*0.9)*0.25, -9.7);
      reg(f,{solid:false,cast:false});
    }

    // chandeliers (emissive)
    for (const cx of [-6, 0, 6]){
      const ch = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 8),
        new THREE.MeshStandardMaterial({ color:0xffdf9e, emissive:0xffc76a, emissiveIntensity:1.4, roughness:0.3 }));
      ch.position.set(cx, 4.3, 0); reg(ch, {solid:false, cast:false});
      const pl = new THREE.PointLight(0xffd9a0, 0.55, 14);
      pl.position.set(cx, 4.0, 0); scene.add(pl); W.lights.push(pl);
    }

    // red armchair
    const redMat = new THREE.MeshStandardMaterial({ color:0x8c1f1f, roughness:0.6 });
    box(1.3,0.5,1.1, redMat, 12.3,0.25,-3); box(1.3,1.0,0.3, redMat, 12.3,0.8,-3.5);
    box(0.25,0.7,1.0, redMat, 11.7,0.6,-3); box(0.25,0.7,1.0, redMat, 12.9,0.6,-3);
    W.spots.push({ pos:new THREE.Vector3(11.2,0,-2.2), color:'#8c1f1f', pose:'crouch' });

    // wall / floor camouflage spots
    W.spots.push({ pos:new THREE.Vector3(-2,0,-8.9), color:'#4d7a1f', pose:'stand' });
    W.spots.push({ pos:new THREE.Vector3(4,0,9.0),  color:'#4d7a1f', pose:'stand' });
    W.spots.push({ pos:new THREE.Vector3(-12.9,0,3), color:'#4d7a1f', pose:'stand' });
    W.spots.push({ pos:new THREE.Vector3(0.5,0,2.5), color:'#e8e2d2', pose:'lie' });
    W.spots.push({ pos:new THREE.Vector3(-7.5,0,-2.5), color:'#17150f', pose:'lie' });
    W.spots.push({ pos:new THREE.Vector3(-10.4,0,-4.4), color:'#6a4423', pose:'lie' });
  }

  /* =============== MAP: FUNNY FARM ROOM =============== */
  function buildFarm(){
    W.bounds = { x: 13.6, z: 9.6 };
    W.spawn.set(0, 0, 6);
    scene.background = new THREE.Color(0x0e2a26);
    lights(0.75, 0xf0ffe8);

    const wallMat = new THREE.MeshStandardMaterial({ map: canvasTex(256,256,(c)=>{
      c.fillStyle='#3fbfae'; c.fillRect(0,0,256,256);
      c.fillStyle='rgba(255,255,255,.08)';
      for(let i=0;i<40;i++){c.beginPath();c.ellipse(Math.random()*256,Math.random()*256,20,8,0,0,7);c.fill();}
    }), roughness:0.95 });
    const floorMat = new THREE.MeshStandardMaterial({ map: grassTex(), roughness:0.95 });
    floorMat.map.wrapS=floorMat.map.wrapT=THREE.RepeatWrapping; floorMat.map.repeat.set(6,4);

    box(28,0.2,20, floorMat, 0,-0.1,0, 0, {cast:false});
    box(28,0.2,20, new THREE.MeshStandardMaterial({color:0xd8efe6}), 0,5.4,0, 0, {cast:false,solid:false});
    box(28,5.4,0.3, wallMat, 0,2.7,-10); box(28,5.4,0.3, wallMat, 0,2.7,10);
    box(20,5.4,0.3, wallMat, -14,2.7,0, Math.PI/2); box(20,5.4,0.3, wallMat, 14,2.7,0, Math.PI/2);

    // barn facade against back wall
    const barnRed = new THREE.MeshStandardMaterial({ map: canvasTex(128,128,(c)=>{
      c.fillStyle='#b23a2e'; c.fillRect(0,0,128,128);
      c.strokeStyle='#8c2a20'; c.lineWidth=4;
      for(let x=0;x<=128;x+=16){c.beginPath();c.moveTo(x,0);c.lineTo(x,128);c.stroke();}
    }), roughness:0.9 });
    box(6,3.6,0.5, barnRed, 9.5,1.8,-9.6);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.01,3.6,2.2,4,1), new THREE.MeshStandardMaterial({color:0x7a4a28,roughness:.9}));
    roof.rotation.y = Math.PI/4; roof.scale.z=0.4; roof.position.set(9.5,4.7,-9.55); reg(roof,{solid:false});
    const white = new THREE.MeshStandardMaterial({ color:0xf4f4f0, roughness:0.7 });
    box(1.4,2.0,0.55, white, 9.5,1.0,-9.5, 0, {solid:false});  // barn door trim

    // white fences
    const mkFence=(x,z,ry,len)=>{
      for(let i=0;i<len;i++){
        const px = x + (ry? 0 : i*1.2), pz = z + (ry? i*1.2 : 0);
        box(0.1,1.0,0.1, white, px,0.5,pz);
      }
      const rail1 = box(ry?0.08:len*1.2, 0.12, ry?len*1.2:0.08, white, x+(ry?0:(len-1)*0.6), 0.78, z+(ry?(len-1)*0.6:0));
      const rail2 = box(ry?0.08:len*1.2, 0.12, ry?len*1.2:0.08, white, x+(ry?0:(len-1)*0.6), 0.4,  z+(ry?(len-1)*0.6:0));
      return [rail1,rail2];
    };
    mkFence(-12,-2,0,8); mkFence(-12,3,0,6); mkFence(-4.8,-1,1,4); mkFence(2,-6,0,7);
    W.spots.push({ pos:new THREE.Vector3(-8,0,0.4), color:'#f4f4f0', pose:'stand' });

    // hay bale stacks
    const hay = new THREE.MeshStandardMaterial({ map: hayTex(), roughness:0.95 });
    [[-2,0.6,-4],[-0.6,0.6,-4.1],[-1.3,1.8,-4],[-2.2,0.6,-2.6],[5,0.6,2],[6.4,0.6,2.2],[5.7,1.8,2.1],[-7,0.6,6]].forEach(p=>
      box(1.3,1.2,1.2, hay, p[0],p[1],p[2], Math.random()*0.4));
    W.spots.push({ pos:new THREE.Vector3(0.4,0,-3.4), color:'#d9b34f', pose:'crouch' });
    W.spots.push({ pos:new THREE.Vector3(4.2,0,3.1), color:'#d9b34f', pose:'crouch' });

    // cardboard-cutout cows on easels (like a stage prop)
    const cowMat = new THREE.MeshStandardMaterial({ map: cowTex(), roughness:0.9 });
    const legMat = new THREE.MeshStandardMaterial({ color:0xd9c08a, roughness:0.9 });
    const mkCow=(x,z,ry)=>{
      const bodyG = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.2,1.3,0.18), cowMat); body.position.y=1.45; bodyG.add(body);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.6,0.7,0.16), cowMat); head.position.set(1.25,2.0,0); bodyG.add(head);
      for (const lx of [-0.8,0.7]){
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22,0.9,0.14), cowMat); leg.position.set(lx,0.45,0); bodyG.add(leg);
        const prop = new THREE.Mesh(new THREE.BoxGeometry(0.1,1.4,0.1), legMat); prop.position.set(lx,0.7,-0.35); prop.rotation.x=0.35; bodyG.add(prop);
      }
      bodyG.position.set(x,0,z); bodyG.rotation.y=ry||0;
      bodyG.traverse(o=>{ if(o.isMesh){ o.castShadow=true; o.receiveShadow=true; }});
      scene.add(bodyG);
      bodyG.children.forEach(ch=>{ ch.userData.sample = samplerFromTexture(cowMat.map); W.meshes.push(ch); });
      const bb = new THREE.Box3().setFromObject(bodyG); W.colliders.push(bb);
      W.spots.push({ pos:new THREE.Vector3(x-1.2, 0, z+0.7), color:'#f2f0ec', pose:'stand' });
    };
    mkCow(-6,-5, 0.3); mkCow(3,-8.2, -0.15); mkCow(11,3, 1.2); mkCow(-10.5,7, -0.6);

    // hot-air balloon prop + clouds
    const balloon = new THREE.Mesh(new THREE.SphereGeometry(1.15,16,12),
      new THREE.MeshStandardMaterial({ map: canvasTex(128,128,(c)=>{
        c.fillStyle='#2a3f7a'; c.fillRect(0,0,128,128);
        c.fillStyle='#e8e4da';
        for(let x=0;x<128;x+=24) c.fillRect(x,0,12,128);
      }), roughness:0.5 }));
    balloon.position.set(7.5,3.4,7); reg(balloon,{solid:false});
    const basket = box(0.7,0.55,0.7, new THREE.MeshStandardMaterial({map:hayTex(),roughness:.95}), 7.5,1.4,7);
    for (let i=0;i<5;i++){
      const cl = new THREE.Mesh(new THREE.SphereGeometry(0.7+Math.random()*0.5, 10, 8),
        new THREE.MeshStandardMaterial({ color:0xffffff, roughness:1 }));
      cl.position.set(-10+Math.random()*20, 4.3+Math.random()*0.6, -6+Math.random()*12);
      cl.scale.set(1.6,0.8,1); reg(cl,{solid:false,cast:false});
    }

    // gas tanks + silo + crates
    const steel = new THREE.MeshStandardMaterial({ color:0xdcdcd4, roughness:0.35, metalness:0.5 });
    for (const [gx,gz] of [[-12.8,-8.5],[-11.9,-8.7]]){
      const t = new THREE.Mesh(new THREE.CapsuleGeometry(0.34,0.8,6,12), steel);
      t.position.set(gx,0.75,gz); reg(t);
    }
    W.spots.push({ pos:new THREE.Vector3(-12.1,0,-7.6), color:'#dcdcd4', pose:'stand' });
    const silo = new THREE.Mesh(new THREE.CylinderGeometry(0.9,0.9,4.4,14), steel);
    silo.position.set(-13,2.2,8.6); reg(silo);
    const green = new THREE.MeshStandardMaterial({ color:0x2f5210, roughness:0.7 });
    [[1,0.45,8.6],[2.1,0.45,8.8],[1.5,1.35,8.7]].forEach(p=>box(0.9,0.9,0.9, green, p[0],p[1],p[2], 0.2));
    W.spots.push({ pos:new THREE.Vector3(3.1,0,8.2), color:'#2f5210', pose:'crouch' });
    W.spots.push({ pos:new THREE.Vector3(-3,0,2), color:'#79b23c', pose:'lie' });
    W.spots.push({ pos:new THREE.Vector3(8,0,-4), color:'#79b23c', pose:'lie' });
    W.spots.push({ pos:new THREE.Vector3(-13.2,0,-3), color:'#3fbfae', pose:'stand' });
    W.spots.push({ pos:new THREE.Vector3(6,0,9.3), color:'#3fbfae', pose:'stand' });
  }

  W.build = function(sceneRef, mapName){
    scene = sceneRef;
    clear();
    if (mapName === 'farm') buildFarm(); else buildMansion();
  };

  /* cylinder-vs-AABB collision resolve for a player at pos with radius r */
  W.collide = function(pos, r){
    pos.x = Math.max(-W.bounds.x, Math.min(W.bounds.x, pos.x));
    pos.z = Math.max(-W.bounds.z, Math.min(W.bounds.z, pos.z));
    for (const bb of W.colliders){
      if (bb.max.y < 0.25 || bb.min.y > 1.7) continue;      // step over low stuff / under high stuff
      const cx = Math.max(bb.min.x, Math.min(pos.x, bb.max.x));
      const cz = Math.max(bb.min.z, Math.min(pos.z, bb.max.z));
      const dx = pos.x-cx, dz = pos.z-cz, d2 = dx*dx+dz*dz;
      if (d2 < r*r){
        if (d2 > 1e-6){
          const d = Math.sqrt(d2);
          pos.x = cx + dx/d*r; pos.z = cz + dz/d*r;
        } else {
          // inside the box: push out along smallest penetration axis
          const px = Math.min(pos.x-bb.min.x+r, bb.max.x-pos.x+r);
          const pz = Math.min(pos.z-bb.min.z+r, bb.max.z-pos.z+r);
          if (px < pz) pos.x += (pos.x-bb.min.x < bb.max.x-pos.x) ? -px : px;
          else         pos.z += (pos.z-bb.min.z < bb.max.z-pos.z) ? -pz : pz;
        }
      }
    }
  };

  window.World = W;
})();
