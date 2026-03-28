'use strict';
// ─── AstroVet v2 — Image-first with Gemini Vision ───────────────────────────

let chartTransit=null, chartCSV=null, chartPhase=null, chartCentroid=null, aiChart=null;
let currentImageBase64 = null;
const GEMINI_MODELS = ['gemini-2.0-flash-lite','gemini-1.5-flash','gemini-1.5-flash-8b','gemini-2.0-flash'];
const DEFAULT_KEY = 'AIzaSyAAt3SGTsdzSqQIu3w3G89qCwTasIxdHvU';

// ── Settings ─────────────────────────────────────────────────────────────────
function toggleSettings(){document.getElementById('settings-drawer').classList.toggle('open');}
function saveKey(){
  const k=document.getElementById('api-key-input').value.trim();
  if(k){localStorage.setItem('astrovet_key',k);document.getElementById('settings-drawer').classList.remove('open');showToast('API key saved ✓');}
}
function getKey(){return localStorage.getItem('astrovet_key')||DEFAULT_KEY;}
function showToast(msg){const t=document.createElement('div');t.style.cssText='position:fixed;bottom:2rem;left:50%;transform:translateX(-50%);background:#131629;border:1px solid #6c63ff;color:#e8eaf6;padding:.55rem 1.2rem;border-radius:20px;font-size:.78rem;z-index:999;transition:opacity .4s';t.textContent=msg;document.body.appendChild(t);setTimeout(()=>{t.style.opacity='0';setTimeout(()=>t.remove(),400);},2000);}

window.addEventListener('DOMContentLoaded',()=>{const k=getKey();if(k)document.getElementById('api-key-input').value=k;});

// ── Drop / File Upload ────────────────────────────────────────────────────────
function handleDrop(e){
  e.preventDefault();
  document.getElementById('drop-zone').classList.remove('drag-over');
  const file=e.dataTransfer.files[0];
  if(file&&file.type.startsWith('image/')) loadImageFile(file);
}
function handleFileSelect(e){const f=e.target.files[0];if(f)loadImageFile(f);}

function loadImageFile(file){
  const reader=new FileReader();
  reader.onload=ev=>{
    currentImageBase64=ev.target.result.split(',')[1];
    document.getElementById('preview-img').src=ev.target.result;
    document.getElementById('analyze-fname').textContent=file.name+' ('+formatBytes(file.size)+')';
    document.getElementById('preview-row').style.display='grid';
    document.getElementById('api-key-warn').style.display=getKey()?'none':'block';
    document.getElementById('ai-results').style.display='none';
  };
  reader.readAsDataURL(file);
}
function formatBytes(b){return b>1048576?(b/1048576).toFixed(1)+' MB':(b/1024).toFixed(0)+' KB';}

// ── Demo Image (synthetic lightcurve rendered on canvas) ─────────────────────
function loadDemoImage(){
  const canvas=document.createElement('canvas');
  canvas.width=700;canvas.height=380;
  const ctx=canvas.getContext('2d');
  // bg
  ctx.fillStyle='#07080f';ctx.fillRect(0,0,700,380);
  // grid
  ctx.strokeStyle='rgba(255,255,255,0.07)';ctx.lineWidth=1;
  for(let x=50;x<700;x+=65){ctx.beginPath();ctx.moveTo(x,20);ctx.lineTo(x,340);ctx.stroke();}
  for(let y=40;y<350;y+=60){ctx.beginPath();ctx.moveTo(40,y);ctx.lineTo(680,y);ctx.stroke();}
  // axis labels
  ctx.fillStyle='#8f9bbc';ctx.font='12px Inter,sans-serif';
  ctx.fillText('Normalized Flux',10,180);ctx.fillText('Time from Mid-Transit (hrs)',290,370);
  // flat-bottom transit curve
  const pts=[];
  for(let i=0;i<300;i++){
    const t=-2.5+5*(i/299);
    let f=1.0;
    if(Math.abs(t)<=0.8)f=0.99958;
    else if(Math.abs(t)<=1.2)f=1-(0.00042*(1-(Math.abs(t)-0.8)/0.4));
    const noise=(Math.random()-0.5)*0.00008;
    pts.push({x:40+i*(640/299),y:20+320*(1-(f+noise-0.9990)/0.0015)});
  }
  // noise scatter
  ctx.strokeStyle='rgba(0,212,255,0.5)';ctx.lineWidth=1;
  pts.forEach((p,i)=>{if(i===0)ctx.beginPath();if(i===0)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);});
  ctx.stroke();
  // smooth model
  ctx.beginPath();ctx.strokeStyle='#6c63ff';ctx.lineWidth=2.5;
  pts.forEach((p,i)=>{if(i===0)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);});
  ctx.stroke();
  // label
  ctx.fillStyle='#e8eaf6';ctx.font='bold 14px Inter';
  ctx.fillText('AstroVet Demo — Flat-Bottom Transit (4200 ppm)',180,18);

  canvas.toBlob(blob=>{
    const file=new File([blob],'demo_transit.png',{type:'image/png'});
    loadImageFile(file);
    showToast('Demo lightcurve loaded');
  },'image/png');
}

