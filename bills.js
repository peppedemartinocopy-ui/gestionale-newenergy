/* V42: local extraction and transparent estimation. */
function neNumber(s){s=String(s).trim();if(s.includes(','))s=s.replace(/\./g,'').replace(',','.');else if(/^\d{1,3}(\.\d{3})+$/.test(s))s=s.replace(/\./g,'');return Number(s);}
function neParseBillLegacy(text){
 const months=['gen(?:naio)?','feb(?:braio)?','mar(?:zo)?','apr(?:ile)?','mag(?:gio)?','giu(?:gno)?','lug(?:lio)?','ago(?:sto)?','set(?:t(?:embre)?)?','ott(?:obre)?','nov(?:embre)?','dic(?:embre)?'];
 const found=Array(12).fill(null),ambiguous=new Set();let order=null,annual=null;const nums='\\d+(?:[.,]\\d+)*';
 for(const raw of text.split(/\r?\n/)){const line=raw.trim();const bands=[...line.matchAll(/\bF\s*([123])\b/gi)].map(m=>+m[1]-1);if(bands.length===3&&new Set(bands).size===3&& !/\d\s*kWh/i.test(line))order=bands;
 const m=line.match(new RegExp('^('+months.join('|')+')[.]?(?:[ /-]+20\\d{2})?\\s*[:;| -]*\\s*(.*)$','i'));if(m){const i=months.findIndex(p=>new RegExp('^'+p+'$','i').test(m[1]));let vals=[null,null,null];const labelled=[...m[2].matchAll(new RegExp('\\bF\\s*([123])\\s*[:=]?\\s*('+nums+')','gi'))];if(labelled.length===3)labelled.forEach(x=>vals[+x[1]-1]=neNumber(x[2]));else if(order){const rest=m[2].replace(/\bkWh\b/gi,'').trim();if(new RegExp('^'+nums+'(?:[\\s;|]+ '+nums+'){2}$'.replace(/ /g,'')).test(rest)){const v=rest.match(new RegExp(nums,'g')).map(neNumber);order.forEach((b,j)=>vals[b]=v[j]);}else {const v=rest.split(/[\s;|]+/);if(v.length===3&&v.every(x=>new RegExp('^'+nums+'$').test(x)))order.forEach((b,j)=>vals[b]=neNumber(v[j]));}}
 if(vals.every(x=>x!==null&&Number.isFinite(x)&&x>=0)){if(found[i]&&found[i].some((v,j)=>v!==vals[j]))ambiguous.add(i);else found[i]=vals;}}
 const an=line.match(/^(?:consumo annuo(?: totale)?|consumo degli ultimi 12 mesi)\s*[:=]?\s*([\d.,]+)\s*kWh\b/i);if(an)annual=neNumber(an[1]);
 }for(const i of ambiguous)found[i]=null;return {found,annual,ambiguous:[...ambiguous]};}
