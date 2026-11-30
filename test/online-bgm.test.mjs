import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createOnlineBattleMusic} from '../online-bgm.mjs';
function fixture({reject=false,constructorFailure=false}={}) {
 const audios=[],warnings=[];class Audio{
  constructor(src){if(constructorFailure)throw Error('no audio');this.src=src;this.paused=true;this.currentTime=0;this.volume=1;this.plays=0;audios.push(this);}
  play(){this.plays++;if(reject)return Promise.reject(Error('autoplay blocked'));this.paused=false;return Promise.resolve();}
  pause(){this.paused=true;}
  addEventListener(){} removeAttribute(){this.src='';}load(){}
 }
 const ctx=vm.createContext({Audio,console:{warn:(...args)=>warnings.push(args)},window:{setTimeout,clearTimeout}});
 vm.runInContext(readFileSync(new URL('../bgm.js',import.meta.url),'utf8'),ctx);
 const api=vm.runInContext('geneOrderBattleBgm',ctx);return {api,audios,warnings,ctx};
}
test('online and offline share all 26 eligible battle tracks and the exact selection function',()=>{
 const f=fixture(),map=new Map();f.api.register(map);assert.equal(map.size,26);
 const src=readFileSync(new URL('../app.js',import.meta.url),'utf8');assert.match(src,/return randomGoBattleBgmId\(state.bgmMap, random\);/);
 for(let i=0;i<26;i++){const id=f.api.choose(map,()=>(i+.5)/26);assert.ok(map.has(id));assert.ok(map.get(id).bgm_path.startsWith("./asset/bgm/"));}
 map.set('title',{bgm_id:'title',name:'title',bgm_path:'title.mp3'});map.set('blank',{bgm_id:'blank',name:'battle_empty',bgm_path:''});assert.equal(f.api.choose(map,()=>1-Number.EPSILON),'go_arena_x_1');assert.equal(f.api.choose(new Map()),'');
});
test('no lobby music; battle starts one random looping track at the same 0.65 volume',async()=>{
 const f=fixture(),music=createOnlineBattleMusic(f.api,{random:()=>0});assert.equal(f.audios.length,0);music.start('battle1');await Promise.resolve();assert.equal(f.audios.length,1);assert.equal(f.audios[0].src,'./asset/bgm/battle_f_1.mp3');assert.equal(f.audios[0].volume,.65);assert.equal(f.audios[0].loop,true);assert.equal(f.audios[0].paused,false);
});
test('gesture priming is silent and the same audio element is reused when battle starts',async()=>{
 const f=fixture(),music=createOnlineBattleMusic(f.api,{random:()=>.5});music.prime();assert.equal(f.audios[0].volume,0);assert.match(f.audios[0].src,/^data:audio/);await new Promise(resolve=>setImmediate(resolve));assert.equal(f.audios[0].paused,true);music.start('battle1');await Promise.resolve();assert.equal(f.audios.length,1);assert.equal(f.audios[0].volume,.65);assert.equal(f.audios[0].loop,true);assert.ok(f.audios[0].src.includes("asset/bgm/"));
});
test('BGM off stops playback, on resumes the same track, and restoration does not reroll or duplicate',async()=>{
 const f=fixture();let choices=0;const music=createOnlineBattleMusic(f.api,{random:()=>{choices++;return 0;}});music.start('one');await Promise.resolve();const first=f.audios[0];music.start('one');music.retry();assert.equal(f.audios.length,1);assert.equal(choices,1);music.setEnabled(false);assert.equal(first.paused,true);music.start('one');assert.equal(music.enabled,false);assert.equal(f.audios.length,1);music.setEnabled(true);await Promise.resolve();assert.equal(f.audios.at(-1).src,first.src);assert.equal(choices,1);music.leave();assert.ok(f.audios.every(a=>a.paused));music.retry();assert.equal(f.audios.length,2);
});
test('leaving clears the battle and a different battle receives a new independent draw',async()=>{
 const f=fixture();let picks=0;const music=createOnlineBattleMusic(f.api,{random:()=>picks++/26});music.start('one');await Promise.resolve();music.leave();music.start('two');await Promise.resolve();assert.equal(picks,2);assert.notEqual(f.audios[0].src,f.audios[1].src);assert.equal(f.audios[0].paused,true);music.leave();
});
test('BGM preference survives leaving and remains off in the next battle',()=>{
 const f=fixture(),music=createOnlineBattleMusic(f.api);music.setEnabled(false);music.prime();music.start('one');music.leave();music.start('two');assert.equal(f.audios.length,0);assert.equal(music.enabled,false);
});
test('autoplay rejection or priming failure does not throw or prevent battle logic',async()=>{
 const f=fixture({reject:true}),music=createOnlineBattleMusic(f.api);music.prime();await new Promise(resolve=>setImmediate(resolve));music.start('one');await new Promise(resolve=>setImmediate(resolve));assert.equal(f.audios.at(-1).paused,true);assert.ok(f.warnings.length);music.retry();await new Promise(resolve=>setImmediate(resolve));music.leave();const failed=fixture({constructorFailure:true});assert.doesNotThrow(()=>createOnlineBattleMusic(failed.api).prime());
});