// ── Main AI Analysis (with model fallback chain) ─────────────────────────────
const PROMPT=`You are AstroVet, an expert exoplanet vetting astronomer. Analyze this telescope image (it may be a lightcurve plot, phase-folded transit, TESS pixel stamp, or similar data product). Return ONLY valid JSON with this exact schema:
{"period_days":number|null,"depth_ppm":number|null,"duration_hrs":number|null,"ingress_hrs":number|null,"snr":number|null,"stellar_radius_rsun":number|null,"shape":"Flat-Bottom U"|"V-shaped"|"Too Deep (>1%)"|"Shallow + Round"|"Asymmetric"|"Unknown","shape_flag":"ok"|"warn"|"bad","confidence_pct":number,"verdict":"CONFIRM"|"INVESTIGATE"|"REJECT","planet_radius_earth":number|null,"flags":[{"text":string,"level":"ok"|"warn"|"bad"}],"summary":string,"followup":[string],"false_positive_risk":"Low"|"Moderate"|"High","fp_type":null|"Eclipsing Binary"|"Background EB"|"Grazing Transit"|"Instrumental Artifact"|"Blended Binary"}
Rules: confidence 70-99=CONFIRM,40-69=INVESTIGATE,0-39=REJECT. depth>10000ppm→Too Deep,flag bad. V-shape→warn. Be scientifically rigorous.`;

async function tryModel(model,key){
  const resp=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({contents:[{parts:[{text:PROMPT},{inline_data:{mime_type:'image/jpeg',data:currentImageBase64}}]}],generationConfig:{temperature:0.2,maxOutputTokens:1200}})
  });
  if(!resp.ok){const e=await resp.json();throw new Error(e.error?.message||'HTTP '+resp.status);}
  const data=await resp.json();
  const raw=data.candidates?.[0]?.content?.parts?.[0]?.text||'';
  const json=raw.replace(/```json\n?/g,'').replace(/```\n?/g,'').trim();
  return JSON.parse(json);
}

async function analyzeImage(){
  if(!currentImageBase64){alert('Please upload an image first.');return;}
  const key=getKey();
  if(!key){document.getElementById('api-key-warn').style.display='block';toggleSettings();return;}
  const btn=document.getElementById('btn-ai-analyze'),lbl=document.getElementById('btn-label');
  btn.disabled=true;
  let lastErr=null;
  for(let i=0;i<GEMINI_MODELS.length;i++){
    const model=GEMINI_MODELS[i];
    lbl.innerHTML=`<span class="loading-spinner"></span>Trying ${model} (${i+1}/${GEMINI_MODELS.length})…`;
    try{
      const result=await tryModel(model,key);
      renderAIResults(result,model);
      btn.disabled=false;lbl.innerHTML='⚡ Analyze with AI';
      return;
    }catch(e){lastErr=e;await new Promise(r=>setTimeout(r,800));}
  }
  // All models failed — do offline pixel analysis
  lbl.innerHTML='<span class="loading-spinner"></span>Running offline pixel analysis…';
  await new Promise(r=>setTimeout(r,300));
  try{
    const result=await offlinePixelAnalysis();
    renderAIResults(result,'Offline (pixel analysis)');
  }catch(e){
    renderError((lastErr?.message||e.message)+' — Offline analysis also failed. Please try a different image.');
  }
  btn.disabled=false;lbl.innerHTML='⚡ Analyze with AI';
}

