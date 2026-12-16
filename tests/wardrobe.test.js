import test from 'node:test';
import assert from 'node:assert/strict';
import {wardrobeLevels,wardrobeTargets,wardrobeDeficits,ownedItems,composeWardrobe,replaceWardrobeCategory,requireKoreanLabels,mergeWardrobe,missingLabels,completeLabels,applyLabels,detectGenre,categoryLabel,wardrobeTabsFor,itemTraits,underwearSlot,matchingGroup} from '../wardrobe.js';
import {Store,KEY,emptyState,Engine,memoryFromStates,updateOutfitMemory,outfitInjection,normalizeProfile,validateState,itemUiLabel,itemUiBrand} from '../core.js';
import {needsOutfitRead} from '../scene-gate.js';
import {SCENE,ANALYSIS,WARDROBE_FILL} from '../prompts.js';
const garment=(id,category,name=id)=>({id,category,name,color:'navy',features:['cotton'],brand:'UNIQLO',available:true});
const shirt=garment('shirt','상의'),pants=garment('pants','하의'),shoe=garment('shoe','신발'),outfit=()=>{const s=emptyState();s.people.character.items=[shirt,pants,shoe];return s;};
const m=(id,content,swipe=0)=>({id:String(id),role:'character',content,swipe});
test('이전 전체 옷장 크기를 카테고리별 구성으로 이전하며 옷은 삭제하지 않음',()=>{
 const legacy={version:1,settings:{wardrobeSize:10},characters:{c:{profiles:{character:{wardrobe:[shirt]}},branches:{}}}};
 const s=new Store({getItem:()=>JSON.stringify(legacy)});assert.equal(s.data.settings.wardrobeLevel,'low');assert.equal(Object.hasOwn(s.data.settings,'wardrobeLevels'),false);assert.equal(Object.hasOwn(s.data.settings,'wardrobeSize'),false);assert.equal(s.character('c').profiles.character.wardrobe[0].id,'shirt');
 assert.deepEqual(wardrobeTargets({wardrobeLevels:{top:'high',bottom:'low',outerwear:'medium',footwear:'high'}}),{top:10,bottom:3,outerwear:3,footwear:5});assert.equal(wardrobeLevels({wardrobeSize:24}).top,'high');
});
test('부족 수량은 주요 의류만 세며 양말·벨트와 명시적 예외는 할당량을 채우지 않음',()=>{
 const p={wardrobe:[shirt,{...shirt,id:'duplicate'},garment('belt','소품'),garment('socks','속옷')],wardrobeExceptions:{outerwear:'The setting prohibits outerwear.'}};
 assert.deepEqual(wardrobeDeficits(p,{top:4,bottom:3,outerwear:1,footwear:2}),{top:3,bottom:3,footwear:2});
});
test('생성 목표보다 많은 새 옷은 초기 구성에서 제외하지만 이미 보유한 옷과 지원 품목은 유지',()=>{
 const newTops=Array.from({length:10},(_,i)=>garment('top'+i,'상의'));
 const result=composeWardrobe([shirt],newTops.concat(garment('belt','소품')),{top:4,bottom:3,outerwear:1,footwear:2});assert.equal(result.filter(i=>i.category==='상의').length,4);assert.ok(result.some(i=>i.id==='belt'));
 assert.equal(composeWardrobe(newTops,[],{top:4,bottom:3,outerwear:1,footwear:2}).length,10);
});
test('옷장 목록은 프로필·추가 옷·현재 옷을 합치고 같은 ID 브랜드 보완은 한 항목으로 표시',()=>{
 const branch={profiles:{character:{wardrobe:[shirt,shoe]}},extra:{character:[{...shoe,brand:'CONVERSE'}]},current:outfit()};
 // Current worn metadata matches the latest state and takes precedence.
 branch.current.people.character.items=[shirt,{...shoe,brand:'CONVERSE'},pants];const items=ownedItems(branch,'character');assert.equal(items.length,3);assert.equal(items.find(i=>i.id==='shoe').brand,'CONVERSE');
});
test('간접 이동·활동 종료를 판독하되 일반 대화는 건너뜀',()=>{
 for(const narrative of ['둘은 자리를 옮겼다.','그들은 로비로 내려갔다.','방을 나와 식당으로 향했다.','관계를 마치고 휴식을 취했다.','They walked downstairs.','They moved into the dining room.','She got out of bed.'])assert.equal(needsOutfitRead([m(0,'Naked in the bedroom.'),m(1,narrative)],1),true,narrative);
 assert.equal(needsOutfitRead([m(0,'At home.'),m(1,'He smiles and answers.')],1),false);
});
test('부분 탈의와 완전 탈의 뒤에도 처음 벗기 전 착장을 인물별로 기억',()=>{
 const dressed=outfit(),partial=emptyState(),nude=emptyState();partial.people.character.items=[pants,shoe];nude.people.character.nude=true;
 let memory=memoryFromStates([dressed]);memory=updateOutfitMemory(memory,dressed,partial);memory=updateOutfitMemory(memory,partial,nude);
 assert.deepEqual(memory.character.beforeUndress,['shirt','pants','shoe']);assert.deepEqual(memory.persona.beforeUndress,[]);
 const dress=emptyState();dress.people.persona.items=[garment('dress','상의','midi dress')];assert.equal(memoryFromStates([dress]).persona.lastDressed[0],'dress');
});
test('탈의 뒤 재착용은 코드가 기억에서 복구하고 판독 모델에 옷장/기억을 보내지 않는다',async()=>{
 const s=new Store({getItem:()=>null,setItem(){},removeItem(){}});s.createCharacter('c','C');const bid=s.createBranch('c','B'),b=s.branch('c',bid);b.profiles.character={wardrobe:[shirt,pants,shoe]};b.base=outfit();b.current=outfit();b.baseMemory=memoryFromStates([b.base]);let received;
 const e=new Engine(s,async(_system,data)=>{received=data;const undress=data.messages.at(-1)?.content==='옷을 벗었다.';return {changes:{character:undress?{actions:[{op:'nude'}]}:{context:{location:'outside',space:'public',phase:'outdoors'}}}};},async()=>({newItems:{character:[{id:'briefs',name:'briefs',category:'속옷',brand:'UNIQLO',labelKo:'검정 팬티',brandKo:'유니클로'}]}}));
 const messages=[m(0,'옷을 벗었다.')];await e.read('c',bid,messages,{gate:true});assert.equal(b.current.people.character.nude,true);messages.push(m(1,'둘은 로비로 내려갔다.'));await e.read('c',bid,messages,{gate:true});assert.equal(received.outfitMemory,undefined);assert.equal(received.wardrobes,undefined);assert.equal(b.current.people.character.nude,false);assert.ok(b.current.people.character.items.some(i=>i.id==='shirt'));
 messages[1]=m(1,'그는 미소 지었다.',1);await e.read('c',bid,messages,{gate:true});assert.equal(b.current.people.character.nude,true);assert.deepEqual(b.outfitMemory.character.beforeUndress,['shirt','pants','shoe']);
 s.bind('c',bid,'chat');s.resetChat('c','chat');assert.deepEqual(b.outfitMemory.character.beforeUndress,[]);
});
test('확장 판독만 이야기 우선 규칙을 받고 롤플 주입은 옷만 사용한다',()=>{
 assert.match(SCENE,/BOTH user input and roleplay output/);assert.match(SCENE,/Qualifying categories may include pregnancy/);assert.match(SCENE,/illness requiring clothing-related accommodation or care wear/);assert.match(SCENE,/Do not infer routine dressing actions/);assert.match(ANALYSIS,/wardrobeTargets/);assert.doesNotMatch(ANALYSIS,/wardrobeSize/);assert.match(WARDROBE_FILL,/missingByCategory/);
});

