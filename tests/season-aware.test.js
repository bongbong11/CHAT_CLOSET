import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,sceneSummary} from '../core.js';
import {readEnvironment} from '../scene-gate.js';
import {mergeEnvironmentFacts,resolveOutfit} from '../outfit-rules.js';
import {itemTraits} from '../wardrobe.js';

const garment=(id,name,climate,category='상의')=>({id,name,category,color:'blue',features:[],available:true,traits:{use:['casual'],climate:[climate]}});
const summer=garment('summer','Summer short-sleeve shirt','hot');
const autumn=garment('autumn','Midweight long sleeve shirt','mild');
const coat=garment('coat','Light cardigan','mild','겉옷');
const outside={location:'outside',space:'public',phase:'outdoors',purpose:'casual',season:'autumn',temperature:17,weather:'clear'};
const makeState=(context={},item=null,origin='automatic')=>{
 const state=emptyState();
 Object.assign(state.people.character.context,context);
 if(item){state.people.character.items=[item];state.people.character.outfitStatus='known';state.people.character.origins={[item.id]:origin};}
 return state;
};
const resolve=(state,change,items,memory={})=>resolveOutfit(state,{changes:{character:change,persona:{context:{},actions:[],automatic:false}}},{character:items,persona:[]},memory,{}, {newItems:'off'});
test('WEAVE no-outfit info reads autumn and temperature; explicit season overrides model in shared scene',()=>{
 const evidence=readEnvironment('<Scene_Info><small>\nDate: 1883.09.12 (Wed) | Time: 14:30 🌞 | Season: 🍂Autumn\nWeather: ☀️ Sunny · 17°C\nLoc: Boston\n</small></Scene_Info>');
 assert.deepEqual(evidence,{season:'autumn',weather:'clear',temperature:17});
 const state=makeState({location:'outside',season:'summer'});
 const facts=mergeEnvironmentFacts({changes:{character:{context:{season:'summer'},actions:[]}}},evidence,state);
 assert.equal(facts.changes.character.context.season,'autumn');
 assert.equal(facts.changes.persona.context.season,'autumn');
 assert.equal(sceneSummary(makeState(outside)).season,'가을');
});
test('known season persists when omitted; explicit mild descriptions get a climate trait',()=>{
 const state=makeState(outside,autumn);
 const result=resolve(state,{context:{},actions:[]},[autumn]);
 assert.equal(result.state.people.character.context.season,'autumn');
 assert.ok(itemTraits({...coat,traits:{}}).climate.includes('mild'));
});
test('autumn selection beats remembered hot-only item; hot weather still wins',()=>{
 const memory={character:{lastDressed:['summer']}};
 const mild=resolve(makeState(),{context:outside,actions:[],transition:true},[summer,autumn],memory);
 assert.ok(mild.state.people.character.items.some(i=>i.id==='autumn'));
 const hot=resolve(makeState(),{context:{...outside,temperature:30},actions:[],transition:true},[summer,autumn],memory);
 assert.ok(hot.state.people.character.items.some(i=>i.id==='summer'));
});
test('cool scene boundary can correct automatic outfit and add owned light outerwear without purchases',()=>{
 const state=makeState({...outside,location:'home',space:'private',phase:'resting'},summer);
 const result=resolve(state,{context:outside,actions:[],transition:true},[summer,autumn,coat]);
 assert.ok(result.state.people.character.items.some(i=>i.id==='autumn'));
 assert.ok(result.state.people.character.items.some(i=>i.id==='coat'));
 assert.equal(result.missing.length,0);
});
test('continuous scene and explicitly chosen or manual garments are not replaced by shoulder-season adjustment',()=>{
 const continuous=resolve(makeState(outside,summer),{context:{},actions:[]},[summer,autumn,coat]);
 assert.ok(continuous.state.people.character.items.some(i=>i.id==='summer'));
 for(const origin of ['explicit','manual']){
  const state=makeState({...outside,location:'home',space:'private',phase:'resting'},summer,origin);
  const result=resolve(state,{context:outside,actions:[],transition:true},[summer,autumn,coat]);
  assert.ok(result.state.people.character.items.some(i=>i.id==='summer'));
  assert.ok(!result.state.people.character.items.some(i=>i.id==='coat'));
 }
});