// ── Offline Canvas Pixel Analysis (no API needed) ─────────────────────────────
function offlinePixelAnalysis(){
  return new Promise((resolve,reject)=>{
    const img=document.getElementById('preview-img');
    const c=document.createElement('canvas');
    c.width=img.naturalWidth||img.width;c.height=img.naturalHeight||img.height;
    const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
    const W=c.width,H=c.height;
    if(W<10||H<10){reject(new Error('Image too small for pixel analysis'));return;}
    // Build brightness profile: for each column, find the darkest row in centre band
    const yMin=Math.floor(H*0.15),yMax=Math.floor(H*0.85);
    const xMin=Math.floor(W*0.05),xMax=Math.floor(W*0.95);
    const cols=[]; // mean brightness per column
    for(let x=xMin;x<xMax;x++){
      let sum=0,cnt=0;
      for(let y=yMin;y<yMax;y++){
        const d=ctx.getImageData(x,y,1,1).data;
        sum+=0.299*d[0]+0.587*d[1]+0.114*d[2];cnt++;
      }
      cols.push(sum/cnt);
    }
    // Normalise
    const maxB=Math.max(...cols),minB=Math.min(...cols);
    const range=maxB-minB;
    if(range<5){reject(new Error('Cannot distinguish signal from background — image may be uniform'));return;}
    const norm=cols.map(v=>(v-minB)/range); // 0=darkest, 1=brightest
    // In a lightcurve on dark bg: bright=out-of-transit, dark=in-transit
    // Build flux array: high value = high flux
    const flux=norm;
    const median=([...flux].sort((a,b)=>a-b))[Math.floor(flux.length/2)];
    const minF=Math.min(...flux);
    const depthFrac=median-minF; // fractional depth relative to out-of-transit
    const depthPpm=Math.round(depthFrac*1e6);
    const minIdx=flux.indexOf(minF);
    // Find transit edges (half-depth)
    const halfDepthThresh=median-depthFrac*0.5;
    let ingIdx=minIdx,egrIdx=minIdx;
    for(let i=minIdx;i>=0;i--){if(flux[i]>halfDepthThresh){ingIdx=i;break;}}
    for(let i=minIdx;i<flux.length;i++){if(flux[i]>halfDepthThresh){egrIdx=i;break;}}
    const transitW=egrIdx-ingIdx;
    const flatThresh=median-depthFrac*0.9;
    const flatCount=flux.filter(f=>f<flatThresh).length;
    const flatFrac=transitW>0?flatCount/transitW:0;
    const inPts=minIdx-ingIdx,egPts=egrIdx-minIdx;
    const sym=inPts>0&&egPts>0?1-Math.abs(inPts-egPts)/Math.max(inPts,egPts):0;
    // Classify
    let shape,shape_flag,verdict,confidence_pct,fp_risk,fp_type=null;
    if(depthPpm>10000){shape='Too Deep (>1%)';shape_flag='bad';verdict='REJECT';confidence_pct=20;fp_risk='High';fp_type='Eclipsing Binary';}
    else if(flatFrac<0.1){shape='V-shaped';shape_flag='warn';verdict='INVESTIGATE';confidence_pct=38;fp_risk='Moderate';fp_type='Grazing Transit';}
    else if(flatFrac>0.35&&sym>0.65){shape=depthPpm<1500?'Shallow + Round':'Flat-Bottom U';shape_flag='ok';verdict='CONFIRM';confidence_pct=74;fp_risk='Low';}
    else if(sym<0.45){shape='Asymmetric';shape_flag='warn';verdict='INVESTIGATE';confidence_pct=35;fp_risk='Moderate';fp_type='Instrumental Artifact';}
    else{shape='Unknown';shape_flag='warn';verdict='INVESTIGATE';confidence_pct=45;fp_risk='Moderate';}
    const rpRstar=Math.sqrt(depthPpm/1e6);
    const rpEarth=parseFloat((rpRstar*109.08).toFixed(2));
    resolve({
      period_days:null,depth_ppm:depthPpm,duration_hrs:null,ingress_hrs:null,snr:null,
      stellar_radius_rsun:null,shape,shape_flag,confidence_pct,verdict,
      planet_radius_earth:rpEarth>0.1&&rpEarth<25?rpEarth:null,
      false_positive_risk:fp_risk,fp_type,
      flags:[
        {text:`Pixel depth: ${depthPpm} ppm`,level:depthPpm<10000?'ok':'bad'},
        {text:`Flat-bottom fraction: ${(flatFrac*100).toFixed(1)}%`,level:flatFrac>0.3?'ok':flatFrac>0.1?'warn':'bad'},
        {text:`Symmetry score: ${(sym*100).toFixed(1)}%`,level:sym>0.7?'ok':sym>0.4?'warn':'bad'},
        {text:'⚠️ Offline pixel analysis — no AI model used',level:'warn'}
      ],
      summary:`Offline pixel analysis detected a brightness dip of approximately ${depthPpm} ppm across the image column profile. Flat-bottom fraction is ${(flatFrac*100).toFixed(1)}% and symmetry score is ${(sym*100).toFixed(1)}%. Shape classified as <strong>${shape}</strong>. Note: this is pixel-level heuristic analysis — for precise parameters upload numeric CSV data or retry with a valid Gemini API key.`,
      followup:['Get a Gemini API key at aistudio.google.com for full AI analysis.','Upload raw flux/time CSV in Manual Mode → Curve Uploader for precise metrics.','Check transit symmetry and secondary eclipse manually.']
    });
  });
}

// ── Render AI Results ─────────────────────────────────────────────────────────
function renderAIResults(r){
  document.getElementById('ai-results').style.display='flex';
  document.getElementById('ai-results').scrollIntoView({behavior:'smooth',block:'start'});

  // Verdict banner
  const vmap={CONFIRM:'color-confirm',INVESTIGATE:'color-investigate',REJECT:'color-reject'};
  const vEl=document.getElementById('vb-verdict');
  vEl.textContent=r.verdict||'—';
  vEl.className='vb-verdict '+(vmap[r.verdict]||'');
  document.getElementById('vb-score-bar').style.width=(r.confidence_pct||0)+'%';
  document.getElementById('vb-score-pct').textContent=(r.confidence_pct||0)+'% confidence';
  document.getElementById('vb-shape').textContent=r.shape||'—';

  // Metrics
  const metrics=[
    {label:'Period',value:r.period_days!=null?r.period_days+' d':'—',flag:r.period_days?'ok':'warn'},
    {label:'Depth',value:r.depth_ppm!=null?r.depth_ppm+' ppm':'—',flag:r.depth_ppm>10000?'bad':r.depth_ppm?'ok':'warn'},
    {label:'Duration',value:r.duration_hrs!=null?r.duration_hrs+' hrs':'—',flag:r.duration_hrs?'ok':'warn'},
    {label:'SNR',value:r.snr!=null?r.snr:'—',flag:r.snr>=10?'ok':r.snr>=5?'warn':'bad'},
    {label:'Rp (R⊕)',value:r.planet_radius_earth!=null?r.planet_radius_earth.toFixed(2):'—',flag:r.planet_radius_earth&&r.planet_radius_earth<15?'ok':'warn'},
    {label:'FP Risk',value:r.false_positive_risk||'—',flag:r.false_positive_risk==='Low'?'ok':r.false_positive_risk==='High'?'bad':'warn'},
    {label:'FP Type',value:r.fp_type||'None',flag:r.fp_type?'warn':'ok'},
  ];
  document.getElementById('ai-metrics').innerHTML=metrics.map(m=>
    `<div class="ai-metric"><div class="mc-label">${m.label}</div>
     <div class="mc-value" style="color:${m.flag==='ok'?'var(--green)':m.flag==='bad'?'var(--red)':'var(--yellow)'}">${m.value}</div></div>`
  ).join('');

  // Flags
  document.getElementById('ai-flags-row').innerHTML=(r.flags||[]).map(f=>
    `<span class="flag flag-${f.level}">${f.text}</span>`).join('');

  // Summary
  document.getElementById('ai-summary').innerHTML=r.summary||(r.fp_type?`<strong>FP Risk:</strong> ${r.fp_type}`:'No summary available.');

  // Follow-up
  document.getElementById('followup-list').innerHTML=(r.followup||['No recommendations.']).map(f=>
    `<div class="followup-item">${f}</div>`).join('');

  // Simulate chart if we have params
  if(r.depth_ppm&&r.duration_hrs){
    document.getElementById('ai-chart-wrap').style.display='block';
    drawAITransitChart({depth:r.depth_ppm,duration:r.duration_hrs,ingress:r.ingress_hrs||r.duration_hrs*0.15,snr:r.snr||12});
  }
}