test('하나의 기본 옷장 구성으로 기존 카테고리별 수량 기준을 적용',()=>{
 assert.deepEqual(wardrobeTargets({wardrobeLevel:'low'}),{top:4,bottom:3,outerwear:1,footwear:2});
 assert.deepEqual(wardrobeTargets({wardrobeLevel:'medium'}),{top:7,bottom:5,outerwear:3,footwear:3});
 assert.deepEqual(wardrobeTargets({wardrobeLevel:'high'}),{top:10,bottom:7,outerwear:5,footwear:5});
 const s=new Store({getItem:()=>JSON.stringify({version:1,characters:{},settings:{wardrobeLevels:{top:'low',bottom:'medium',outerwear:'medium',footwear:'medium'}}})});assert.equal(s.data.settings.wardrobeLevel,'medium');
});
test('한 인물의 선택 종류만 새 목록으로 교체하고 현재 옷과 다른 인물은 보존',()=>{
 const s=new Store({getItem:()=>null,setItem(){}});s.createCharacter('c','C');const b=s.branch('c',s.createBranch('c','B'));
 const old=garment('old-top','상의'),extra=garment('extra-top','상의');b.profiles.character={fields:{},wardrobe:[shirt,old,pants,shoe]};b.profiles.persona={wardrobe:[garment('p-top','상의')]};b.current=outfit();b.extra.character=[extra];b.outfitMemory={character:{lastDressed:['shirt','pants','old-top'],beforeUndress:['old-top','extra-top']},persona:{lastDressed:[],beforeUndress:[]}};
 b.history=[outfit()];b.checkpoints={old:{state:outfit(),extra:{character:[extra]}}};
 const before=structuredClone(b.current),other=structuredClone(b.profiles.persona),fresh=garment('new-top','상의','polo shirt');replaceWardrobeCategory(b,'character','상의',[fresh]);
 assert.deepEqual(b.current,before);assert.deepEqual(b.profiles.persona,other);assert.deepEqual(b.profiles.character.wardrobe.map(i=>i.id),['pants','shoe','new-top']);assert.deepEqual(b.extra.character.map(i=>i.id),['shirt']);assert.deepEqual(b.checkpoints,{});assert.deepEqual(b.history,[]);assert.deepEqual(b.outfitMemory.character.beforeUndress,[]);assert.deepEqual(b.outfitMemory.character.lastDressed,['shirt','pants']);
 assert.ok(!JSON.stringify(b).includes('old-top'));assert.ok(!JSON.stringify(b).includes('extra-top'));
});

