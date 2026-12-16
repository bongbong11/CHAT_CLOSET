// Pure scene facts and clothing rules. No model, storage or DOM access.
import {itemTraits,underwearSlot,newItemPolicy,matchingGroup} from './wardrobe.js';
import {environmentValues,environmentText} from './scene-gate.js';

const PEOPLE=['character','persona'];
const CATEGORIES=['상의','하의','속옷','신발','겉옷','소품'];
const VALUES={
 location:['unknown','home','outside','work','school','hospital','other'],
 space:['unknown','private','public'],
 phase:['unknown','resting','washing','after_washing','sleeping','preparing','outdoors','working','formal','care'],
 season:['unknown','spring','summer','autumn','winter'],
 weather:['unknown','mild','hot','cold','rain','snow','clear','cloudy','fog','windy','storm'],
 purpose:['unknown','casual','work','formal','care'],
 exception:['','barefoot','undressed','keep'],
};
const short=(value,max=80)=>typeof value==='string'?value.trim().slice(0,max):'';
function activityFact(value){
 if(!value||!['preparing','ongoing','completed'].includes(value.stage))return;
 const name=short(value.name);
 if(!name||/[가-힣]/.test(name))return;
 const requirements=[];
 for(const entry of Array.isArray(value.requirements)?value.requirements.slice(0,8):[]){
  if(!entry||typeof entry!=='object')continue;
  const category=aliases.category[word(entry.category)]||entry.category;
  if(!CATEGORIES.includes(category))continue;
  const slot=category==='속옷'&&['bra','briefs','socks','undershirt'].includes(entry.slot)?entry.slot:undefined;
  if(category==='속옷'&&!slot)continue;
  const fields={...entry.traits,...entry};
  const constraints={};
  for(const [key,allowed] of Object.entries({use:['casual','work','formal','home','care'],fit:['loose','adjustable','maternity','front_opening','flat','easy_on'],climate:['hot','mild','cold','rain']})){
   const values=Array.isArray(fields[key])?[...new Set(fields[key].filter(v=>allowed.includes(v)))]:[];
   if(values.length)constraints[key]=values;
  }
  if(['upper','lower','full','feet','support'].includes(fields.coverage))constraints.coverage=fields.coverage;
  if(Object.keys(constraints).length)requirements.push({category,...(slot?{slot}:{}),...constraints});
 }
 return {name,stage:value.stage,...(requirements.length?{requirements}:{})};
}
export function emptyContext(){return {location:'unknown',space:'unknown',phase:'unknown',conditions:[],needs:[],season:'unknown',temperature:null,weather:'unknown',purpose:'unknown',exception:''};}
export function normalizeContext(value={}){
 const context=emptyContext();
 for(const [key,values] of Object.entries(VALUES))if(values.includes(value[key]))context[key]=value[key];
 for(const key of ['conditions','needs'])context[key]=[...new Set((Array.isArray(value[key])?value[key]:[]).map(s=>short(s,240)).filter(Boolean))];
 if(typeof value.temperature==='number'&&Number.isFinite(value.temperature)&&value.temperature>=-80&&value.temperature<=65)context.temperature=value.temperature;
 const activity=activityFact(value.activity);if(activity)context.activity=activity;
 return context;
}
export function ensureContexts(state){
 for(const who of PEOPLE)if(state?.people?.[who]){
  const person=state.people[who];person.context=normalizeContext(person.context);
  const legacy=person.outfitStatus!=='unknown'&&person.outfitStatus!=='known'||Object.hasOwn(person,'manualOutfit');
  person.outfitStatus=person.nude||person.items?.length||person.outfitStatus==='known'?'known':'unknown';
  if(legacy)delete person.matchKey;
  delete person.manualOutfit;
 }
 return state;
}