function renderError(msg){
  document.getElementById('ai-results').style.display='flex';
  document.getElementById('ai-results').innerHTML=`
    <div class="error-box">
      <strong>⚠️ All models failed</strong><br>${msg}<br><br>
      <button class="btn-outline" onclick="resetUpload()" style="margin-top:.5rem">Try Again</button>
      <button class="btn-outline" onclick="offlinePixelAnalysis().then(r=>renderAIResults(r,'Offline')).catch(e=>alert(e.message))" style="margin-top:.5rem;margin-left:.5rem">🔌 Run Offline Analysis</button>
    </div>`;
}

// ── AI Transit Chart ──────────────────────────────────────────────────────────
function renderAIResults(r,modelUsed){
  document.getElementById('ai-results').style.display='flex';
  document.getElementById('ai-results').scrollIntoView({behavior:'smooth',block:'start'});
  const vmap={CONFIRM:'color-confirm',INVESTIGATE:'color-investigate',REJECT:'color-reject'};
  const vEl=document.getElementById('vb-verdict');
  vEl.textContent=r.verdict||'—';vEl.className='vb-verdict '+(vmap[r.verdict]||'');
  document.getElementById('vb-score-bar').style.width=(r.confidence_pct||0)+'%';
  document.getElementById('vb-score-pct').textContent=(r.confidence_pct||0)+'% confidence · via '+modelUsed;
  document.getElementById('vb-shape').textContent=r.shape||'—';
  const metrics=[
    {label:'Period',value:r.period_days!=null?r.period_days+' d':'—',flag:r.period_days?'ok':'warn'},
    {label:'Depth',value:r.depth_ppm!=null?r.depth_ppm+' ppm':'—',flag:r.depth_ppm>10000?'bad':r.depth_ppm?'ok':'warn'},
    {label:'Duration',value:r.duration_hrs!=null?r.duration_hrs+' hrs':'—',flag:r.duration_hrs?'ok':'warn'},
    {label:'SNR',value:r.snr!=null?r.snr:'—',flag:r.snr>=10?'ok':r.snr>=5?'warn':'bad'},
    {label:'Rp (R⊕)',value:r.planet_radius_earth!=null?r.planet_radius_earth.toFixed(2):'—',flag:r.planet_radius_earth&&r.planet_radius_earth<15?'ok':'warn'},
    {label:'FP Risk',value:r.false_positive_risk||'—',flag:r.false_positive_risk==='Low'?'ok':r.false_positive_risk==='High'?'bad':'warn'},
    {label:'FP Type',value:r.fp_type||'None',flag:r.fp_type?'warn':'ok'},
  ];
  document.getElementById('ai-metrics').innerHTML=metrics.map(m=>
    `<div class="ai-metric"><div class="mc-label">${m.label}</div><div class="mc-value" style="color:${m.flag==='ok'?'var(--green)':m.flag==='bad'?'var(--red)':'var(--yellow)'}">${m.value}</div></div>`
  ).join('');
  document.getElementById('ai-flags-row').innerHTML=(r.flags||[]).map(f=>`<span class="flag flag-${f.level}">${f.text}</span>`).join('');
  document.getElementById('ai-summary').innerHTML=r.summary||'No summary.';
  document.getElementById('followup-list').innerHTML=(r.followup||['None.']).map(f=>`<div class="followup-item">${f}</div>`).join('');
  if(r.depth_ppm&&r.duration_hrs){document.getElementById('ai-chart-wrap').style.display='block';drawAITransitChart({depth:r.depth_ppm,duration:r.duration_hrs,ingress:r.ingress_hrs||r.duration_hrs*0.15,snr:r.snr||12});}
}

function drawAITransitChart(p){
  const ctx=document.getElementById('ai-transit-chart').getContext('2d');
  if(aiChart)aiChart.destroy();
  const T=p.duration, ti=Math.min(p.ingress,T*0.45), tflat=T-2*ti, n=200, sp=T*1.7;
  const times=[],fluxes=[];
  for(let i=0;i<n;i++){
    const t=-sp/2+(sp/(n-1))*i, at=Math.abs(t), hf=tflat/2;
    let rel=at<=hf?1:at<=hf+ti?1-(at-hf)/ti:0;
    const noise=(Math.random()-0.5)*(p.depth/1e6)/(p.snr*0.5);
    times.push(t.toFixed(3));
    fluxes.push(+(1-(p.depth/1e6)*rel+noise).toFixed(7));
  }
  aiChart=new Chart(ctx,{
    type:'line',
    data:{labels:times,datasets:[{label:'Simulated Flux',data:fluxes,borderColor:'#6c63ff',backgroundColor:'rgba(108,99,255,0.06)',borderWidth:2,pointRadius:0,fill:true,tension:0.4}]},
    options:{responsive:true,maintainAspectRatio:true,
      plugins:{legend:{labels:{color:'#8f9bbc',font:{size:10}}}},
      scales:{
        x:{ticks:{color:'#8f9bbc',maxTicksLimit:8,font:{size:9}},grid:{color:'rgba(255,255,255,0.04)'},title:{display:true,text:'Time (hrs)',color:'#8f9bbc',font:{size:10}}},
        y:{ticks:{color:'#8f9bbc',font:{size:9}},grid:{color:'rgba(255,255,255,0.04)'},title:{display:true,text:'Norm. Flux',color:'#8f9bbc',font:{size:10}}}
      }}
  });
}