test('옷장 교체도 방별 최신 착장을 보존하며 폐기한 미착용 재고는 복원하지 않는다',()=>{
 const s=new Store({getItem:()=>null,setItem(){}});s.createCharacter('c','C');const b=s.branch('c',s.createBranch('c','B'));b.current=outfit();b.profiles.character={wardrobe:[shirt,pants,shoe]};
 const other=outfit(),old=garment('discarded','상의');other.people.character.items=[{...shirt,id:'other-worn'}];
 b.display.heads={a:{key:'a',stale:true},b:{key:'b',stale:false}};
 b.checkpoints={a:{state:structuredClone(b.current),extra:{character:[old],persona:[]},history:[],outfits:[]},b:{state:other,extra:{character:[old],persona:[]},history:[],outfits:[]},unused:{state:outfit()}};
 replaceWardrobeCategory(b,'character','상의',[garment('new','상의')]);
 assert.deepEqual(Object.keys(b.checkpoints),['a','b']);assert.equal(b.checkpoints.b.state.people.character.items[0].id,'other-worn');assert.deepEqual(b.checkpoints.b.extra.character.map(item=>item.id),['other-worn']);assert.doesNotMatch(JSON.stringify(b),/discarded/);
});
import {toModelData,fromModelData} from '../model-schema.js';
test('생성한 영어 의상과 한글 표시명은 같이 저장하고 모든 모델 요청·주입에서 표시명은 제외',()=>{
 const g={...garment('g','상의','Oxford shirt'),labelKo:'남색 옥스퍼드 셔츠',brandKo:'유니클로'};
 const profile=normalizeProfile({character:{wardrobe:[g]}}).character;assert.equal(profile.wardrobe[0].labelKo,g.labelKo);requireKoreanLabels(profile.wardrobe);
 const s=outfit();s.people.character.items=[g];const payload={profiles:{character:profile},wardrobes:{character:[g]},baseline:{...s,sceneKo:{place:'집'}},recent:[s]};const model=toModelData(payload);
 assert.doesNotMatch(JSON.stringify(model),/labelKo|brandKo|sceneKo|남색 옥스퍼드|유니클로/);assert.equal(model.wardrobes.character[0].name,'Oxford shirt');assert.match(outfitInjection(s),/navy Oxford shirt/);assert.doesNotMatch(outfitInjection(s),/남색/);
 assert.equal(fromModelData({wardrobe:[g]}).wardrobe[0].labelKo,g.labelKo);assert.throws(()=>requireKoreanLabels([{...g,labelKo:''}]),/한글 표시명/);
 const merged=mergeWardrobe([{...g,labelKo:''}],[{...g,name:'changed canonical name'}]);assert.equal(merged[0].name,'Oxford shirt');assert.equal(merged[0].labelKo,g.labelKo);
});
test('표시명 보완은 기존 의상의 영어 원본과 유효한 한글 표시를 바꾸지 않는다',()=>{
 const g=garment('g','상의','Oxford shirt'),updates=[{id:'g',name:'different shirt',brand:'Other',labelKo:'남색 셔츠',brandKo:'유니클로'}];
 const completed=completeLabels([g],updates)[0];assert.equal(completed.name,g.name);assert.equal(completed.brand,g.brand);assert.equal(completed.labelKo,'남색 셔츠');
 const existing={...g,labelKo:'기존 셔츠'};assert.equal(completeLabels([existing],updates)[0].labelKo,'기존 셔츠');
});
test('의상 UI는 저장된 한글 표시만 사용하고 구버전 영어 원문을 화면에 노출하지 않음',()=>{
 const garment={category:'상의',name:'Oxford shirt',brand:'UNIQLO'};assert.equal(itemUiLabel(garment),'상의 · 표시명 준비 전');assert.equal(itemUiBrand(garment),'브랜드 표시 준비 전');assert.equal(itemUiLabel({...garment,labelKo:'남색 셔츠'}),'남색 셔츠');assert.equal(itemUiBrand({...garment,brandKo:'유니클로'}),'유니클로');assert.equal(itemUiLabel({...garment,labelKo:'navy 셔츠'}),'상의 · 표시명 준비 전');
});
test('옷장 재생성은 구버전 착용 옷의 표시만 보완하고 영어 원문·ID·착용을 유지',()=>{
 const worn={...shirt,labelKo:'',brandKo:''},s=outfit();s.people.character.items=[worn];
 const b={profiles:{character:{wardrobe:[structuredClone(worn)],wardrobeExceptions:{}}},current:s,base:structuredClone(s),extra:{character:[],persona:[]},baseExtra:{character:[],persona:[]},history:[structuredClone(s)],checkpoints:{old:{state:structuredClone(s),extra:{character:[structuredClone(worn)]},history:[]}},keys:['old'],outfits:[]};
 const completed=completeLabels([worn],[{id:'shirt',name:'replacement',brand:'other',labelKo:'남색 셔츠',brandKo:'유니클로'}]);
 assert.equal(missingLabels(completed).length,0);assert.equal(completed[0].name,worn.name);assert.equal(completed[0].brand,worn.brand);applyLabels(b,'character',completed);
 for(const value of [b.current,b.base,...b.history,b.checkpoints.old.state])assert.equal(value.people.character.items[0].labelKo,'남색 셔츠');
 replaceWardrobeCategory(b,'character','상의',[{...shirt,id:'new-shirt',labelKo:'흰색 셔츠',brandKo:'무지'}]);
 assert.deepEqual(b.current.people.character.items.map(i=>i.id),['shirt']);assert.equal(ownedItems(b,'character').find(i=>i.id==='shirt').brandKo,'유니클로');assert.equal(itemUiLabel(b.current.people.character.items[0]),'남색 셔츠');
});
test('잘못된 보완 표시명은 저장하지 않으며 이미 유효한 표시명은 모델이 바꾸지 못함',()=>{
 const old={...shirt,labelKo:'원래 셔츠',brandKo:''};const original=structuredClone(old);
 const result=completeLabels([old],[{id:'shirt',labelKo:'바뀐 셔츠',brandKo:'unknown'}]);
 assert.deepEqual(old,original);assert.equal(result[0].labelKo,'원래 셔츠');assert.equal(result[0].brandKo,'');assert.equal(missingLabels(result).length,1);assert.throws(()=>requireKoreanLabels(result),/한글 표시명/);
 assert.equal(missingLabels([{...old,brandKo:'유니클로',labelKo:'English 셔츠'}]).length,1);
 assert.equal(missingLabels([{...old,labelKo:'흰색 V넥 니트',brandKo:'H&M'}]).length,0);
 assert.doesNotThrow(()=>requireKoreanLabels([{...old,labelKo:'검정 A라인 치마',brandKo:'ZARA'}]));
});

