import {getContext} from '../../../extensions.js';
import {ConnectionManagerRequestService} from '../../shared.js';
import * as worldInfo from '../../../world-info.js';
import {Store,Engine,DiagnosticLog,normalizeProfile,clone,prefixKeys,outfitPrompt,savedOutfitForMessages,savedDisplay,pruneDisplayChat,restoreBranchForMessages,saveManualOutfit,memoryFromStates,hash,compactStoredData,reconcileDisplay,trustedTimeline} from './core.js';
import {ANALYSIS,SCENE,INTERVENTION,OUTFIT_ITEMS,WARDROBE_FILL,WARDROBE_REBUILD,WARDROBE_LABELS} from './prompts.js';
import {createHost,injectPayload,registerOutfitMacro} from './host.js';
import {createUI} from './ui.js';
import {translateReport} from './profile-report.js';
import {installOutputGuard,sanitizeSavedOutputs} from './output-guard.js';
import {ServerStorage} from './server-storage.js';
import {createMessageOutfits} from './message-outfits.js';
import {requireEnglishProfile} from './model-schema.js';
import {WARDROBE_TABS,wardrobeTargets,wardrobeDeficits,ownedItems,mergeWardrobe,composeWardrobe,replaceWardrobeCategory,requireKoreanLabels,missingLabels,completeLabels,applyLabels} from './wardrobe.js';

