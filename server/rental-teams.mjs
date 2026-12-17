// Server-trusted rental records; training arithmetic stays in training-data.js.
import training from '../training-data.js';
import '../data-validation.js';
export const RENTAL_TABLES = {individual:'./data/individual.csv',team:'./data/team.csv',gene_assist:'./data/gene_assist.csv',learnset:'./data/learnset.csv'};
export function readRentalTable(text,key,parse){
 const matrix=parse(text.replace(/^\uFEFF/,'')),headers=matrix.shift(),description=matrix.shift();
 training.normalizeAssistHeader(key,headers);
 const required={individual:['individual_id','character_id',...training.skillSlots,...training.stats,'assist_id'],team:['team_id','name','description',...training.teamSlots],gene_assist:['assist_id','name',...training.boostedStats],learnset:['character_id','phase','skill_id']}[key];
 if(!headers||new Set(headers).size!==headers.length||required.some(k=>!headers.includes(k))||description?.length!==headers.length||!description.every(value=>/[\u3040-\u30ff\u3400-\u9fff]/.test(value)))throw Error('Invalid training CSV structure: '+key);
 return matrix.filter(row=>row.some(Boolean)).map(row=>{if(row.length!==headers.length)throw Error('Invalid training CSV row: '+key);return Object.fromEntries(headers.map((k,i)=>[k,row[i]]));});
}
export function createRentalCatalog(tables,{characters,skills,forms,passives,characterIssue,moveIssue,grade}){
 const issues=[],invalid=new Set(),maps={};
 const add=(table,id,field,message)=>{issues.push({table,id,field,message});if(table==='individual')invalid.add(id);};
 for(const key of Object.keys(RENTAL_TABLES)){
  const idKey={individual:'individual_id',team:'team_id',gene_assist:'assist_id'}[key];maps[key]=new Map();
  if(!idKey)continue;
  for(const row of tables[key]){const id=row[idKey];if(!id||/\s/.test(id)||maps[key].has(id)){add(key,id,idKey,'IDが空欄・不正・重複です');if(maps[key].has(id))maps[key].get(id)._invalid=true;row._invalid=true;}maps[key].set(id,row);}
 }
 const pairs=new Set();
 for(const row of tables.gene_assist){const pair=training.assistPair(row),key=pair&&pair.up+'/'+pair.down;if(!pair){row._invalid=true;add('gene_assist',row.assist_id,'pa–sp','遺伝子補助倍率が不正です');}else if(pairs.has(key))add('gene_assist',row.assist_id,'pa–sp','遺伝子補助の組み合わせが重複しています');pairs.add(key);}
 const learnedKeys=new Set();for(const row of tables.learnset){const id=row.character_id+'/'+row.skill_id;if(!characters.has(row.character_id)||!skills.has(row.skill_id)||training.integer(row.phase,1)===null||learnedKeys.has(id))add('learnset',id,'reference','習得技の参照・段階・重複が不正です');learnedKeys.add(id);}
 const profiles=new Map();
 for(const row of tables.individual){
  const id=row.individual_id,c=characters.get(row.character_id),assist=maps.gene_assist.get(row.assist_id);
  if(!c)add('individual',id,'character_id','キャラクターIDが存在しません：'+row.character_id);
  if(!assist||assist._invalid||!training.assistPair(assist))add('individual',id,'assist_id','遺伝子補助IDまたは倍率が不正です：'+row.assist_id);
  if(!training.pointAllocation(row).valid)add('individual',id,'points','各0〜32・合計65以下の配分が必要です');
  const learned=new Set(training.learnedSkills(tables.learnset,row.character_id).map(r=>r.skill_id)),ids=training.skillSlots.map(k=>row[k]).filter(Boolean),seen=new Set();
  for(const slot of training.skillSlots){const skill=row[slot];if(!skill)continue;if(!skills.has(skill))add('individual',id,slot,'技IDが存在しません：'+skill);else if(!learned.has(skill))add('individual',id,slot,'習得技ではありません：'+skill);if(seen.has(skill))add('individual',id,slot,'技が重複しています：'+skill);seen.add(skill);}
  if(!ids.length||!ids.some(id=>skills.has(id)&&!moveIssue(skills.get(id))))add('individual',id,'skills','使用可能な技がありません');
  if(!c||!assist||invalid.has(id)||row._invalid)continue;
  const profile=training.battleProfile(c,row,assist,[...forms.values()]);
  const error=profile&&characterIssue(row.character_id,profile);if(!profile||error){add('individual',id,error==='Unavailable passive'?'passive_id':'character',error==='Unavailable passive'?'効果未設定または未対応のパッシブ：'+profile.passive_id:error||'能力値計算に失敗しました');continue;}
  profiles.set(id,profile);
 }
 const teamMap=new Map();
 for(const row of tables.team){const ids=training.teamSlots.map(k=>row[k]).filter(Boolean),errors=[];
  if(row._invalid||!row.name?.trim())errors.push('チームID・名称が不正です');
  if(ids.length<3||ids.length>6)errors.push('所属個体数は3〜6体です');
  if(new Set(ids).size!==ids.length)errors.push('所属個体が重複しています');
  for(const id of ids)if(!maps.individual.has(id))errors.push('存在しない個体：'+id);else if(!profiles.has(id))errors.push('個体の設定が不正です：'+id);
  for(const message of errors)add('team',row.team_id,'members',message);
  teamMap.set(row.team_id,{id:row.team_id,name:row.name,description:row.description,ids,errors});
 }
 const member=id=>{const p=profiles.get(id);if(!p)return null;return {individual_id:id,character_id:p.character_id,name:p.name,imageSrc:p.imageSrc,elements:[p.element_1,p.element_2].filter(Boolean),hp:p.hp,statBars:Object.fromEntries(['phy_atk','phy_def','sp_atk','sp_def','speed','regen_value'].map(k=>[k,globalThis.geneOrderStatBars.segments(k,characters.get(p.character_id)[k],p[k])])),stats:Object.fromEntries(['phy_atk','phy_def','sp_atk','sp_def','speed','regen_value'].map(k=>[k,p[k]])),grades:Object.fromEntries(['phy_atk','phy_def','sp_atk','sp_def','speed','regen_value'].map(k=>[k,grade(k,p[k])])),evasionPercent:p.evasion_percent,energyCharge:p.energy_charge,passive:passives.get(p.passive_id)?.name,assistName:maps.gene_assist.get(maps.individual.get(id).assist_id)?.name,skills:p.skillIds.map(id=>{const m=skills.get(id);return {id,name:m.name,cost:m.cost,power:m.power,category:m.category,attack_type:m.attack_type,text:m.text,elements:[m.element,m.element2].filter(Boolean)};})};};
 function team(id,format){const t=teamMap.get(id);if(!t||t.errors.length||!['vs3','vs6'].includes(format)||(format==='vs6'&&t.ids.length!==6))throw Error('INVALID_RENTAL');return t;}
 function selection(teamId,ids,lead,{format,partial=false,requireLead=true}={}){const t=team(teamId,format);if(!Array.isArray(ids)||ids.length>3||!partial&&ids.length!==3||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!t.ids.includes(id))||requireLead&&!ids.includes(lead))throw Error('INVALID_SELECTION');return requireLead?[lead,...ids.filter(id=>id!==lead)]:[...ids];}
 const preview=ids=>ids.map(id=>{const m=member(id);return {character_id:m.character_id,name:m.name,imageSrc:m.imageSrc,elements:m.elements};});
 return {issues,team,selection,profile:id=>profiles.get(id),member,preview,catalog:()=>[...teamMap.values()].map(t=>({...t,members:t.ids.map(member),formats:t.errors.length?[]:t.ids.length===6?['vs3','vs6']:['vs3']}))};
}