function neFillMissing(a,annual){
 a.origin=a.origin||a.months.map(m=>m.every(neValid)?'Inserito':'');const days=NE_MONTHS.map((_,i)=>new Date(+(a.monthYears?.[i]||a.year),i+1,0).getDate());if(days.some(x=>!Number.isFinite(x)))throw Error('Anno non valido.');
 const known=a.months.map((m,i)=>({m,i})).filter(x=>x.m.every(neValid)&&a.origin[x.i]!=='Stimato');if(!known.length){
 if(a.months.some((m,i)=>a.origin[i]!=='Stimato'&&m.some(neValid)))throw Error('Completare o svuotare i mesi con fasce parziali prima della stima.');
 if(!neValid(annual))throw Error('Inserire il consumo annuo in kWh oppure almeno un mese completo verificato.');
 const shares=(a.manualShares||[30,30,40]).map(Number);if(shares.length!==3||shares.some(v=>!Number.isFinite(v)||v<0)||Math.abs(shares.reduce((s,v)=>s+v,0)-100)>1e-7)throw Error('Le percentuali F1, F2 e F3 devono sommare 100%.');
 const totalDays=days.reduce((s,v)=>s+v,0), cents=Math.round(Number(annual)*100);if(!Number.isSafeInteger(cents))throw Error('Consumo annuo non valido.');let allocated=0;const cells=days.flatMap(d=>shares.map(p=>cents*d/totalDays*p/100));const rounded=cells.map(v=>Math.floor(v));let remaining=cents-rounded.reduce((s,v)=>s+v,0);const order=cells.map((v,i)=>({i,frac:v-rounded[i]})).sort((x,y)=>y.frac-x.frac);for(let j=0;j<remaining;j++)rounded[order[j].i]++;
 a.months=days.map((_,i)=>rounded.slice(i*3,i*3+3).map(v=>v/100));a.origin=days.map(()=> 'Stimato');a.estimated=true;a.manualAnnual=true;return 12;
 }
 const totals=[0,0,0];let observedDays=0;for(const {m,i} of known){observedDays+=days[i];m.forEach((v,j)=>totals[j]+=+v);}const observed=totals.reduce((s,v)=>s+v,0),missing=a.months.map((m,i)=>i).filter(i=>!known.some(x=>x.i===i));if(!missing.length)return 0;
 const remainingDays=missing.reduce((s,i)=>s+days[i],0);let target=observed/observedDays*remainingDays;if(annual!==null&&annual!==undefined&&annual!==''){if(!Number.isFinite(+annual)||+annual<observed)throw Error('Il consumo annuo indicato e inferiore ai mesi reali. Verificare periodo e dati.');target=+annual-observed;}if(observed===0&&target>0)throw Error('Non si puo stimare la ripartizione delle fasce da mesi tutti a zero.');
 for(const i of missing){const old=a.months[i],partial=a.origin[i]!=='Stimato'&&old.some(neValid);if(partial)throw Error('Completare o svuotare i mesi con fasce parziali prima della stima.');}
 for(const i of missing){a.months[i]=totals.map(v=>observed?Math.round(target*days[i]/remainingDays*v/observed*100)/100:0);a.origin[i]='Stimato';}a.estimated=true;return missing.length;
}
function neValid(v){return v!==null&&v!==undefined&&String(v).trim()!==''&&Number.isFinite(+v)&&+v>=0;}
let nePdfLib,neOcrLib;
function neScript(url){return new Promise((ok,no)=>{const s=document.createElement('script');s.src=url;s.onload=ok;s.onerror=()=>no(Error('Libreria di lettura non disponibile: verificare la connessione Internet.'));document.head.append(s);});}
async function neOCR(canvas){if(!window.Tesseract)await (neOcrLib||(neOcrLib=neScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js').catch(e=>{neOcrLib=null;throw e;})));const worker=await Tesseract.createWorker('ita+eng',1);try{return (await worker.recognize(canvas)).data.text;}finally{await worker.terminate();}}
async function neExtract(file,progress){if(file.type.startsWith('image/')){progress('Lettura OCR della fotografia...');return neOCR(file);}if(!window.pdfjsLib)await (nePdfLib||(nePdfLib=neScript('https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js').catch(e=>{nePdfLib=null;throw e;})));pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';const doc=await pdfjsLib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false}).promise;try{let out=[];for(let i=1;i<=doc.numPages;i++){progress('Lettura pagina '+i+' di '+doc.numPages+'...');const p=await doc.getPage(i),t=await p.getTextContent(),lines=[];for(const x of t.items){if(!x.str)continue;const y=x.transform[5];let l=lines.find(l=>Math.abs(l.y-y)<3);if(!l){l={y,items:[]};lines.push(l);}l.items.push(x);}let str=lines.sort((a,b)=>b.y-a.y).map(l=>l.items.sort((a,b)=>a.transform[4]-b.transform[4]).map(x=>x.str).join(' ')).join('\n');if(false){const c=document.createElement('canvas'),v=p.getViewport({scale:2});c.width=v.width;c.height=v.height;await p.render({canvasContext:c.getContext('2d'),viewport:v}).promise;str=await neOCR(c);}out.push(str);const coded=neParsePlainHistory(str)||neParseEncodedHistory(str);if(coded)return coded.canonical;}let text=out.join('\n');if(neParseBill(text).found.some(Boolean))return text;const order=[4,...Array.from({length:doc.numPages},(_,j)=>j+1).filter(j=>j!==4)].filter(j=>j<=doc.numPages);for(const i of order){progress('OCR pagina '+i+' di '+doc.numPages+'...');const p=await doc.getPage(i),c=document.createElement('canvas'),v=p.getViewport({scale:3});c.width=Math.ceil(v.width);c.height=Math.ceil(v.height);await p.render({canvasContext:c.getContext('2d'),viewport:v}).promise;const t=await neOCR(c);text+='\n'+t;if(neParseBill(text).found.filter(Boolean).length===12)return text;}return text;}finally{await doc.destroy();}}

// V43: recognize month rows with totals and transposed monthly tables.
function neParseBillV43(text){
 const result=neParseBillLegacy(text), names=['gen(?:naio)?','feb(?:braio)?','mar(?:zo)?','apr(?:ile)?','mag(?:gio)?','giu(?:gno)?','lug(?:lio)?','ago(?:sto)?','set(?:t(?:embre)?)?','ott(?:obre)?','nov(?:embre)?','dic(?:embre)?'];
 const monthRe=new RegExp('\\b('+names.join('|')+')\\b','gi');
 const monthId=s=>names.findIndex(x=>new RegExp('^'+x+'$','i').test(s));
 const numberRe=/^\d+(?:[.,]\d+)*$/;let columns=null, horizontal=null, rows={};
 function accept(i,values){if(i<0||result.ambiguous.includes(i)||!values.every(v=>Number.isFinite(v)&&v>=0))return;if(result.found[i]&&result.found[i].some((v,j)=>Math.abs(v-values[j])>.01)){result.found[i]=null;result.ambiguous.push(i);}else result.found[i]=values;}
 for(const raw of text.split(/\r?\n/)){const line=raw.trim();const ms=[...line.matchAll(monthRe)];const headers=[...line.matchAll(/\b(?:F\s*[123]|totale|tot)\b/gi)].map(m=>m[0].replace(/\s/g,'').toUpperCase());
 if(headers.includes('F1')&&headers.includes('F2')&&headers.includes('F3')&&!/\d\s*kWh/i.test(line))columns=headers;
 if(ms.length>=2&&new Set(ms.map(m=>monthId(m[0]))).size===ms.length){horizontal=ms.map(m=>monthId(m[0]));rows={};continue;}
 if(horizontal){const b=line.match(/^F\s*([123])\b\s*[:;| -]*(.*)$/i);if(b){const v=b[2].replace(/\bkWh\b/gi,'').trim().split(/[\s;|]+/);if(v.length===horizontal.length&&v.every(x=>numberRe.test(x))){rows[+b[1]-1]=v.map(neNumber);if([0,1,2].every(j=>rows[j])){horizontal.forEach((i,j)=>accept(i,[rows[0][j],rows[1][j],rows[2][j]]));horizontal=null;}}}}
 if(columns&&ms.length===1&&ms[0].index===0){const rest=line.slice(ms[0][0].length).replace(/^[. /-]*(?:20\d{2}\b)?\s*[:;| -]*/,'').replace(/\bkWh\b/gi,'').trim();const v=rest.split(/[\s;|]+/);if(v.length===columns.length&&v.every(x=>numberRe.test(x))){const vals=['F1','F2','F3'].map(b=>neNumber(v[columns.indexOf(b)]));const t=columns.findIndex(x=>x.startsWith('TOT'));if(t<0||Math.abs(neNumber(v[t])-vals.reduce((a,b)=>a+b,0))<=1)accept(monthId(ms[0][0]),vals);}}
 }return result;
}

// V44: decode the two numeric glyph maps in Plenitude historical tables.
function neParseEncodedHistory(text){
 // Explicit glyph map, not dependent on customer values.
 const decode=s=>Number([...s].map(c=>({'$':0,')':1,'&':2,'#':3,'1':4,'0':5,"'":6,'@':7,'/':8,'%':9})[c]).join(''));
 const lines=text.split(/\r?\n/);const rows=[];
 for(let i=0;i<lines.length;i++){
  const t=lines[i].trim().split(/ {5,}(?=[^$)&#10'@/%\s])|[\x00-\x1f]/)[0].trim();if(!/^[$)& #10'@/%]+$/.test(t))continue;
  const parts=t.split(/ +/);if(parts.length>=12&&parts.length<=24&&parts.every(x=>/^[$)&#10'@/%]{1,4}$/.test(x)))rows.push(parts.map(decode));
 }
 const dateMatch=text.match(/#\)\s*[\x0c ]\s*([$)&#10'@/%]{2})\s*[\x0c ]\s*([$)&#10'@/%]{4})/g);
 // The annual date is on the historical page, separate from billing dates.
 const period=text.match(/\$\)[\s\x07]+([$)&#10'@/%]{2})[\s\x07]+([$)&#10'@/%]{4})[^\r\n]{0,15}#\)[\s\x07]+([$)&#10'@/%]{2})[\s\x07]+([$)&#10'@/%]{4})/);
 if(!period)return null;
 const end=decode(period[3]),year=decode(period[4]);if(end<1||end>12||year<2000||year>2100)return null;
 const annualBands=[...text.matchAll(/([$)&#10'@/%]\.[$)&#10'@/%]{3})\s*[\x07 ]*23\(/g)].map(m=>decode(m[1].replace('.','')));
 if(annualBands.length!==3)return null;
 for(let i=0;i+2<rows.length;i++){
  const r=rows.slice(i,i+3);if(!r.every(x=>x.length===r[0].length))continue;
  const last=r.map(x=>x.slice(-12));if(!last.every((x,j)=>x.reduce((a,b)=>a+b,0)===annualBands[j]))continue;
  return neHistoryResult(last,end,year,annualBands.reduce((a,b)=>a+b,0));
 }return null;
}
function neHistoryResult(bands,end,year,annual){const found=Array(12).fill(null),years=Array(12).fill(null);for(let j=0;j<12;j++){const d=new Date(year,end-12+j,1);found[d.getMonth()]=bands.map(b=>b[j]);years[d.getMonth()]=d.getFullYear();}const start=new Date(year,end-12,1);const canonical='NE_HISTORY '+year+' '+end+' '+annual+'\n'+bands.map((b,j)=>'F'+(j+1)+' '+b.join(' ')).join('\n');return {found,years,year,annual,ambiguous:[],period:(start.getMonth()+1)+'/'+start.getFullYear()+' - '+end+'/'+year,canonical};}
function neParsePlainHistory(text){
 const lines=text.split(/\r?\n/);const start=lines.findIndex(l=>/storico\s+consumi/i.test(l));if(start<0)return null;
 const area=lines.slice(start,start+100).join('\n');const period=area.match(/consumo\s+annuo[\s\S]{0,150}?dal\s+\d{1,2}[/.]\d{1,2}[/.]20\d{2}\s+al\s+\d{1,2}[/.](\d{1,2})[/.](20\d{2})/i);if(!period)return null;
 const end=+period[1],year=+period[2];if(end<1||end>12)return null;
 const annual=[1,2,3].map(i=>{const m=area.match(new RegExp('fascia\\s+F'+i+'\\s*:\\s*([\\d.,]+)\\s*kWh','i'));return m?neNumber(m[1]):null;});if(annual.some(v=>v===null||!Number.isFinite(v)))return null;
 const candidates=area.split(/\r?\n/).map(l=>{l=l.trim().replace(/^fascia\s+F[123]\s*/i,'');const m=l.match(/^(?:(?:N\s*\.\s*D\s*\.?|\d+)\s+){11,23}(?:N\s*\.\s*D\s*\.?|\d+)(?=\s|$)/i);if(!m)return null;let v=m[0].replace(/N\s*\.\s*D\s*\.?/gi,'X').trim().split(/\s+/).slice(-12);return v.every(x=>/^\d+$/.test(x))?v.map(Number):null;}).filter(Boolean);
 for(let i=0;i+2<candidates.length;i++){const b=candidates.slice(i,i+3);if(b.every((v,j)=>v.reduce((s,x)=>s+x,0)===annual[j]))return neHistoryResult(b,end,year,annual.reduce((s,x)=>s+x,0));}return null;
}
function neParseBill(text){
 for(const page of text.split("\f")){const plain=neParsePlainHistory(page);if(plain)return plain;}
 const c=text.match(/NE_HISTORY (\d{4}) (\d{1,2}) (\d+)\s+F1 ([\d ]+)\s+F2 ([\d ]+)\s+F3 ([\d ]+)/);if(c){const b=c.slice(4).map(x=>x.trim().split(/ +/).map(Number));if(b.every(x=>x.length===12)&&b.flat().reduce((a,b)=>a+b,0)===+c[3])return neHistoryResult(b,+c[2],+c[1],+c[3]);}
 for(const page of text.split('\f')){const encoded=neParseEncodedHistory(page);if(encoded)return encoded;}
 // OCR historical rows: labels may occupy their own line, and 18 months may be present.
 const period=text.match(/(?:consumo annuo)[\s\S]{0,140}?dal\s+\d{1,2}[/.]\d{1,2}[/.]20\d{2}\s+al\s+\d{1,2}[/.](\d{1,2})[/.](20\d{2})/i);
 if(period){const bands=[];for(let j=1;j<=3;j++){const re=new RegExp('(?:^|\\n)\\s*(?:fascia\\s+)?F\\s*'+j+'\\s*[:|]?\\s*([0-9 |]+)(?=\\n|$)','gi');const candidates=[...text.matchAll(re)].map(m=>m[1].trim().split(/[ |]+/).map(Number)).filter(b=>b.length>=12&&b.length<=24);if(candidates.length===1)bands.push(candidates[0].slice(-12));}if(bands.length===3){const total=bands.flat().reduce((a,b)=>a+b,0);const annual=text.match(/\b([\d.]+)\s*kWh\b/i);const declared=annual?neNumber(annual[1]):null;if(declared===total)return neHistoryResult(bands,+period[1],+period[2],total);}}
 return neParseBillV43(text);
}