const logs=new DiagnosticLog();
const logScope=()=>{const i=host.identity(),v=current();return {character:i?.id,chat:i?.chat,branch:v?.bid,persona:i?.personaKey};};
const host=createHost(getContext,ConnectionManagerRequestService,worldInfo,{logs,scope:()=>logScope(),trace:()=>analysisController?.trace});
let legacyStorage;try{legacyStorage=localStorage;}catch{}
const storage=await new ServerStorage({headers:()=>getContext().getRequestHeaders(),legacy:legacyStorage,logs}).init();
const store=new Store(storage,{compactConfirmed:true});
const settings=()=>store.data.settings;
const outputGuard=installOutputGuard(getContext,{isEnabled:()=>settings().enabled});
const engine=new Engine(store,(system,data,signal,profileId,trace)=>host.request(profileId,system,data,signal,'scene',trace),(data,signal,profileId,trace)=>host.request(profileId,OUTFIT_ITEMS,data,signal,'items',trace));
let manualRead=null;
let analysisController=null,backgroundTask='',deferredRead=false,deferredForce=false,revision=0,timer=null,prepared=null,pending=false,injectionError='',runningRead=null,readId=0,generating=false,generationStopped=false,messageView=null;
const cancel=()=>{runningRead?.trace?.finish('cancelled','진행 중 판독 취소');analysisController?.trace?.finish('cancelled','진행 중 작업 취소');revision++;readId++;engine.cancel();analysisController?.abort();analysisController=null;backgroundTask='';deferredRead=false;deferredForce=false;runningRead=null;pending=false;prepared=null;clearTimeout(timer);timer=null;ui.toast(false);};
function startTask(label,{notify=true}={}){
 if(analysisController)throw Error('진행 중인 작업이 있습니다. 창을 닫고 채팅하면서 기다릴 수 있습니다.');
 const catchUp=!!runningRead||!!timer;cancel();deferredRead=catchUp;
 const controller=new AbortController();controller.trace=logs.start('task',{...logScope(),label,profileId:settings().profileId});analysisController=controller;backgroundTask=label;if(notify)ui.toast(true);ui.refresh();return controller;
}
function finishTask(controller){if(analysisController!==controller)return;controller.trace?.finish('completed','작업·서버 저장 완료');analysisController=null;backgroundTask='';ui.toast(false);ui.refresh();if(deferredRead)schedule();}
const current=()=>{const i=host.identity();if(!i)return null;const pair=store.find(i.id,i.chat);return pair?{i,bid:pair[0],b:pair[1]}:null;};
const sameIdentity=expected=>{const actual=host.identity();return !!expected&&actual?.id===expected.id&&actual.chat===expected.chat&&actual.personaKey===expected.personaKey;};
const restoreActive=(reconcile=true)=>{const v=current();if(!v)return;const messages=host.messages();if(reconcile)reconcileDisplay(v.b,v.i.chat,messages,1);restoreBranchForMessages(v.b,messages,v.i.chat);};
const state=()=>{const v=current(),timeline=v&&trustedTimeline(v.b,host.messages(),v.i.chat);return {identity:host.identity(),character:host.identity()?store.character(host.identity().id):null,branch:v?.b,bid:v?.bid,outfitReady:!!timeline,outfitDetached:!!timeline?.detached,settings:settings(),injectionError,pending:pending||!!manualRead,generating,backgroundTask,storageStatus:storage.status,storageCharacterFile:storage.characterPath(host.identity()?.id),legacyAvailable:storage.legacyAvailable};};
async function read(chat=host.context().chat,force=false){
 if(!settings().enabled)return null;
 const expected=host.identity(),intent=readId,trace=logs.start('scene',{...logScope(),trigger:force?'manual':'auto',turns:settings().chatTurns,newItems:settings().newItems,profileId:settings().profileId});
 try{await storage.pull();}catch(error){trace.fail(error,'storage-pull');throw error;}
 if(intent!==readId||!sameIdentity(expected)||chat!==host.context().chat||(!force&&generationStopped)){trace.finish('cancelled','서버 확인 중 판독 취소');return null;}
 const v=current();if(!settings().enabled||!v||v.b.suspended){trace.finish('skipped','비활성 또는 연결된 브랜치 없음');return v?.b.current||null;}
 if(generating||analysisController){trace.finish('deferred','생성·작업 완료 후 판독 대기');deferredRead=true;deferredForce ||=force;return v.b.current;}
 if(v.b.personaKey&&v.b.personaKey!==v.i.personaKey){const error=Error('페르소나가 변경되었습니다. 새 브랜치를 만들어 분석하세요.');trace.fail(error,'identity');throw error;}
 const messages=host.messages(chat),messageKey=prefixKeys(messages).at(-1)||'root';
 const key=JSON.stringify([v.i.id,v.bid,messageKey,settings().chatTurns,settings().profileId]);
 if(runningRead?.key===key){trace.finish('deduplicated','진행 중인 같은 판독 사용');return runningRead.promise;}
 const id=++readId;
 const promise=(async()=>{
  try{
   if(!messages.length){engine.cancel();restoreActive();return v.b.current;}
   return await engine.read(v.i.id,v.bid,messages,{recordLimit:1,force,gate:false,system:SCENE,profileId:settings().profileId,chatId:v.i.chat,trace,names:{character:v.i.name,persona:v.i.userName},isCurrent:()=>sameIdentity(v.i)&&current()?.b===v.b&&(prefixKeys(host.messages()).at(-1)||'root')===messageKey,onRequest:()=>{pending=true;ui.toast(true);ui.refresh();}});
  }catch(error){trace.fail(error,'read');throw error;}finally{try{await storage.flush();trace.finish(trace.decision||'unchanged','판독·서버 저장 완료');}catch(error){trace.fail(error,'storage');throw error;}finally{if(id===readId){runningRead=null;pending=false;ui.toast(false);ui.refresh();}}}
 })();
 runningRead={id,key,messageKey,promise,trace};return promise;
}
function readCurrent(){
 if(manualRead||runningRead){stopReader();manualRead=null;ui.refresh();return Promise.resolve(null);}
 if(!settings().enabled)throw Error('설정에서 사용함을 켜세요.');
 const v=current();if(!v)throw Error('취향을 먼저 분석하거나 브랜치를 연결하세요.');
 if(generating||analysisController)return Promise.resolve(null);
 v.b.suspended=false;
 manualRead=read(undefined,true).finally(()=>{manualRead=null;ui.refresh();});ui.refresh();return manualRead;
}
async function analyze(selection){
 const expected=host.identity();await storage.pull();
 if(!sameIdentity(expected))throw Error('채팅이나 페르소나가 바뀌었습니다. 분석 대상을 다시 선택하세요.');
 const targets=selection?.targets||[];
 if(targets.length!==1||!['character','persona'].includes(targets[0]))throw Error('분석할 대상을 먼저 선택하세요.');
 const who=targets[0],sources=selection.sources?.[who];
 if(!sources?.sheet?.source&&!sources?.lore?.length)throw Error('선택한 대상의 시트나 로어북 엔트리를 먼저 가져오세요.');
 const i=host.identity();if(!i)throw Error('개별 캐릭터 채팅을 먼저 여세요.');
 const profileId=settings().profileId,controller=startTask('취향 분석 중'),signal=controller.signal,rev=revision,epoch=store.epoch;
 try{
  const existing=current()?.b;
  if(existing?.personaKey&&existing.personaKey!==i.personaKey)throw Error('페르소나가 변경되었습니다. 새 브랜치에서 분석해 주세요.');
  const oldProfile=existing?.profiles[who],existingWardrobe=existing?ownedItems(existing,who):[],targetsByCategory=wardrobeTargets(settings());
  const data={targets:[who],sources:{[who]:sources},fixedOutfit:settings().fixed,wardrobeTargets:targetsByCategory,existingWardrobe};
  const raw=await host.request(profileId,ANALYSIS,data,signal,'analysis');
  if(signal.aborted||rev!==revision||epoch!==store.epoch||host.identity()?.id!==i.id||host.identity()?.chat!==i.chat||host.identity()?.personaKey!==i.personaKey)return false;
  if(!raw[who])throw Error('선택한 대상의 분석 결과가 빠져 있습니다. 다시 분석해 주세요.');
  requireEnglishProfile(raw[who]);
  const result=normalizeProfile({[who]:raw[who]})[who];requireKoreanLabels(result.wardrobe);
  for(const [key,field] of Object.entries(oldProfile?.fields||{}))if(field.locked)result.fields[key]=clone(field);
  result.wardrobe=composeWardrobe(existingWardrobe,result.wardrobe,targetsByCategory);
  const missing=wardrobeDeficits(result,targetsByCategory);
  if(Object.keys(missing).length){
   const fill=await host.request(profileId,WARDROBE_FILL,{target:who,profile:result,sources,existingWardrobe:result.wardrobe,wardrobeTargets:targetsByCategory,missingByCategory:missing},signal,'analysis');
   const additions=normalizeProfile({[who]:{wardrobe:fill.wardrobe,wardrobeExceptions:fill.wardrobeExceptions}})[who];requireKoreanLabels(additions.wardrobe);
   const allowed=new Set(Object.keys(missing).map(key=>({top:'상의',bottom:'하의',outerwear:'겉옷',footwear:'신발'})[key]));
   if(additions.wardrobe.some(item=>!allowed.has(item.category)))throw Error('옷장 보완 응답에 요청하지 않은 종류가 포함됐습니다. 기존 옷장은 유지됩니다.');
   result.wardrobe=composeWardrobe(existingWardrobe,mergeWardrobe(result.wardrobe,additions.wardrobe),targetsByCategory);
   Object.assign(result.wardrobeExceptions,additions.wardrobeExceptions);
   if(Object.keys(wardrobeDeficits(result,targetsByCategory)).length)throw Error('모델이 카테고리별 옷장 구성을 완성하지 못했습니다. 기존 데이터는 유지됩니다. 다시 분석해 주세요.');
  }
  if(signal.aborted||rev!==revision||epoch!==store.epoch||host.identity()?.id!==i.id||host.identity()?.chat!==i.chat||host.identity()?.personaKey!==i.personaKey)return false;
  const c=store.createCharacter(i.id,i.name);
  let v=current();
  if(!v){const bid=store.createBranch(i.id,'기본 스토리');store.bind(i.id,bid,i.chat);v=current();}
  v.b.profiles[who]=result;
  if(v.b.reportTranslations)delete v.b.reportTranslations[who];
  // First analysis establishes a reusable base; later story changes stay in their branch.
  if(!c.profiles[who]){c.profiles[who]=clone(result);if(who==='persona')c.personaKey=i.personaKey;}
  const previous=v.b.analysisSources||{targets:[],selected:{}};
  v.b.analysisSources={targets:[...new Set([...previous.targets,who])],selected:{...previous.selected,[who]:(sources.lore||[]).map(x=>JSON.stringify([x.book,String(x.uid)]))}};
  v.b.personaKey=i.personaKey;v.b.suspended=false;
  store.save();await storage.flush();ui.refresh();return true;
 }catch(error){controller.trace?.fail(error,'apply');throw error;}finally{finishTask(controller);}
}
async function refillWardrobe(who,categoryId='all'){
 const expected=current();await storage.pull();
 const v=current(),categories=categoryId==='all'?WARDROBE_TABS:WARDROBE_TABS.filter(t=>t.id===categoryId);
 if(!v||!expected||v.bid!==expected.bid||v.i.id!==expected.i.id||v.i.chat!==expected.i.chat)throw Error('채팅이나 브랜치가 바뀌었습니다. 옷장을 다시 여세요.');
 if(!['character','persona'].includes(who)||!categories.length||!v.b.profiles[who])throw Error('선택한 인물의 취향을 먼저 분석하세요.');
 if(v.b.personaKey&&v.b.personaKey!==v.i.personaKey)throw Error('페르소나가 변경되었습니다. 새 브랜치를 만들어 분석하세요.');
 const profileId=settings().profileId,controller=startTask('옷장 생성 중'),signal=controller.signal,rev=revision,epoch=store.epoch,processedKeys=[...v.b.keys];
 const valid=()=>!signal.aborted&&rev===revision&&epoch===store.epoch&&current()?.b===v.b&&host.identity()?.id===v.i.id&&host.identity()?.chat===v.i.chat&&host.identity()?.personaKey===v.i.personaKey;
 try{
  const profile=clone(v.b.profiles[who]);delete profile.wardrobe;
  const targets=wardrobeTargets(settings()),targetCount=targets[categoryId]??null,idPrefix='stock-'+globalThis.crypto.getRandomValues(new Uint32Array(2)).join('-')+'-';
  const selected=new Set(categories.map(t=>t.category)),scopedTargets=categoryId==='all'?targets:targetCount?{[categoryId]:targetCount}:{};
  const wornIds=new Set(v.b.current.people[who].items.map(i=>i.id)),retained=ownedItems(v.b,who).filter(i=>selected.has(i.category)&&wornIds.has(i.id)),retainedItems=missingLabels(retained);
  const previousDesigns=ownedItems(v.b,who).filter(i=>selected.has(i.category)).map(({name,color,brand})=>({name,color,brand}));
  const raw=await host.request(profileId,WARDROBE_REBUILD,{target:who,category:categoryId,targetCount,wardrobeTargets:scopedTargets,profile,previousDesigns,retainedItems,idPrefix,fixedOutfit:settings().fixed},signal,'analysis');
  if(!valid())return false;
  const result=normalizeProfile({[who]:{wardrobe:raw.wardrobe,wardrobeExceptions:raw.wardrobeExceptions}})[who];requireKoreanLabels(result.wardrobe);
  if(result.wardrobe.some(i=>!selected.has(i.category)||!i.available))throw Error('요청한 카테고리와 다른 옷이 반환됐습니다. 기존 목록은 유지됩니다.');
  result.wardrobe=result.wardrobe.map((item,n)=>({...item,id:idPrefix+n}));
  result.wardrobe=composeWardrobe([],result.wardrobe,targets);
  const missing=wardrobeDeficits(result,scopedTargets);
  if(Object.keys(missing).length){
   const fill=await host.request(profileId,WARDROBE_FILL,{target:who,profile,existingWardrobe:result.wardrobe,wardrobeTargets:scopedTargets,missingByCategory:missing,idPrefix},signal,'analysis');
   if(!valid())return false;
   const additions=normalizeProfile({[who]:{wardrobe:fill.wardrobe,wardrobeExceptions:fill.wardrobeExceptions}})[who];requireKoreanLabels(additions.wardrobe);
   const allowed=new Set(WARDROBE_TABS.filter(t=>Object.hasOwn(missing,t.id)).map(t=>t.category));
   if(additions.wardrobe.some(i=>!allowed.has(i.category)||!i.available))throw Error('요청한 카테고리와 다른 옷이 반환됐습니다. 기존 목록은 유지됩니다.');
   const offset=result.wardrobe.length;result.wardrobe=composeWardrobe([],mergeWardrobe(result.wardrobe,additions.wardrobe.map((item,n)=>({...item,id:idPrefix+(offset+n)}))),targets);
   Object.assign(result.wardrobeExceptions,additions.wardrobeExceptions);
  }
  if(Object.keys(wardrobeDeficits(result,scopedTargets)).length||(!Object.keys(scopedTargets).length&&!result.wardrobe.length&&!String(raw.emptyReason||'').trim()))throw Error('모델이 옷장 목록을 완성하지 못했습니다. 기존 목록은 유지됩니다.');
  let completed=completeLabels(retained,Array.isArray(raw.labelUpdates)?raw.labelUpdates:[]);
  if(missingLabels(completed).length){
   const repair=await host.request(profileId,WARDROBE_LABELS,{retainedItems:missingLabels(completed)},signal,'analysis');
   if(!valid())return false;
   completed=completeLabels(completed,Array.isArray(repair.labelUpdates)?repair.labelUpdates:[]);
  }
  requireKoreanLabels(completed);
  if(!valid())return false;
  applyLabels(v.b,who,completed);
  v.b.outfitMemory??=memoryFromStates([v.b.base,...v.b.history,v.b.current]);
  for(const category of categories)replaceWardrobeCategory(v.b,who,category.category,result.wardrobe.filter(i=>i.category===category.category),result.wardrobeExceptions[category.id]);
  // Rebase only at the last processed turn; RP written during generation still needs reading.
  v.b.keys=processedKeys;
  store.save();await storage.flush();ui.refresh();return true;
 }catch(error){controller.trace?.fail(error,'apply');throw error;}finally{finishTask(controller);}
}
async function translateProfile(who,profile){
 const expected=host.identity();await storage.pull();
 if(!sameIdentity(expected))throw Error('채팅이나 페르소나가 바뀌었습니다. 보고서를 다시 여세요.');
 const v=current(),signature=hash(JSON.stringify(profile.fields));
 if(!v||hash(JSON.stringify(v.b.profiles[who]?.fields))!==signature)throw Error('보고서 원문이 바뀌었습니다. 저장된 보고서를 다시 여세요.');
 const profileId=settings().profileId,controller=startTask('취향 번역 중'),rev=revision,epoch=store.epoch;
 try{
  const translated=await translateReport(profile,(system,data,signal)=>host.request(profileId,system,data,signal,'translation'),controller.signal);
  if(controller.signal.aborted||rev!==revision||epoch!==store.epoch||current()?.b!==v.b||host.identity()?.personaKey!==v.i.personaKey||hash(JSON.stringify(v.b.profiles[who]?.fields))!==signature)return null;
  v.b.reportTranslations??={};v.b.reportTranslations[who]={signature,fields:Object.fromEntries(Object.entries(translated.fields).map(([key,field])=>[key,{value:field.value,evidence:field.evidence}])),language:'ko'};
  store.save();await storage.flush();return translated;
 }catch(error){controller.trace?.fail(error,'apply');throw error;}finally{finishTask(controller);}
}
async function cleanup(){
 if(generating||analysisController||runningRead)throw Error('채팅 생성·의상 작업이 끝난 뒤 정리해 주세요.');
 const controller=startTask('불필요한 데이터 정리 중',{notify:false}),context=host.context(),identity=host.identity(),chat=context.chat;
 try{
  const result=await storage.cleanup();if(controller.signal.aborted)return {cancelled:true};
  const displayRemoved=current()?pruneDisplayChat(current().b,current().i.chat,host.context().chat,1):0;
  const compact=compactStoredData(store.data);if(compact.total||displayRemoved){store.data=compact.data;store.save();await storage.flush();}
  if(controller.signal.aborted)return {cancelled:true};
  const sameChat=host.context().chat===chat&&host.identity()?.id===identity?.id&&host.identity()?.chat===identity?.chat;
  const messages=!generating&&sameChat?await sanitizeSavedOutputs(getContext,{report:true,onlyInternal:true}):{messages:0,swipes:0};
  ui.refresh();return {...result,records:compact.total+displayRemoved,messages:messages.messages,swipes:messages.swipes,chatSkipped:generating||!sameChat};
 }catch(error){controller.trace?.fail(error,'apply');throw error;}finally{finishTask(controller);}
}
async function newBranch(mode,name,bid){
 const expected=host.identity();await storage.pull();
 if(!sameIdentity(expected))throw Error('채팅이나 페르소나가 바뀌었습니다. 브랜치를 다시 선택하세요.');
 cancel();const i=host.identity();
 if(!i)throw Error('캐릭터 채팅을 여세요.');
 const character=store.character(i.id);if(!character)throw Error('취향 분석을 먼저 실행하세요.');
 restoreActive();
 let target=bid;
 if(mode==='existing'){
  const branch=store.branch(i.id,bid);if(!branch)throw Error('연결할 브랜치를 찾을 수 없습니다.');
  if(branch.personaKey&&branch.personaKey!==i.personaKey)throw Error('이 브랜치의 페르소나가 다릅니다. 새 브랜치를 만들어 분석하세요.');
 }else{
  target=store.createBranch(i.id,name,mode==='copy'?current()?.bid:null);
  const branch=store.branch(i.id,target);
  if(branch.personaKey!==i.personaKey){
   delete branch.profiles.persona;delete branch.reportTranslations.persona;
   branch.analysisSources.targets=branch.analysisSources.targets.filter(who=>who!=='persona');delete branch.analysisSources.selected.persona;
   for(const state of [branch.current,branch.base]){state.people.persona={nude:false,items:[]};}
   branch.extra.persona=[];branch.baseExtra.persona=[];
   for(const memory of [branch.outfitMemory,branch.baseMemory])memory.persona={lastDressed:[],beforeUndress:[]};
  }
 }
 store.bind(i.id,target,i.chat);store.branch(i.id,target).personaKey=i.personaKey;restoreActive();store.save();ui.refresh();
}
const ui=createUI({base:new URL('.',import.meta.url),state,refreshViews:()=>messageView?.refresh(),profiles:()=>host.profiles(),sheet:kind=>host.sheet(kind),lore:kind=>host.lore(kind),analyze,refillWardrobe,read:readCurrent,newBranch,
 logs,logError:error=>logs.error(error,logScope()),flush:()=>storage.flush(),retryStorage:()=>storage.retry(),importLegacy:()=>storage.importLegacy(),cleanup,
 translateProfile,
 async intervene(requests){
  if(!settings().enabled)throw Error('설정에서 사용함을 켜세요.');
  const expected=current(),requestedKey=prefixKeys(host.messages()).at(-1);await storage.pull();
  const v=current();if(!expected||!v||!sameIdentity(expected.i)||v.bid!==expected.bid||v.b.suspended||v.b.personaKey&&v.b.personaKey!==v.i.personaKey)throw Error('현재 채팅의 착장 브랜치를 확인하세요.');
  if(generating||analysisController)throw Error('진행 중인 작업이 끝난 뒤 다시 시도하세요.');
  const messages=host.messages(),key=prefixKeys(messages).at(-1);
  if(!key)throw Error('현재 채팅에 먼저 답변이 필요해요.');
  if(key!==requestedKey)throw Error('채팅이 바뀌었어요. 착장을 확인하고 다시 적용하세요.');
  const controller=startTask('참견한 착장 적용');
  try{
   const result=await engine.read(v.i.id,v.bid,messages,{recordLimit:1,force:true,system:INTERVENTION,intervention:requests,chatId:v.i.chat,profileId:settings().profileId,trace:controller.trace,isCurrent:()=>!controller.signal.aborted&&sameIdentity(v.i)&&current()?.b===v.b&&prefixKeys(host.messages()).at(-1)===key});
   await storage.flush();return result;
  }catch(error){controller.trace?.fail(error,'intervention');throw error;}
  finally{finishTask(controller);}
 },
 saveReportTranslation(who,source,translated,language){const v=current();if(!v||hash(JSON.stringify(v.b.profiles[who]?.fields))!==hash(JSON.stringify(source.fields)))return;v.b.reportTranslations??={};if(translated)v.b.reportTranslations[who]={signature:hash(JSON.stringify(source.fields)),fields:Object.fromEntries(Object.entries(translated.fields).map(([key,field])=>[key,{value:field.value,evidence:field.evidence}])),language};else if(v.b.reportTranslations[who])v.b.reportTranslations[who].language=language;store.save();},
 updateSettings(patch){if(Object.keys(patch).some(key=>!['mascot','mascotPosition','mascotPositions','mascotLocked','mascotSize','profileId','displayMode','outfitStyle','brands'].includes(key)))cancel();if(Object.hasOwn(patch,'enabled')){if(patch.enabled)outputGuard.install?.();else outputGuard.remove();}Object.assign(settings(),patch);store.save();ui.refresh();},
 saveProfiles(profiles){cancel();const v=current();if(!v)return;v.b.profiles=profiles;for(const who of ['character','persona'])if(v.b.reportTranslations?.[who]?.signature!==hash(JSON.stringify(profiles[who]?.fields)))delete v.b.reportTranslations?.[who];store.save();ui.refresh();},
 promote(){const v=current();if(!v)return;store.character(v.i.id).profiles=clone(v.b.profiles);store.character(v.i.id).personaKey=v.b.personaKey;store.save();},
 saveOutfit(people){cancel();const v=current();if(!v)return;saveManualOutfit(v.b,people,host.messages(),v.i.chat,1,{compactConfirmed:true});store.save();ui.refresh();},
 async testConnection(profileId=settings().profileId){return host.request(profileId,'Return only {"ok":true}.',{},new AbortController().signal,'test').then(x=>{if(x.ok!==true)throw Error('연결 확인 응답이 잘못되었습니다.');});},
 remove(kind,bid){cancel();const i=host.identity();if(kind==='all'){store.deleteAll();outputGuard.remove();}else if(i){if(kind==='chat')store.resetChat(i.id,i.chat);if(kind==='branch')store.deleteBranch(i.id,bid||current()?.bid);if(kind==='character')store.deleteCharacter(i.id);}ui.refresh();},
});
messageView=createMessageOutfits({base:new URL('.',import.meta.url),context:getContext,state,isInlineActive:()=>settings().enabled&&settings().displayMode==='inline',read:()=>readCurrent(),open:()=>ui.open(),error:error=>ui.error(error),saveView(message,prefix,patch){
 const v=current();if(!v)return;const saved=savedDisplay(v.b,v.i.chat,message,prefix);if(!saved)return;
 if(typeof patch.folded==='boolean')saved.record.folded=patch.folded;
 if(['character','persona'].includes(patch.tab))saved.record.tab=patch.tab;
 try{store.save();storage.flush().catch(error=>ui.error(error));}catch(error){ui.error(error);}
}});
// Main RP generation never waits for, or asks for output from, the wardrobe reader.
globalThis.kikkiClosetInterceptor=(_chat,_size,abort,type)=>{
 prepared=null;if(!settings().enabled||['quiet','impersonate'].includes(type))return;
 if(!outputGuard.safe()){ui.error('출력 차단을 위해 실리를 업데이트하거나 기본 Regex 확장을 켜주세요.');abort(true);return;}
 const v=current();if(!v||v.b.suspended)return;
 if(v.b.personaKey&&v.b.personaKey!==v.i.personaKey){ui.error('페르소나가 변경되었습니다. 새 브랜치를 만들어 분석하세요.');return;}
 let messages=host.messages();
 if(['swipe','regenerate'].includes(type)&&messages.at(-1)?.role==='character')messages=messages.slice(0,-1);
 const snapshot=savedOutfitForMessages(v.b,messages,v.i.chat);
 prepared={revision,character:v.i.id,chat:v.i.chat,type,key:prefixKeys(messages).at(-1)||'root',content:outfitPrompt(snapshot)};
};
await registerOutfitMacro(getContext,()=>{const v=current();return settings().enabled&&v&&!v.b.suspended&&(!v.b.personaKey||v.b.personaKey===v.i.personaKey)?outfitPrompt(savedOutfitForMessages(v.b,host.messages(),v.i.chat)):null;});
const {eventSource,eventTypes}=host.context();
for(const key of ['CONNECTION_PROFILE_CREATED','CONNECTION_PROFILE_UPDATED','CONNECTION_PROFILE_DELETED'])if(eventTypes[key])eventSource.on(eventTypes[key],()=>ui.refreshConnectionProfiles());
window.addEventListener('focus',()=>ui.refreshConnectionProfiles());
function outgoing(payload,dryRun){if(dryRun)return;const i=host.identity();let messages=host.messages();if(['swipe','regenerate'].includes(prepared?.type)&&messages.at(-1)?.role==='character')messages=messages.slice(0,-1);const valid=prepared&&prepared.revision===revision&&prepared.character===i?.id&&prepared.chat===i?.chat&&prepared.key===(prefixKeys(messages).at(-1)||'root');const content=settings().enabled&&valid?prepared.content:'';const r=injectPayload(payload,content,settings().enabled);injectionError=settings().enabled?(r.malformed?'착장 태그 짝을 확인하세요.':content&&!r.found?'모델 입력에 {{kikki_outfit}} 매크로가 없습니다. 주입 위치를 확인하세요.':''):'';ui.refresh();}
if(eventTypes.GENERATE_AFTER_DATA)eventSource.on(eventTypes.GENERATE_AFTER_DATA,outgoing);
const schedule=()=>{
 if(!settings().enabled||(!settings().auto&&!deferredForce))return;
 if(generating||analysisController){deferredRead=true;return;}
 const messageKey=prefixKeys(host.messages()).at(-1)||'root';
 if(runningRead&&runningRead.messageKey!==messageKey){engine.cancel();readId++;runningRead=null;pending=false;ui.toast(false);}
 clearTimeout(timer);timer=setTimeout(()=>{timer=null;if(generating||analysisController){deferredRead=true;return;}const force=deferredForce;deferredRead=false;deferredForce=false;read(undefined,force).catch(e=>{if(e.name!=='AbortError')ui.error(e);});},300);
};
if(eventTypes.GENERATION_STARTED)eventSource.on(eventTypes.GENERATION_STARTED,(type,_options,dryRun)=>{
 if(dryRun||['quiet','impersonate'].includes(type))return;generationStopped=false;generating=true;if(!settings().enabled)return;if(runningRead){stopReader();deferredRead=true;}if(timer)deferredRead=true;clearTimeout(timer);timer=null;
});
function stopReader(){runningRead?.trace?.finish('cancelled','판독 취소 · 채팅/생성 변경');engine.cancel();readId++;runningRead=null;pending=false;prepared=null;clearTimeout(timer);timer=null;ui.toast(false);}
// Structural edits invalidate reply links, preserve the latest baseline and cancel old work.
function changedChat(){
 if(!settings().enabled)return;
 const v=current();if(!v)return;
 const key=prefixKeys(host.messages()).at(-1)||'root';
 const trusted=trustedTimeline(v.b,host.messages(),v.i.chat);
 if(!trusted||trusted.detached||runningRead&&runningRead.messageKey!==key)stopReader();
 if(!trusted||trusted.detached){deferredRead=false;deferredForce=false;}
 prepared=null;restoreActive();ui.refresh();
}
for(const key of ['MESSAGE_SWIPED','MESSAGE_EDITED','MESSAGE_UPDATED','MESSAGE_DELETED','MESSAGE_SWIPE_DELETED'])if(eventTypes[key])eventSource.on(eventTypes[key],()=>{changedChat();});
if(eventTypes.MESSAGE_RECEIVED)eventSource.on(eventTypes.MESSAGE_RECEIVED,async()=>{
 if(!settings().enabled)return;
 const identity=host.identity();await sanitizeSavedOutputs(getContext,{onlyInternal:true});if(!sameIdentity(identity))return;
 changedChat();if(generationStopped)return;if(!generating)schedule();else deferredRead=true;
});
if(eventTypes.GENERATION_ENDED)eventSource.on(eventTypes.GENERATION_ENDED,()=>{generating=false;if(!settings().enabled)return;changedChat();if(!generationStopped)schedule();});
if(eventTypes.GENERATION_STOPPED)eventSource.on(eventTypes.GENERATION_STOPPED,()=>{generationStopped=true;generating=false;if(!settings().enabled)return;stopReader();deferredRead=false;deferredForce=false;changedChat();});
if(eventTypes.CHAT_CHANGED)eventSource.on(eventTypes.CHAT_CHANGED,()=>{generationStopped=false;generating=false;cancel();if(settings().enabled)restoreActive();ui.refresh();});
if(eventTypes.CHAT_DELETED)eventSource.on(eventTypes.CHAT_DELETED,name=>{cancel();const i=host.identity();if(i)store.deleteChat(i.id,String(name).replace(/\.jsonl$/,''));ui.refresh();});
if(eventTypes.CHAT_RENAMED)eventSource.on(eventTypes.CHAT_RENAMED,data=>{cancel();const id=String(data?.avatarId||host.identity()?.id||'');const c=store.character(id);if(c){const old=String(data?.oldFileName||'').replace(/\.jsonl$/,'');const fresh=String(data?.newFileName||'').replace(/\.jsonl$/,'');for(const b of Object.values(c.branches)){b.links=b.links.map(x=>x===old?fresh:x);if(Object.hasOwn(b.currentByChat||{},old)){b.currentByChat[fresh]=b.currentByChat[old];delete b.currentByChat[old];}if(b.display?.heads?.[old]){b.display.heads[fresh]=b.display.heads[old];delete b.display.heads[old];}if(b.display?.chats?.[old]){b.display.chats[fresh]=b.display.chats[old];delete b.display.chats[old];}}store.save();}ui.refresh();});
// Remote updates can be ahead of the local ST chat. Viewing them must not prune or rewrite the remote timeline.
storage.onChange=()=>{cancel();store.invalidate();store.data=store.load();restoreActive(false);if(settings().enabled)outputGuard.install?.();else outputGuard.remove();ui.remoteRefresh();};
storage.onStatus=()=>ui.storageStatus();
let syncing=false;
async function syncFromServer(){if(!settings().enabled||syncing||document.hidden)return;syncing=true;try{await storage.pull();}catch(error){storage.notify(error.message);}finally{syncing=false;}}
window.addEventListener('focus',syncFromServer);
window.addEventListener('pageshow',syncFromServer);
document.addEventListener('visibilitychange',syncFromServer);
setInterval(syncFromServer,15000);
window.addEventListener('beforeunload',event=>{if(storage.job||storage.pending!==undefined){event.preventDefault();event.returnValue='';}});
// Hide/unhide has no dedicated event in some ST versions. Compare actual context on the next generation.
const chatElement=document.querySelector('#chat');
if(chatElement)new MutationObserver(changes=>{if(settings().enabled&&changes.some(c=>c.type==='attributes'))changedChat();}).observe(chatElement,{subtree:true,attributes:true,attributeFilter:['is_system','is_hidden']});
restoreActive();
ui.mount();
messageView.mount();
if(storage.error)ui.error(storage.error.message);
