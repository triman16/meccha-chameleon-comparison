/* CAMO CHAMELEON — color picker panel (hue/sat wheel + value bar + swatches + hex + recents) */
(function(){
  const P = {
    h: 0.33, s: 0.0, v: 1.0,          // current HSV
    hex: '#ffffff',
    brush: 14,
    metal: 0, rough: 0.74,
    recents: [],
    onChange: null                    // callback(hex)
  };

  /* a swatch grid in the spirit of the reference palette: skin tones, neutrals,
     then strong reds/greens/blues/purples/yellows */
  const SWATCHES = [
    '#e8c39e','#f5e6d3','#ffffff','#f2f2f2','#e3b7a0','#d99e82','#c97f5f','#8a5a3b',
    '#e23b3b','#a81f1f','#701111','#ff7d7d','#f7b6c2','#e754a6','#b625b6','#7a1fa8',
    '#9e9e9e','#6e6e6e','#3d3d3d','#141414','#4d3a26','#7a5c33','#b08a4f','#d9c08a',
    '#25a825','#136313','#0a3d0a','#8fe23a','#c9e754','#e2d43a','#e79b25','#e76a25',
    '#25c9c9','#1f7da8','#2547e2','#131f70','#6a54e7','#a58fff','#d3e6f5','#88b8d9'
  ];

  function hsv2rgb(h,s,v){
    let r,g,b; const i=Math.floor(h*6), f=h*6-i, p=v*(1-s), q=v*(1-f*s), t=v*(1-(1-f)*s);
    switch(i%6){case 0:r=v;g=t;b=p;break;case 1:r=q;g=v;b=p;break;case 2:r=p;g=v;b=t;break;
      case 3:r=p;g=q;b=v;break;case 4:r=t;g=p;b=v;break;default:r=v;g=p;b=q;}
    return [r*255|0, g*255|0, b*255|0];
  }
  function rgb2hsv(r,g,b){
    r/=255;g/=255;b/=255;
    const mx=Math.max(r,g,b), mn=Math.min(r,g,b), d=mx-mn;
    let h=0;
    if (d){ if(mx===r)h=((g-b)/d)%6; else if(mx===g)h=(b-r)/d+2; else h=(r-g)/d+4; h/=6; if(h<0)h+=1; }
    return [h, mx?d/mx:0, mx];
  }
  const toHex = (r,g,b)=>'#'+[r,g,b].map(x=>Math.max(0,Math.min(255,x|0)).toString(16).padStart(2,'0')).join('');
  P.hsv2rgb = hsv2rgb; P.rgb2hsv = rgb2hsv; P.toHex = toHex;

  let wheel, valbar, alphabar, wctx, vctx, curBox, hexIn, chipSw, chipLb;

  function drawWheel(){
    const R = wheel.width/2, img = wctx.createImageData(wheel.width, wheel.height);
    for (let y=0;y<wheel.height;y++) for (let x=0;x<wheel.width;x++){
      const dx=x-R, dy=y-R, d=Math.sqrt(dx*dx+dy*dy), idx=(y*wheel.width+x)*4;
      if (d<=R){
        const h=(Math.atan2(dy,dx)/(Math.PI*2)+0.5), s=Math.min(1,d/R);
        const [r,g,b]=hsv2rgb(h,s,P.v);
        img.data[idx]=r; img.data[idx+1]=g; img.data[idx+2]=b;
        img.data[idx+3]= d>R-1.5 ? 255*(R-d+0.5) : 255;
      }
    }
    wctx.putImageData(img,0,0);
    // selection ring
    const ang=(P.h-0.5)*Math.PI*2, rr=P.s*R;
    wctx.beginPath(); wctx.arc(R+Math.cos(ang)*rr, R+Math.sin(ang)*rr, 6, 0, 7);
    wctx.strokeStyle = P.v>0.5?'#000':'#fff'; wctx.lineWidth=2; wctx.stroke();
  }
  function drawValBar(){
    const g = vctx.createLinearGradient(0,0,0,valbar.height);
    const [r,gg,b] = hsv2rgb(P.h,P.s,1);
    g.addColorStop(0, `rgb(${r},${gg},${b})`); g.addColorStop(1,'#000');
    vctx.fillStyle=g; vctx.fillRect(0,0,valbar.width,valbar.height);
    const y=(1-P.v)*valbar.height;
    vctx.strokeStyle='#fff'; vctx.lineWidth=2; vctx.strokeRect(1,y-2,valbar.width-2,4);
  }
  function drawAlphaBar(){
    // purely decorative preview column (checker + current color fade) to match the reference look
    const c = alphabar.getContext('2d');
    c.clearRect(0,0,alphabar.width,alphabar.height);
    for(let y=0;y<alphabar.height;y+=8)for(let x=0;x<alphabar.width;x+=8){
      c.fillStyle=((x+y)/8)%2?'#666':'#999'; c.fillRect(x,y,8,8);
    }
    const g=c.createLinearGradient(0,0,0,alphabar.height);
    g.addColorStop(0,P.hex); g.addColorStop(1,P.hex+'00');
    c.fillStyle=g; c.fillRect(0,0,alphabar.width,alphabar.height);
  }

  function refresh(fromHexField){
    const [r,g,b] = hsv2rgb(P.h,P.s,P.v);
    P.hex = toHex(r,g,b);
    drawWheel(); drawValBar(); drawAlphaBar();
    curBox.style.background = P.hex;
    if (!fromHexField) hexIn.value = P.hex.toUpperCase();
    if (chipSw){ chipSw.style.background = P.hex; chipLb.textContent = P.hex.toUpperCase(); }
    if (P.onChange) P.onChange(P.hex);
  }

  P.setHex = function(hex, remember){
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) return false;
    hex = '#'+m[1].toLowerCase();
    const r=parseInt(m[1].slice(0,2),16), g=parseInt(m[1].slice(2,4),16), b=parseInt(m[1].slice(4,6),16);
    [P.h,P.s,P.v] = rgb2hsv(r,g,b);
    refresh();
    if (remember) P.remember(hex);
    return true;
  };
  P.remember = function(hex){
    P.recents = [hex, ...P.recents.filter(c=>c!==hex)].slice(0,9);
    renderRecents();
  };

  function renderRecents(){
    const row = document.getElementById('recentRow'); row.innerHTML='';
    P.recents.forEach(c=>{
      const d=document.createElement('div'); d.className='rsw'; d.style.background=c;
      d.title=c; d.onclick=()=>{ P.setHex(c); GameAudio.uiClick(); };
      row.appendChild(d);
    });
  }

  function bindDrag(el, fn){
    let down=false;
    el.addEventListener('pointerdown', e=>{ down=true; el.setPointerCapture(e.pointerId); fn(e); });
    el.addEventListener('pointermove', e=>{ if(down) fn(e); });
    el.addEventListener('pointerup',   ()=>{ if(down){down=false; P.remember(P.hex);} });
  }

  P.init = function(){
    wheel=document.getElementById('wheel'); valbar=document.getElementById('valbar');
    alphabar=document.getElementById('alphabar');
    wctx=wheel.getContext('2d'); vctx=valbar.getContext('2d');
    curBox=document.getElementById('curColorBox'); hexIn=document.getElementById('hexIn');
    chipSw=document.getElementById('chipSw'); chipLb=document.getElementById('chipLb');

    bindDrag(wheel, e=>{
      const rc=wheel.getBoundingClientRect(), R=wheel.width/2;
      const x=(e.clientX-rc.left)*(wheel.width/rc.width)-R, y=(e.clientY-rc.top)*(wheel.height/rc.height)-R;
      P.h=Math.atan2(y,x)/(Math.PI*2)+0.5; P.s=Math.min(1,Math.sqrt(x*x+y*y)/R);
      refresh();
    });
    bindDrag(valbar, e=>{
      const rc=valbar.getBoundingClientRect();
      P.v = 1-Math.max(0,Math.min(1,(e.clientY-rc.top)/rc.height));
      refresh();
    });
    hexIn.addEventListener('change', ()=>{ if(!P.setHex(hexIn.value)) hexIn.value=P.hex.toUpperCase(); else P.remember(P.hex); });

    const grid = document.getElementById('swatches');
    SWATCHES.forEach(c=>{
      const d=document.createElement('div'); d.className='swb'; d.style.background=c; d.title=c;
      d.onclick=()=>{ P.setHex(c, true); GameAudio.uiClick(); };
      grid.appendChild(d);
    });

    const bs=document.getElementById('brushSize'), bl=document.getElementById('brushLb');
    bs.oninput=()=>{ P.brush=+bs.value; bl.textContent=bs.value; };
    document.getElementById('metalR').oninput=e=>{ P.metal=e.target.value/100; if(P.onMaterial)P.onMaterial(); };
    document.getElementById('roughR').oninput=e=>{ P.rough=e.target.value/100; if(P.onMaterial)P.onMaterial(); };

    P.quick = SWATCHES.filter((_,i)=>[2,8,20,25,27,30,34,19].includes(i)); // keys 1-8
    refresh();
  };

  window.Picker = P;
})();
