// Server-only deployment settings. No gameplay rules or browser secrets.
import {isIP,BlockList} from 'node:net';
import {ONLINE_CONFIG} from '../online-config.mjs';
const LOCAL_ORIGINS=['http://127.0.0.1:8000','http://localhost:8000'];
function integer(value,fallback,max,name){const n=value===undefined?fallback:Number(value);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid '+name);return n;}
export function loadRuntimeConfig(env=process.env){
 const production=env.NODE_ENV==='production';
 if(production&&!env.GO_ALLOWED_ORIGINS?.trim())throw Error('Production requires GO_ALLOWED_ORIGINS');
 if(production&&!env.PORT)throw Error('Production requires PORT');
 const allowedOrigins=env.GO_ALLOWED_ORIGINS===undefined?LOCAL_ORIGINS:env.GO_ALLOWED_ORIGINS.split(',').map(s=>s.trim());
 if(!allowedOrigins.length||allowedOrigins.some(value=>{try{const u=new URL(value);return u.origin!==value||u.username||u.password||!['http:','https:'].includes(u.protocol)||(production&&u.protocol!=='https:');}catch{return true;}}))throw Error('Invalid GO_ALLOWED_ORIGINS');
 const trustedProxyCidrs=(env.GO_TRUSTED_PROXY_CIDRS||'').split(',').map(v=>v.trim()).filter(Boolean);
 createClientAddressResolver(trustedProxyCidrs); // Reject unsafe startup configuration.
 const host=env.HOST||(production?'0.0.0.0':ONLINE_CONFIG.localServer.host);
 if(!isIP(host))throw Error('HOST must be an IP address');
 return {port:integer(env.PORT,ONLINE_CONFIG.localServer.port,65535,'PORT'),host,allowedOrigins,
   reconnectGraceMs:integer(env.GO_RECONNECT_GRACE_MS,60000,2147483647,'GO_RECONNECT_GRACE_MS'),trustedProxyCidrs};
}
function normalizeIp(value){if(typeof value!=='string')return null;const mapped=value.startsWith('::ffff:')?value.slice(7):value;const version=isIP(mapped);if(!version)return null;return version===6?new URL('http://['+mapped+']/').hostname.slice(1,-1):mapped;}
export function createClientAddressResolver(cidrs=[]){
 if(!Array.isArray(cidrs)||cidrs.length>64)throw Error('Invalid trusted proxy list');
 const block=new BlockList();
 for(const value of cidrs){if(typeof value!=='string')throw Error('Invalid trusted proxy CIDR');const [raw,prefix,...extra]=value.split('/'),ip=normalizeIp(raw),version=isIP(ip||'');const bits=version===4?32:128,n=prefix===undefined?bits:Number(prefix);
  if(!ip||extra.length||!Number.isInteger(n)||n<1||n>bits||prefix==='')throw Error('Invalid trusted proxy CIDR');block.addSubnet(ip,n,version===4?'ipv4':'ipv6');}
 const trusted=ip=>block.check(ip,isIP(ip)===4?'ipv4':'ipv6');
 return req=>{
  const remote=normalizeIp(req.socket.remoteAddress);if(!remote)return null;
  if(!trusted(remote))return remote; // Default: ignore attacker-controlled forwarded headers.
  const header=req.headers['x-forwarded-for'];if(typeof header!=='string'||header.length>1024)return null;
  const chain=header.split(',').map(v=>normalizeIp(v.trim()));if(chain.length>16||chain.some(ip=>!ip))return null;
  chain.push(remote);for(let i=chain.length-1;i>=0;i--)if(!trusted(chain[i]))return chain[i];
  return null; // No untrusted client hop: reject rather than inventing an address.
 };
}
