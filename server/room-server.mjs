// Rooms and authoritative network battle flow; combat rules remain in the adapter.
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { loadBattleAdapter } from './battle-adapter.mjs';
import {loadRuntimeConfig,createClientAddressResolver} from './runtime-config.mjs';
import {ONLINE_CONFIG} from '../online-config.mjs';
import {RENTAL_COMMANDS,newRentalState,rentalView,prepareRental,validateRentalReady} from './rental-lobby.mjs';
import { BattleFlow } from './battle-flow.mjs';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const DEFAULT_RECONNECT_GRACE_MS = 60000;
export const DEFAULT_LIMITS=Object.freeze({messageBytes:4096,bufferedBytes:2097152,windowMs:10000,lobbyMessages:30,battleMessages:240,invalidMessages:8,requests:4096,connectionsPerAddress:20,upgradesPerWindow:30,authWindowMs:60000,authFailures:10,joinFailures:5,trackedAddresses:1024,terminalRetentionMs:300000});
const SYSTEM_CLOCK={now:()=>Date.now(),setTimeout:(fn,ms)=>setTimeout(fn,ms),clearTimeout:id=>clearTimeout(id),setInterval:(fn,ms)=>setInterval(fn,ms),clearInterval:id=>clearInterval(id)};
const FLOW_ERRORS=new Set(['WRONG_BATTLE','BATTLE_FINISHED','STALE_REVISION','WRONG_PHASE','DUPLICATE_ACK','WRONG_TURN','ACTION_LOCKED','ILLEGAL_ACTION','ILLEGAL_REPLACEMENT','BATTLE_PAUSED']);
export const DEFAULT_ORIGINS = ['http://127.0.0.1:8000', 'http://localhost:8000'];
export const makeCode = (bytes=randomBytes) => Array.from(bytes(4), n => ALPHABET[n & 31]).join('');
export function createRoomServer({ allowedOrigins = DEFAULT_ORIGINS, trustedProxyCidrs = [], heartbeatMs = 30000, reconnectGraceMs = DEFAULT_RECONNECT_GRACE_MS, maxConnections = 100, maxRooms = 100, limits: limitOverrides = {}, clock = SYSTEM_CLOCK, codeRandomBytes=randomBytes, battleAdapter = loadBattleAdapter() } = {}) {
  if(!Number.isSafeInteger(reconnectGraceMs)||reconnectGraceMs<1||reconnectGraceMs>2147483647)throw Error('Invalid reconnect grace');
  if(Object.keys(limitOverrides).some(key=>!Object.hasOwn(DEFAULT_LIMITS,key)))throw Error('Unknown transport limit');
  const limits={...DEFAULT_LIMITS,...limitOverrides};
  if(![maxConnections,maxRooms,heartbeatMs,...Object.values(limits)].every(n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647))throw Error('Invalid transport limit');
  if(!Object.keys(SYSTEM_CLOCK).every(key=>typeof clock[key]==='function'))throw Error('Invalid server clock');
  const clientAddress=createClientAddressResolver(trustedProxyCidrs);
  const origins = new Set(allowedOrigins.map(origin => {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) throw new Error('Expected explicit HTTP(S) origins');
    return origin;
  }));
  const rooms = new Map(), peers = new Map(), tokens = new Map(), addresses=new Map();
  let closing=false;
  const server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"status":"ok","protocol":1}');
    else res.writeHead(404).end();
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: limits.messageBytes, perMessageDeflate: false });
  function send(peer, payload) {
    if (!peer.ws || peer.revoked || peer.ws.readyState !== WebSocket.OPEN) return;
    if (peer.ws.bufferedAmount > limits.bufferedBytes) return peer.ws.terminate();
    peer.ws.send(JSON.stringify({ protocol: 1, ...payload }));
  }
  function addressState(address){
    const now=clock.now();for(const [key,value] of addresses)if(value.expires<=now)addresses.delete(key);
    if(!addresses.has(address)){if(addresses.size>=limits.trackedAddresses)return null;addresses.set(address,{upgradeStart:now,upgrades:0,authStart:now,failures:0,expires:now+Math.max(limits.windowMs,limits.authWindowMs)});}
    const entry=addresses.get(address);entry.expires=now+Math.max(limits.windowMs,limits.authWindowMs);return entry;
  }
  function fail(peer, code, requestId) {
    if(code==='INVALID_MESSAGE'){
      if(++peer.invalid>=limits.invalidMessages){send(peer,{type:'error',code:'RATE_LIMIT'});peer.ws?.close(1008,'Invalid input limit');return;}
    }
    send(peer, { type: 'error', code, ...(requestId ? { requestId } : {}) }); }
  function authFail(peer,code,requestId){const entry=addressState(peer.address);if(entry){if(clock.now()-entry.authStart>=limits.authWindowMs){entry.authStart=clock.now();entry.failures=0;}entry.failures++;}return fail(peer,code,requestId);}
  function releaseRoom(room){
    clock.clearTimeout(room.cleanupTimer);room.cleanupTimer=null;
    for(const member of room.members.values()){invalidate(member);member.room=null;member.seat=null;member.team=[];member.ready=false;Object.assign(member,newRentalState());}
    room.members.clear();room.battle=null;rooms.delete(room.code);
  }
  function retainTerminal(room){
    if(room.cleanupTimer!=null)return;
    room.cleanupTimer=clock.setTimeout(()=>{for(const member of room.members.values())send(member,{type:'room_expired',...(room.battle?.flow.phase==='finished'?{result:room.battle.flow.outcome(member.seat==='host'?'player':'enemy')}:{})});releaseRoom(room);},limits.terminalRetentionMs);
    room.cleanupTimer?.unref?.();
  }
  function publish(room, event, seat, reason) {
    const members = { host: room.members.has('host'), guest: room.members.has('guest') };
    for (const peer of room.members.values()) send(peer, { type: 'room', roomId: room.id, code: room.code, you: peer.seat, members, event, seat, phase:room.phase, ready:{host:!!room.members.get('host')?.ready,guest:!!room.members.get('guest')?.ready}, ownTeam:{ids:[...peer.team],lead:peer.lead}, ...(room.format!=='legacy'?rentalView(room,peer,battleAdapter):{}), ...(reason ? { reason } : {}) });
  }
  function invalidate(peer) {clock.clearTimeout(peer.expiryTimer);if(peer.token)tokens.delete(peer.token);peer.token=null;peer.expiryTimer=null;}
  function credential(peer) {
    peer.token=randomBytes(32).toString('base64url');tokens.set(peer.token,peer);
    send(peer,{type:'resume_token',token:peer.token,roomId:peer.room.id,reconnectGraceMs,lobby:peer.room.format!=='legacy'});
  }
  function connectionState(room) {
    return Object.fromEntries(['host','guest'].map(seat=>[seat,room.members.get(seat)?.ws?.readyState===WebSocket.OPEN]));
  }
  function pauseNotice(room) {
    const flow=room.battle.flow,connected=connectionState(room),paused=!connected.host||!connected.guest;
    flow.setPaused(paused);
    for(const member of room.members.values())send(member,flow.packet('battle_connection',{paused,connected,deadlines:Object.fromEntries([...room.members].filter(([,p])=>p.deadline).map(([seat,p])=>[seat,p.deadline]))}));
  }
  function suspend(peer) {
    const room=peer.room;if(!room)return;
    if(!['battle','finished'].includes(room.phase)&&!(room.phase==='preparing'&&room.format!=='legacy'))return depart(peer,'disconnect');
    peer.ws=null;clock.clearTimeout(peer.expiryTimer);peer.deadline=clock.now()+reconnectGraceMs;
    peer.expiryTimer=clock.setTimeout(()=>{if(peer.room===room&&!peer.ws)depart(peer,'reconnect_timeout');},reconnectGraceMs);
    peer.expiryTimer?.unref?.();if(room.battle)pauseNotice(room);else publish(room,'peer_disconnected',peer.seat);
  }
  function resume(peer,input) {
    if(peer.room)return fail(peer,'ALREADY_IN_ROOM',input.requestId);
    if(typeof input.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(input.token)||typeof input.roomId!=='string')return authFail(peer,'INVALID_TOKEN',input.requestId);
    const old=tokens.get(input.token),room=old?.room;
    if(!old||!room||room.id!==input.roomId||(!['battle','finished'].includes(room.phase)&&!(room.phase==='preparing'&&room.format!=='legacy')))return authFail(peer,'INVALID_TOKEN',input.requestId);
    if(old.deadline&&clock.now()>=old.deadline){depart(old,'reconnect_timeout');return fail(peer,'RECONNECT_EXPIRED',input.requestId);}
    clock.clearTimeout(old.expiryTimer);
    const oldSocket=old.ws;
    Object.assign(peer,{room,seat:old.seat,team:old.team,lead:old.lead,ready:old.ready,dataVersion:old.dataVersion,token:old.token,deadline:null,...Object.fromEntries(Object.keys(newRentalState()).map(key=>[key,old[key]]))});
    room.members.set(peer.seat,peer);tokens.set(peer.token,peer);
    old.revoked=true;old.room=null;old.seat=null;old.token=null;
    if(oldSocket){peers.delete(oldSocket);oldSocket.close(1000,'Connection replaced');}
    if(room.battle)room.battle.flow.refreshRevision();
    catalogFor(peer);publish(room,'peer_reconnected',peer.seat);if(room.battle)pauseNotice(room);
    // Both sides discard old playback and re-sync; previously acknowledged sides do not ACK twice.
    if(room.battle)for(const member of room.members.values())send(member,room.battle.flow.restore(member.seat==='host'?'player':'enemy'));
  }
  function depart(peer, reason) {
    const room = peer.room;
    if (!room) return;
    invalidate(peer);
    const seat = peer.seat;
    peer.room = null; peer.seat = null; room.members.delete(seat);
    peer.team = []; peer.lead = null; peer.ready = false;Object.assign(peer,newRentalState());
    for (const member of room.members.values()) member.ready = false;
    if (room.phase === 'battle') {room.battle?.flow.abort(reason);if(room.phase!=='finished')room.phase = 'ended';}
    if(room.phase==='ended'||room.phase==='finished')for(const [otherSeat,member] of room.members){invalidate(member);if(!member.ws){room.members.delete(otherSeat);member.room=null;member.seat=null;}}
    if(room.phase==='ended'){room.battle=null;retainTerminal(room);}
    if (!room.members.size)releaseRoom(room);
    else publish(room, 'peer_left', seat, reason);
  }
  function catalogFor(peer) { send(peer, {type:'catalog',...battleAdapter.lobbyCatalog()}); }
  function startBattle(room) {
    if (room.phase !== 'preparing' || room.members.size !== 2 || ![...room.members.values()].every(p=>p.ready&&p.ws?.readyState===WebSocket.OPEN)) return;
    room.phase = 'starting';
    try {
      const host=room.members.get('host'),guest=room.members.get('guest');
      if ([host,guest].some(p=>p.dataVersion!==battleAdapter.dataVersion)) throw Error('Version mismatch');
      const rental=room.format!=='legacy',validate=p=>rental?battleAdapter.rentals.selection(p.rentalId,p.team,p.lead,{format:room.format}):battleAdapter.validateTeam(p.team,p.lead);
      const player=validate(host),enemy=validate(guest);
      const session=battleAdapter.createBattle({player,enemy,...(rental?{format:room.format,rentalTeams:{player:host.rentalId,enemy:guest.rentalId}}:{}),seed:randomBytes(4).readUInt32LE(),captureFrames:true});
      const id=randomUUID(),views=[battleAdapter.initialView(session,'player'),battleAdapter.initialView(session,'enemy')];
      const flow=new BattleFlow(battleAdapter,session,id,(side,payload)=>{const peer=room.members.get(side==='player'?'host':'guest');if(peer)send(peer,payload);},()=>{room.phase='finished';retainTerminal(room);},reason=>{room.phase='ended';room.battle=null;for(const member of room.members.values())invalidate(member);retainTerminal(room);if(reason==='SERVER_ERROR')publish(room,'battle_stopped');});
      room.battle={id,session,flow};room.phase='battle';
      publish(room,'battle_started');
      for(const [index,peer]of [host,guest].entries())send(peer,{type:'battle_initial',battle_id:id,revision:0,dataVersion:battleAdapter.dataVersion,state:views[index]});
    } catch {
      room.phase='preparing';
      for(const peer of room.members.values()){peer.ready=false;fail(peer,'BATTLE_INIT_FAILED');}
      publish(room,'ready_changed');
    }
  }
  function prepare(peer,input) {
    const room=peer.room;
    if(!room)return fail(peer,'NOT_IN_ROOM',input.requestId);
    if(room.phase!=='preparing')return fail(peer,'BATTLE_STARTED',input.requestId);
    if(input.type==='ready' && typeof input.ready!=='boolean')return fail(peer,'INVALID_MESSAGE',input.requestId);
    if(input.dataVersion!==battleAdapter.dataVersion){return fail(peer,'DATA_MISMATCH',input.requestId);}
    if(room.format!=='legacy'){
      try{if(RENTAL_COMMANDS.includes(input.type)){prepareRental(room,peer,input,battleAdapter);peer.dataVersion=input.dataVersion;publish(room,'rental_changed');return;}
        if(input.type!=='ready')throw Error('WRONG_PHASE');validateRentalReady(room,peer,input,battleAdapter);
      }catch(error){return fail(peer,['STALE_SETUP','LOBBY_PAUSED','SELECTION_LOCKED','WRONG_PHASE','INVALID_RENTAL','INVALID_SELECTION'].includes(error.message)?error.message:'INVALID_SELECTION',input.requestId);}
      peer.ready=input.ready;peer.dataVersion=input.dataVersion;publish(room,'ready_changed');startBattle(room);return;
    }
    if(RENTAL_COMMANDS.includes(input.type))return fail(peer,'WRONG_PHASE',input.requestId);
    if(input.type==='team') {
      try { battleAdapter.validateTeam(input.team,input.lead,{partial:true}); } catch { return fail(peer,'INVALID_TEAM',input.requestId); }
      peer.team=[...input.team];peer.lead=input.lead;peer.ready=false;peer.dataVersion=input.dataVersion;
      publish(room,'team_changed');return;
    }
    if(input.ready){
      try {battleAdapter.validateTeam(peer.team,peer.lead);} catch {return fail(peer,'INVALID_TEAM',input.requestId);}
    }
    peer.ready=input.ready;peer.dataVersion=input.dataVersion;
    publish(room,'ready_changed');startBattle(room);
  }
  function message(peer, bytes, binary) {
    if(peer.revoked||!peer.ws||peer.ws.readyState!==WebSocket.OPEN||peers.get(peer.ws)!==peer)return;
    const now = clock.now();
    if (now - peer.window >= limits.windowMs) { peer.window = now; peer.messages = 0;peer.invalid=0; }
    if (++peer.messages > (peer.room?.phase==='battle'?limits.battleMessages:limits.lobbyMessages)) { fail(peer, 'RATE_LIMIT'); return peer.ws.close(1008, 'Rate limit'); }
    let input;
    try { if (binary) throw Error(); input = JSON.parse(bytes.toString()); } catch { return fail(peer, 'INVALID_MESSAGE'); }
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.type !== 'string' ||
      typeof input.requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(input.requestId)) return fail(peer, 'INVALID_MESSAGE');
    const rentalKeys={rental_team:['teamId'],rental_lock:[],rental_selection:['ids'],rental_confirm:[],rental_lead:['lead']};
    const keys = RENTAL_COMMANDS.includes(input.type)?['type','requestId','dataVersion','setupRevision',...rentalKeys[input.type]]:input.type==='create'?['type','requestId','format']:input.type === 'resume'?['type','requestId','roomId','token']:input.type === 'join' ? ['type','requestId','code'] : input.type === 'team' ? ['type','requestId','team','lead','dataVersion'] : input.type === 'ready' ? ['type','requestId','ready','dataVersion','setupRevision'] : input.type==='action'?['type','requestId','battle_id','turn','revision','action']:input.type==='replace'?['type','requestId','battle_id','turn','revision','index']:input.type==='battle_ack'?['type','requestId','battle_id','revision']:['type','requestId'];
    if (!['create','join','leave','team','ready','action','replace','battle_ack','resume',...RENTAL_COMMANDS].includes(input.type) || Object.keys(input).some(key => !keys.includes(key))) return fail(peer, 'INVALID_MESSAGE', input.requestId);
    if(['action','replace','battle_ack'].includes(input.type)&&
      (typeof input.battle_id!=='string'||input.battle_id.length>64||!Number.isSafeInteger(input.revision)||input.revision<0||
       (input.type!=='battle_ack'&&(!Number.isSafeInteger(input.turn)||input.turn<1))||
       (input.type==='replace'&&(!Number.isSafeInteger(input.index)||input.index<0))))return fail(peer,'INVALID_MESSAGE',input.requestId);
    if(['join','resume'].includes(input.type)){
      const entry=addressState(peer.address);if(!entry)return fail(peer,'RATE_LIMIT',input.requestId);
      if(now-entry.authStart>=limits.authWindowMs){entry.authStart=now;entry.failures=0;}
      const knownResume=input.type==='resume'&&typeof input.token==='string'&&tokens.get(input.token)?.room?.id===input.roomId;
      if(entry.failures>=Math.min(limits.authFailures,input.type==='join'?limits.joinFailures:limits.authFailures)&&!knownResume)return fail(peer,'RATE_LIMIT',input.requestId);
    }
    if (peer.requests.has(input.requestId)) return fail(peer, 'DUPLICATE_REQUEST', input.requestId);
    if(peer.requests.size>=limits.requests){fail(peer,'RATE_LIMIT',input.requestId);return peer.ws.close(1008,'Request limit');}
    peer.requests.add(input.requestId);
    if(input.type==='resume')return resume(peer,input);
    if (input.type === 'leave') {
      if (!peer.room) return fail(peer, 'NOT_IN_ROOM', input.requestId);
      depart(peer, 'leave'); send(peer, { type: 'left', requestId: input.requestId }); return;
    }
    if(['action','replace','battle_ack'].includes(input.type)){
      if(!peer.room?.battle)return fail(peer,'NOT_IN_BATTLE',input.requestId);
      try{peer.room.battle.flow.command(peer.seat==='host'?'player':'enemy',input);}catch(error){const code=FLOW_ERRORS.has(error?.message)?error.message:'SERVER_ERROR';if(code==='SERVER_ERROR')abortRoom(peer.room);fail(peer,code,input.requestId);}
      return;
    }
    if (['team','ready',...RENTAL_COMMANDS].includes(input.type))return prepare(peer,input);
    if (peer.room) return fail(peer, 'ALREADY_IN_ROOM', input.requestId);
    if (input.type === 'create') {
      if(input.format!==undefined&&!['vs3','vs6'].includes(input.format))return fail(peer,'INVALID_FORMAT',input.requestId);
      if (rooms.size >= maxRooms) return fail(peer, 'SERVER_FULL', input.requestId);
      let code;for(let attempt=0;attempt<32;attempt++){const candidate=makeCode(codeRandomBytes);if(!rooms.has(candidate)){code=candidate;break;}}
      if(!code)return fail(peer,'SERVER_FULL',input.requestId);
      const room = { id: randomUUID(), code, members: new Map(), phase:'preparing', format:input.format??'legacy', battle:null };
      peer.seat = 'host'; peer.room = room; room.members.set(peer.seat, peer); rooms.set(code, room);
      publish(room, 'created', peer.seat);catalogFor(peer);credential(peer); return;
    }
    if (typeof input.code !== 'string' || input.code.length > 32) return authFail(peer, 'INVALID_CODE', input.requestId);
    const code = input.code.trim().toUpperCase();
    if (!/^[A-HJ-NP-Z2-9]{4}$/.test(code)) return authFail(peer, 'INVALID_CODE', input.requestId);
    const room = rooms.get(code);
    if (!room) return authFail(peer, 'ROOM_NOT_FOUND', input.requestId);
    if(room.phase!=='preparing')return fail(peer,'ROOM_CLOSED',input.requestId);
    if (room.members.size >= 2) return fail(peer, 'ROOM_FULL', input.requestId);
    peer.seat = room.members.has('host') ? 'guest' : 'host'; peer.room = room; room.members.set(peer.seat, peer);
    publish(room, 'peer_joined', peer.seat);catalogFor(peer);credential(peer);
  }
  function abortRoom(room){if(!room?.battle)return;room.battle.flow.abort('SERVER_ERROR');if(room.phase!=='finished'){room.phase='ended';room.battle=null;for(const member of room.members.values())invalidate(member);retainTerminal(room);}publish(room,'battle_stopped');}
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== ONLINE_CONFIG.localServer.path || !origins.has(req.headers.origin) || wss.clients.size >= maxConnections) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return;
    }
    const address=clientAddress(req);
    if(!address){socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');return;}
    const entry=addressState(address);
    if(!entry){socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');return;}
    if(clock.now()-entry.upgradeStart>=limits.windowMs){entry.upgradeStart=clock.now();entry.upgrades=0;}
    if(++entry.upgrades>limits.upgradesPerWindow||[...peers.values()].filter(p=>p.address===address).length>=limits.connectionsPerAddress){socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');return;}
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws,address));
  });
  wss.on('connection', (ws,address) => {
    const peer = { ws, address, invalid:0, id: randomUUID(), room: null, seat: null, requests: new Set(), window: clock.now(), messages: 0, alive: true, team:[],lead:null,ready:false,dataVersion:null,...newRentalState() };
    peers.set(ws, peer);
    ws.on('pong', () => { peer.alive = true; });
    ws.on('message', (bytes, binary) => {try{message(peer,bytes,binary);}catch{abortRoom(peer.room);fail(peer,'SERVER_ERROR');}});
    ws.on('error', () => {}); // 'close' performs the same membership cleanup for transport failures.
    ws.on('close', () => { peers.delete(ws);if(peer.ws===ws&&!peer.revoked){if(closing)depart(peer,'shutdown');else suspend(peer);} });
    send(peer, { type: 'connected', connectionId: peer.id });
  });
  const heartbeat = clock.setInterval(() => {
    for (const peer of peers.values()) {
      if (!peer.alive) { peer.ws.terminate(); continue; }
      peer.alive = false; peer.ws.ping();
    }
  }, heartbeatMs);
  heartbeat?.unref?.();
  return {
    address: () => server.address(),
    inspect: () => ({ rooms: rooms.size, connections: peers.size, battles:[...rooms.values()].filter(r=>r.battle).length }),
    listen(port = ONLINE_CONFIG.localServer.port, host = ONLINE_CONFIG.localServer.host) { return new Promise((done, reject) => { server.once('error', reject); server.listen(port, host, () => { server.removeListener('error', reject); done(server.address()); }); }); },
    async close() {
      closing=true;clock.clearInterval(heartbeat);
      for(const room of rooms.values())releaseRoom(room);addresses.clear();
      for (const ws of wss.clients) ws.terminate();
      await Promise.all([new Promise(done => wss.close(done)), new Promise(done => server.listening ? server.close(done) : done())]);
    },
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config=loadRuntimeConfig();
  const app=createRoomServer(config);
  const address=await app.listen(config.port,config.host);
  console.log(`GENE ORDER room server listening on ${address.address}:${address.port}`);
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => app.close().then(()=>process.exit(0)));
}
