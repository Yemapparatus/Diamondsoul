import fs from 'node:fs'; import path from 'node:path';
const root = process.cwd();
const skip = new Set(['node_modules','.tools','research','vendor','dist','.git']);
const out = [];
function walk(d){ for (const e of fs.readdirSync(d,{withFileTypes:true})){ const p=path.join(d,e.name); if(e.isDirectory()){ if(skip.has(e.name)) continue; walk(p);} else scan(p);} }
function scan(p){ const st=fs.statSync(p); if(st.size>40e6) {out.push(['HUGE',p,st.size]);return;}
  const buf=fs.readFileSync(p); let nonText=0; for(let i=0;i<Math.min(buf.length,4096);i++){const c=buf[i]; if(c===0||(c<9)) nonText++;}
  if(nonText>0){ out.push(['BINARY',p,st.size]); return; }
  const s=buf.toString('latin1');
  const hex=s.match(/[0-9a-fA-F]{100,}/g)||[]; const b64=s.match(/[A-Za-z0-9+\/_-]{200,}={0,2}/g)||[];
  const arr=s.match(/(?:\b(?:0x)?[0-9a-fA-F]{1,4}\s*,\s*){200,}/g)||[];
  if(hex.length||b64.length||arr.length) out.push(['BLOB',p,st.size,'hex',hex.length,hex[0]?.length||0,'b64',b64.length,b64.map(x=>x.length).sort((a,b)=>b-a)[0]||0,'numarr',arr.length, arr.map(x=>x.length).sort((a,b)=>b-a)[0]||0]);
}
walk(root); for(const o of out) console.log(o.join(' '));
