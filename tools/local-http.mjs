// Local-only static HTTP service. Never exposes environment files or server internals.
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat,realpath} from 'node:fs/promises';
import {resolve,relative,extname,sep} from 'node:path';
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.csv':'text/csv; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.webp':'image/webp','.gif':'image/gif','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg'};
export function createLocalHttpServer(root){
 const base=resolve(root),inside=path=>{const rel=relative(base,path);return rel!==''&&!rel.startsWith('..'+sep)&&rel!=='..'&&!rel.startsWith(sep)&&!rel.includes(':');};
 return createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{Allow:'GET, HEAD'}).end();return;}
  let path;
  try{path=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname).replaceAll('\\','/');}catch{res.writeHead(400).end();return;}
  if(path==='/__go_local_health'){res.setHeader('Content-Type','application/json');res.end(req.method==='HEAD'?'':JSON.stringify({status:'ok',application:'GENE ORDER local'}));return;}
  const parts=path.split('/').filter(Boolean);
  if(parts.some(part=>part.startsWith('.'))||parts.length>1&&!['asset','data'].includes(parts[0])||parts[0]==='data'&&parts[1]==='reference'){res.writeHead(404).end();return;}
  try{
   const file=await realpath(resolve(base,'.'+(path==='/'?'/index.html':path))),type=TYPES[extname(file).toLowerCase()];
   const canonical=relative(base,file).replaceAll('\\','/').toLowerCase().split('/');
   if(!inside(file)||!type||canonical.some(v=>v.startsWith('.'))||canonical.length>1&&!['asset','data'].includes(canonical[0])||canonical[0]==='data'&&canonical[1]==='reference'){res.writeHead(404).end();return;}
   const info=await stat(file);if(!info.isFile()){res.writeHead(404).end();return;}
   let start=0,end=info.size-1,status=200;
   if(req.headers.range){const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);if(!m||!m[1]&&!m[2]){res.writeHead(416,{'Content-Range':'bytes */'+info.size}).end();return;}
    if(!m[1])start=Math.max(0,info.size-Number(m[2]));else{start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));}
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=info.size){res.writeHead(416,{'Content-Range':'bytes */'+info.size}).end();return;}status=206;res.setHeader('Content-Range',`bytes ${start}-${end}/${info.size}`);
   }
   res.writeHead(status,{'Content-Type':type,'Content-Length':Math.max(0,end-start+1),'Accept-Ranges':'bytes'});
   if(req.method==='HEAD'||info.size===0){res.end();return;}
   const stream=createReadStream(file,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  }catch{if(!res.headersSent)res.writeHead(404);res.end();}
 });
}