// ── Reset ─────────────────────────────────────────────────────────────────────
function resetUpload(){
  currentImageBase64=null;
  document.getElementById('preview-row').style.display='none';
  document.getElementById('ai-results').style.display='none';
  document.getElementById('img-file-input').value='';
  window.scrollTo({top:0,behavior:'smooth'});
}

function toggleManual(){
  const sec=document.getElementById('manual-section');
  sec.style.display=sec.style.display==='none'?'block':'none';
  if(sec.style.display==='block')sec.scrollIntoView({behavior:'smooth',block:'start'});
}

// ── MANUAL MODE (kept intact) ─────────────────────────────────────────────────
function switchTab(id,btn){
  document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById('tab-'+id).classList.add('active');
}

function getParams(){
  return{
    period:parseFloat(document.getElementById('inp-period').value)||10,
    depth:parseFloat(document.getElementById('inp-depth').value)||1000,
    duration:parseFloat(document.getElementById('inp-duration').value)||3,
    ingress:parseFloat(document.getElementById('inp-ingress').value)||0.4,
    snr:parseFloat(document.getElementById('inp-snr').value)||10,
    rstar:parseFloat(document.getElementById('inp-rstar').value)||1.0,
    teff:parseFloat(document.getElementById('inp-teff').value)||5778,
    logg:parseFloat(document.getElementById('inp-logg').value)||4.44,
    source:document.getElementById('inp-source').value,
    tid:document.getElementById('inp-tid').value||'Unknown'
  };
}

function buildTransitModel(p){
  const T=p.duration,ti=Math.min(p.ingress,T*0.45),te=ti,tflat=T-ti-te,n=300,sp=T*1.8;
  const u1=0.44,u2=0.23,times=[],fluxes=[],ldFluxes=[];
  for(let i=0;i<n;i++){
    const t=-sp/2+(sp/(n-1))*i,at=Math.abs(t),hf=tflat/2;
    let rel=at<=hf?1:at<=hf+ti?1-(at-hf)/ti:0;
    let ldF=1;
    if(rel>0&&rel<1){const mu=Math.sqrt(Math.max(0,1-rel));ldF=Math.min(1,Math.max(0.7,1-u1*(1-mu)-u2*(1-mu)**2));}
    const noise=p.snr>0?(Math.random()-0.5)*(p.depth/1e6)/(p.snr*0.5):0;
    times.push(t);fluxes.push(+(1-(p.depth/1e6)*rel+noise).toFixed(7));ldFluxes.push(+(1-(p.depth/1e6)*rel*ldF).toFixed(7));
  }
  return{times,fluxes,ldFluxes,ti,te,tflat};
}

function classifyShape(p,tflat,ti){
  const depthPct=p.depth/10000,flatFrac=tflat/p.duration,ingressRat=ti/(p.duration/2),rpRstar=Math.sqrt(p.depth/1e6);
  let classification,flag,issues=[],followup=[];
  if(depthPct>1.0){classification='Too Deep — Stellar Companion / EB';flag='bad';issues.push('Depth >1% — not a planet.');followup.push('Radial velocity to measure companion mass.');}
  else if(flatFrac<0.12&&ingressRat>0.75){classification='V-shaped — Grazing EB or Grazing Planet';flag='warn';issues.push('Near-zero flat-bottom fraction.');followup.push('Check for secondary eclipse.');followup.push('High-resolution imaging.');}
  else if(flatFrac>0.35&&ingressRat<0.5){classification=p.depth<1000?'Shallow + Round — Rocky Planet ✓':'Flat-Bottom U — Strong Planet Candidate ✓';flag='ok';issues.push('Good flat-bottom fraction — uniform disk occultation.');followup.push('Radial velocity for mass measurement.');}
  else if(Math.abs(ti-(p.duration-tflat-ti))>0.3){classification='Asymmetric — Artifact / Blended Binary';flag='warn';issues.push('Ingress/egress asymmetry detected.');followup.push('Centroid analysis recommended.');}
  else{classification='Likely Planet — Review Encouraged';flag='warn';issues.push('Morphology broadly consistent with planet.');followup.push('Full secondary eclipse and centroid check advised.');}
  return{classification,flag,flatFrac,ingressRat,rpRstar,depthPct,issues,followup};
}

function computeScore(p,shape){
  let s=50;
  if(p.snr>=15)s+=12;else if(p.snr>=8)s+=6;else s-=8;
  if(shape.flag==='ok')s+=22;if(shape.flag==='bad')s-=30;
  if(shape.depthPct>1.0)s-=30;if(shape.flatFrac>0.35)s+=10;if(shape.flatFrac<0.1)s-=15;
  if(shape.rpRstar>0.3)s-=20;if(p.logg<3.5)s-=8;
  return Math.min(99,Math.max(1,Math.round(s)));
}

function getVerdict(score){
  if(score>=70)return{label:'CONFIRM',cls:'verdict-confirm'};
  if(score>=40)return{label:'INVESTIGATE',cls:'verdict-investigate'};
  return{label:'REJECT',cls:'verdict-reject'};
}

function setMetric(id,val,flag){const e=document.getElementById(id);e.textContent=val;e.style.color=flag==='ok'?'var(--green)':flag==='bad'?'var(--red)':'var(--yellow)';}
function setMetricById(id,val,flag){const e=document.getElementById(id);e.textContent=val;e.style.color=flag==='ok'?'var(--green)':flag==='bad'?'var(--red)':'var(--yellow)';}

