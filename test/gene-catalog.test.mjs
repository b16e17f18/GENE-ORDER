import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const ctx=vm.createContext({});
for(const file of ['data-validation.js','passive.js','battle-core.js','go-ui.js'])vm.runInContext(read(file),ctx,{filename:file});
const ui=vm.runInContext('geneOrderUI',ctx),forms=vm.runInContext('geneOrderFormData',ctx);
const rows=name=>{const [head,...lines]=read('data/'+name+'.csv').trim().replace(/^\uFEFF/,'').split(/\r?\n/),keys=head.split(',');return lines.map(line=>Object.fromEntries(line.split(',').map((value,index)=>[keys[index],value])));};
const elements=new Map(rows('element').map(row=>[row.element_id,{name:row.name}])),effectiveness=new Map();
for(const row of rows('element_effectiveness')){if(!effectiveness.has(row.attack_element))effectiveness.set(row.attack_element,new Map());effectiveness.get(row.attack_element).set(row.defense_element,Number(row.multiplier));}
const data={elements,effectiveness},base=(first,second=null)=>({element_1:first,element_2:second});
const multipliers=profile=>new Map(Array.from(ui.basicResistances(profile,data),entry=>[entry.element,entry.multiplier]));

test('single-type catalog resistance includes weakness reduction and immunity, and omits neutral',()=>{
 const actual=multipliers(base('earth'));
 assert.equal(actual.get('fire'),2);assert.equal(actual.get('water'),2);assert.equal(actual.get('light'),0);assert.equal(actual.get('dark'),0);assert.equal(actual.has('none'),false);assert.ok([...actual.values()].every(value=>value!==1));
});
test('dual defensive types multiply including zero, rather than using attacking dual-element zero exclusion',()=>{
 const actual=multipliers(base('light','wind'));
 assert.equal(actual.get('earth'),0);assert.equal(actual.get('fire'),0.25);assert.equal(actual.get('thunder'),2);assert.equal(actual.has('water'),false);
});
test('all nine attacking elements use the official chart across single and dual profiles',()=>{
 for(const a of elements.keys())for(const b of [null,...elements.keys()]){
  const result=multipliers(base(a,b));
  for(const attack of elements.keys()){
   const expected=effectiveness.get(attack).get(a)*(b&&b!==a?effectiveness.get(attack).get(b):1);
   assert.equal(result.get(attack)??1,expected,attack+' -> '+a+'/'+b);
  }
 }
});
test('catalog has no passive or temporary field resistance and does not mutate the master',()=>{
 const profile={...base('water'),passive_id:'fixture_absorb',currentElements:['earth'],statuses:[{definition:{element:'fire'}}],timedEffects:new Map()},before=JSON.stringify(profile);
 assert.deepEqual([...multipliers(profile)],[...multipliers(base('water'))]);assert.equal(JSON.stringify(profile),before);
});
test('a displayed form profile uses its own attributes, including explicit single-type clear',()=>{
 const row=rows('form').find(row=>row.form_id==='magmascale_true'),definition=forms.normalize(row),after=forms.elementsForForm(['fire','water'],definition);
 assert.deepEqual([...multipliers(base(...after))],[...multipliers(base('fire','ice'))]);
 const single=forms.elementsForForm(['fire','water'],forms.normalize({...row,element_1:'ice',element_2:'clear'}));
 assert.deepEqual([...multipliers(base(...single))],[...multipliers(base('ice'))]);
});
const entry=id=>({character_id:id});
test('navigation follows exactly the supplied displayed order, including filtered or sorted entries',()=>{
 const displayed=['c','a','f'].map(entry);
 assert.deepEqual({...ui.dexNavigation(displayed,'a')},{previous:'c',next:'f'});
 assert.deepEqual({...ui.dexNavigation(displayed,'c')},{previous:null,next:'a'});
 assert.deepEqual({...ui.dexNavigation(displayed,'f')},{previous:'a',next:null});
});
test('navigation handles empty single and missing selections without wrapping',()=>{
 for(const [entries,id]of [[[],'a'],[[entry('a')],'a'],[[entry('a')],'missing']])assert.deepEqual({...ui.dexNavigation(entries,id)},{previous:null,next:null});
});
const list=()=>({scrollTop:300,clientTop:2,clientHeight:200,getBoundingClientRect:()=>({top:100,bottom:304})});
test('visible cursor restoration keeps the exact list scroll position',()=>{const l=list();ui.keepDexSelectionVisible(l,{getBoundingClientRect:()=>({top:120,bottom:162})});assert.equal(l.scrollTop,300);});
test('offscreen cursor adjusts only the list by the minimum required distance',()=>{
 for(const [rect,expected]of [[{top:60,bottom:102},258],[{top:280,bottom:322},320]]){const l=list();ui.keepDexSelectionVisible(l,{getBoundingClientRect:()=>rect});assert.equal(l.scrollTop,expected);}
 ui.keepDexSelectionVisible(null,null);ui.keepDexSelectionVisible(list(),null);
});
