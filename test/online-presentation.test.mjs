import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {onlineEnergyBadge,onlineInspectMarkup,onlineStatMarkup,onlineStatText} from '../online-battle-markup.mjs';
for(const cost of [0,1,2,7])test('skill cost '+cost+' uses the existing EN chip and exactly matching orbs',()=>{
 const html=onlineEnergyBadge(cost);assert.equal((html.match(/class="energy-orb"/g)||[]).length,cost);assert.ok(html.includes('class="energy-chip'));assert.ok(html.includes('aria-label="EN'+(cost||'-')+'"'));if(!cost)assert.ok(html.includes('energy-chip-zero'));
});
test('display rounding for EN is the same as the existing badge without mutating data',()=>{assert.equal(onlineEnergyBadge(-1),onlineEnergyBadge(0));assert.equal(onlineEnergyBadge(1.9),onlineEnergyBadge(1));});
for(const [stage,up,down]of [[2,2,0],[-3,0,3],[0,0,0],[6,6,0]])test('detail stat marks retain six slots for stage '+stage,()=>{
 const html=onlineStatMarkup('phy_atk',{letter:'SS',color:'#35CFFF'},123,stage,true);assert.equal((html.match(/go-stage-slot /g)||[]).length,6);assert.equal((html.match(/go-stage-up/g)||[]).length,up);assert.equal((html.match(/go-stage-down/g)||[]).length,down);assert.ok(html.indexOf('go-battle-stage')<html.indexOf('detail-stat-grade'));assert.ok(html.includes('--stat-rank-color:#35CFFF'));assert.ok(html.includes('data-own-value>123'));
});
const grades=Object.fromEntries(['phy_atk','phy_def','sp_atk','sp_def','speed'].map(k=>[k,{letter:'A',color:'#FF69B4'}]));
const fighter={name:'検証',elements:['none'],grades,stats:{phy_atk:91827,phy_def:91828,sp_atk:91829,sp_def:91830,speed:91831,regen_value:91832},stages:{phy_atk:2,phy_def:-1,sp_atk:0,sp_def:0,speed:0},passive:'検証パッシブ',evasionPercent:45,energyCharge:2,statuses:[{id:'poison',name:'毒',turns:3}],hp:91833,maxHp:91834,energy:7};
test('self detail shares panel sections, stages and server-provided grade with no graph',()=>{
 const before=JSON.stringify(fighter),html=onlineInspectMarkup(fighter,true,'<span>無</span>',[{name:'追い風',turns:2}]);assert.ok(html.includes('自分情報'));assert.ok(html.includes('battle-inspect-header'));assert.ok(html.includes('data-online-inspect-back'));assert.ok(html.includes('battle-inspect-stat-list'));assert.equal((html.match(/data-own-value/g)||[]).length,6);assert.ok(html.includes('45%'));assert.ok(html.includes('追い風（2）'));assert.ok(html.includes('effect-poison'));assert.ok(!html.includes('detail-stat-track'));assert.equal(JSON.stringify(fighter),before);
});
test('enemy detail never uses hidden numbers, recovery or passive even if extra fields exist',()=>{
 const html=onlineInspectMarkup(fighter,false,'無');for(const secret of ['91827','91828','91829','91830','91831','91832','91833','91834','回復力','EN回復','検証パッシブ','data-own-value'])assert.ok(!html.includes(secret),secret);assert.ok(html.includes('45%'));assert.ok(html.includes('回避率'));assert.ok(html.includes('相手情報'));assert.equal((html.match(/detail-stat-grade/g)||[]).length,5);assert.ok(html.includes('go-stat-hidden'));
});
test('absent enemy stage information stays blank rather than asserting neutral stages',()=>{
 const html=onlineInspectMarkup({...fighter,stages:undefined},false,'無');assert.ok(!html.includes('go-stage-slot '));assert.ok(html.includes('go-battle-stage'));
});
test('only filtered server text is escaped and no new resistance or health calculations are performed',()=>{
 const html=onlineInspectMarkup({...fighter,name:'<img src=x>',passive:'<script>bad</script>'},true,'無',[{name:'<field>',turns:2}]);assert.ok(!html.includes('<img'));assert.ok(!html.includes('<script>'));assert.ok(html.includes('&lt;img'));assert.ok(html.includes('&lt;field&gt;'));assert.ok(!html.includes('属性耐性'));assert.ok(!onlineStatMarkup('phy_atk',{letter:'<bad>',color:'red;anything'},1,0,true).includes('style='));
});
test('move explanations use the same whole-abbreviation Japanese labels',()=>{assert.equal(onlineStatText('PA+1、PD-1、SA・SD・SP、HP半分。SPACE'), '物理攻撃+1、物理防御-1、特殊攻撃・特殊防御・敏捷、体力半分。SPACE');});

test('EN chips close their own spans so adjacent move icons and power stay outside the cost',()=>{for(const value of [0,1,2,7]){const html=onlineEnergyBadge(value);assert.equal((html.match(/<span\b/g)||[]).length,(html.match(/<\/span>/g)||[]).length);}});

test('online and offline use identical shared battle stylesheet URLs, including cache keys',()=>{const links=file=>[...readFileSync(new URL('../'+file,import.meta.url),'utf8').matchAll(/href="([^"<>]*(?:styles|go-ui)\.css[^"<>]*)"/g)].map(m=>m[1].replaceAll('&amp;','&'));assert.deepEqual(links('online.html'),links('index.html'));});

test('online details display current public hazard immunity without using private stats',()=>{
 for(const own of [true,false]){const html=onlineInspectMarkup({...fighter,hazardImmunity:['設置物無効']},own,'風');assert.ok(html.includes('設置物無効'));if(!own)assert.equal(html.includes('91827'),false);}
 const safe=onlineInspectMarkup({...fighter,hazardImmunity:['<script>']},true,'風');assert.equal(safe.includes('<script>'),false);
});