function runManualAnalysis(){
  const p=getParams(),model=buildTransitModel(p),shape=classifyShape(p,model.tflat,model.ti),score=computeScore(p,shape),verdict=getVerdict(score);
  const ctx=document.getElementById('chart-transit').getContext('2d');
  if(chartTransit)chartTransit.destroy();
  chartTransit=new Chart(ctx,{type:'line',data:{labels:model.times.map(t=>t.toFixed(3)),datasets:[{label:'Observed (+ noise)',data:model.fluxes,borderColor:'rgba(0,212,255,0.7)',backgroundColor:'rgba(0,212,255,0.04)',borderWidth:1.2,pointRadius:0,fill:true,tension:0.3},{label:'LD Model',data:model.ldFluxes,borderColor:'#6c63ff',borderWidth:2.5,pointRadius:0,fill:false,tension:0.4}]},options:{responsive:true,maintainAspectRatio:true,plugins:{legend:{labels:{color:'#8f9bbc',font:{size:10}}}},scales:{x:{ticks:{color:'#8f9bbc',maxTicksLimit:10,font:{size:9}},grid:{color:'rgba(255,255,255,0.04)'},title:{display:true,text:'Time from Mid-Transit (hrs)',color:'#8f9bbc',font:{size:10}}},y:{ticks:{color:'#8f9bbc',font:{size:9}},grid:{color:'rgba(255,255,255,0.04)'},title:{display:true,text:'Normalized Flux',color:'#8f9bbc',font:{size:10}}}}}});
  setMetric('mc-shape-val',shape.classification,shape.flag);
  setMetric('mc-flatfrac-val',(shape.flatFrac*100).toFixed(1)+'%',shape.flatFrac>0.3?'ok':shape.flatFrac>0.12?'warn':'bad');
  setMetric('mc-ier-val',shape.ingressRat.toFixed(3),shape.ingressRat<0.5?'ok':shape.ingressRat<0.75?'warn':'bad');
  setMetric('mc-rprstar-val',shape.rpRstar.toFixed(4),shape.rpRstar<0.15?'ok':shape.rpRstar<0.3?'warn':'bad');
  const rpt=document.getElementById('shape-report');
  rpt.innerHTML=`<strong>Shape:</strong> ${shape.issues.map(i=>`<span class="flag flag-${shape.flag}">${i}</span>`).join(' ')}<br>
    <strong>Flat bottom:</strong> ${model.tflat.toFixed(2)} hrs | <strong>Rp:</strong> ${(shape.rpRstar*p.rstar*109.08).toFixed(2)} R⊕`;
  rpt.classList.add('visible');
  const vb=document.getElementById('verdict-box');vb.style.display='block';
  const vv=document.getElementById('verdict-value');vv.textContent=verdict.label;vv.className='verdict-value '+verdict.cls;
  document.getElementById('conf-bar').style.width=score+'%';document.getElementById('conf-pct').textContent=score+'% confidence';
  const rpEarth=(shape.rpRstar*p.rstar*109.08).toFixed(2);
  const fl=shape.followup.map(f=>`<li>🔬 ${f}</li>`).join('');
  document.getElementById('vetting-report').style.display='block';
  document.getElementById('vr-body').innerHTML=`<strong>${p.tid}</strong> (${p.source}) | Teff ${p.teff}K | R★ ${p.rstar}R☉<br>
    Period <strong>${p.period}d</strong> | Depth <strong>${p.depth}ppm</strong> | Duration <strong>${p.duration}hrs</strong> | SNR <strong>${p.snr}</strong><br>
    Rp/R★ <strong>${shape.rpRstar.toFixed(4)}</strong> | Rp <strong>${rpEarth} R⊕</strong><br><br>
    Classification: ${shape.classification}<br>Confidence: ${score}% → <span class="${verdict.cls}">${verdict.label}</span><br>
    <ul style="margin-top:.5rem;padding-left:1.2rem">${fl}</ul>`;
}

// ── CSV ───────────────────────────────────────────────────────────────────────
function loadSampleCSV(){
  const rows=[];for(let i=-90;i<=90;i++){const t=i*0.035;let f=1.0;if(t>-1.5&&t<1.5){if(t>-1.1&&t<1.1)f=0.99958;else f=1-0.00042*(1-Math.abs((Math.abs(t)-1.1)/0.4));}const n=(Math.random()-0.5)*0.00005;rows.push(`${t.toFixed(4)}, ${(f+n).toFixed(6)}`);}
  document.getElementById('csv-paste').value=rows.join('\n');
}
function loadCSVFile(e){const f=e.target.files[0];if(!f)return;const r=new FileReader();r.onload=ev=>{document.getElementById('csv-paste').value=ev.target.result;};r.readAsText(f);}
function parseCSV(raw){const times=[],fluxes=[];for(const l of raw.trim().split('\n')){const p=l.split(/[\s,;]+/);const t=parseFloat(p[0]),f=parseFloat(p[1]);if(!isNaN(t)&&!isNaN(f)){times.push(t);fluxes.push(f);}}return{times,fluxes};}

