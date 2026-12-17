/* Design reference only. No storage, network, official authorization or quiz construction. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.Adaptive54=api})(typeof globalThis==='object'?globalThis:this,function(){
'use strict';
const VERSION='5.4-design-1.0', TYPES=['meaning-choice','word-choice','spelling','cloze-choice','cloze-typing','listening','listen-spell','pos-choice','polysemy','rare-sense','matching','preposition','gsat-mock'];
const CONTEXT=Object.freeze({custom:'custom',mixed:'mixed',weakness:'mixed',retest:'mixed',plan:'plan'}), AUDIO=new Set(['listening','listen-spell']);
const WEIGHTS=Object.freeze({reinforce:5,explore:3,maintain:2});
const cmp=(a,b)=>a<b?-1:a>b?1:0, validId=x=>typeof x==='string'&&x.length>0, finite=Number.isFinite;
function hash(s){let h=2166136261;for(let i=0;i<s.length;i++){h=Math.imul(h^s.charCodeAt(i),16777619)}return h>>>0}
function ids(q){return q.type==='matching'?q.senseIds:[q.senseId]}
function policyAllowed(policy,type,qid,ctx){const p=policy?.types?.[type];return !!p&&(p[ctx]===true||(ctx!=='custom'&&Array.isArray(p.allContextsQuestionIds)&&p.allContextsQuestionIds.includes(qid)))}
function reason(q,o,scope){
 if(!q||!validId(q.id)||!TYPES.includes(q.type)||!['authored','derived','local'].includes(q.origin))return 'invalid-candidate';
 if(!o.types.includes(q.type))return 'type-not-selected';
 if(!policyAllowed(o.policy,q.type,q.id,CONTEXT[o.entry]))return 'policy';
 // verified is an adapter assertion, NOT a substitute for a live gate. All mandatory booleans explicit.
 if(q.verified!==true||q.reviewed!==true||q.active!==true||q.held!==false||q.revoked!==false)return 'unverified';
 if(q.origin==='derived'&&(!validId(q.fingerprint)||q.fingerprint!==q.currentFingerprint))return 'fingerprint';
 if(q.origin==='local'&&q.localPermitted!==true)return 'local-unverified';
 if(q.available!==true)return 'unavailable';
 if(AUDIO.has(q.type)&&o.speech!==true)return 'no-speech';
 if(o.offline&&q.downloaded!==true)return 'offline';
 if(o.difficulty!=='mixed'&&(q.type!=='gsat-mock'||q.difficulty!==o.difficulty))return 'difficulty';
 const ss=ids(q);if(!Array.isArray(ss)||ss.length!==(q.type==='matching'?4:1)||new Set(ss).size!==ss.length||!ss.every(s=>scope.has(s)))return 'scope';
 return null;
}
function historyIndex(exposures,asOf){const latest=new Map();for(const h of exposures||[]){if(h?.verified!==true||h.submitted!==true||h.voided!==false||!validId(h.id)||!finite(h.at)||h.at>asOf)continue;const old=latest.get(h.id);if(old===undefined||old<h.at)latest.set(h.id,h.at)}return latest}
// Standalone A-04 order on an ALREADY VERIFIED legal pool. Does not authorize input.
function rotatePool(pool,latest,seed){return pool.slice().sort((a,b)=>((latest.get(a.id)??-Infinity)-(latest.get(b.id)??-Infinity)||0)||Number(b.origin==='authored')-Number(a.origin==='authored')||hash(seed+'|'+a.id)-hash(seed+'|'+b.id)||cmp(a.id,b.id)).map(q=>q.id)}
function bucket(d){return d.obs?.enough===true&&d.obs.state==='weak'?'reinforce':d.obs?.enough!==true?'explore':'maintain'}
// Compare risk only inside the same signal combination. Cross-group round robin prevents comparing unlike indices.
function orderBucket(list,seed,latestSense){const groups=new Map();for(const d of list){const k=Array.isArray(d.signals)?[...d.signals].sort().join('|'):'';if(!groups.has(k))groups.set(k,[]);groups.get(k).push(d)}
 for(const a of groups.values())a.sort((x,y)=>Number(y.obs?.latest==='wrong')-Number(x.obs?.latest==='wrong')||Number(y.due===true)-Number(x.due===true)||((latestSense.get(x.senseId)??-Infinity)-(latestSense.get(y.senseId)??-Infinity)||0)||((finite(y.index)?y.index:-1)-(finite(x.index)?x.index:-1))||hash(seed+'|'+x.senseId)-hash(seed+'|'+y.senseId)||cmp(x.senseId,y.senseId));
 const keys=[...groups.keys()].sort();let out=[],i=0;while(true){let n=0;for(const k of keys){const d=groups.get(k)[i];if(d){out.push(d);n++}}if(!n)break;i++}return out;
}
function typeScore(s,t,o){const last=o.latestWrongType?.[s];const obs=o.typeObservations?.[t];return 6*Number(last===t)+3*Number(obs?.enough===true&&obs.state==='weak')+Number(!(o.seenSenseTypes?.[s]||[]).includes(t))}
function plan(input){const o={difficulty:'mixed',...input};const out={version:VERSION,status:'invalid',context:CONTEXT[o.entry]||null,senseOrder:[],preferType:{},candidateOrder:{},blocked:{},counts:{},reasons:{},advice:[]};
 if(!Object.hasOwn(CONTEXT,o.entry)||!Array.isArray(o.scope)||!Array.isArray(o.candidates)||!Array.isArray(o.types)||!o.types.length||o.types.some(t=>!TYPES.includes(t))||!validId(o.seed)||!finite(o.asOf)||!Number.isInteger(o.size)||o.size<1||o.size>200||!['mixed','B1','B2','C1'].includes(o.difficulty)||!o.policy?.types)return out;
 if(o.confirmed!==true){out.status='confirm-required';return out}
 if(o.handoff===true&&o.entry==='custom'&&o.types.includes('gsat-mock')){out.status='invalid-handoff';return out}
 const restricted=['weakness','retest','plan'].includes(o.entry);if(restricted&&!Array.isArray(o.onlySenseIds)){out.status='missing-restricted-scope';return out}
 const restriction=new Set(o.onlySenseIds||[]);const scope=new Map();for(const d of o.scope){if(d?.active===true&&validId(d.senseId)&&(!restricted||restriction.has(d.senseId)))scope.set(d.senseId,d)}
 // result-page exact retest is always delegated, not ranked; caller uses positions and revalidates.
 if(o.entry==='retest'){out.status='delegate-retest';return out}if(o.entry==='plan'){out.status='delegate-plan';return out}
 if(o.strategy!=='adaptive'||o.style!=='practice'){out.status='delegate-legacy';return out}
 if(o.entry==='weakness'&&!scope.size){out.status='no-weakness-scope';return out}
 const counts=new Map();for(const q of o.candidates){if(validId(q?.id))counts.set(q.id,(counts.get(q.id)||0)+1)}
 const eligible=[];for(const q of o.candidates){const why=counts.get(q?.id)>1?'duplicate-id':reason(q,o,scope);if(why){out.blocked[why]=(out.blocked[why]||0)+1;continue}eligible.push(q)}
 eligible.sort((a,b)=>cmp(a.id,b.id));
 const byType=new Map(),bySense=new Map(),pools=new Map();const latest=historyIndex(o.exposures,o.asOf),latestSense=new Map();
 for(const q of eligible){byType.set(q.type,(byType.get(q.type)||0)+1);for(const sid of ids(q)){if(!bySense.has(sid))bySense.set(sid,new Set());bySense.get(sid).add(q.type);if(latest.has(q.id))latestSense.set(sid,Math.max(latestSense.get(sid)??-Infinity,latest.get(q.id)))}
 const key=q.type==='matching'?'matching':q.type+'|'+q.senseId;if(!pools.has(key))pools.set(key,[]);pools.get(key).push(q)}
 out.counts={candidateRows:eligible.length,distinctSenses:bySense.size,byType:Object.fromEntries(byType)};
 if(o.entry==='custom'&&o.types.some(t=>!byType.has(t))){out.status='reconfirm-types';out.unavailableTypes=o.types.filter(t=>!byType.has(t));return out}
 if(!eligible.length){out.status='no-eligible';return out}
 const b={reinforce:[],explore:[],maintain:[]};for(const sid of bySense.keys()){const d=scope.get(sid);b[bucket(d)].push(d)}
 for(const k of Object.keys(b))b[k]=orderBucket(b[k],o.seed,latestSense);
 // Weighted fair prefix 5:3:2. Empty bucket redistributes among legal remaining buckets. Not fixed question quotas.
 const cursor={reinforce:0,explore:0,maintain:0},chosen={reinforce:0,explore:0,maintain:0};
 while(true){const open=Object.keys(b).filter(k=>cursor[k]<b[k].length);if(!open.length)break;open.sort((x,y)=>(chosen[x]+1)/WEIGHTS[x]-(chosen[y]+1)/WEIGHTS[y]||cmp(x,y));const k=open[0],d=b[k][cursor[k]++];chosen[k]++;out.senseOrder.push(d.senseId);out.reasons[d.senseId]={bucket:k,latest:d.obs?.latest??null,due:d.due===true,signals:d.signals||[],index:finite(d.index)?d.index:null};
 const t=[...bySense.get(d.senseId)].filter(t=>t!=='matching'&&t!=='gsat-mock').sort((a,b)=>typeScore(d.senseId,b,o)-typeScore(d.senseId,a,o)||hash(o.seed+'|'+d.senseId+'|'+a)-hash(o.seed+'|'+d.senseId+'|'+b)||cmp(a,b))[0];if(t)out.preferType[d.senseId]=t;
 }
 for(const [key,pool] of pools){out.candidateOrder[key]=rotatePool(pool,latest,o.seed)}
 out.status='strategy-ready';out.onlyOrdered=restricted;out.prefixMix=out.senseOrder.slice(0,o.size).reduce((m,s)=>{const k=out.reasons[s].bucket;m[k]=(m[k]||0)+1;return m},{});out.advice=['builder-must-revalidate','counts-are-not-guaranteed-paper-size'];return out;
}
// Revalidation token is descriptive, not a security hash. Actual compare full immutable preview + live policy + gate.
function samePreview(a,b){return JSON.stringify(a)===JSON.stringify(b)}
// Simulation only: demonstrate hard within-paper constraints and capacity shortfall. Not production builder, scoring or paper.
function simulate(input,p=plan(input)){
 const out={status:p.status,items:[],usedSenses:0,shortfall:input.size||0,byType:{},byOrigin:{},byLevel:{},byBucket:{}};if(p.status!=='strategy-ready')return out;
 const byId=new Map(input.candidates.map(q=>[q.id,q])),scope=new Map(input.scope.map(d=>[d.senseId,d]));const used=new Set(),entries=new Set(),stems=new Set(),usedIds=new Set();
 const types=[...new Set(input.types)].filter(t=>p.counts.byType[t]);const rank=new Map(p.senseOrder.map((s,i)=>[s,i]));
 const orderFor=t=>t==='matching'?(p.candidateOrder.matching||[]):p.senseOrder.flatMap(s=>p.candidateOrder[t+'|'+s]||[]);
 const pools=new Map(types.map(t=>[t,orderFor(t)]));
 const valid=(q,strict)=>!usedIds.has(q.id)&&ids(q).every(s=>!used.has(s))&&!(q.stemKeys||[]).some(k=>stems.has(k))&&(!strict||ids(q).every(s=>!entries.has(scope.get(s)?.entryId||s)));
 while(out.items.length<input.size){let picked=null;for(const strict of [true,false]){const open=types.slice().sort((a,b)=>(out.byType[a]||0)-(out.byType[b]||0)||cmp(a,b));for(const t of open){const ps=pools.get(t).map(id=>byId.get(id));const q=ps.find(q=>valid(q,strict)&&ids(q).some(s=>p.preferType[s]===t))||ps.find(q=>valid(q,strict));if(q){picked=q;break}}if(picked)break}if(!picked)break;
 const ss=ids(picked);usedIds.add(picked.id);for(const s of ss){used.add(s);entries.add(scope.get(s)?.entryId||s);const l=String(scope.get(s)?.ceecLevel||'unknown'),b=p.reasons[s].bucket;out.byLevel[l]=(out.byLevel[l]||0)+1;out.byBucket[b]=(out.byBucket[b]||0)+1}for(const k of picked.stemKeys||[])stems.add(k);out.items.push({id:picked.id,type:picked.type,origin:picked.origin,senseIds:ss,reason:p.reasons[ss[0]].bucket});out.byType[picked.type]=(out.byType[picked.type]||0)+1;out.byOrigin[picked.origin]=(out.byOrigin[picked.origin]||0)+1;
 }out.usedSenses=used.size;out.shortfall=input.size-out.items.length;return out;
}
return {VERSION,TYPES,CONTEXT,WEIGHTS,policyAllowed,reason,historyIndex,rotatePool,bucket,plan,samePreview,simulate};
});