test('세계관에 따라 카테고리 표시명과 비현대 의상 인식이 자동으로 전환된다',()=>{
 const hanbok={fields:{'세계관':{value:'Joseon Dynasty historical romance'}}};
 const fantasy={fields:{'세계관':{value:'Medieval fantasy kingdom'}}};
 const scifi={fields:{'세계관':{value:'Cyberpunk sci-fi metropolis'}}};
 const modern={fields:{'세계관':{value:'Contemporary Seoul'}}};
 assert.equal(detectGenre(hanbok),'hanbok');assert.equal(categoryLabel('겉옷',hanbok),'두루마기·겉옷');assert.equal(wardrobeTabsFor(hanbok).find(t=>t.id==='accessory').label,'노리개·장신구');
 assert.equal(detectGenre(fantasy),'fantasy');assert.equal(categoryLabel('겉옷',fantasy),'망토·겉옷');assert.equal(categoryLabel('소품',fantasy),'장신구·장비');
 assert.equal(detectGenre(scifi),'scifi');assert.equal(categoryLabel('속옷',scifi),'이너웨어');
 assert.equal(detectGenre(modern),'modern');assert.equal(categoryLabel('상의',modern),'상의');
 assert.equal(itemTraits({category:'상의',name:'silk kimono'}).coverage,'full');
 assert.equal(itemTraits({category:'상의',name:'combat bodysuit'}).coverage,'full');
 assert.equal(underwearSlot({category:'속옷',name:'cotton beoseon'}),'socks');
 assert.equal(matchingGroup({category:'소품',name:'jade hairpin'}),'jewelry');
 assert.equal(matchingGroup({category:'소품',name:'leather scabbard'}),'utility');
});