const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const word=value=>typeof value==='string'?value.trim().toLowerCase().replace(/[\s-]+/g,'_').replace(/[.!,:;]+$/,''):'';
const aliases={
 location:{house:'home',at_home:'home',outdoor:'outside',outdoors:'outside',office:'work',workplace:'work'},
 space:{indoors_private:'private',private_space:'private',public_space:'public'},
 phase:{rest:'resting',relaxing:'resting',bathing:'washing',showering:'washing',after_shower:'after_washing',after_bathing:'after_washing',asleep:'sleeping',preparation:'preparing',outdoor:'outdoors',work:'working',party:'formal',inpatient_care:'care',inpatient:'care',hospitalized:'care',hospitalised:'care'},
 season:{fall:'autumn'},weather:{raining:'rain',rainy:'rain',snowing:'snow',snowy:'snow'},
 purpose:{everyday:'casual',business:'work',party:'formal',medical_care:'care'},
 exception:{none:'',no_exception:'',nude:'undressed',naked:'undressed'},
 category:{top:'상의',tops:'상의',shirt:'상의',bottom:'하의',bottoms:'하의',pants:'하의',underwear:'속옷',footwear:'신발',shoes:'신발',shoe:'신발',outerwear:'겉옷',coat:'겉옷',accessory:'소품',accessories:'소품',props:'소품'},
 op:{put_on:'wear',wears:'wear',putting_on:'wear',take_off:'remove',took_off:'remove',removed:'remove',remove_clothing:'remove',roll_up:'adjust',adjusted:'adjust',undress:'nude',undressed:'nude',naked:'nude',fully_nude:'nude'},
 key:{physical_conditions:'conditions',resolved_conditions:'resolvedConditions',resolved_needs:'resolvedNeeds',physical_state:'conditions',clothing_needs:'needs',clothing_constraints:'needs',temp:'temperature',location_type:'location',activity_phase:'phase',operation:'op',action:'op',type:'op',garment:'name',item_name:'name',wearing_state:'wearing',wearing_ko:'wearingKo',sceneko:'sceneKo',scene_ko:'sceneKo',refresh_outfit:'refreshOutfit',change_outfit:'refreshOutfit',new_outfit:'refreshOutfit'},
};
const bool=value=>typeof value==='boolean'?value:['true','yes','1'].includes(word(String(value)))?true:['false','no','0'].includes(word(String(value)))?false:undefined;
function canonicalObject(value){return object(value)?Object.fromEntries(Object.entries(value).map(([key,v])=>[aliases.key[word(key)]||[...Object.keys(VALUES),'changes','people','characters','context','state','actions','events','transition','refreshOutfit','review','needed','observed','category','op','name','color','brand','wearing','wearingKo','layer','scene','sceneKo','time','place','activity','reason','reasoning','confidence','noChange','status','result','data','conditions','needs','resolvedConditions','resolvedNeeds','temperature'].find(v=>word(v)===word(key))||key,v])):{};}
export function normalizeSceneResponse(raw,{names={},intervention=false}={}){
 const facts={changes:{}},adjustments=[],unresolved=[];
 const note=(path,input,output)=>{if(JSON.stringify(input)!==JSON.stringify(output))adjustments.push({path,input,output});};
 const unknown=(path,value,reason='meaning unclear')=>unresolved.push({path,value,reason});
 const enumValue=(key,value,path)=>{
  const token=word(value),next=(['season','weather'].includes(key)?environmentValues({[key]:value})[key]:undefined)??aliases[key]?.[token]??token;
  if(VALUES[key]?.includes(next)||key==='category'&&CATEGORIES.includes(next)||key==='op'&&['wear','remove','adjust','nude'].includes(next)){note(path,value,next);return next;}
  if(value!==null&&value!==undefined&&value!=='')unknown(path,value);
 };
 const whoFor=value=>{const token=word(value);return ['character','char','캐릭터'].includes(token)||names.character&&token===word(names.character)?'character':['persona','user','페르소나','펠소'].includes(token)||names.persona&&token===word(names.persona)?'persona':null;};
 let root=raw,explicitNoChange=false;
 if(typeof raw==='string'){
  explicitNoChange=/^(?:no (?:changes?|clothing changes?)(?: detected)?|unchanged|변화 없음)[.!]?\s*$/i.test(raw.trim());
  const people={};let who;
  for(const line of raw.split(/\r?\n/)){
   if(/^<\/(?:character|persona)>$/i.test(line.trim())){who=null;continue;}
   const match=line.trim().match(/^[<\[*#\s]*([^:：=<>\]]+)[\]>]*\s*[:：=]\s*(.*?)\s*(?:<\/[^>]+>)?$/);
   if(!match)continue;
   const actor=whoFor(match[1]);if(actor){who=actor;people[who]??={};if(match[2])unknown(who,match[2],'unstructured actor description');continue;}
   const key=word(match[1]);if(who)people[who][key]=match[2];
  }
  root={changes:people};
  if(!Object.keys(people).length&&!explicitNoChange)unknown('response',raw,'unstructured response');
 }
 if(Array.isArray(root)){
  root={changes:Object.fromEntries(root.flatMap(value=>{const actor=whoFor(value?.who||value?.person||value?.target);return actor?[[actor,value]]:[];}))};
  if(!Object.keys(root.changes).length)unknown('response',raw,'unrecognized list');
 }
 root=canonicalObject(root);
 if(object(root.result)||object(root.data)){note('wrapper',Object.keys(root),['unwrapped']);root=canonicalObject(root.result||root.data);}
 if(root.unresolved===true){
  unknown('response',true,'scene recovery could not establish facts');
  return {facts,outcome:'unusable',adjustments,unresolved};
 }
 const supplied=root.changes??root.people??root.characters??root;
 const changes=canonicalObject(supplied);
 for(const field of ['scene','sceneKo'])if(!object(root[field])&&object(changes[field])){root[field]=changes[field];note('changes.'+field,'nested','recovered');}
 if(object(root.changes)&&!Object.keys(root.changes).length)explicitNoChange=true;
 if(bool(root.noChange)===true||word(root.status)==='unchanged')explicitNoChange=true;
 for(const [actor,value] of Object.entries(changes)){
  const who=whoFor(actor);if(!who){if(!['scene','sceneKo','reason','reasoning','confidence','note','status','noChange'].includes(actor))unknown(actor,value,'unrecognized subject');continue;}
  if(value===null)continue;
  const change=canonicalObject(value),next={context:{},actions:[]};
  if(!object(value)){unknown(who,value,'unstructured actor description');continue;}
  const context=canonicalObject(change.context||change.state||change);
  for(const key of ['conditions','needs','resolvedConditions','resolvedNeeds'])if(context[key]===undefined&&change[key]!==undefined)context[key]=change[key];
  for(const [key,value] of Object.entries(context)){
   const path=who+'.context.'+key;
   if(key==='activity'){
    const activity=activityFact(value);
    if(value===null||activity)next.context.activity=activity??null;
    else if(value!==undefined)unknown(path,value);
    continue;
   }
   if(value===null||value===undefined)continue;
   if(VALUES[key]){
    const result=enumValue(key,value,path);if(result!==undefined)next.context[key]=result;
   }else if(key==='temperature'){
    const numeric=environmentValues({temperature:value}).temperature;
    if(Number.isFinite(numeric)&&numeric>=-80&&numeric<=65){next.context[key]=numeric;note(path,value,numeric);}else unknown(path,value);
   }else if(['conditions','needs','resolvedConditions','resolvedNeeds'].includes(key)){
    const list=Array.isArray(value)?value:typeof value==='string'?[value]:null;
    if(!list){unknown(path,value);continue;}
    const terms={임신:'Pregnant',부상:'Injured',회복:'Recovered'};
    const valid=list.flatMap(v=>{if(typeof v!=='string')return [];const translated=terms[v.trim()]||v.trim();if(!translated||/[가-힣]/.test(translated)){unknown(path,v,'English fact unavailable');return [];}return [translated];});
    if(!list.length||valid.length){next.context[key]=[...new Set(valid)];note(path,value,next.context[key]);}
   }
  }
  if(change.transition!=null){const result=bool(change.transition);if(result!==undefined){next.transition=result;note(who+'.transition',change.transition,result);}else unknown(who+'.transition',change.transition);}
  if(change.refreshOutfit!=null){const result=bool(change.refreshOutfit);if(result!==undefined){next.refreshOutfit=result;note(who+'.refreshOutfit',change.refreshOutfit,result);}else unknown(who+'.refreshOutfit',change.refreshOutfit);}
  const source=change.actions??change.events;
  if(source!=null){
   const list=Array.isArray(source)?source:object(source)?[source]:[];
   if(!list.length&&!Array.isArray(source)){unknown(who+'.actions',source);next.automatic=false;}
   for(const [index,entry] of list.entries()){
    const path=who+'.actions.'+index,action=canonicalObject(entry);
    let op=enumValue('op',action.op,path+'.op');
    if(intervention&&op==='adjust'&&action.wearing===undefined&&short(action.name)&&(short(action.color)||short(action.brand))){
     note(path+'.op','adjust','wear');op='wear';action.layer=false;
    }
    if(!op){unknown(path,entry);next.automatic=false;continue;}
    if(op==='nude'){next.actions.push({op});continue;}
    const category=enumValue('category',action.category,path+'.category');
    if(!category){next.automatic=false;continue;}
    const result={op,category};let invalidIdentity=false;
    for(const key of ['name','color','brand','wearing']){
     if(action[key]==null)continue;
     if(typeof action[key]==='string'&&!/[가-힣]/.test(action[key]))result[key]=action[key].trim();
     else{unknown(path+'.'+key,action[key]);if(['name','color','brand'].includes(key))invalidIdentity=true;next.automatic=false;}
    }
    if(invalidIdentity)continue;
    if(typeof action.wearingKo==='string'&&/[가-힣]/.test(action.wearingKo)&&!/[A-Za-z]/.test(action.wearingKo))result.wearingKo=action.wearingKo.trim();
    if(action.layer!=null){const layer=bool(action.layer);if(layer!==undefined)result.layer=layer;}
    if(op==='wear'&&!result.name||op==='adjust'&&result.wearing===undefined){unknown(path,entry,'garment identity/state missing');next.automatic=false;continue;}
    next.actions.push(result);
   }
  }
  if(change.review!=null){
   const review=canonicalObject(change.review),needed=bool(review.needed);
   if(needed!==undefined){next.review={needed};if(typeof review.reason==='string'&&!/[가-힣]/.test(review.reason))next.review.reason=short(review.reason,160);}
   else unknown(who+'.review',change.review,'optional review unclear');
  }
  if(change.observed!=null){
   const entries=Array.isArray(change.observed)?change.observed:object(change.observed)?[change.observed]:[];
   if(!entries.length&&!Array.isArray(change.observed))unknown(who+'.observed',change.observed,'optional observation unclear');
   for(const [index,entry] of entries.entries()){
    const observation=canonicalObject(entry),path=who+'.observed.'+index,category=enumValue('category',observation.category,path+'.category');
    if(!category||typeof observation.name!=='string'||!observation.name.trim()||/[가-힣]/.test(observation.name)){unknown(path,entry,'garment identity unclear');continue;}
    const result={category,name:short(observation.name,160)};
    for(const key of ['color','brand','wearing'])if(typeof observation[key]==='string'&&!/[가-힣]/.test(observation[key]))result[key]=short(observation[key],160);
    if(typeof observation.wearingKo==='string'&&/[가-힣]/.test(observation.wearingKo)&&!/[A-Za-z]/.test(observation.wearingKo))result.wearingKo=short(observation.wearingKo,160);
    const layer=bool(observation.layer);if(layer!==undefined)result.layer=layer;
    (next.observed??=[]).push(result);
   }
  }
  if(change.items||change.outfit)unknown(who+'.items',change.items||change.outfit,'inventory needs interpretation');
  if(Object.keys(next.context).length||next.actions.length||next.transition!==undefined||next.refreshOutfit!==undefined||next.review||next.observed?.length)facts.changes[who]=next;
 }
 for(const field of ['sceneKo','scene'])if(object(root[field])){const values=environmentValues(canonicalObject(root[field]));if(Object.keys(values).length)facts.environment={...facts.environment,...values};}
 for(const field of ['scene','sceneKo']){
  if(!object(root[field]))continue;
  const scene=canonicalObject(root[field]),summary={};
  for(const key of ['time','place','weather']){
   const value=scene[key];if(typeof value!=='string'||!value.trim())continue;
   if(key==='weather'){const compact=environmentText(environmentValues({weather:value}),field==='sceneKo'?'ko':'en');if(compact)summary[key]=compact;else note(field+'.weather',value,'display omitted');continue;}
   if(field==='scene'&&/[가-힣]/.test(value)||field==='sceneKo'&&/[A-Za-z]/.test(value)){note(field+'.'+key,value,'display omitted');continue;}
   summary[key]=value.trim();
  }
  if(Object.keys(summary).length)facts[field]=summary;
 }
 const substantive=Object.keys(facts.changes).length>0||Object.keys(facts.environment||{}).length>0;
 const outcome=substantive?(unresolved.length?'partial':'applied'):explicitNoChange&&!unresolved.length?'unchanged':'unusable';
 return {facts,outcome,adjustments,unresolved};
}
export const validateSceneFacts=(raw,options)=>normalizeSceneResponse(raw,options).facts;

export function mergeEnvironmentFacts(facts,evidence,baseline){
 const next=structuredClone(facts),shared={...(facts.environment||{}),...evidence};
 const locations=new Set(PEOPLE.map(who=>{const value=next.changes[who]?.context?.location;return value&&value!=='unknown'?value:baseline.people[who].context.location;}).filter(value=>value&&value!=='unknown'));
 if(locations.size<=1)for(const who of PEOPLE){
  const change=next.changes[who]||{context:{},actions:[]};
  for(const [key,value] of Object.entries(shared)){
   // Fresh explicit season metadata wins over a conflicting model estimate in the same scene.
   if(key==='season'&&evidence.season){change.context.season=value;continue;}
   if((change.context[key]===undefined||change.context[key]==='unknown'||change.context[key]===null)&&value!==baseline.people[who].context[key])change.context[key]=value;
  }
  if(Object.keys(change.context).length||change.actions.length||change.transition!==undefined||change.review||change.observed?.length)next.changes[who]=change;
 }
 const display=environmentValues({...baseline.people.character.context,...next.changes.character?.context,...shared});
 if(Object.keys(shared).length&&environmentText(display)){
  next.scene={...(next.scene||{}),weather:environmentText(display)};next.sceneKo={...(next.sceneKo||{}),weather:environmentText(display,'ko')};
 }
 return next;
}

export function patchContext(previous,patch={}){
 const next=normalizeContext(previous);
 const moved=['location','space','phase'].some(key=>patch[key]&&patch[key]!=='unknown'&&patch[key]!==next[key]);
 if(moved){next.exception='';delete next.activity;}
 if(next.activity?.stage==='completed'||patch.activity===null)delete next.activity;
 const factKey=value=>String(value).trim().toLowerCase().replace(/[.!]+$/,'');
 for(const key of ['conditions','needs']){
  const resolved=new Set((patch[key==='conditions'?'resolvedConditions':'resolvedNeeds']||[]).map(factKey));
  const retained=next[key].filter(value=>!resolved.has(factKey(value)));
  // Omission and empty arrays mean no new facts, never an implicit reset.
  next[key]=[...new Map([...retained,...(patch[key]||[])].map(value=>[factKey(value),value])).values()];
 }
 for(const [key,value] of Object.entries(patch)){
  if(value==='unknown'||key==='activity'&&value===null||['conditions','needs','resolvedConditions','resolvedNeeds'].includes(key))continue;
  next[key]=structuredClone(value);
 }
 return next;
}

const TOKEN_ALIASES={heels:'heel',heel:'heel',pumps:'pump',pump:'pump',boots:'boot',boot:'boot',loafers:'loafer',loafer:'loafer',sandals:'sandal',sandal:'sandal',flats:'flat',flat:'flat',dresses:'dress',shirts:'shirt',shirt:'shirt',jackets:'jacket',jacket:'jacket',coats:'coat',coat:'coat',skirts:'skirt',skirt:'skirt'};
function tokens(value){return short(value,200).toLowerCase()
 .replace(/\bgrey\b/g,'gray')
 .replace(/\bsweats\b|\bsweat[ -]+pants\b/g,'sweatpants')
 .replace(/\b(?:sweatpants|joggers)\b/g,'sweatpants trousers')
 .replace(/\b(?:pants|slacks)\b/g,'trousers')
 .replace(/\b(?:sneaker|trainer)s?\b/g,'sneakers')
 .replace(/\b(?:underpants|underwear|panties)\b/g,'briefs')
 .replace(/\b(heels?|pumps?|boots?|loafers?|sandals?|flats?|dresses|shirts?|jackets?|coats?|skirts?)\b/g,word=>TOKEN_ALIASES[word]||word)
 .split(/[^a-z0-9]+/).filter(Boolean);}
function sameGarment(item,action){
 if(item.category!==action.category)return false;
 if(item.category==='속옷'&&underwearSlot(item)!==underwearSlot(action))return false;
 if(action.brand&&short(item.brand).toLowerCase()!==action.brand.toLowerCase())return false;
 if(action.color){const required=tokens(action.color),actual=tokens(item.color);if(!required.every(word=>actual.includes(word)))return false;}
 const generic={상의:['top','tops'],하의:['bottom','bottoms'],속옷:['underwear'],신발:['shoe','shoes','footwear'],겉옷:['outerwear'],소품:['accessory','accessories']}[item.category]||[];
 const needle=tokens(action.name).filter(word=>!generic.includes(word));if(!needle.length)return true;
 const haystack=tokens([item.name,item.color,...(item.features||[])].join(' '));return needle.every(word=>haystack.includes(word));
}
const regularBriefs=item=>underwearSlot(item)==='briefs';
function slot(item){
 if(item.category==='속옷')return underwearSlot(item);
 if(item.category==='소품')return tokens(item.name).at(-1)||item.id;
 return item.category;
}
function clothingNeeds(context){
 const conditions=context.conditions.join(' ').toLowerCase(),needs=[...context.needs];
 if(/late pregnancy|third trimester|[7-9] months? pregnant|(?:2[89]|3\d|40) weeks? pregnant/.test(conditions))needs.push('Avoid waist pressure');
 if(/arm.{0,15}(?:cast|immobili[sz]ed)|(?:cast|immobili[sz]ed).{0,15}arm/.test(conditions))needs.push('Arm access');
 return needs.join(' ').toLowerCase();
}
function suitability(item,context){
 const traits=itemTraits(item),needs=clothingNeeds(context),description=[item.name,...(item.features||[])].join(' ').toLowerCase();
 const outdoors=(context.space==='public'||['outside','work','school'].includes(context.location))&&['outdoors','working','formal'].includes(context.phase);
 const cold=context.temperature!==null?context.temperature<12:context.weather==='cold'||context.weather==='snow'||context.season==='winter';
 const hot=context.temperature!==null?context.temperature>=26:context.weather==='hot'||context.season==='summer';
 if(outdoors&&cold&&item.category==='겉옷'&&traits.climate.includes('hot')&&!traits.climate.includes('cold'))return {reason:'cold_protection',level:1,climate:['cold']};
 if(outdoors&&cold&&['상의','하의'].includes(item.category)&&traits.climate.includes('hot')&&!traits.climate.includes('cold')&&!traits.climate.includes('mild'))return {reason:'cold_protection',level:1,climate:['cold','mild']};
 if(hot&&['상의','하의','겉옷'].includes(item.category)&&traits.climate.includes('cold')&&!traits.climate.includes('hot')&&!traits.climate.includes('mild'))return {reason:'heat_comfort',level:1,climate:['hot','mild']};
 const waist=item.category==='하의'||item.category==='속옷'&&slot(item)==='briefs'||traits.coverage==='full';
 if(waist&&/waist|abdom|belly/.test(needs)&&/tight|slim|compression|rigid|non.stretch|슬림|압박|비신축/.test(description)&&!traits.fit.some(v=>['loose','adjustable','maternity'].includes(v)))return {reason:'waist_pressure',level:1,fit:['loose','adjustable','maternity']};
 if(/loose fit|no pressure/.test(needs)&&/tight|slim|compression|슬림|압박/.test(description)&&!traits.fit.includes('loose'))return {reason:'pressure',level:1,fit:['loose']};
 if(item.category==='신발'&&/flat shoe|low heel|no heel|balance/.test(needs)&&/high.heel|stiletto|하이힐|스틸레토/.test(description))return {reason:'balance',level:1,fit:['flat']};
 if(['상의','겉옷'].includes(item.category)&&/front.open|arm access/.test(needs)&&/pullover|turtleneck|풀오버|터틀넥/.test(description)&&!traits.fit.includes('front_opening'))return {reason:'arm_access',level:1,fit:['front_opening']};
 if(context.purpose==='formal'&&traits.use.includes('casual')&&!traits.use.includes('formal')&&['상의','하의','신발','겉옷'].includes(item.category))return {reason:'formal_use',level:2,use:['formal']};
 return null;
}
const unsuitable=(item,context)=>!!suitability(item,context);
function matchKey(person,policy,exceptions,owned){
 const value=JSON.stringify([5,person.outfitStatus,person.context,policy,exceptions,person.nude,person.origins,person.items.map(({id,name,features,traits,wearing})=>[id,name,features,traits,wearing]),owned.map(({id,name,features,traits})=>[id,name,features,traits]).sort((a,b)=>a[0].localeCompare(b[0]))]);
 let h=2166136261;for(const c of value){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(36);
}
export function satisfiesRequest(item,request,context){
 if(item.category!==request.category||request.slot&&slot(item)!==request.slot)return false;
 if(request.reason==='explicit')return sameGarment(item,{...request,category:item.category});
 const requirements=request.requirements||{},traits=itemTraits(item);
 return !unsuitable(item,context)&&(!requirements.coverage||requirements.coverage===traits.coverage)&&['use','fit','climate'].every(key=>!requirements[key]?.length||requirements[key].some(value=>traits[key].includes(value)));
}
export function matchesGeneratedRequest(item,request){
 const group=request.matchGroup||request.slot||matchingGroup(request),actual=matchingGroup(item);
 return item.category===request.category&&(group==='accessory'||actual===group||item.category==='소품'&&actual==='accessory');
}
const requestKey=request=>JSON.stringify([request.who,request.category,request.reason,request.slot||'',request.name||'',request.color||'',request.brand||'',request.requirements||{}]);
function score(item,context,preferred,{rotate=false,wornIds=new Set()}={}){
 const traits=itemTraits(item);let value=rotate?(wornIds.has(item.id)?-14:preferred.includes(item.id)?-8:0):(preferred.includes(item.id)?12:0);
 if(context.purpose!=='unknown'&&traits.use.includes(context.purpose))value+=6;
 if(context.location==='home'&&context.phase==='resting'){if(traits.use.includes('home'))value+=6;else if(traits.use.includes('casual'))value+=3;}
 if(context.phase==='working'&&traits.use.includes('work'))value+=6;
 if(context.phase==='formal'&&traits.use.includes('formal'))value+=6;
 if(traits.climate.includes(context.weather))value+=4;
 const cold=context.temperature!==null?context.temperature<12:context.weather==='cold'||context.weather==='snow'||context.season==='winter';
 const hot=context.temperature!==null?context.temperature>=26:context.weather==='hot'||context.season==='summer';
 if(cold){if(traits.climate.includes('cold'))value+=8;else if(traits.climate.includes('hot'))value-=10;}
 if(hot){if(traits.climate.includes('hot'))value+=8;else if(traits.climate.includes('cold'))value-=10;}
 if(!cold&&!hot&&['spring','autumn'].includes(context.season)){
  const seasonalCategory=['상의','하의','겉옷','신발'].includes(item.category);
  if(traits.climate.includes('mild'))value+=seasonalCategory?18:5;
  else if(seasonalCategory&&(traits.climate.includes('hot')||traits.climate.includes('cold')))value-=8;
 }
 if(/pregnan/i.test(context.conditions.join(' '))&&traits.fit.some(v=>['loose','adjustable','maternity'].includes(v)))value+=3;
 const needs=clothingNeeds(context);
 if(/waist|abdom|belly/.test(needs)&&traits.fit.some(v=>['loose','adjustable','maternity'].includes(v)))value+=8;
 if(/front.open|arm access/.test(needs)&&traits.fit.includes('front_opening'))value+=8;
 if(/flat shoe|low heel|no heel|balance/.test(needs)&&traits.fit.includes('flat'))value+=8;
 return value;
}

// A proposed result stays local until all missing garments are generated and validated.
export function resolveOutfit(baseline,facts,wardrobes,memory={},policies={},options={}){
 const state=ensureContexts(structuredClone(baseline)),missing=[],decisions=[],policy=newItemPolicy(options.newItems);
 if(facts.scene)Object.assign(state.scene,facts.scene);
 if(facts.sceneKo)state.sceneKo={...(state.sceneKo||{}),...facts.sceneKo};
 for(const who of PEOPLE){
  if(options.targets&&!options.targets.includes(who))continue;
  const change=facts.changes[who]||{context:{},actions:[]};
  const person=state.people[who],before=normalizeContext(person.context),context=options.targets?before:patchContext(before,change.context);person.context=context;
  if(change.transition&&change.context.exception===undefined)context.exception='';
  const exceptions=policies[who]?.wardrobeExceptions||{},categoryKeys={'상의':'top','하의':'bottom','속옷':'underwear','신발':'footwear','겉옷':'outerwear','소품':'accessory'};
  const owned=(wardrobes[who]||[]).filter(item=>item.available!==false),protectedIds=new Set(),blocked=new Set();
  person.origins=Object.fromEntries(Object.entries(person.origins||{}).filter(([id])=>person.items.some(item=>item.id===id)));
  const decision=(action,data={})=>decisions.push({who,action,...data});
  const preferred=[...(memory[who]?.beforeUndress||[]),...(memory[who]?.lastDressed||[])],initialWornIds=new Set(person.items.map(i=>i.id));
  const choose=(category,predicate=()=>true,opts={})=>owned.filter(item=>item.category===category&&!blocked.has(item.id)&&!itemTraits(item).temporary&&!unsuitable(item,context)&&predicate(item)).sort((a,b)=>score(b,context,preferred,{...opts,wornIds:initialWornIds})-score(a,context,preferred,{...opts,wornIds:initialWornIds})||a.id.localeCompare(b.id))[0];
  const need=(category,reason,extra={})=>{
   const level=extra.level||1,{level:_,...details}=extra;
   if(reason!=='explicit'&&(policy==='off'||({low:1,medium:2,high:3}[policy]||2)<level)){if(!person.items.length&&person.outfitStatus==='unknown')person.outfitNote='generation_disabled';decision('generation_skipped',{category,reason,policy,requirements:details.requirements});return;}
   delete person.outfitNote;
   const target={who,category,reason,...details,...(['속옷','소품'].includes(category)?{matchGroup:matchingGroup({category,...details})}:{})},linked=options.generatedMatches?.find(value=>requestKey(value.request)===requestKey(target));
   const generated=linked&&owned.find(item=>item.id===linked.id&&matchesGeneratedRequest(item,target)&&(reason!=='activity'||satisfiesRequest(item,target,context)));
   if(generated){wear(generated,details);person.origins[generated.id]=reason==='explicit'?'explicit':'automatic';if(reason==='explicit')protectedIds.add(generated.id);decision('generated_applied',{id:generated.id,requestId:linked.request.requestId});return;}
   if(!missing.some(item=>item.who===who&&item.category===category&&item.slot===details.slot&&item.reason===reason&&item.name===details.name)){
    const requestId=who+'-'+(missing.filter(item=>item.who===who).length+1);
    missing.push({requestId,...target});decision('generation_requested',{requestId,...target});
   }
  };
  const wear=(item,{layer=false,wearing,wearingKo}={})=>{
   const current=person.items.find(value=>value.id===item.id);
   if(!layer)person.items=person.items.filter(value=>value.id===item.id||slot(value)!==slot(item));
   const next=structuredClone(item);delete next.wearing;delete next.wearingKo;
   if(wearing){next.wearing=wearing;if(wearingKo)next.wearingKo=wearingKo;}
   else if(wearing===undefined&&current){if(current.wearing)next.wearing=current.wearing;if(current.wearingKo)next.wearingKo=current.wearingKo;}
   const index=person.items.findIndex(value=>value.id===item.id);if(index<0)person.items.push(next);else person.items[index]=next;person.nude=false;person.outfitStatus='known';delete person.outfitNote;
  };
  const observations=(change.observed||[]).filter(observation=>{
   const ended=(change.actions||[]).some(action=>action.op==='nude'||action.op==='remove'&&sameGarment(observation,action)||action.op==='wear'&&slot(action)===slot(observation));
   if(ended)decision('observation_deferred',{category:observation.category,name:observation.name,reason:'explicit_action_priority'});
   return !ended;
  });
  for(const action of [...observations.map(value=>({...value,op:'observe'})),...(change.actions||[])]){
   if(action.op==='nude'){for(const item of person.items)blocked.add(item.id);person.items=[];person.nude=true;person.outfitStatus='known';blocked.add('all');decision('explicit_undress');continue;}
   const worn=person.items.filter(item=>sameGarment(item,action));
   if(action.op==='remove'){
    if(!worn.length&&action.name)continue;
    for(const item of worn)blocked.add(item.id);blocked.add(action.category);
    person.items=person.items.filter(item=>!worn.includes(item));if(worn.length)person.outfitStatus='known';decision('removed',{category:action.category,count:worn.length});continue;
   }
   if(action.op==='adjust'){
    // Never guess which of several garments was adjusted.
    if(worn.length===1){worn[0].wearing=action.wearing;if(action.wearingKo)worn[0].wearingKo=action.wearingKo;else delete worn[0].wearingKo;protectedIds.add(worn[0].id);person.origins[worn[0].id]='explicit';decision('adjusted',{id:worn[0].id,reason:'explicit'});}continue;
   }
   const observed=action.op==='observe';
   if(observed&&!action.layer&&action.category!=='소품'&&person.items.filter(item=>slot(item)===slot(action)).length>1&&!person.items.some(item=>sameGarment(item,action))){decision('observation_deferred',{category:action.category,name:action.name,reason:'ambiguous_layer'});continue;}
   const replaced=observed&&!action.layer&&action.category!=='소품'?person.items.filter(item=>slot(item)===slot(action)&&!sameGarment(item,action)).map(item=>item.id):[];
   const generatedLink=options.generatedMatches?.find(value=>requestKey(value.request)===requestKey({who,category:action.category,reason:'explicit',name:action.name,color:action.color||'',brand:action.brand||''}));
   const matched=(generatedLink&&owned.find(item=>item.id===generatedLink.id))||person.items.find(item=>sameGarment(item,action))||owned.find(item=>sameGarment(item,action)&&item.name.toLowerCase()===action.name.toLowerCase())||owned.find(item=>sameGarment(item,action));
   if(matched){
    wear(matched,{...action,layer:action.layer??(observed&&(action.category==='소품'||person.items.some(item=>item.id===matched.id)))});protectedIds.add(matched.id);person.origins[matched.id]='explicit';
    const superseded=replaced.filter(id=>!person.items.some(item=>item.id===id));
    decision(observed?'observed_worn':'explicit_wear',{id:matched.id,...(superseded.length?{superseded}:{})});
   }
   else{if(observed)decision('observation_missing',{category:action.category,name:action.name});need(action.category,'explicit',{name:action.name,color:action.color||'',brand:action.brand||'',wearing:action.wearing||'',wearingKo:action.wearingKo||'',layer:action.layer??(observed&&action.category==='소품')});}
  }
  const relevant=Object.keys(change.context||{}).some(key=>JSON.stringify(before[key])!==JSON.stringify(context[key]));
  const publicPlace=context.space==='public'||['outside','work','school'].includes(context.location);
  const completed=publicPlace&&['outdoors','working','formal'].includes(context.phase);
  const publicTransition=completed&&(change.transition||relevant&&(['location','space','phase'].some(key=>before[key]!==context[key])||before.exception!==context.exception&&!context.exception));
  const sceneTransition=publicTransition||!!(change.transition&&['location','space','phase','purpose'].some(key=>before[key]!==context[key]));
  const privatePhase=['washing','after_washing','sleeping'].includes(context.phase);
  const bootstrap=person.outfitStatus==='unknown'&&!person.nude&&!person.items.length&&context.location!=='unknown'&&['resting','preparing','outdoors','working','formal'].includes(context.phase);
  if(context.phase==='washing'&&before.phase!=='washing'&&context.exception!=='keep'&&!protectedIds.size&&!missing.some(item=>item.who===who&&item.reason==='explicit')){person.items=[];person.nude=true;continue;}
  if(change.automatic===false||context.exception==='keep'||context.exception==='undressed'||blocked.has('all')||privatePhase){decision('kept',{reason:privatePhase?'private_phase':'explicit_exception',outfitStatus:person.outfitStatus});continue;}
  if(bootstrap)decision('bootstrap',{reason:'unknown_outfit',location:context.location,phase:context.phase});
  const assessment=matchKey(person,policy,exceptions,owned);
  if(change.review)decision('review',{needed:change.review.needed,reason:change.review.reason||'',observations:observations.length,actions:change.actions?.length||0,contextChanged:relevant});
  const naturalStyle=options.outfitStyle!=='conservative';
  const shouldRefresh=naturalStyle&&change.refreshOutfit===true;
  if(!relevant&&!change.transition&&!sceneTransition&&!shouldRefresh&&change.review?.needed!==true&&person.matchKey===assessment){decision('kept',{reason:'already_checked'});continue;}
  if(shouldRefresh){
   const relaxHome=context.location==='home'&&context.phase==='resting';
   const fullNow=()=>person.items.some(item=>itemTraits(item).coverage==='full'&&(!itemTraits(item).temporary||protectedIds.has(item.id)));
   if(relaxHome){
    person.items=person.items.filter(item=>protectedIds.has(item.id)||!['신발','겉옷'].includes(item.category)&&!(item.category==='소품'&&matchingGroup(item)==='utility'));
   }
   for(const category of relaxHome?['상의','하의']:['상의','하의','신발']){
    if(category==='신발'&&(!publicPlace||context.exception==='barefoot'))continue;
    if(blocked.has(category)||exceptions[categoryKeys[category]])continue;
    if(person.items.some(item=>item.category===category&&protectedIds.has(item.id)))continue;
    if(category==='하의'&&fullNow())continue;
    const candidate=choose(category,()=>true,{rotate:true});
    if(candidate){
     wear(candidate);person.origins[candidate.id]='automatic';
     if(category==='상의'&&itemTraits(candidate).coverage==='full')person.items=person.items.filter(item=>item.category!=='하의'||protectedIds.has(item.id));
    }
   }
   if(!relaxHome&&!blocked.has('소품')&&!exceptions.accessory&&(publicPlace||['outdoors','working','formal'].includes(context.phase))){
    person.items=person.items.filter(item=>item.category!=='소품'||protectedIds.has(item.id));
    const usedGroups=new Set(person.items.filter(i=>i.category==='소품').map(matchingGroup));
    const usedSlots=new Set(person.items.filter(i=>i.category==='소품').map(slot));
    for(const group of ['jewelry','utility','accessory']){
     if(person.items.filter(i=>i.category==='소품').length>=2)break;
     if(usedGroups.has(group))continue;
     const candidate=choose('소품',item=>matchingGroup(item)===group&&!usedSlots.has(slot(item)),{rotate:true});
     if(candidate){wear(candidate,{layer:true});person.origins[candidate.id]='automatic';usedGroups.add(group);usedSlots.add(slot(candidate));}
    }
   }
   decision('refreshed',{reason:'story_outfit_refresh',relaxHome});
  }
  for(const {category,slot:requiredSlot,...requirements} of context.activity?.requirements||[]){
   if(exceptions[categoryKeys[category]]||blocked.has(category)||category==='신발'&&context.exception==='barefoot')continue;
   const request={category,slot:requiredSlot,requirements};
   const current=person.items.filter(item=>item.category===category&&(!requiredSlot||slot(item)===requiredSlot));
   if(current.some(item=>protectedIds.has(item.id)||satisfiesRequest(item,request,context)))continue;
   const candidate=choose(category,item=>satisfiesRequest(item,request,context));
   if(candidate){wear(candidate);person.origins[candidate.id]='automatic';decision('activity_fit',{id:candidate.id,category});}
   else need(category,'activity',{...(requiredSlot?{slot:requiredSlot}:{}),requirements});
  }
  // Change existing pieces only when a newly established requirement makes them unsuitable.
  for(const current of [...person.items]){
   if(current.category==='겉옷'&&itemTraits(current).fit.includes('front_opening')&&/waist|abdom|belly/.test(clothingNeeds(context))&&/\b(?:buttoned|fastened|zipped)\b/.test(current.wearing||'')&&!protectedIds.has(current.id)&&!['explicit','manual'].includes(person.origins[current.id])){
    current.wearing='worn open';current.wearingKo='앞을 열어 입음';decision('adjusted',{id:current.id,reason:'closure_pressure'});
   }
   const mismatch=suitability(current,context);if(!mismatch)continue;
   const requirementChange=['needs','conditions','purpose','temperature','season','weather'].some(key=>JSON.stringify(before[key])!==JSON.stringify(context[key]));
   if(protectedIds.has(current.id)||blocked.has(current.category)||!sceneTransition&&!requirementChange&&['explicit','manual'].includes(person.origins[current.id])){decision('kept',{id:current.id,reason:'established_outfit',mismatch:mismatch.reason});continue;}
   if(exceptions[categoryKeys[current.category]]){decision('kept',{id:current.id,reason:'ownership_exception'});continue;}
   const request={who,category:current.category,reason:'suitability',...(current.category==='속옷'?{slot:slot(current)}:{}),requirements:Object.fromEntries(['use','fit','climate'].filter(key=>mismatch[key]).map(key=>[key,mismatch[key]]))};
   const rejected=owned.filter(item=>item.category===current.category&&!satisfiesRequest(item,request,context)).slice(0,8).map(item=>({id:item.id,reason:suitability(item,context)?.reason||'requirements_or_slot'}));
   const candidate=choose(current.category,item=>item.id!==current.id&&slot(item)===slot(current)&&satisfiesRequest(item,request,context));
   if(candidate){wear(candidate);person.origins[candidate.id]='automatic';decision('replaced',{from:current.id,to:candidate.id,reason:mismatch.reason,rejected});}
   else{decision('no_suitable_owned',{id:current.id,reason:mismatch.reason,rejected});need(current.category,'suitability',{level:mismatch.level,cause:mismatch.reason,...(request.slot?{slot:request.slot}:{}),requirements:request.requirements});}
  }
  // A cool shoulder-season boundary may replace an automatic estimate with a suitable owned item.
  // Never force an explicit/manual outfit, invent a change in a continuous scene, or request a new purchase here.
  const coolShoulder=['spring','autumn'].includes(context.season)&&context.temperature!==null&&context.temperature>=12&&context.temperature<20;
  if(completed&&sceneTransition&&coolShoulder){
   for(const current of [...person.items]){
    if(!['상의','하의','신발'].includes(current.category)||person.origins[current.id]!=='automatic'||protectedIds.has(current.id)||blocked.has(current.category)||exceptions[categoryKeys[current.category]])continue;
    if(context.activity?.requirements?.some(requirement=>requirement.category===current.category))continue;
    const traits=itemTraits(current);if(!traits.climate.includes('hot')||traits.climate.includes('mild')||traits.climate.includes('cold'))continue;
    const candidate=choose(current.category,item=>item.id!==current.id&&slot(item)===slot(current)&&itemTraits(item).coverage===traits.coverage&&itemTraits(item).climate.includes('mild')&&(!traits.use.length||traits.use.some(use=>itemTraits(item).use.includes(use))));
    if(candidate){wear(candidate);person.origins[candidate.id]='automatic';decision('seasonal_fit',{from:current.id,to:candidate.id,reason:'cool_shoulder_season'});}
   }
  }
  const underwearCompletion=!person.matchKey&&!person.nude&&!person.items.some(item=>person.origins[item.id]==='manual')&&context.location==='home'&&context.phase==='resting'&&person.items.some(item=>underwearSlot(item)==='bra')&&person.items.some(item=>['upper','full'].includes(itemTraits(item).coverage));
  if(publicTransition||bootstrap||underwearCompletion){
   const incomplete=person.nude||!person.items.some(item=>['upper','full'].includes(itemTraits(item).coverage)&&!itemTraits(item).temporary);
   if(incomplete){
    const restore=memory[who]?.beforeUndress?.length?memory[who].beforeUndress:memory[who]?.lastDressed||[];
    for(const id of restore){
     const item=owned.find(value=>value.id===id);
     if(!item||blocked.has(item.category)||exceptions[categoryKeys[item.category]]||itemTraits(item).temporary||unsuitable(item,context)||item.category==='신발'&&context.exception==='barefoot')continue;
     if(person.items.some(worn=>protectedIds.has(worn.id)&&slot(worn)===slot(item)))continue;
     // A remembered estimate is not a current clothing fact. On initial dressing, let a clearly
     // better owned shoulder-season garment compete; preserve actual before-undress continuity.
     if(bootstrap&&coolShoulder&&!memory[who]?.beforeUndress?.length&&['상의','하의','신발'].includes(item.category)){
      const traits=itemTraits(item);
      if(traits.climate.includes('hot')&&!traits.climate.includes('mild')&&!traits.climate.includes('cold')&&choose(item.category,candidate=>candidate.id!==item.id&&slot(candidate)===slot(item)&&itemTraits(candidate).coverage===traits.coverage&&itemTraits(candidate).climate.includes('mild')&&(!traits.use.length||traits.use.some(use=>itemTraits(candidate).use.includes(use)))))continue;
     }
     if(!person.items.some(worn=>slot(worn)===slot(item)))wear(item);
    }
   }
   const full=()=>person.items.some(item=>itemTraits(item).coverage==='full'&&(!itemTraits(item).temporary||protectedIds.has(item.id)));
   for(const category of ['상의','하의','속옷','신발']){
    if(underwearCompletion&&!publicTransition&&!bootstrap&&category!=='속옷')continue;
    if(category==='신발'&&!publicPlace)continue;
    if(blocked.has(category)||exceptions[categoryKeys[category]]||category==='신발'&&context.exception==='barefoot')continue;
    const exists=category==='속옷'?person.items.some(regularBriefs):person.items.some(item=>item.category===category&&(!itemTraits(item).temporary||protectedIds.has(item.id)));
    if(exists||['상의','하의'].includes(category)&&full())continue;
    const candidate=choose(category,category==='속옷'?regularBriefs:()=>true);
    if(candidate){wear(candidate);person.origins[candidate.id]='automatic';decision('completed',{id:candidate.id,reason:'coverage'});}else need(category,bootstrap&&!publicPlace?'initial_coverage':'public_coverage',category==='속옷'?{slot:'briefs'}:{});
   }
   // Temporary towels/gowns cannot silently become a permanent outdoor outfit.
   if(person.items.some(item=>['상의','하의'].includes(item.category)&&!itemTraits(item).temporary))person.items=person.items.filter(item=>!itemTraits(item).temporary||protectedIds.has(item.id));
  }
  const cold=context.temperature!==null?context.temperature<12:context.weather==='cold'||context.weather==='snow'||context.season==='winter';
  const hot=context.temperature!==null?context.temperature>=26:context.weather==='hot';
  if(completed&&cold&&!blocked.has('겉옷')&&!exceptions.outerwear&&!person.items.some(item=>item.category==='겉옷')){const candidate=choose('겉옷',item=>itemTraits(item).climate.includes('cold'));if(candidate){wear(candidate);person.origins[candidate.id]='automatic';decision('completed',{id:candidate.id,reason:'cold'});}else need('겉옷','cold',{requirements:{climate:['cold']}});}
  if(completed&&sceneTransition&&coolShoulder&&context.temperature<18&&!blocked.has('겉옷')&&!exceptions.outerwear&&!person.items.some(item=>item.category==='겉옷')&&!context.activity?.requirements?.some(requirement=>requirement.category==='겉옷')&&person.items.some(item=>item.category==='상의'&&person.origins[item.id]==='automatic')&&!person.items.some(item=>item.category==='상의'&&(protectedIds.has(item.id)||['explicit','manual'].includes(person.origins[item.id])))){
   const candidate=choose('겉옷',item=>itemTraits(item).climate.includes('mild'));
   if(candidate){wear(candidate);person.origins[candidate.id]='automatic';decision('seasonal_fit',{id:candidate.id,reason:'cool_shoulder_layer'});}
  }
  if(completed&&hot)person.items=person.items.filter(item=>item.category!=='겉옷'||!itemTraits(item).climate.includes('cold')||protectedIds.has(item.id)||!sceneTransition&&['explicit','manual'].includes(person.origins[item.id]));
  if(completed&&!cold&&context.weather==='rain'&&policy==='high'&&!exceptions.outerwear&&!blocked.has('겉옷')&&!person.items.some(item=>itemTraits(item).climate.includes('rain'))&&!person.items.some(item=>item.category==='겉옷'&&(protectedIds.has(item.id)||['explicit','manual'].includes(person.origins[item.id])))){
   const candidate=choose('겉옷',item=>itemTraits(item).climate.includes('rain'));
   if(candidate){wear(candidate);decision('completed',{id:candidate.id,reason:'rain_protection'});}else need('겉옷','rain_protection',{level:3,requirements:{climate:['rain']}});
  }
  if(person.items.length)person.nude=false;
  person.origins=Object.fromEntries(Object.entries(person.origins).filter(([id])=>person.items.some(item=>item.id===id)));
  person.matchKey=matchKey(person,policy,exceptions,owned);
  if(!decisions.some(item=>item.who===who))decision('kept',{reason:'suitable_or_unknown_fit'});
 }
 if(missing.length>12)throw Error('한 장면에서 필요한 의상이 너무 많습니다. 판독 내용을 로그에서 확인하세요.');
 return {state,missing,decisions};
}

export function sceneRequest(baseline,messages,contextMessages=[],names={}){
 const compact=context=>Object.fromEntries(Object.entries(normalizeContext(context)).filter(([,value])=>value!==null&&value!==''&&value!=='unknown'&&(!Array.isArray(value)||value.length)));
 return {people:Object.fromEntries(PEOPLE.map(who=>[who,{...(names[who]?{name:names[who]}:{}),context:compact(baseline.people[who].context),worn:baseline.people[who].items.map(({id,name,color,brand})=>({name,color,brand,...(baseline.people[who].origins?.[id]?{origin:baseline.people[who].origins[id]}:{})})),nude:baseline.people[who].nude}])),contextMessages,messages};
}