function analyzeCSV(){
  const raw=document.getElementById('csv-paste').value.trim();if(!raw){alert('Paste CSV data first.');return;}
  const{times,fluxes}=parseCSV(raw);if(times.length<5){alert('Need at least 5 data points.');return;}
  const med=[...fluxes].sort((a,b)=>a-b)[Math.floor(fluxes.length/2)];
  const nf=fluxes.map(f=>f/med);
  const minF=Math.min(...nf),depthPpm=(1-minF)*1e6,minIdx=nf.indexOf(minF);
  const halfD=1-(1-minF)*0.5;let inI=minIdx,egrI=minIdx;
  for(let i=minIdx;i>=0;i--){if(nf[i]>halfD){inI=i;break;}}
  for(let i=minIdx;i<nf.length;i++){if(nf[i]>halfD){egrI=i;break;}}
  const fT=1-(1-minF)*0.9,fP=nf.filter(f=>f<=fT).length,flatFrac=fP/nf.length;
  const iP=minIdx-inI,eP=egrI-minIdx,sym=iP>0&&eP>0?1-Math.abs(iP-eP)/Math.max(iP,eP):0;
  let sl,sf;
  if(depthPpm>10000){sl='Too Deep — EB Candidate';sf='bad';}
  else if(flatFrac<0.06){sl='V-shaped — Grazing EB Risk';sf='warn';}
  else if(flatFrac>0.2&&sym>0.7){sl=depthPpm<1000?'Shallow + Round ✓':'Flat-Bottom U ✓';sf='ok';}
  else if(sym<0.5){sl='Asymmetric — Check Artifacts';sf='warn';}
  else{sl='Ambiguous — Manual Review';sf='warn';}
  document.getElementById('csv-chart-wrap').style.display='block';
  document.getElementById('csv-metrics').style.display='grid';
  const ctx=document.getElementById('chart-csv').getContext('2d');if(chartCSV)chartCSV.destroy();
  chartCSV=new Chart(ctx,{type:'line',data:{labels:times.map(t=>t.toFixed(4)),datasets:[{label:'Normalized Flux',data:nf,borderColor:'#00e09a',backgroundColor:'rgba(0,224,154,0.06)',borderWidth:1.5,pointRadius:nf.length<100?2:0,fill:true,tension:0.3}]},options:{responsive:true,maintainAspectRatio:true,plugins:{legend:{labels:{color:'#8f9bbc',font:{size:10}}}},scales:{x:{ticks:{color:'#8f9bbc',maxTicksLimit:10,font:{size:9}},grid:{color:'rgba(255,255,255,0.04)'},title:{display:true,text:'Time',color:'#8f9bbc',font:{size:10}}},y:{ticks:{color:'#8f9bbc',font:{size:9}},grid:{color:'rgba(255,255,255,0.04)'},title:{display:true,text:'Normalized Flux',color:'#8f9bbc',font:{size:10}}}}}});
  setMetricById('csv-mc-shape',sl,sf);setMetricById('csv-mc-min',minF.toFixed(6),'ok');
  setMetricById('csv-mc-depth',depthPpm.toFixed(0)+' ppm',depthPpm<10000?'ok':'bad');
  setMetricById('csv-mc-sym',(sym*100).toFixed(1)+'%',sym>0.7?'ok':sym>0.4?'warn':'bad');
  const r=document.getElementById('csv-report');
  r.innerHTML=`<strong>Shape:</strong> <span class="flag flag-${sf}">${sl}</span> | Depth: <strong>${depthPpm.toFixed(0)} ppm</strong> | Flat fraction: <strong>${(flatFrac*100).toFixed(1)}%</strong> | Symmetry: <strong>${(sym*100).toFixed(1)}%</strong>`;
  r.classList.add('visible');
}

// ── Secondary Eclipse ─────────────────────────────────────────────────────────
function checkSecondary(){
  const primary=parseFloat(document.getElementById('sec-primary').value)||0;
  const secondary=parseFloat(document.getElementById('sec-secondary').value)||0;
  const oddEven=parseFloat(document.getElementById('sec-oddeven').value)||0;
  const phase=parseFloat(document.getElementById('sec-phase').value)||0.5;
  let ebScore=0,flags=[],followup=[];
  const ratio=primary>0?secondary/primary:0;
  if(secondary>50){ebScore+=40;flags.push({text:`Secondary depth ${secondary} ppm detected`,flag:'bad'});}
  if(ratio>0.1){ebScore+=30;flags.push({text:`Sec/Primary ratio ${ratio.toFixed(3)} >0.1`,flag:'bad'});}
  if(Math.abs(phase-0.5)<0.01){ebScore+=15;flags.push({text:'Secondary at phase ~0.5 — classic EB signature',flag:'warn'});}
  if(oddEven>50){ebScore+=25;flags.push({text:`Odd/Even diff ${oddEven} ppm — strong EB indicator`,flag:'bad'});}
  if(secondary===0)flags.push({text:'No secondary eclipse — planet favored',flag:'ok'});
  if(oddEven<20&&secondary<50)followup.push('Confirm with full phase-folded lightcurve.');
  else{followup.push('Spectroscopic follow-up for companion characterization.');followup.push('Phase-fold at half period to check EB pattern.');}
  ebScore=Math.min(99,Math.max(1,ebScore));
  const vcls=ebScore>60?'bad':ebScore>30?'warn':'ok';
  const verdict=ebScore>60?'HIGH EB Risk':ebScore>30?'MODERATE EB Risk':'LOW EB Risk';
  const ctx=document.getElementById('chart-phase').getContext('2d');if(chartPhase)chartPhase.destroy();
  const phases=[],pFluxes=[];
  for(let i=0;i<=200;i++){const ph=i/200;phases.push(ph.toFixed(3));let f=1.0;if(ph<0.03||ph>0.97)f=1-(primary/1e6)*Math.max(0,1-Math.abs(ph<0.03?ph:ph-1)/0.03);const d=Math.abs(ph-phase);if(d<0.03&&secondary>0)f-=(secondary/1e6)*Math.max(0,1-d/0.025);pFluxes.push(parseFloat(f.toFixed(7)));}
  chartPhase=new Chart(ctx,{type:'line',data:{labels:phases,datasets:[{label:'Phase-Folded Flux',data:pFluxes,borderColor:'#ff6b9d',backgroundColor:'rgba(255,107,157,0.07)',borderWidth:2,pointRadius:0,fill:true,tension:0.3}]},options:{responsive:true,maintainAspectRatio:true,plugins:{legend:{labels:{color:'#8f9bbc',font:{size:10}}}},scales:{x:{ticks:{color:'#8f9bbc',maxTicksLimit:8,font:{size:9}},grid:{color:'rgba(255,255,255,0.04)'},title:{display:true,text:'Orbital Phase',color:'#8f9bbc',font:{size:10}}},y:{ticks:{color:'#8f9bbc',font:{size:9}},grid:{color:'rgba(255,255,255,0.04)'},title:{display:true,text:'Normalized Flux',color:'#8f9bbc',font:{size:10}}}}}});
  const r=document.getElementById('sec-report');
  r.innerHTML=`<strong>EB Score:</strong> <span class="flag flag-${vcls}">${ebScore}% — ${verdict}</span><br>
    ${flags.map(f=>`<span class="flag flag-${f.flag}">${f.text}</span>`).join(' ')}<br>
    <ul style="margin-top:.5rem;padding-left:1.2rem">${followup.map(f=>`<li>${f}</li>`).join('')}</ul>`;
  r.classList.add('visible');
}

