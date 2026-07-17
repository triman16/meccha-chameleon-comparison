/* CAMO CHAMELEON — WebAudio synthesized sound effects (no external assets) */
(function(){
  const A = {};
  let ctx = null, master = null, musicGain = null, sprayNode = null, sprayGain = null;
  let musicOn = true, musicTimer = null;

  A.volume = 0.7;

  function ensure(){
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain(); master.gain.value = A.volume; master.connect(ctx.destination);
      musicGain = ctx.createGain(); musicGain.gain.value = 0.22; musicGain.connect(master);
    } catch(e){ return false; }
    return true;
  }
  A.unlock = ensure;
  A.setVolume = v => { A.volume = v; if (master) master.gain.value = v; };
  A.setMusic = on => { musicOn = on; if (!on) stopMusic(); else if (ctx) A.music(); };

  function noiseBuffer(sec){
    const b = ctx.createBuffer(1, ctx.sampleRate*sec, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i=0;i<d.length;i++) d[i] = Math.random()*2-1;
    return b;
  }

  /* continuous spray hiss while painting */
  A.sprayStart = function(){
    if (!ensure() || sprayNode) return;
    sprayNode = ctx.createBufferSource();
    sprayNode.buffer = noiseBuffer(1); sprayNode.loop = true;
    const f = ctx.createBiquadFilter(); f.type='bandpass'; f.frequency.value = 5200; f.Q.value = 0.7;
    sprayGain = ctx.createGain(); sprayGain.gain.value = 0.0;
    sprayNode.connect(f); f.connect(sprayGain); sprayGain.connect(master);
    sprayNode.start();
    sprayGain.gain.linearRampToValueAtTime(0.16, ctx.currentTime + 0.05);
  };
  A.sprayStop = function(){
    if (!sprayNode) return;
    const n = sprayNode, g = sprayGain; sprayNode = null; sprayGain = null;
    g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.08);
    setTimeout(()=>{ try{n.stop();}catch(e){} }, 140);
  };

  function blip(freq, dur, type, vol, slide){
    if (!ensure()) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type||'sine'; o.frequency.value = freq;
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, ctx.currentTime+dur);
    g.gain.setValueAtTime(vol||0.25, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime+dur);
    o.connect(g); g.connect(master); o.start(); o.stop(ctx.currentTime+dur+0.02);
  }

  /* paint blob hits a surface */
  A.splat = function(){
    if (!ensure()) return;
    const n = ctx.createBufferSource(); n.buffer = noiseBuffer(0.2);
    const f = ctx.createBiquadFilter(); f.type='lowpass'; f.frequency.value = 900;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.5, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime+0.18);
    n.connect(f); f.connect(g); g.connect(master); n.start();
    blip(300, 0.1, 'sine', 0.2, 90);
  };
  A.shoot  = () => { blip(180, 0.12, 'square', 0.15, 60); A.puff(); };
  A.puff   = function(){
    if (!ensure()) return;
    const n = ctx.createBufferSource(); n.buffer = noiseBuffer(0.12);
    const f = ctx.createBiquadFilter(); f.type='highpass'; f.frequency.value=1800;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.3, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime+0.1);
    n.connect(f); f.connect(g); g.connect(master); n.start();
  };
  A.tag    = () => { blip(600,0.09,'square',0.3); setTimeout(()=>blip(400,0.14,'square',0.3,200),90); };
  A.found  = () => { blip(880,0.1,'triangle',0.3); setTimeout(()=>blip(660,0.1,'triangle',0.3),100); setTimeout(()=>blip(440,0.2,'triangle',0.3),200); };
  A.whistle= () => { blip(2000,0.35,'sine',0.25,2400); setTimeout(()=>blip(2400,0.4,'sine',0.25,1800),380); };
  A.tick   = () => blip(1200, 0.05, 'sine', 0.12);
  A.pop    = () => blip(500, 0.07, 'sine', 0.25, 900);
  A.win    = () => { [523,659,784,1047].forEach((f,i)=>setTimeout(()=>blip(f,0.25,'triangle',0.3), i*140)); };
  A.lose   = () => { [400,350,300,220].forEach((f,i)=>setTimeout(()=>blip(f,0.3,'sawtooth',0.18), i*180)); };
  A.drop   = () => blip(1500, 0.08, 'sine', 0.2, 2200);   /* eyedropper */
  A.uiClick= () => blip(700, 0.05, 'sine', 0.15);

  /* simple bouncy lobby/round loop */
  const bass = [110,110,147,147,131,131,98,98];
  const arp  = [440,554,659,554, 494,587,740,587, 523,659,784,659, 392,494,587,494];
  let step = 0;
  function stopMusic(){ if (musicTimer){ clearInterval(musicTimer); musicTimer = null; } }
  A.music = function(){
    if (!ensure() || musicTimer || !musicOn) return;
    step = 0;
    musicTimer = setInterval(()=>{
      const t = ctx.currentTime;
      const b = ctx.createOscillator(), bg = ctx.createGain();
      b.type='triangle'; b.frequency.value = bass[(step>>1)%8];
      bg.gain.setValueAtTime(0.20, t); bg.gain.exponentialRampToValueAtTime(0.001, t+0.24);
      b.connect(bg); bg.connect(musicGain); b.start(t); b.stop(t+0.26);
      const a = ctx.createOscillator(), ag = ctx.createGain();
      a.type='square'; a.frequency.value = arp[step%16];
      ag.gain.setValueAtTime(0.05, t); ag.gain.exponentialRampToValueAtTime(0.001, t+0.14);
      a.connect(ag); ag.connect(musicGain); a.start(t); a.stop(t+0.16);
      step++;
    }, 150);
  };
  A.musicStop = stopMusic;

  window.GameAudio = A;
})();