// ── Centroid ──────────────────────────────────────────────────────────────────
function checkCentroid(){
  const offset=parseFloat(document.getElementById('cen-offset').value)||0;
  const sigma=parseFloat(document.getElementById('cen-sigma').value)||0.03;
  const pixScale=parseFloat(document.getElementById('cen-pixscale').value)||1.0;
  const nearSrc=parseFloat(document.getElementById('cen-source').value)||0;
  const snrC=sigma>0?offset/sigma:0,offsetPx=offset/pixScale;
  let flags=[],score=0,followup=[];
  if(snrC>3){score+=40;flags.push({t:`Offset ${offset.toFixed(4)}" at ${snrC.toFixed(1)}σ — SIGNIFICANT`,f:'bad'});followup.push('High-res imaging (AO/speckle) within 5".');followup.push('Difference image centroid analysis (DIA).');}
  else if(snrC>2){score+=20;flags.push({t:`Offset ${snrC.toFixed(1)}σ — MARGINAL`,f:'warn'});followup.push('Extend baseline; re-measure centroid.');}
  else{flags.push({t:`Offset ${snrC.toFixed(1)}σ — consistent with target`,f:'ok'});followup.push('No centroid concern; proceed to RV.');}
  if(nearSrc>0&&nearSrc<10){score+=25;flags.push({t:`Nearby source ${nearSrc.toFixed(1)}" — possible blend`,f:'warn'});followup.push(`Check flux contamination from source at ${nearSrc.toFixed(1)}'.`);}
  if(offsetPx>0.5){score+=15;flags.push({t:`${offsetPx.toFixed(2)} px offset (>0.5 px threshold)`,f:'warn'});}
  score=Math.min(99,Math.max(1,score));
  const vcls=score>55?'bad':score>25?'warn':'ok';
  const verdict=score>55?'Background EB Likely':score>25?'Possible Contamination':'On-Target Signal ✓';
  const ctx=document.getElementById('chart-centroid').getContext('2d');if(chartCentroid)chartCentroid.destroy();
  const xs=[],ys=[];for(let i=-100;i<=100;i++){const x=i*0.005;xs.push(x.toFixed(4));ys.push(parseFloat((Math.exp(-0.5*(x/sigma)**2)/(sigma*Math.sqrt(2*Math.PI))).toFixed(6)));}
  chartCentroid=new Chart(ctx,{type:'line',data:{labels:xs,datasets:[{label:'Centroid PDF',data:ys,borderColor:'#ffd166',backgroundColor:'rgba(255,209,102,0.07)',borderWidth:2,pointRadius:0,fill:true,tension:0.4},{label:'Measured Offset',data:xs.map((x,i)=>Math.abs(parseFloat(x)-offset)<0.006?ys[i]:null),borderColor:'#ff5470',backgroundColor:'#ff5470',pointRadius:xs.map(x=>Math.abs(parseFloat(x)-offset)<0.006?5:0),borderWidth:0,showLine:false}]},options:{responsive:true,maintainAspectRatio:true,spanGaps:true,plugins:{legend:{labels:{color:'#8f9bbc',font:{size:10}}}},scales:{x:{ticks:{color:'#8f9bbc',maxTicksLimit:8,font:{size:9}},grid:{color:'rgba(255,255,255,0.04)'},title:{display:true,text:'Centroid Offset (arcsec)',color:'#8f9bbc',font:{size:10}}},y:{ticks:{color:'#8f9bbc',font:{size:9}},grid:{color:'rgba(255,255,255,0.04)'},title:{display:true,text:'Probability Density',color:'#8f9bbc',font:{size:10}}}}}});
  const r=document.getElementById('cen-report');
  r.innerHTML=`<strong>BG-EB Risk:</strong> <span class="flag flag-${vcls}">${score}% — ${verdict}</span><br>
    Offset <strong>${offset.toFixed(4)}"</strong> (${offsetPx.toFixed(2)} px) | Significance: <strong>${snrC.toFixed(2)}σ</strong><br>
    ${flags.map(f=>`<span class="flag flag-${f.f}">${f.t}</span>`).join(' ')}<br>
    <ul style="margin-top:.5rem;padding-left:1.2rem">${followup.map(f=>`<li>${f}</li>`).join('')}</ul>`;
  r.classList.add('visible');
}
