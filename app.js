/* Njoro wa Uba Scene Tracker: installable app.
   Data comes from the Google robot (apps-script/Code.gs), which reads the private Sheet.
   Each row is one continuity report, pasted exactly as sent; this app parses it. */
(function(){
  "use strict";
  /* Address of the Apps Script web app attached to the Sheet (apps-script/Code.gs).
     Not secret: every change it makes needs a team password, which only Google checks. */
  var SCRIPT_URL='https://script.google.com/macros/s/AKfycbzts4XJrONLd9LMRi_MgDsfK4_LqBLTRXAv7nuQpKHXOF88zw7x2-hbwTpZa8jZNFbk/exec';
  var CACHE_KEY='njw-data-v1';
  var MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  var CYCLE='Cycle 7 | Season 1-4';

  var state={days:[],scripts:{},repeats:{},voFix:{},rows:[],fetchedAt:null};
  var ui={view:'scenes',show:'all',openEp:null,openDay:null,loading:false,offline:!navigator.onLine,error:'',confirmDel:null,busy:false,season:1,showDecided:false};
  /* Sign-in: one admin password, checked by the Google robot. Only a sign-in token is kept on
     the device, never the password. A sign-in ends after IDLE minutes without use. */
  var auth={token:'',name:'',idle:30};
  try{var au=JSON.parse(localStorage.getItem('njw-auth')||'null');if(au&&au.token)auth=au;localStorage.removeItem('njw-pass')}catch(e){}
  var lastAct=Date.now(),lastPing=0;try{lastAct=+localStorage.getItem('njw-last')||Date.now()}catch(e){}
  /* Signed in: sees Drive links and Post production. Editor (the admin, master password):
     also makes changes. A personal password (PASS_<NAME>) signs in as a viewer. */
  function isSignedIn(){return !!(SCRIPT_URL&&auth.token)}
  function isEditor(){return isSignedIn()&&(!auth.role||auth.role==='admin')}
  /* A producer / director (PROD_<NAME>): reads Post production (who edits what, TX) and writes notes. */
  function isProducer(){return isSignedIn()&&auth.role==='producer'}
  function canNote(){return isEditor()||isProducer()}
  function isAdmin(){return isEditor()}
  var installPrompt=null;
  try{var v=localStorage.getItem('njw-view');if(v==='scenes'||v==='days'||v==='post'||v==='admin'||v==='me')ui.view=v}catch(e){}
  try{var ag=localStorage.getItem('njw-actgroup');if(ag==='day'||ag==='week'||ag==='month')ui.actGroup=ag}catch(e){}
  try{var sv=+localStorage.getItem('njw-season');if(sv>=1&&sv<=4)ui.season=sv}catch(e){}
  /* Post production: signed-in team only. Kept by the Google robot, never in the Sheet. */
  var EPISODES=52,PER_SEASON=13,SEASONS=4;
  function seasonOf(ep){return Math.min(SEASONS,Math.max(1,Math.ceil(ep/PER_SEASON)))}
  function seasonEps(s){var a=[];for(var n=(s-1)*PER_SEASON+1;n<=s*PER_SEASON;n++)a.push(n);return a}
  function setSeason(s){ui.season=s;try{localStorage.setItem('njw-season',String(s))}catch(e){}}
  var post={tx:'',eps:{},loaded:false,loading:false,err:'',at:0,openDrop:null,openMove:null};
  try{var pc=JSON.parse(localStorage.getItem('njw-post')||'null');if(pc&&pc.eps&&auth.token){post.tx=pc.tx||'';post.eps=pc.eps;post.me=pc.me||null;post.notes=pc.notes||[];post.scenes=pc.scenes||[];post.logins=pc.logins||[];post.loaded=true;post.at=pc.at||0}}catch(e){}
  var admin={activity:null,private:null,err:''};
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function normSc(sc){return String(sc).toUpperCase().replace(/^0+(?=\d)/,'')}
  function keyOf(ep,sc){return Number(ep)+'/'+normSc(sc)}
  function scParts(sc){var m=/^(\d+)(.*)$/.exec(normSc(sc));return m?[Number(m[1]),m[2]]:[9999,String(sc)]}
  function cmpKey(a,b){var A=a.split('/'),B=b.split('/');if(+A[0]!==+B[0])return A[0]-B[0];var x=scParts(A[1]),y=scParts(B[1]);return x[0]-y[0]||(x[1]<y[1]?-1:x[1]>y[1]?1:0)}
  function daysAsc(){return state.days.slice().sort(function(a,b){return a.day-b.day})}
  function pad(n){return String(n).padStart(2,'0')}
  function fmtDate(iso){var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(iso||'');return m?m[3]+'.'+m[2]+'.'+m[1]:''}
  function inferIso(text){
    var t=text||'',m,y,mo,d;
    if((m=/(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t))){y=+m[1];mo=+m[2];d=+m[3]}
    else if((m=/(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/.exec(t))){d=+m[1];mo=+m[2];y=+m[3];if(y<100)y+=2000}
    else if((m=/(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?\s+(\d{4}))?/i.exec(t))){
      d=+m[1];mo=MONTHS.indexOf(m[2].toLowerCase())+1;
      if(m[3])y=+m[3];else{var now=new Date();y=now.getFullYear();if(new Date(y,mo-1,d)-now>60*864e5)y--}
    }else if((m=/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/i.exec(t))){
      d=+m[2];mo=MONTHS.indexOf(m[1].toLowerCase())+1;
      if(m[3])y=+m[3];else{var now2=new Date();y=now2.getFullYear();if(new Date(y,mo-1,d)-now2>60*864e5)y--}
    }else return '';
    if(!(mo>=1&&mo<=12&&d>=1&&d<=31))return '';
    return y+'-'+pad(mo)+'-'+pad(d);
  }
  var LOG_FOLDER='https://drive.google.com/drive/folders/1KQgFJwqSnT5e3fR0aS7sNptej30-5Bs9?usp=sharing';
  var SCRIPTS_FOLDER='https://drive.google.com/drive/folders/1keWRPeybj1YUOr8c6MtPNM-tHS-zmnjZ?usp=sharing';
  /* Scene numbers per episode. The Google robot reads every script in the Scripts folder and
     writes them to the Scripts tab (Scenes column). These counts are only a fallback, read by hand
     on 10.10.2026 and 13.10.2026, for when that tab is missing. */
  /* Estab (E) and Flashback (F) scenes, read from the scripts by hand on 16.10.2026. The robot
     (version 10) reads every script itself and its Notes column takes over. */
  var SCENE_NOTES={"1":{"2":"F|Cess telling Njoro to denounce Zani and that Zani ni Mtoto wa Koome.","4":"E|Various Activities - We transition from Night to morning.","6":"E|Various activities, time lapse","8":"E|Various activities. Njoro’s car wipes frame.","12":"E|Various activities.","14":"E|Njoros car wipes frame, the sound of laughter fills the air.","16":"E|Various activities.","18":"E|We transition to night."},"2":{"3":"E|The cab whips past.","5":"E|The cab pulls up to an apartment gate.","7":"E|The cab glides through the city.","9":"E|Njoro comes to a stop.","12":"E|Sunrise. The cab whips past.","14":"E|Various activities.","17":"E|Various transition day to night to day","18":"E|EXT. STACY’S SCHOOL - DAY","24":"E|The cab pulls up outside the sleek office building.","26":"E|Various The car whips past. A phone ringing fills the air.","30":"E|EXT. NJORO'S PLACE - DAY"},"3":{"9":"E|Nairobi in motion. Cars inching through traffic.","13":"E|Njoro’s cab pulls up outside the apartment gate but doesn’t enter immediately. Inside,…"},"4":{"2":"E|Njoro’s cab comes to a stop","8":"E|Njoro’s cab parked at usual spot.","10":"E|The cab drives past us.","12":"E|Day turns into night"},"5":{"1":"E|The cab drives past us.","4":"F|A brief fragment. Mwajuma. The moment she realizes Njoro's lie.","5":"F|Joy and Njoro with their ice creams. Joy looking directly at him.","6":"F|His apartment door opening. Cess standing there. Njoro stares through the windscreen.…","8":"E|The cab drives through the city.","14":"E|Office estab.","18":"E|The cab drives past us.","24":"E|The small kibanda is still open."},"6":{"1":"E|Njoro’s cab passes by.","4":"F|Njoro holding the pregnancy stick.","9":"E|A time lapse of the city settling into night, then waking into a new day.","10":"E|Njoro’s cab glides past. Inside, a girl’s voice fills the air.","12":"E|Njoro’s cab glides past.","15":"E|Various city activities","16":"E|The DOORBELL RINGS."},"7":{"1":"E|Njoro’s cab comes to a stop.","4":"E|The cab whips past us.","10":"E|Various Activities","12":"E|The Cab whips past us.","18":"E|Day turns into night."},"8":{"1":"E|Njoro’s car navigates its way through narrow streets.","4":"E|An Estab shot of the building.","7":"E|Njoro’s car wipes frame.","10":"E|Njoro’s car comes to a stop at a gate - we don’t see exactly where he Is.","14":"E|Various activities - Njoro’s car wipes frame.","16":"E|Various activities.","18":"E|An estab shot of the building - we hear the door bell ring.","20":"E|Various activities.","22":"E|An Estab of the building. Crickets."},"9":{"3":"E|The city moves along. The cab whips past.","14":"E|The cab moves through the city.","19":"E|The cab is parked.","23":"E|Estab. Doorbell rings.","25":"E|Various."},"10":{"4":"E|The day has moved on. Transition night to day","15":"E|Various activities"},"12":{"1":"E|A heavy metal gate. Njoro’s cab pulls up and HOOTS.","7":"E|Sunday traffic. Njoro’s cab moves through frame.","10":"E|The cab whips past.","13":"E|Various","15":"E|Night turns to day","16":"E|Various","17":"E|The cab whips past.","21":"E|Various","23":"E|EXT. HOSPITAL - DAY"},"13":{"1":"E|Njoro’s car wipes frame.","5":"E|Various activities.","7":"E|Various activities.","10":"E|Njoro's cab moves through traffic.","12":"E|Transition to day.","17":"E|Laughter carries from inside.","23":"E|The car pulls up."}};
  /* Voice-overs per scene for episodes 1 to 13, read by hand on 19.10.2026 and checked by Nick. This list wins over the robot for these episodes (an early robot v14 wrote wrong lists on 19.10.2026). The robot (notes _v 5, version 15) reads every other script itself. Wrong ones: fix with the x / + Add a VO buttons. */
  /* Corrections Nick made in chat; the team's own (saved by the Google script) come on top. */
  var VO_FIX_SEED={"9/9|STACY":"no","9/9|NJORO":"no"};
  var VO_SEED={"1":{"1":["JOY"],"7":["JOY","CESS"]},"2":{"11":["PURITY"],"13":["KIMUNYA"],"15":["JOY"]},"3":{"1":["CONMAN"],"7":["WOMAN"],"14":["JOY"],"15":["JOY"]},"4":{"1":["PHONE AUDIO"],"7":["JOY"],"13":["JOY"]},"5":{"13":["VIDEO PRESENTER"]},"6":{"19":["PURITY"]},"7":{"16":["PURITY"]},"8":{},"9":{"7":["STACY"],"8":["STACY"],"9":["STACY","NJORO"],"22":["JOY"]},"10":{"13":["JOY"]},"12":{},"13":{"8":["JOY"]}};
  var SCENE_COUNT={1:19,2:32,3:19,4:16,5:25,6:19,7:19,8:23,9:26,10:16,12:25,13:24};
  function sceneList(ep){
    var sc=state.scripts&&state.scripts[ep],out=[],seen={};
    var raw=sc&&sc.scenes&&sc.scenes.length?sc.scenes:null;
    if(raw&&raw.length>=3)raw.forEach(function(x){var n=scParts(x)[0];if(n<9999&&!seen[n]){seen[n]=1;out.push(n)}});
    /* Scripts number scenes 1, 2, 3 ... so a heading the reader missed is still counted. */
    /* The script's own headings win; the hand count is only for when the script has not been read. */
    var top=out.length?Math.max.apply(null,out):(SCENE_COUNT[ep]||0);
    if(top>0&&top<=300){out=[];for(var i=1;i<=top;i++)out.push(i)}
    return out;
  }
  /* Shot / still-to-shoot per episode. A lettered take (29A) covers scene 29. */
  /* A scene counts as shot when any take of it is logged (7/7, 7/7A, 7/7B...).
     Lettered parts (7/7B) count as the whole scene shot (Nick, 19.10.2026). */
  /* Estab and Flashback scenes for an episode: from the robot's reading of the script, or the
     list read by hand on 16.10.2026 while the robot is older than version 10. */
  function sceneNotes(ep){
    var sc=state.scripts&&state.scripts[ep];
    if(sc&&sc.notes&&(Object.keys(sc.notes).length||!SCENE_NOTES[ep]))return sc.notes;
    var seed=SCENE_NOTES[ep]||{},out={};Object.keys(seed).forEach(function(k){var m=/^([EF])\|(.*)$/.exec(seed[k]);if(m)out[k]={type:m[1]==='E'?'Estab':'Flashback',note:m[2]}});
    return out;
  }
  /* Voice-overs (V.O.) in the scripts: usually a phone call or a voice from a TV, recorded on its own
     after the scene is shot. A VO counts as recorded when a daily report logs that scene with "VO"
     on its line (like "Joy VO - 1/1") or under a "VOs recorded" heading. With two voices in one scene,
     the line has to name the person. */
  /* VOs per scene: what the robot read from the script (or VO_SEED), then the team's own corrections
     (VO_FIX_SEED, then state.voFix from the robot): "no" takes a voice off, "add" puts one on. */
  function voFixes(){var o={},k;for(k in VO_FIX_SEED)o[k]=VO_FIX_SEED[k];for(k in (state.voFix||{}))o[k]=state.voFix[k];return o}
  function voFixOf(ep,sc,name){var f=voFixes()[ep+'/'+sc+'|'+String(name).toUpperCase()];return f||''}
  function sceneVO(ep){
    var sc=state.scripts&&state.scripts[ep],base=VO_SEED[ep]||(sc&&sc.vo)||{},out={},k,fx=voFixes();
    for(k in base)out[k]=base[k].slice();
    for(k in fx){var m=/^(\d+)\/(\d+)\|(.+)$/.exec(k);if(!m||+m[1]!==+ep)continue;var n=m[2],nm=m[3],L=out[n]||[];
      if(fx[k]==='no')L=L.filter(function(x){return String(x).toUpperCase()!==nm});
      else if(fx[k]==='add'&&L.map(function(x){return String(x).toUpperCase()}).indexOf(nm)<0)L=L.concat([nm]);
      if(L.length)out[n]=L;else delete out[n];}
    return out;
  }
  /* Voices the team took off (shown with an undo under the episode). */
  function voRemoved(ep){var fx=voFixes(),out=[];for(var k in fx){var m=/^(\d+)\/(\d+)\|(.+)$/.exec(k);if(m&&+m[1]===+ep&&fx[k]==='no')out.push({sc:m[2],name:m[3]})}return out.sort(function(a,b){return +a.sc-+b.sc})}
  function niceName(n){return String(n).toLowerCase().replace(/(^|[\s\-'\u2019])([a-z])/g,function(m,a,b){return a+b.toUpperCase()})}
  function voList(ep,all){
    var vo=sceneVO(ep),out=[];
    Object.keys(vo).sort(function(a,b){return cmpKey(ep+'/'+a,ep+'/'+b)}).forEach(function(k){
      var base=scParts(k)[0],takes=all.filter(function(t){return t.ep===ep&&scParts(t.key.split('/')[1])[0]===base});
      var shot=takes.filter(function(t){return t.tags.indexOf('VO')<0&&!/\bV\.?\s?O\b/i.test(t.note||'')}).length>0;
      var names=vo[k];
      names.forEach(function(name){
        var rec=takes.filter(function(t){return (t.tags.indexOf('VO')>=0||/\bV\.?\s?O\b/i.test(t.note||''))&&(names.length===1||(t.note||'').toLowerCase().indexOf(String(name).toLowerCase().split(' ')[0])>=0)});
        out.push({sc:k,name:niceName(name),done:rec.length?rec[rec.length-1].day:null,shot:shot||!!estabIn(ep,base)});
      });
    });
    return out;
  }
  function voPending(ep,all){return voList(ep,all).filter(function(v){return !v.done})}
  function voTag(ep,n,all){
    var vs=voList(ep,all).filter(function(v){return scParts(v.sc)[0]===scParts(String(n))[0]});if(!vs.length)return '';
    return vs.map(function(v){return '<span class="tag VO'+(v.done?' done':'')+'">VO '+esc(v.name)+(v.done?' \u2713':'')+'</span>'}).join('');
  }
  function estabIn(ep,n){var x=sceneNotes(ep)[String(n)];return !!(x&&(x.type==='Estab'||x.type==='Flashback'))}   /* not counted as to shoot: estabs, and flashbacks (counted as shot) */
  function progress(ep,rows){
    var list=sceneList(ep).filter(function(n){return !estabIn(ep,n)});if(!list.length)return null;
    var full={},parts={};
    rows.forEach(function(t){
      if(t.ep!==ep||t.tags.indexOf('VO')>=0)return;
      var sc=t.key.split('/')[1],p=scParts(sc);
      full[p[0]]=1;   /* a scene shot in parts (4/12A, 4/12B) counts as shot: the director splits scenes that way to shoot them */
    });
    var shot=0,part=[],left=[];
    list.forEach(function(n){if(full[n])shot++;else if(parts[n])part.push({n:n,parts:parts[n].sort()});else left.push(n)});
    return {total:list.length,shot:shot,part:part,left:left,last:list[list.length-1]};
  }
  function inScript(ep,sc){var L=sceneList(+ep);return !L.length||L.indexOf(scParts(sc)[0])>=0}
  function notInScript(p){return p.shot.filter(function(s){return !inScript(s.ep,s.sc)}).map(function(s){return keyOf(s.ep,s.sc)})}
  function barHtml(pr){
    return '<div class="bar2" aria-hidden="true"><i style="width:'+(pr.shot/pr.total*100).toFixed(1)+'%"></i>'
      +(pr.part.length?'<i class="pt" style="width:'+(pr.part.length/pr.total*100).toFixed(1)+'%"></i>':'')+'</div>';
  }
  /* Drive links (scripts, log sheets, their folders) show only to a signed-in device. */
  function scriptFor(ep){var x=isSignedIn()&&state.scripts&&state.scripts[ep];return x&&safeUrl(x.url)?x:null}
  function folderLink(url,label,cls){return isSignedIn()?'<a'+(cls?' class="'+cls+'"':'')+' href="'+esc(url)+'" target="_blank" rel="noopener">'+label+'</a>':''}
  function safeUrl(u){return /^https:\/\/(drive|docs)\.google\.com\//.test(u||'')?u:''}
  function logLink(d,label){var u=isSignedIn()&&safeUrl(d.log);return u?'<a class="log" href="'+esc(u)+'" target="_blank" rel="noopener">'+(label||'Log sheet')+' \u2197</a>':''}
  function fmtShort(iso){var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(iso||'');if(!m)return '';return (+m[3])+' '+['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m[2]-1]}
  function dayRef(d){var f=fmtDate(d.iso);return 'Day '+d.day+(f?' | '+f:(d.date?' | '+d.date:''))}
  function toMin(t){var m=/(\d{1,2})[:.](\d{2})\s*([ap])?m?/i.exec(t||'');if(!m)return null;var h=+m[1];if(m[3]){h=h%12;if(m[3].toLowerCase()==='p')h+=12}return h*60+ +m[2]}
  function hours(d){
    var call=null,wrap=null;(d.times||[]).forEach(function(x){if(/call/i.test(x.label)&&call==null)call=toMin(x.time);if(/wrap/i.test(x.label))wrap=toMin(x.time)});
    if(call==null||wrap==null)return '';var m=wrap-call;if(m<0)m+=1440;return Math.floor(m/60)+'h '+pad(m%60);
  }
  function pageNum(t){var m=/^\s*(\d+(?:\.\d+)?)?\s*(?:(\d)\s*\/\s*8)?/.exec(t||'');if(!m||(!m[1]&&!m[2]))return 0;return (m[1]?parseFloat(m[1]):0)+(m[2]?+m[2]/8:0)}
  function pageFmt(n){var w=Math.floor(n),e=Math.round((n-w)*8);if(e===8){w++;e=0}return (w||!e?String(w):'')+(e?(w?' ':'')+e+'/8':'')}
  var TAG_LABEL={Check:'Reshoot, duplicate or continued?',Completed:'Continued'};
  function tagsHtml(tags){return (tags||[]).map(function(t){return '<span class="tag '+esc(t).replace(/\s+/g,'-')+'">'+esc(TAG_LABEL[t]||t)+'</span>'}).join('')}
  /* Forgiving word search: ignores case, punctuation and small typos, matches word starts and common short forms. */
  var ABBR={rd:'road',st:'street',str:'street',ave:'avenue',av:'avenue',hse:'house',bldg:'building',htl:'hotel',mkt:'market',hosp:'hospital',sch:'school',apt:'apartment',apts:'apartments',est:'estate',ext:'exterior',int:'interior',estb:'establishing',broll:'broll'};
  function words(t){return String(t||'').toLowerCase().replace(/['’]/g,'').replace(/b[\s-]?roll/g,'broll').split(/[^a-z0-9]+/).filter(Boolean).map(function(w){w=ABBR[w]||w;return w.length>3&&/s$/.test(w)&&!/ss$/.test(w)?w.slice(0,-1):w})}
  function lev(a,b){if(Math.abs(a.length-b.length)>2)return 9;var p=[],i,j;for(j=0;j<=b.length;j++)p[j]=j;for(i=1;i<=a.length;i++){var c=[i];for(j=1;j<=b.length;j++)c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));p=c}return p[b.length]}
  function wordMatch(q,w){
    if(w===q)return true;
    if(q.length>=2&&w.indexOf(q)===0)return true;
    if(q.length>=4&&w.indexOf(q)>0)return true;
    var n=0;while(n<q.length&&n<w.length&&q[n]===w[n])n++;
    if(n>=6)return true;
    var tol=q.length>=7?2:(q.length>=4?1:0);
    if(tol&&lev(q,w)<=tol)return true;
    if(tol&&w.length>q.length&&lev(q,w.slice(0,q.length))<=tol)return true;
    return false;
  }
  function textMatch(query,text){var qs=words(query),ws=words(text);if(!qs.length)return false;return qs.every(function(q){return ws.some(function(w){return wordMatch(q,w)})})}

  /* Every scene recorded on a day. Older saves kept pulled scenes in a separate list; they count as shot. */
  function entriesOf(d){
    return (d.shot||[]).map(function(s){return {ep:s.ep,sc:s.sc,note:s.note||'',tags:(s.tags||[]).slice(),decided:s.decided||null}})
      .concat((d.pulled||[]).map(function(s){return {ep:s.ep,sc:s.sc,note:s.note||'',tags:['Pulled']}}));
  }
  /* One row per time a scene was shot. Repeats tagged Reshoot are numbered: Reshoot, Reshoot 2 ... */
  function takes(){
    var by={};
    daysAsc().forEach(function(d){entriesOf(d).forEach(function(s){if(s.tags.indexOf('Duplicate')>=0)return;var k=keyOf(s.ep,s.sc);(by[k]=by[k]||[]).push({key:k,ep:+s.ep,day:d,note:s.note,tags:s.tags,decided:s.decided})})});
    var out=[];
    Object.keys(by).sort(cmpKey).forEach(function(k){
      var n=0;by[k].forEach(function(t){if(t.tags.indexOf('Reshoot')>=0){n++;t.ext=n>1?'Reshoot '+n:'Reshoot'}else t.ext='';out.push(t)});
    });
    return out;
  }

  /* ---------- parse a continuity report ---------- */
  /* Copying several WhatsApp messages adds "[07/10/2026, 19:45] Name: " (iPhone) or
     "07/10/2026, 19:45 - Name: " (Android) to each message. Those dates would read as scenes, so they go. */
  var WA_PREFIX=/^\s*(?:\[\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?\]|\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?\s+-)\s*[^:\n]{1,40}:\s?/i;
  function cleanPaste(t){return String(t||'').replace(/\r/g,'').split('\n').map(function(l){return l.replace(WA_PREFIX,'')}).join('\n').trim()}
  function normLine(l){return l.replace(/[*_~]/g,'').replace(/[\u231B\u23F3]/g,'').replace(/\s+/g,' ').trim().replace(/^[^A-Za-z0-9]+(?=[A-Za-z])/,'')}
  /* One paste can hold several daily reports. Each starts at its title line
     ("Njoro wa uba Report") or, without one, at its "Shoot Day" line. */
  function splitReports(text){
    var lines=cleanPaste(text).split('\n'),starts=[];
    lines.forEach(function(l,i){
      if(!/^shoot\s*day\s*[:\-]?\s*\d/i.test(normLine(l)))return;
      var st=i,floor=starts.length?starts[starts.length-1]+1:0;
      for(var j=i-1,seen=0;j>=floor&&seen<4;j--){var n=normLine(lines[j]);if(!n)continue;seen++;if(/report/i.test(n)){st=j;break}}
      starts.push(st);
    });
    if(starts.length<2)return [lines.join('\n').trim()].filter(Boolean);
    starts[0]=0;
    return starts.map(function(st,k){return lines.slice(st,k+1<starts.length?starts[k+1]:lines.length).join('\n').trim()}).filter(Boolean);
  }
  function parseReport(raw){
    var out={day:null,date:'',iso:'',cast:'',location:'',times:[],pages:'',shot:[],dups:[],ignored:[],raw:raw,warnings:[]};
    var mode=null,secTag='',seen={};
    raw.split(/\r?\n/).forEach(function(line0,li){
      var line=line0.replace(/[*_~]/g,'').replace(/[⌛⏳]/g,'').replace(/\s+/g,' ').trim().replace(/^[^A-Za-z0-9]+(?=[A-Za-z])/,'');
      if(!line)return;
      var m,hasScene=/\d+\s*\/\s*\d/.test(line);
      if((m=/^shoot\s*day\s*[:\-]?\s*(\d+)/i.exec(line))){if(out.day==null)out.day=+m[1];return}
      if((m=/^date\s*[:\-]\s*(.+)$/i.exec(line))){out.date=m[1].trim();out.iso=inferIso(out.date);return}
      if((m=/^cast\s*[:\-]\s*(.+)$/i.exec(line))){out.cast=m[1].trim();return}
      if((m=/^locations?\s*[:\-]\s*(.+)$/i.exec(line))){out.location=m[1].trim();return}
      if((m=/^pages?\s*(?:shot)?\s*[:\-]\s*([\d.]+(?:\s+\d\/8)?)/i.exec(line))){out.pages=m[1].trim();mode=null;return}
      if(!hasScene){
        if(/re-?shoot/i.test(line)){mode='shot';secTag='Reshoot';return}
        if(/pulled/i.test(line)){mode='shot';secTag='Pulled';return}
        if(/\bv\.?\s?o'?s?\b|voice[\s-]?over/i.test(line)){mode='shot';secTag='VO';return}
        if(/dropped|not shot|already|moved|carried|postponed|cancel|om+it+ed|omit|cut from|removed/i.test(line)){mode='skip';secTag='';return}
        if(/scenes?/i.test(line)){mode='shot';secTag='';return}
      }
      /* "Wrap: 6:35PM", and the typos seen in real reports: "Wrap: PM 6:35PM" (Day 37 on), "11: 43PM", "18:20PM", "7.03 PM", "6:51 PM" */
      if((m=/^([a-z][a-z ]{1,24}?)\s*[:\-]\s*(?:[ap]\.?m\.?\s*)?(\d{1,2})\s*[:.]\s*(\d{2})\s*([ap])?\.?(?:m\.?)?\s*$/i.exec(line))){
        var lbl=m[1].trim().toLowerCase(),hh=+m[2],ap=(m[4]||'').toUpperCase();
        if(hh>12){ap=hh>=12?'PM':'AM';hh=hh%12||12}   /* 24-hour clock, with or without a stray PM */
        out.times.push({label:lbl.charAt(0).toUpperCase()+lbl.slice(1),time:hh+':'+m[3]+(ap?ap+'M':'')});return;
      }
      if(!mode||!hasScene)return;
      var re=/(?:^|[^\d\/])(\d{1,3})\s*\/\s*(\d{1,3}[A-Za-z]?)(?![\d\/A-Za-z])/g,found=[];
      while((m=re.exec(line)))found.push({ep:String(+m[1]),sc:normSc(m[2])});
      if(!found.length)return;
      var tags=[];if(secTag)tags.push(secTag);
      if(/re-?shoot/i.test(line)&&tags.indexOf('Reshoot')<0)tags.push('Reshoot');
      if(/\bpulled\b/i.test(line)&&tags.indexOf('Pulled')<0)tags.push('Pulled');
      var note=line.replace(/\b\d{1,3}\s*\/\s*\d{1,3}[A-Za-z]?\b/g,'').replace(/\bre-?shoot\b|\bpulled\b/gi,'').replace(/\s+/g,' ').replace(/[\s\-:,;–()]+$/,'').replace(/^[\s\-:,;–()]+/,'').trim();
      /* A VO line ("6/11 Christine VO", "Joy VO - 1/1", or under a VOs heading) is its own entry: it records the audio,
         never the picture, so it does not merge into (or get dropped by) the picture line for the same scene. */
      var isVO=tags.indexOf('VO')>=0||/\bV\.?\s?O\b|voice[\s-]?over/i.test(note);
      if(isVO&&tags.indexOf('VO')<0)tags.push('VO');
      found.forEach(function(f){
        var k=keyOf(f.ep,f.sc)+(isVO?'|vo':'');
        if(mode==='skip'){out.ignored.push(keyOf(f.ep,f.sc));return}
        if(seen[k]){tags.forEach(function(t){if(seen[k].tags.indexOf(t)<0)seen[k].tags.push(t)});if(note&&note!==seen[k].note)out.dups.push({ep:f.ep,sc:f.sc,note:note,tags:[],line:li});return}
        f.note=note;f.tags=tags.slice();f.line=li;seen[k]=f;out.shot.push(f);
      });
    });
    if(out.day==null)out.warnings.push('No shoot day number found. Type it in below.');
    if(!out.iso)out.warnings.push('Could not read the date. Pick it below.');
    if(!out.shot.length)out.warnings.push('No scenes found. Scenes must be written as episode/scene, for example 7/4.');
    if(out.ignored.length)out.warnings.push('Not logged, because the report lists them as not shot or already shot: '+out.ignored.join(', ')+'.');
    return out;
  }
  function locQuery(){var e=document.getElementById('loc');return e?e.value.trim():''}
  function locHits(kw){return daysAsc().filter(function(d){return textMatch(kw,d.location||'')})}
  function parseQuery(){
    var q=(document.getElementById('q').value||'').trim();if(!q)return null;
    var m=/^\D*?(\d{1,3})\D+(\d{1,3}[a-z]?)(?:\s*re-?shoot.*)?\s*$/i.exec(q);if(m)return {type:'scene',key:keyOf(m[1],m[2])};
    m=/^\D*?(\d{1,3})\D*$/.exec(q);if(m)return {type:'ep',ep:+m[1]};
    return {type:'bad'};
  }

  function renderAnswer(){
    var box=document.getElementById('answer'),q=parseQuery(),kw=locQuery();
    document.getElementById('q').classList.remove('miss');
    if(kw){
      var hits=locHits(kw);
      if(!hits.length){box.innerHTML='<div class="answer"><div class="line"><span class="verdict">No shoot day at \u201c'+esc(kw)+'\u201d</span></div><p class="muted">Try a shorter word, or part of the place name.</p></div>';return}
      box.innerHTML='<div class="answer shot"><div class="line"><span class="verdict">Shot there on '+hits.length+' day'+(hits.length===1?'':'s')+'</span></div><ul>'
        +hits.map(function(d){return '<li><strong>'+esc(dayRef(d))+'</strong><span class="muted">'+esc(d.location||'')+'</span>'+logLink(d)+'</li>'}).join('')
        +'</ul><p class="muted">Open a day below to see its scenes and the original report. Unlogged establishing shots will be in that day\u2019s footage.</p></div>';
      return;
    }
    if(!q||q.type==='ep'){box.innerHTML='';return}
    if(q.type==='bad'){box.innerHTML='<div class="answer"><p class="muted">Type an episode and scene number, like 7/4.</p></div>';return}
    var list=takes().filter(function(t){return t.key===q.key});
    if(!list.length){
      var logged=daysAsc().map(function(d){return d.day});
      var parts=q.key.split('/'),base=parts[0]+'/'+parts[1].replace(/[A-Z]+$/,''),near={};
      takes().forEach(function(t){if(t.key!==q.key&&t.key.replace(/[A-Z]+$/,'')===base)near[t.key]=t.day});
      var nearKeys=Object.keys(near).sort(cmpKey);
      document.getElementById('q').classList.add('miss');
      var sx=sceneNotes(+parts[0])[String(scParts(parts[1])[0])];
      if(sx&&parts[1]===String(scParts(parts[1])[0])){
        document.getElementById('q').classList.remove('miss');
        box.innerHTML='<div class="answer shot"><div class="line"><span class="sc">'+esc(q.key)+'</span><span class="verdict">'+(sx.type==='Estab'?'Estab':'Flashback')+'</span></div>'
          +'<p><span class="tag '+sx.type+'">'+sx.type+'</span> '+(sx.type==='Estab'?'An establishing shot in the script (a drive-by, transition or exterior, often with voices off screen). Counted as shot.':'A flashback in the script. Counted as shot.')+'</p></div>';
        return;
      }
      box.innerHTML='<div class="answer notshot" role="alert"><div class="line"><span class="sc">'+esc(q.key)+'</span><span class="verdict">Not shot</span></div>'
        +'<p>Episode '+esc(parts[0])+', Scene '+esc(parts[1])+' is not in any continuity report logged so far'+(logged.length?' (Day '+logged.join(', ')+')':'')+'.</p>'
        +(function(){var x=sceneNotes(+parts[0])[String(scParts(parts[1])[0])];if(!x)return '';return '<p><span class="tag '+x.type+'">'+x.type+'</span> '+(x.type==='Estab'?'An establishing shot in the script, so it is not counted as to shoot.':'A flashback in the script, so it is counted as shot.')+'</p>'})()
        +(function(){var L=sceneList(+parts[0]);return L.length&&L.indexOf(scParts(parts[1])[0])<0?'<p><strong>Check the number.</strong> Scene '+esc(parts[1])+' is not in the Episode '+esc(parts[0])+' script, which runs from scene '+L[0]+' to '+L[L.length-1]+'.</p>':''})()
        +(nearKeys.length?'<p><strong>Similar scene shot:</strong> '+nearKeys.map(function(k){return esc(k)+' on '+esc(dayRef(near[k]))}).join(', ')+'. Check it is not the same scene under another number.</p>':'')
        +'<div class="tip"><strong>Before you mark it missing,</strong> check whether it was shot as an establishing shot, insert, cutaway, B-roll, VO or pickup and left out of the report. Type the scene\u2019s location in the Location box to find the days the crew was there, then check those days\u2019 log sheets. '+folderLink(LOG_FOLDER,'Open log sheets \u2197')+'</div></div>';
      return;
    }
    box.innerHTML='<div class="answer shot"><div class="line"><span class="sc">'+esc(q.key)+'</span><span class="verdict">Shot'+(list.length>1?' '+list.length+' times':'')+'</span></div><ul>'
      +list.map(function(t){return '<li><strong>'+esc(dayRef(t.day))+'</strong>'+logLink(t.day)+(t.ext?'<span class="tag Reshoot">'+esc(t.ext)+'</span>':'')+tagsHtml(t.tags.filter(function(x){return x!=='Reshoot'}))+(t.note?'<span class="muted">'+esc(t.note)+'</span>':'')+'</li>'}).join('')
      +'</ul></div>';
  }

  function seasonSeg(){
    return '<div class="seg" role="group" aria-label="Season">'+[1,2,3,4].map(function(n){return '<button type="button" data-season="'+n+'" aria-pressed="'+(ui.season===n)+'"><span class="hide-xs">Season&nbsp;</span><span class="show-xs">S</span>'+n+'</button>'}).join('')+'</div>';
  }
  function renderControls(){
    if((ui.view==='post'&&!canNote())||(ui.view==='admin'&&!isAdmin()))ui.view=isSignedIn()?'me':'scenes';
    if(ui.view==='me'&&!isSignedIn())ui.view='scenes';
    try{document.body.setAttribute('data-view',ui.view)}catch(e){}
    var md=missingDays().length,tc=md?' <span class="tabcount" title="'+md+' shoot day'+(md===1?'':'s')+' with no report">'+md+'</span>':'';
    function vlab(icon,long,short){return '<span class="vi" aria-hidden="true">'+icon+'</span><span class="vl">'+long+'</span><span class="vs" aria-hidden="true">'+short+'</span>'}
    var vs=[['scenes',vlab(ICONS.scenes,'Scenes','Scenes')],['days',vlab(ICONS.days,'Daily reports','Reports')+tc]];
    var subs=isSignedIn()?'<div class="navsubs">'+folderLink(LOG_FOLDER,'Log sheets \u2197','navsub')+(SCRIPTS_FOLDER?folderLink(SCRIPTS_FOLDER,'Scripts \u2197','navsub'):'')+'</div>':'';
    if(isSignedIn())vs.push(['me','<span class="vi" aria-hidden="true">'+badge(myProfile().animal,'sm')+'</span><span class="vl"><span class="metxt">Signed in as </span>'+esc(myProfile().name)+'</span><span class="vs" aria-hidden="true">Me</span>']);
    if(canNote())vs.push(['post',vlab(ICONS.post,'Post production','Post')]);if(isAdmin())vs.push(['admin',vlab(ICONS.admin,'Activity','Activity')]);
    document.getElementById('views').innerHTML=vs.map(function(v){return '<button type="button" data-view="'+v[0]+'" aria-pressed="'+(ui.view===v[0])+'"'+(v[0]==='me'?' class="metab"':'')+'>'+v[1]+'</button>'+(v[0]==='days'?subs:'')}).join('');
    var srch=document.querySelector('.search');if(srch)srch.hidden=ui.view==='post'||ui.view==='admin'||ui.view==='me';
    var pt=document.getElementById('ptitle'),a1=(ui.season-1)*PER_SEASON+1,b1=ui.season*PER_SEASON;
    var names={scenes:'Scenes',days:'Daily reports',post:'Post production',admin:'Activity',me:'Your page'};
    if(pt)pt.innerHTML='<span class="pkick">'+esc(names[ui.view]||'')+'</span>'+(ui.view==='scenes'?'<h2 class="ph">Season '+ui.season+' <small>Episodes '+a1+' to '+b1+'</small></h2>':ui.view==='days'?'<h2 class="ph">Daily reports <small>'+state.days.length+' shoot days</small></h2>':'');
    var f=document.getElementById('filters');
    if(ui.view==='post'||ui.view==='me'){f.innerHTML='';return}
    if(ui.view==='days'){if(!document.getElementById('f-day'))f.innerHTML='<label for="f-day" class="sr">Search daily reports</label><input id="f-day" class="daysearch" type="search" autocomplete="off" spellcheck="false" placeholder="Search reports: day, date, cast, location, scene" value="'+esc(ui.dq||'')+'">';return}
    if(ui.view!=='scenes'){f.innerHTML='';return}
    f.innerHTML=seasonSeg()+'<div class="seg lb" role="group" aria-label="Layout"><button type="button" data-act="view-list" aria-pressed="'+(ui.show!=='board')+'">List</button><button type="button" data-act="view-board" aria-pressed="'+(ui.show==='board')+'">Board</button></div><label for="f-show" class="sr">Show</label><select id="f-show" autocomplete="off"><option value="all">All scenes</option><option value="board"'+(ui.show==='board'?' selected':'')+'>Board</option><option value="todo"'+(ui.show==='todo'?' selected':'')+'>Not shot yet</option><option value="vo"'+(ui.show==='vo'?' selected':'')+'>VOs to record</option><option value="Check"'+(ui.show==='Check'?' selected':'')+'>Needs a check</option><option value="Pulled"'+(ui.show==='Pulled'?' selected':'')+'>Pulled</option><option value="Reshoot"'+(ui.show==='Reshoot'?' selected':'')+'>Reshoots</option></select>';
  }

  /* A Continued choice lives on the scene's own line, with a small Undo for the team. */
  /* Once a repeat is decided it leaves the repeats box (Nick 08.12.2026): its tag (Reshoot, Duplicate, Continued) and this Undo sit on the scene line. */
  function contUndo(t){return t.decided&&t.decided.decision&&isEditor()?'<button type="button" class="linkbtn contundo" data-decide="" data-scene="'+esc(t.key)+'" data-day="'+t.day.day+'" aria-label="Undo '+esc(t.decided.decision)+' for '+esc(t.key)+' on Day '+t.day.day+'">Undo</button>':''}
  /* Every scene in an open episode, in script order (1, 2, 3 ...). A scene that was shot shows each
     take; one that was not shows "Not shot yet". Labels (Estab, Flashback, Part shot, Reshoot ...)
     sit at the end of the line. Logged scenes that are not in the script are slotted in by number. */
  function episodeRows(ep,g,pr,hit){
    var notes=sceneNotes(ep),byBase={},items=[];
    g.forEach(function(t){if(t.tags.indexOf('VO')>=0)return;var n=scParts(t.key.split('/')[1])[0];(byBase[n]=byBase[n]||[]).push(t)});
    var partOf={};(pr?pr.part:[]).forEach(function(x){partOf[x.n]=x.parts});
    sceneList(ep).forEach(function(n){
      var takes=byBase[n]||[],x=notes[String(n)];delete byBase[n];
      if(partOf[n])items.push({key:ep+'/'+n,ph:'part',parts:partOf[n],label:x&&x.type});
      if(takes.length)takes.forEach(function(t){items.push({key:t.key,t:t})});
      else items.push({key:ep+'/'+n,ph:x?x.type:'todo',label:x&&x.type});
    });
    Object.keys(byBase).forEach(function(n){byBase[n].forEach(function(t){items.push({key:t.key,t:t,extra:true})})});
    items.sort(function(a,b){return cmpKey(a.key,b.key)||(a.ph==='part'?-1:b.ph==='part'?1:0)});
    var all=takes();
    return items.map(function(it,i){
      var out;if(it.t)out=row(it.t,hit,false,true);else{
      var lab=it.label?'<span class="tag '+it.label+'">'+it.label+'</span>':'';
      var txt=it.ph==='todo'?'<span class="ns-todo">Not shot yet</span>'
        :it.ph==='part'?'<span class="ns-part">Part shot: only '+esc(it.parts.join(', '))+' logged</span>'
        :it.ph==='Estab'?'<span class="muted">Counted as shot</span>'
        :'<span class="muted">Counted as shot</span>';
      var tags=(it.ph==='part'?'<span class="tag Part-shot">Part shot</span>':'')+lab;
      out='<tr class="sline '+(it.ph==='todo'?'todo':it.ph==='part'?'part':'quiet')+(hit===it.key?' hit':'')+'"><td class="sc">'+esc(it.key)+'</td><td class="when">'+txt+(tags?'<div class="sub show-sm">'+tags+'</div>':'')+'</td><td class="loc hide-sm"></td><td class="note hide-sm">'+tags+'</td></tr>';}
      var base=scParts(it.key.split('/')[1])[0],nx=items[i+1];
      if(!nx||scParts(nx.key.split('/')[1])[0]!==base)out+=voSub(ep,base,all);
      return out;
    }).join('')+voEditRow(ep);
  }
  /* Signed in: fix the VO list by hand. Add one the script reading missed, undo a removal. */
  function voEditRow(ep){
    if(!isEditor())return '';
    var rm=voRemoved(ep),open=ui.voAdd===ep,L=sceneList(ep);
    var h='<tr class="voedit"><td class="sc"></td><td colspan="3">';
    if(open){
      h+='<div class="voform"><label>Scene <select id="vo-sc">'+L.map(function(n){return '<option value="'+esc(n)+'">'+ep+'/'+esc(n)+'</option>'}).join('')+'</select></label>'
        +'<label>Name <input id="vo-name" type="text" maxlength="30" autocomplete="off" placeholder="e.g. Joy"></label>'
        +'<button type="button" class="btn small" data-act="vo-add-save" data-vep="'+ep+'">Add VO</button>'
        +'<button type="button" class="btn small ghost" data-act="vo-add-cancel">Cancel</button></div>';
    }else h+='<button type="button" class="linkbtn" data-act="vo-add-open" data-vep="'+ep+'">+ Add a VO the script missed</button>';
    if(rm.length)h+='<div class="voremoved"><span class="muted">Not VOs (taken off by hand):</span>'+rm.map(function(r){
      return '<span class="vochip off">'+ep+'/'+esc(r.sc)+' '+esc(niceName(r.name))+'<button type="button" class="vox" data-act="vo-undo" data-vep="'+ep+'" data-sc="'+esc(r.sc)+'" data-name="'+esc(r.name)+'" title="Put back" aria-label="Put '+esc(niceName(r.name))+' back">\u21ba</button></span>'}).join('')+'</div>';
    return h+'</td></tr>';
  }
  function voFixSet(ep,sc,name,set){
    if(!isEditor()){openLogin();return}
    if(ui.robot&&ui.robot<14){toast('Fixing VOs needs the Google script at version 14.');return}
    var k=(+ep)+'/'+(+sc)+'|'+String(name).toUpperCase().replace(/\s+/g,' ').trim(),had=state.voFix[k];
    var seeded=VO_FIX_SEED[k];
    /* An undo of a removal Nick asked for in chat is saved as an explicit "add" so it beats the seed. */
    var val=set===''&&seeded==='no'?'add':set;
    if(val)state.voFix[k]=val;else delete state.voFix[k];
    state.days=buildDays(state.rows,[]);renderMain();
    callScript({action:'vofix',scene:(+ep)+'/'+(+sc),name:name,set:val}).then(function(r){
      if(!r.ok){if(had)state.voFix[k]=had;else delete state.voFix[k];state.days=buildDays(state.rows,[]);renderMain();toast(r.error==='bad_request'&&ui.robot<14?'Fixing VOs needs the Google script at version 14.':errText(r));return}
      applyServerRows(r);
      toast(val==='no'?ep+'/'+sc+' '+niceName(name)+': not a VO':val==='add'?ep+'/'+sc+' '+niceName(name)+' added as a VO':'Change undone');
    });
  }
  /* VOs of a scene, on their own line just under it: red until recorded, green with a tick after */
  function voSub(ep,n,all){
    var vs=voList(ep,all).filter(function(v){return scParts(v.sc)[0]===n});if(!vs.length)return '';
    var left=vs.filter(function(v){return !v.done}).length;
    return '<tr class="vosub'+(left?'':' alldone')+'"><td class="sc"><span class="voarrow" aria-hidden="true">\u21B3</span></td><td colspan="3">'
      +vs.map(function(v){return '<span class="vochip'+(v.done?' done':'')+'">VO '+esc(v.name)+(v.done?' \u2713':'')
        +(isEditor()?'<button type="button" class="vox" data-act="vo-no" data-vep="'+ep+'" data-sc="'+esc(scParts(v.sc)[0])+'" data-name="'+esc(String(v.name).toUpperCase())+'" title="Not a VO" aria-label="'+esc(v.name)+' is not a VO">\u00d7</button>':'')+'</span>'}).join('')
      +(left?'<span class="vonote">'+(left===1?'VO to record':left+' VOs to record')+'</span>':'')+'</td></tr>';
  }
  function row(t,hit,showEp,noVo){
    var other=t.tags.filter(function(x){return x!=='Reshoot'});
    var sn=sceneNotes(t.ep)[String(scParts(t.key.split('/')[1])[0])];if(sn)other=other.concat([sn.type]);
    var vt=!noVo&&ui.view==='scenes'&&t.tags.indexOf('VO')<0?voTag(t.ep,scParts(t.key.split('/')[1])[0],takes()):'';
    if(!inScript(t.ep,t.key.split('/')[1]))other=other.concat(['Not in script']);
    return '<tr'+(hit===t.key?' class="hit"':'')+'><td class="sc">'+esc(t.key)+(t.ext?'<span class="ext">'+esc(t.ext)+'</span>':'')+'</td><td class="when">'+esc(dayRef(t.day))+' '+logLink(t.day,'Log')+'<div class="sub show-sm">'+esc(t.day.location||'')+(other.length||t.note||vt?'<br>':'')+tagsHtml(other)+vt+contUndo(t)+(t.note?'<span class="muted">'+esc(t.note)+'</span>':'')+'</div></td><td class="loc hide-sm">'+esc(t.day.location||'')+'</td><td class="note hide-sm">'+tagsHtml(other)+vt+contUndo(t)+(t.note?'<span class="muted">'+esc(t.note)+'</span>':'')+'</td></tr>';
  }
  var HEAD='<thead><tr><th>Scene</th><th>Shot on</th><th class="hide-sm">Location</th><th class="hide-sm">Notes</th></tr></thead>';
  /* Scenes, one season at a time: 13 episodes, numbered 1 to 52 the same way as Post production. */
  try{ui.panelHidden=localStorage.getItem('njw-panel')==='hidden'}catch(e){}
  var PANEL_ICON='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/></svg>';
  /* Right side panel (mockups A and B): latest day, repeats to decide, season at a glance. Desktop only; hide or show with the panel button. */
  function renderPanel(){
    if((ui.view!=='scenes'&&ui.view!=='days')||ui.panelHidden)return '';
    var all=takes(),f=seasonFigures(ui.season,all),last=daysAsc().slice(-1)[0],r=repeatList(),md=missingDays();
    var wd=function(iso){var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(iso||'');return m?['SUN','MON','TUE','WED','THU','FRI','SAT'][new Date(+m[1],+m[2]-1,+m[3]).getDay()]+' '+fmtShort(iso).toUpperCase():''};
    var h='<div class="rphd"><span>At a glance</span><button type="button" class="pnlbtn" data-act="panel-hide" aria-label="Hide side panel" title="Hide panel">'+PANEL_ICON+'</button></div>';
    if(last){var n=entriesOf(last).length,hr=hours(last);
      h+='<section class="pcard"><span class="pkicker">Latest \u00b7 Day '+last.day+(last.iso?' \u00b7 '+wd(last.iso):'')+'</span><b class="ploc">'+esc(last.location||'')+'</b>'
        +'<div class="pnums"><div><b>'+n+'</b><span>scene'+(n===1?'':'s')+'</span></div>'+(last.pages?'<div><b>'+esc(pageNum(last.pages)?String(pageNum(last.pages)):last.pages)+'</b><span>pages</span></div>':'')+(hr?'<div><b>'+esc(hr)+'</b><span>call to wrap</span></div>':'')+'</div>'
        +'<button type="button" class="plink" data-act="open-day" data-day="'+last.day+'">Open the report \u2192</button></section>';}
    if(r.pending.length)h+='<section class="pcard prep"><b class="prh">'+r.pending.length+' repeat'+(r.pending.length===1?'':'s')+' to decide</b>'
      +r.pending.map(function(it){return '<div class="pri"><b class="mono">'+esc(it.key)+'</b><span>Day '+(it.first?it.first.day:'?')+' and Day '+it.day.day+'</span>'
        +(isEditor()?'<div class="practs"><button type="button" class="prb re" data-decide="Reshoot" data-scene="'+esc(it.key)+'" data-day="'+it.day.day+'">Reshoot</button><button type="button" class="prb" data-decide="Duplicate" data-scene="'+esc(it.key)+'" data-day="'+it.day.day+'">Duplicate</button><button type="button" class="prb" data-decide="Continued" data-scene="'+esc(it.key)+'" data-day="'+it.day.day+'">Continued</button></div>'
          +'<div class="pred"><span>Edit:</span>'+(it.first?'<button type="button" class="linkbtn" data-act="edit-day" data-day="'+it.first.day+'">Day '+it.first.day+'</button>':'')+'<button type="button" class="linkbtn" data-act="edit-day" data-day="'+it.day.day+'">Day '+it.day.day+'</button></div>'
          :'')+'</div>'}).join('')
      +(isEditor()?'<button type="button" class="linkbtn prhelp" data-act="rp-help" aria-expanded="'+!!ui.rpHelp+'">What do these mean?</button>'+(ui.rpHelp?'<p class="prhelptxt"><b>Reshoot</b>: shot again on purpose. <b>Duplicate</b>: logged twice by mistake, only the first day counts. <b>Continued</b>: the same scene finished on another day, like a phone-call VO.</p>':''):'<p class="prhelptxt">Sign in to decide.</p>')+'</section>';
    h+='<section class="pcard"><b class="pgh">Season '+ui.season+' at a glance</b>'
      +'<div class="pgl"><span>Episodes all shot</span><b>'+f.done+' of '+(f.eps||PER_SEASON)+'</b></div>'
      +'<div class="pgl"><span>Scenes to shoot</span><b class="'+(f.left?'red':'ok')+'">'+f.left+'</b></div>'
      +'<div class="pgl"><span>VOs to record</span><b class="'+(f.vo?'amb':'ok')+'">'+f.vo+'</b></div>'
      +'<div class="pgl"><span>Missing reports</span><b class="'+(md.length?'red':'ok')+'">'+(md.length?'Day '+md.join(', '):'None')+'</b></div></section>';
    return h;
  }
  var ICONS={
    scenes:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M8 5l-2 4M13 5l-2 4M18 5l-2 4"/></svg>',
    days:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>',
    post:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16v10H4zM9 20h6M12 16v4"/></svg>',
    admin:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>'
  };
  /* Season numbers for the tiles (desktop) and the latest call sheet (phone). */
  function seasonFigures(season,all){
    var f={eps:0,done:0,left:0,vo:0};
    seasonEps(season).forEach(function(ep){var pr=progress(ep,all);if(!pr)return;f.eps++;if(!pr.left.length&&!pr.part.length)f.done++;f.left+=pr.left.length;f.vo+=voPending(ep,all).length});
    return f;
  }
  function timeOf(d,re){var t=(d.times||[]).filter(function(x){return re.test(x.label)})[0];return t?t.time.replace(/:00(?=[AP]M)/,'').replace(/([AP])M$/,' $1M'):''}
  function renderKpis(){
    if(ui.show==='board')return '';
    var all=takes(),f=seasonFigures(ui.season,all),last=daysAsc().slice(-1)[0];
    var tiles=(ui.panelHidden?'<button type="button" class="pnlbtn pnlshow" data-act="panel-show" aria-label="Show side panel" title="Show panel">'+PANEL_ICON+'</button>':'')+'<section class="kpis'+(ui.panelHidden?'':' withpanel')+'" aria-label="Season '+ui.season+' at a glance">'
      +'<div class="kpi"><span>Episodes fully shot</span><b>'+f.done+' <small>of '+(f.eps||PER_SEASON)+'</small></b></div>'
      +'<div class="kpi"><span>Scenes still to shoot</span><b class="'+(f.left?'red':'ok')+'">'+f.left+'</b></div>'
      +'<div class="kpi"><span>VOs to record</span><b class="'+(f.vo?'amb':'ok')+'">'+f.vo+'</b></div>'
      +'<div class="kpi"><span>Latest report</span><b>'+(last?'Day '+last.day+' <small>'+esc(fmtDate(last.iso)||last.date||'')+'</small>':'None')+'</b></div></section>';
    var sheet='';
    if(last){
      var cells=[['Call',/call/i],['First shot',/first/i],['Lunch',/lunch\s*in|^lunch$/i],['Wrap',/wrap/i]].map(function(x){var t=timeOf(last,x[1]);return t?'<div><b>'+esc(t)+'</b><span>'+x[0]+'</span></div>':''}).join('');
      var n=entriesOf(last).length,h=hours(last);
      sheet='<section class="callsheet" aria-label="Latest call sheet"><div class="cshead"><span>Latest call sheet</span><span>'+esc(fmtDate(last.iso)||last.date||'')+'</span></div>'
        +'<div class="csday"><b>Day '+last.day+'</b><span>'+esc(last.location||'')+(last.cast?' \u00b7 '+esc(last.cast.replace(/,\s*$/,'')):'')+'</span></div>'
        +(cells?'<div class="cstimes">'+cells+'</div>':'')
        +'<div class="csnums"><span><b>'+n+'</b> scene'+(n===1?'':'s')+'</span>'+(last.pages?'<span><b>'+esc(last.pages)+'</b> pages</span>':'')+(h?'<span><b>'+esc(h)+'</b> call to wrap</span>':'')+'</div>'
        +'<button type="button" class="csopen" data-act="open-day" data-day="'+last.day+'">Open the report \u203A</button></section>';
    }
    return tiles+sheet;
  }
  /* Board: one box per script scene, in script order (design B). */
  function renderBoard(season,all){
    var a=(season-1)*PER_SEASON+1,b=season*PER_SEASON;
    var html='<div class="tablewrap board"><div class="seasonhead"><b>Season '+season+'</b><span class="muted">Every box is a scene, in script order. Tap an episode to open it.</span></div>'
      +'<p class="bdlegend"><span><i class="c shot"></i>Shot</span><span><i class="c left"></i>To shoot</span><span><i class="c estab"></i>Estab or flashback</span><span><i class="c shot vo"></i>VO to record</span></p><div class="bdrows">';
    seasonEps(season).forEach(function(ep){
      var list=sceneList(ep),pr=progress(ep,all),vos={};
      voPending(ep,all).forEach(function(v){vos[scParts(v.sc)[0]]=(vos[scParts(v.sc)[0]]||[]).concat(niceName(v.name))});
      var left={};if(pr)pr.left.forEach(function(n){left[n]=1});if(pr)pr.part.forEach(function(x){left[x.n]=1});
      var nleft=pr?pr.left.length+pr.part.length:0,nvo=Object.keys(vos).reduce(function(s,k){return s+vos[k].length},0);
      var cells=list.length?list.map(function(n){
        var st=estabIn(ep,n)?'estab':left[n]?'left':'shot',label=ep+'/'+n+': '+(st==='left'?'not shot yet':st==='estab'?'estab or flashback, counted as shot':'shot')+(vos[n]?', VO to record ('+vos[n].join(', ')+')':'');
        return '<i class="c '+st+(vos[n]?' vo':'')+'" title="'+esc(label)+'"></i>';
      }).join(''):'<span class="muted bdnone">No script in Drive yet</span>';
      var st=!list.length?'':nleft?'<b class="red">'+nleft+' to shoot</b>':'<b class="ok">All shot</b>';
      html+='<button type="button" class="bdrow'+(list.length&&!nleft?' done':'')+'" data-act="board-open" data-bep="'+ep+'" aria-label="Episode '+ep+', '+(nleft?nleft+' to shoot':'all shot')+(nvo?', '+nvo+' VO'+(nvo>1?'s':'')+' to record':'')+'"><span class="bdep">Ep '+ep+'</span><span class="bdcells">'+cells+'</span><span class="bdst">'+st+(nvo?'<span class="amb">'+nvo+' VO'+(nvo>1?'s':'')+'</span>':'')+'</span></button>';
    });
    return html+'</div></div>';
  }
  function renderScenes(){
    /* The Show menu on screen is the truth: a browser that restores an old choice after a reload
       can no longer leave the list filtered by something the menu does not show. */
    var fs=document.getElementById('f-show');if(fs&&fs.value&&fs.value!==ui.show)ui.show=fs.value;
    var q=parseQuery(),all=takes(),rows=all,notShot=ui.show==='todo',voMode=ui.show==='vo';
    if(ui.show==='board'&&!document.getElementById('q').value.trim())return renderBoard(ui.season,all);
    if(ui.show!=='all'&&ui.show!=='board'&&!notShot&&!voMode)rows=rows.filter(function(t){return t.tags.indexOf(ui.show)>=0});
    var hit=null,only=null;
    if(q&&q.type==='scene'){only=+q.key.split('/')[0];ui.openEp=only;hit=q.key;if(!all.some(function(t){return t.key===q.key}))return ''}
    else if(q&&q.type==='ep'){only=q.ep;ui.openEp=q.ep}
    var by={};rows.forEach(function(t){(by[t.ep]=by[t.ep]||[]).push(t)});
    var season=only!=null&&only>=1&&only<=EPISODES?seasonOf(only):ui.season;
    var eps=only!=null?[only]:seasonEps(season);
    if(notShot)eps=eps.filter(function(ep){var pr=progress(ep,all);return pr&&(pr.left.length||pr.part.length)});
    else if(voMode)eps=eps.filter(function(ep){return voPending(ep,all).length});
    else if(ui.show!=='all')eps=eps.filter(function(ep){return by[ep]&&by[ep].length});
    var a=(season-1)*PER_SEASON+1,b=season*PER_SEASON;
    var head='<div class="seasonhead"><b>Season '+season+'</b><span class="muted">Episodes '+a+' to '+b+'</span></div>';
    if(only!=null&&(only<1||only>EPISODES))head='';
    if(!eps.length){
      var msg=notShot?'Every scene in the Season '+season+' scripts has been shot.':voMode?'Every VO in the Season '+season+' scripts has been recorded.':'Nothing in Season '+season+' matches this filter.';
      return '<div class="tablewrap">'+head+'<p class="empty">'+esc(msg)+' <button type="button" class="linkbtn" data-act="show-all">Show all scenes</button></p></div>';
    }
    var html='<div class="tablewrap epl">'+head+'<table'+(ui.openEp&&eps.indexOf(ui.openEp)>=0?' class="hasopen"':'')+'>'+(notShot||voMode?'':HEAD)+'<tbody>'
      +'<tr class="colhead" aria-hidden="true"><td colspan="4"><div class="grprow"><span class="ch1">Episode</span><span class="ch2">Scenes</span><span class="ch3">Picture</span><span class="ch4">Audio</span><span class="ch5">Script</span></div></td></tr>';
    eps.forEach(function(ep){
      var g=by[ep]||[],open=ui.openEp===ep,pr=progress(ep,all),sc=scriptFor(ep),sub;
      if(pr)sub=(pr.left.length||pr.part.length?'':'<span class="prog done"><span class="tick" aria-hidden="true">\u2713</span>All shot</span>');
      else if(g.length)sub='<span class="prog">No script yet</span>';
      else sub='<span class="prog noscript">No script in Drive yet</span>';
      var checks=g.filter(function(t){return t.tags.indexOf('Check')>=0}).length;
      var vpn=voPending(ep,all).length,allDone=pr&&!pr.left.length&&!pr.part.length;
      html+='<tr class="grp'+(open?' open':'')+(pr||g.length?'':' empty')+(allDone?' allshot':'')+'"><td colspan="4"><div class="grprow">'
        +'<span class="epbadge'+(pr&&!allDone?' todo':'')+'" aria-hidden="true">'+ep+'</span>'
        +'<button type="button" class="grpbtn" data-ep="'+ep+'" aria-expanded="'+open+'">Episode '+ep+(allDone?'':sub)+'</button>'
        +(pr?'<span class="epbar" aria-hidden="true"><i style="width:'+(pr.shot/pr.total*100).toFixed(1)+'%"></i></span>':'<span class="epbar none" aria-hidden="true"></span>')
        +'<span class="cpic">'+(allDone?'<span class="prog done"><span class="tick" aria-hidden="true">\u2713</span>All shot</span>':'')
        +(pr&&pr.left.length?'<span class="togo">'+pr.left.length+'<span class="lg"> to shoot</span><span class="sm"> left</span></span>':'')
        +(pr&&pr.part.length?'<span class="partpill">'+pr.part.length+' part<span class="lg"> shot</span></span>':'')+'</span>'
        +'<span class="caud">'+(vpn?'<span class="vopill">'+vpn+' <span class="lg">pending </span>VO'+(vpn>1?'s':'')+'</span>':'<span class="nil" aria-hidden="true">\u2014</span>')+'</span>'
        +(post.loaded&&airingEp()===ep?'<span class="onairchip">On air</span>':'')
        +(checks?'<span class="needcheck">'+checks+' to check</span>':'')
        +(sc?'<a class="scriptlink" href="'+esc(sc.url)+'" target="_blank" rel="noopener" title="'+esc(sc.name)+'">Script ↗</a>':'')
        +'<button type="button" class="grpfill" data-ep="'+ep+'" tabindex="-1" aria-hidden="true"><span class="chev">›</span></button></div>'
        +'</td></tr>';
      if(!open)return;
      if(voMode){
        html+='<tr class="left vos"><td colspan="4"><div class="leftgrp"><span class="lbl vo">VOs to record</span><ul class="volist">'+voPending(ep,all).map(function(v){
          return '<li><span class="mono">'+ep+'/'+esc(v.sc)+'</span><b>'+esc(v.name)+'</b><span class="muted">'+(v.shot?'Scene shot, VO missing':'Scene not shot yet')+'</span>'+(isEditor()?'<button type="button" class="linkbtn vonot" data-act="vo-no" data-vep="'+ep+'" data-sc="'+esc(scParts(v.sc)[0])+'" data-name="'+esc(String(v.name).toUpperCase())+'">Not a VO</button>':'')+'</li>'}).join('')+'</ul></div></td></tr>';
        return;
      }
      if(notShot){
        if(pr&&(pr.left.length||pr.part.length))html+='<tr class="left"><td colspan="4">'
          +(pr.left.length?'<div class="leftgrp"><span class="lbl">Not shot yet</span>'+pr.left.map(function(n){return '<span class="chip">'+ep+'/'+n+'</span>'}).join('')+'</div>':'')
          +(pr.part.length?'<div class="leftgrp"><span class="lbl pt">Part shot, check the rest was shot</span>'+pr.part.map(function(x){return '<span class="chip pt">'+ep+'/'+x.n+' <small>only '+esc(x.parts.join(', '))+'</small></span>'}).join('')+'</div>':'')
          +'</td></tr>';
        return;
      }
      if(ui.show==='all'&&sceneList(ep).length){html+=episodeRows(ep,g,pr,hit);return}
      if(!notShot){
        if(g.length)html+=g.map(function(t){return row(t,hit)}).join('');
        else html+='<tr><td colspan="4" class="muted">'+(sc?'Nothing from Episode '+ep+' is in the reports logged so far.':'No script for Episode '+ep+' in the Scripts folder yet, and nothing logged. Name the file like EPISODE '+ep+'.pdf and it appears within 30 minutes, or use Check Drive now.')+'</td></tr>';
      }
    });
    return html+'</tbody></table></div>';
  }

  function sceneListText(list){
    return list.slice().sort(function(x,y){return cmpKey(keyOf(x.ep,x.sc),keyOf(y.ep,y.sc))}).map(function(s){
      return '<span class="mono">'+esc(keyOf(s.ep,s.sc))+'</span> '+tagsHtml(s.tags)+(s.note?'<span class="muted">('+esc(s.note)+')</span>':'');
    }).join(' &nbsp;·&nbsp; ');
  }

  /* Log sheets are due by the end of the day after the shoot. */
  function logDue(d){var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(d.iso||'');return m?new Date(+m[1],+m[2]-1,+m[3]+2).getTime():0}
  function logMissing(d){var due=logDue(d);return !d.log&&due&&Date.now()>due}
  function dmy(ms){var x=new Date(ms);return pad(x.getDate())+'.'+pad(x.getMonth()+1)+'.'+x.getFullYear()}
  /* Shoot day numbers with no report between Day 1 and the newest day logged (Nick 08.12.2026). */
  function missingDays(){
    var have={},max=0;daysAsc().forEach(function(d){have[d.day]=1;if(d.day>max)max=d.day});
    var out=[];for(var i=1;i<max;i++)if(!have[i])out.push(i);return out;
  }
  function missingBar(){
    var m=missingDays();if(!m.length)return '';
    return '<div class="logwarn daymiss" role="status"><strong>'+(m.length===1?'Day '+m[0]+' has':m.length+' shoot days have')+' no daily report yet'+(m.length>1?': Day '+m.join(', Day '):'')+'.</strong> '
      +(isEditor()?'<button type="button" class="btn small" data-act="add">Add '+(m.length===1?'Day '+m[0]:'a day')+'</button>':'Ask the admin to add '+(m.length===1?'it':'them')+'.')+'</div>';
  }
  /* Daily reports search: day number ("37", "Day 37"), date, cast, location, scene ("28/15") or any word in the report. */
  function dayHit(d,q){
    q=String(q||'').trim();if(!q)return true;
    var m=/^(?:day\s*)?(\d{1,3})$/i.exec(q);if(m)return d.day===+m[1];
    m=/^(\d{1,3})\s*\/\s*(\d{1,3}[a-z]?)$/i.exec(q);
    if(m){var k=keyOf(m[1],m[2]).toLowerCase(),base=k.replace(/[a-z]$/,'');return entriesOf(d).some(function(e){var x=keyOf(e.ep,e.sc).toLowerCase();return x===k||x.replace(/[a-z]$/,'')===base})||(d.raw||'').toLowerCase().indexOf(m[1]+'/'+m[2].toLowerCase())>=0}
    var text=['Day '+d.day,fmtDate(d.iso),d.date,d.cast,d.location,d.raw].join(' ');
    return text.toLowerCase().indexOf(q.toLowerCase())>=0||textMatch(q,[d.cast,d.location,d.date].join(' '));
  }
  function renderDays(){
    var kw=locQuery(),days=kw?locHits(kw).reverse():daysAsc().reverse();
    var dq=(ui.dq||'').trim();
    var showBtn=ui.panelHidden?'<button type="button" class="pnlbtn pnlshow" data-act="panel-show" aria-label="Show side panel" title="Show panel">'+PANEL_ICON+'</button>':'';
    if(dq){days=days.filter(function(d){return dayHit(d,dq)});if(!days.length)return '<div class="tablewrap"><p class="empty">No daily report matches “'+esc(dq)+'”. <button type="button" class="linkbtn" data-act="dq-clear">Clear search</button></p></div>'}
    if(kw&&!days.length)return '';
    if(!days.length)return '<div class="tablewrap"><p class="empty">No daily reports logged yet.</p></div>';
    var miss=daysAsc().filter(logMissing);
    var html=showBtn+(!kw&&!dq?missingBar():'')+(dq?'<p class="dqcount muted">'+days.length+' day'+(days.length===1?'':'s')+' match “'+esc(dq)+'” <button type="button" class="linkbtn" data-act="dq-clear">Clear</button></p>':'')+(miss.length&&!kw&&!dq?'<div class="logwarn" role="status"><strong>'+(miss.length===1?'1 day is':miss.length+' days are')+' missing a log sheet:</strong> '+miss.map(function(d){return 'Day '+d.day}).join(', ')
        +'. Upload the PDF named like <span class="mono">Day '+miss[0].day+' '+esc(fmtDate(miss[0].iso).replace(/^0/,'').replace(/\.0/,'.'))+'.pdf</span> to the '+(isSignedIn()?folderLink(LOG_FOLDER,'log sheets folder \u2197'):'log sheets folder')+'. It links by itself.</div>':'')
      +'<div class="tablewrap"><table class="daytbl"><thead><tr><th>Shoot day</th><th>Location</th><th class="num hide-sm">Scenes</th><th class="num hide-sm">Pages</th><th class="num hide-sm">Call to wrap</th></tr></thead><tbody>';
    days.forEach(function(d){
      var open=ui.openDay===d.day,ents=entriesOf(d);
      html+='<tr class="d" tabindex="0" role="button" aria-expanded="'+open+'" data-day="'+d.day+'"><td class="when"><span class="caret">›</span><strong>'+esc(dayRef(d))+'</strong>'+(logMissing(d)?'<span class="tag nolog">No log sheet</span>':'')+'</td><td class="loc">'+esc(d.location)+'</td><td class="num hide-sm">'+ents.length+'</td><td class="num hide-sm">'+esc(d.pages||'')+'</td><td class="num hide-sm">'+esc(hours(d))+'</td></tr>';
      if(open){
        html+='<tr class="detail"><td colspan="5"><dl class="dl">'
          +(d.location?'<dt>Location</dt><dd>'+esc(d.location)+'</dd>':'')
          +'<dt>Log sheet</dt><dd>'+(logLink(d,'Open Day '+esc(d.day)+' log sheet')||(d.log?'<span class="muted">Attached. Sign in to open it.</span>':(logMissing(d)?'<span class="bad">Missing. It was due by the end of '+esc(dmy(logDue(d)-864e5))+'.</span> ':'<span class="muted">Waiting for upload. </span>')+folderLink(LOG_FOLDER,'Log sheets folder \u2197','log')))+'</dd>'
          +(d.cast?'<dt>Cast</dt><dd>'+esc(d.cast)+'</dd>':'')
          +'<dt>Shot</dt><dd>'+ents.length+' scene'+(ents.length===1?'':'s')+(d.pages?' \u00b7 '+esc(d.pages)+' pages':'')+(hours(d)?' \u00b7 call to wrap '+esc(hours(d)):'')+'</dd>'
          +((d.times&&d.times.length)?'<dt>Times</dt><dd>'+d.times.map(function(t){return esc(t.label)+' <span class="mono">'+esc(t.time)+'</span>'}).join(' · ')+'</dd>':'')
          +'<dt>Scenes</dt><dd>'+sceneListText(ents)+'</dd></dl>'
          +(d.raw?'<details><summary>Original continuity report</summary><pre>'+esc(d.raw)+'</pre></details>':'')
          +'<div class="rowacts">'+(d.raw?'<button type="button" class="btn small" data-act="copy" data-day="'+d.day+'">Copy report</button>':'')
          +(isEditor()?(ui.confirmDel===d.day
              ?'<span class="confirm">Remove Day '+d.day+' from the tracker?</span><button type="button" class="btn small danger" data-act="del-yes" data-day="'+d.day+'"'+(ui.busy?' disabled':'')+'>Remove</button><button type="button" class="btn small" data-act="del-no">Keep</button>'
              :'<button type="button" class="btn small" data-act="replace" data-day="'+d.day+'">Edit report</button><button type="button" class="btn small" data-act="del" data-day="'+d.day+'">Remove day</button>'):'')
          +'</div></td></tr>';
      }
    });
    return html+'</tbody></table></div>';
  }


  /* ---------- post production (passcode only) ---------- */
  var WD=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  var WHY={Length:'Episode too long',Performance:'Performance',Other:'Other'};
  function isoParts(iso){var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(iso||'');return m?[+m[1],+m[2],+m[3]]:null}
  function isoAdd(iso,n){var p=isoParts(iso);if(!p)return '';var d=new Date(Date.UTC(p[0],p[1]-1,p[2]+n));return d.getUTCFullYear()+'-'+pad(d.getUTCMonth()+1)+'-'+pad(d.getUTCDate())}
  function weekday(iso){var p=isoParts(iso);return p?WD[new Date(Date.UTC(p[0],p[1]-1,p[2])).getUTCDay()]:''}
  function todayIso(){var d=new Date();return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())}
  /* Episode 1 goes out on the TX date; every episode after it exactly one week later. */
  /* Episode 1 airs on the TX date. Each episode after it airs one week after the one before,
     plus any days it was moved by (a skipped week is +7). Moving one episode moves all after it. */
  function shiftOf(n){var x=(post.eps[n]||{}).shift;return n>1&&x?+x:0}
  function txOf(n){if(!post.tx)return '';var d=post.tx;for(var i=2;i<=n;i++)d=isoAdd(d,7+shiftOf(i));return d}
  function dayDiff(a,b){var p=isoParts(a),q=isoParts(b);return Math.round((Date.UTC(q[0],q[1]-1,q[2])-Date.UTC(p[0],p[1]-1,p[2]))/864e5)}
  function shiftLabel(x){if(x>0&&x%7===0)return (x/7)+' week break before';return x>0?x+' days later':(-x)+' days early'}
  function movedCount(){var c=0;for(var n=2;n<=EPISODES;n++)if(shiftOf(n))c++;return c}
  function nextEp(){if(!post.tx)return 0;var t=todayIso();for(var n=1;n<=EPISODES;n++)if(txOf(n)>=t)return n;return EPISODES+1}
  /* The episode on air now: its TX date has come and the next episode's has not. */
  function airingEp(){
    if(!post.tx)return 0;var t=todayIso(),cur=0;
    for(var n=1;n<=EPISODES;n++){if(txOf(n)<=t)cur=n;else break}
    if(!cur)return 0;
    var after=cur<EPISODES?txOf(cur+1):isoAdd(txOf(cur),7);
    return t<after?cur:0;
  }
  /* The next episode to air after today. */
  function upNextEp(){if(!post.tx)return 0;var t=todayIso();for(var n=1;n<=EPISODES;n++)if(txOf(n)>t)return n;return 0}
  function curSeason(){return ui.season}
  function txHtml(iso){return iso?'<span class="txdate"><span class="wd">'+esc(weekday(iso).slice(0,3))+'</span> '+esc(fmtDate(iso))+'</span>':'<span class="tbc">TBC</span>'}
  function trailerUrl(u){return /^https:\/\/[^\s"'<>]+$/.test(u||'')?u:''}

  /* ---------- people: animal badges, own page, notes ---------- */
  /* Each person keeps one animal (the Google robot hands them out: the Big 5 first). Drawn on a
     48x48 grid in white on the person's colour; 'ink' parts take the colour back. */
  var ANIMALS={
    lion:{label:'Lion',d:'<path fill="#fff" opacity=".45" d="M24 5l3.6 4.4 5.5-1.6.6 5.7 5.3 2.3-2.6 5.1 2.6 5.1-5.3 2.3-.6 5.7-5.5-1.6L24 43l-3.6-4.4-5.5 1.6-.6-5.7-5.3-2.3 2.6-5.1-2.6-5.1 5.3-2.3.6-5.7 5.5 1.6z"/><circle cx="17.5" cy="16.5" r="3.2" fill="#fff"/><circle cx="30.5" cy="16.5" r="3.2" fill="#fff"/><circle cx="24" cy="25" r="10.5" fill="#fff"/><circle cx="20" cy="23" r="1.5" class="ink"/><circle cx="28" cy="23" r="1.5" class="ink"/><path class="ink" d="M21.5 27.5h5l-2.5 3z"/><path d="M24 30.5v2.2M21.5 33.5q2.5 1.6 5 0" class="inks" stroke-width="1.3" fill="none" stroke-linecap="round"/>'},
    elephant:{label:'Elephant',d:'<ellipse cx="11.5" cy="22" rx="7.5" ry="10" fill="#fff" opacity=".8"/><ellipse cx="36.5" cy="22" rx="7.5" ry="10" fill="#fff" opacity=".8"/><circle cx="24" cy="20" r="10" fill="#fff"/><path d="M24 26c0 6-1 10 3.5 12.5" stroke="#fff" stroke-width="6" fill="none" stroke-linecap="round"/><circle cx="20" cy="19" r="1.5" class="ink"/><circle cx="28" cy="19" r="1.5" class="ink"/><path d="M19 27.5l-2.5 4M29 27.5l2.5 4" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>'},
    leopard:{label:'Leopard',d:'<circle cx="15" cy="14.5" r="4.5" fill="#fff"/><circle cx="33" cy="14.5" r="4.5" fill="#fff"/><circle cx="24" cy="25" r="12.5" fill="#fff"/><circle cx="20" cy="22.5" r="1.6" class="ink"/><circle cx="28" cy="22.5" r="1.6" class="ink"/><path class="ink" d="M21.6 27h4.8L24 29.8z"/><circle cx="15.5" cy="25" r="1.4" class="ink" opacity=".7"/><circle cx="32.5" cy="25" r="1.4" class="ink" opacity=".7"/><circle cx="18" cy="16.5" r="1.2" class="ink" opacity=".7"/><circle cx="30" cy="16.5" r="1.2" class="ink" opacity=".7"/><circle cx="24" cy="15" r="1.3" class="ink" opacity=".7"/><circle cx="17" cy="30.5" r="1.1" class="ink" opacity=".7"/><circle cx="31" cy="30.5" r="1.1" class="ink" opacity=".7"/>'},
    rhino:{label:'Rhino',d:'<ellipse cx="13" cy="17" rx="3" ry="4.5" fill="#fff" transform="rotate(-25 13 17)"/><ellipse cx="35" cy="17" rx="3" ry="4.5" fill="#fff" transform="rotate(25 35 17)"/><ellipse cx="24" cy="28" rx="11.5" ry="10" fill="#fff"/><path fill="#fff" d="M20.5 22.5L24 5.5l3.5 17z"/><path fill="#fff" d="M28.5 21.5l3-6.5 1 7z"/><circle cx="18.5" cy="26" r="1.5" class="ink"/><circle cx="29.5" cy="26" r="1.5" class="ink"/><path d="M20 33q4 2 8 0" class="inks" stroke-width="1.5" fill="none" stroke-linecap="round"/>'},
    buffalo:{label:'Buffalo',d:'<path fill="#fff" d="M5 15c3 6 9 8 15 6.5 2-.5 2.5-3 4-3s2 2.5 4 3c6 1.5 12-.5 15-6.5-1 6-6 10.5-13 10.5h-12c-7 0-12-4.5-13-10.5z"/><ellipse cx="24" cy="29" rx="8.5" ry="10.5" fill="#fff"/><circle cx="20.5" cy="27" r="1.5" class="ink"/><circle cx="27.5" cy="27" r="1.5" class="ink"/><ellipse cx="24" cy="35" rx="5" ry="3" class="ink" opacity=".35"/>'},
    cheetah:{label:'Cheetah',d:'<circle cx="15.5" cy="15" r="3.8" fill="#fff"/><circle cx="32.5" cy="15" r="3.8" fill="#fff"/><circle cx="24" cy="25" r="12" fill="#fff"/><circle cx="20" cy="22.5" r="1.6" class="ink"/><circle cx="28" cy="22.5" r="1.6" class="ink"/><path d="M19.8 24.5c-.6 3-1.8 5-3.2 6.5M28.2 24.5c.6 3 1.8 5 3.2 6.5" class="inks" stroke-width="1.6" fill="none" stroke-linecap="round"/><path class="ink" d="M21.6 27.5h4.8L24 30z"/><circle cx="17" cy="17.5" r="1" class="ink" opacity=".6"/><circle cx="31" cy="17.5" r="1" class="ink" opacity=".6"/><circle cx="24" cy="15.5" r="1" class="ink" opacity=".6"/>'},
    giraffe:{label:'Giraffe',d:'<path d="M19.5 15V8.5M28.5 15V8.5" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="19.5" cy="8" r="2.4" fill="#fff"/><circle cx="28.5" cy="8" r="2.4" fill="#fff"/><ellipse cx="13" cy="18" rx="4.5" ry="2.4" fill="#fff" transform="rotate(-20 13 18)"/><ellipse cx="35" cy="18" rx="4.5" ry="2.4" fill="#fff" transform="rotate(20 35 18)"/><ellipse cx="24" cy="26" rx="8.5" ry="13" fill="#fff"/><circle cx="20.5" cy="22" r="1.5" class="ink"/><circle cx="27.5" cy="22" r="1.5" class="ink"/><path class="ink" opacity=".45" d="M19 15.5l3.5-1 1 3-3.5 1zM26 17l3 .5-.5 3-3-.5z"/><ellipse cx="24" cy="34" rx="5" ry="3.5" class="ink" opacity=".3"/>'},
    zebra:{label:'Zebra',d:'<path fill="#fff" d="M18 6l3 8h6l3-8-3 2-3-3-3 3z"/><ellipse cx="14.5" cy="15" rx="3" ry="5" fill="#fff" transform="rotate(-25 14.5 15)"/><ellipse cx="33.5" cy="15" rx="3" ry="5" fill="#fff" transform="rotate(25 33.5 15)"/><ellipse cx="24" cy="26" rx="10" ry="13" fill="#fff"/><path d="M15 21h5M15 26h4M28 21h5M29 26h4M20 14.5l2 4M28 14.5l-2 4" class="inks" stroke-width="2" stroke-linecap="round"/><circle cx="20" cy="23" r="1.5" class="ink"/><circle cx="28" cy="23" r="1.5" class="ink"/><ellipse cx="24" cy="34.5" rx="6" ry="4" class="ink" opacity=".85"/>'}
  };
  function animalOf(a){return ANIMALS[a]?a:''}
  /* size: 'sm' (in a tab or a line), 'md' (lists), 'lg' (own page). */
  function badge(a,size,title){
    var an=animalOf(a),cls='badge '+(size||'md')+' an-'+(a&&/^[a-z]+$/.test(a)?a:'none');
    var inner=an?ANIMALS[an].d:'<circle cx="24" cy="20" r="7" fill="#fff"/><path fill="#fff" d="M11 40c1.5-8 7-11 13-11s11.5 3 13 11z"/>';
    return '<svg class="'+cls+'" viewBox="0 0 48 48" role="img" aria-label="'+esc(title||(an?ANIMALS[an].label:'Person'))+'"><circle class="bg" cx="24" cy="24" r="24"/>'+inner+'</svg>';
  }
  /* "2026-10-22 12:49" from the robot as "Today 12:49" or "22.10.2026 12:49". */
  function fmtStamp(w){var m=/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?/.exec(w||'');if(!m)return String(w||'');var d=m[1]+'-'+m[2]+'-'+m[3];return (d===todayIso()?'Today':m[3]+'.'+m[2]+'.'+m[1])+(m[4]?' '+m[4]:'')}
  function animalLabel(a){return ANIMALS[a]?ANIMALS[a].label:''}
  function myProfile(){var p=(post.me&&post.me.profile)||auth.profile||{};return {name:p.name||String(auth.name||'Team').replace(/\s*\(.*$/,''),animal:p.animal||''}}
  /* Names compared ignoring capitals, spaces and punctuation, the same way the Google robot does. */
  function nkey(name){return String(name||'').toUpperCase().replace(/[^A-Z0-9]+/g,' ').trim()}

  /* The signed-in person's own page: the next episode on air, their episodes with TX dates,
     and the producer's notes on them. An editor sees nothing about anyone else's episodes. */
  function renderMe(){
    var me=post.me,p=myProfile();
    if(!me){
      if(post.loaded&&!post.err)return '<div class="tablewrap"><p class="empty">This page needs the Google script at version 18. Ask the admin to update it.</p></div>';
      if(post.err)return '<div class="tablewrap"><p class="empty">'+esc(postErrText(post.err))+'</p></div>';
      return '<div class="tablewrap"><p class="empty">Loading your page…</p></div>';
    }
    var t=me.today||todayIso(),mine=me.eps||[],aired=mine.filter(function(x){return x.aired}).length;
    var nextMine=mine.filter(function(x){return x.tx&&x.tx>=t})[0];
    var html='<section class="mecard an-'+esc(p.animal||'none')+'">'+badge(p.animal,'lg')
      +'<div class="mewho"><p class="kick">Signed in as</p><h2>'+esc(p.name)+'</h2><p class="muted">'+esc(animalLabel(p.animal)||'Team')+' · '+(me.admin?'Admin':isProducer()?'Producer / director':'Editor, view only')+'</p></div>'
      +'<dl class="mestats"><div><dt>Assigned</dt><dd>'+mine.length+'</dd></div><div><dt>Aired</dt><dd>'+aired+'</dd></div>'
      +'<div><dt>Your next TX</dt><dd>'+(nextMine?'Ep '+nextMine.ep+' · '+txHtml(nextMine.tx):'<span class="muted">None</span>')+'</dd></div></dl></section>';
    var u=me.upNext;
    html+='<section class="tablewrap mesec"><div class="seasonhead"><b>Up next on air</b>'+(me.airing&&!(u&&u.tx===t)?'<span class="muted">Episode '+esc(me.airing)+' is on air now</span>':'')+'</div>'
      +(u?'<div class="upnext"><div class="upep"><span class="st '+(u.tx===t?'onair':'next')+'">'+(u.tx===t?'On air today':'Next')+'</span><b>Episode '+esc(u.ep)+'</b> '+txHtml(u.tx)+'</div>'
        +'<div class="upby"><span class="muted">Edited by</span> '+(u.editors&&u.editors.length?u.editors.map(function(x){return '<span class="who2">'+badge(x.animal,'sm')+esc(x.name)+'</span>'}).join(' '):'<span class="muted">No editor yet</span>')+'</div></div>'
        :'<p class="empty">The TX date for Episode 1 is not set yet.</p>')+'</section>';
    html+='<section class="tablewrap mesec"><div class="seasonhead"><b>'+(me.admin?'Episodes you edit':'Your episodes')+'</b><span class="muted">'+(mine.length?mine.length+' assigned, '+aired+' aired':'')+'</span></div>';
    if(!mine.length)html+='<p class="empty">No episodes are assigned to you yet. They show here when your name is in an episode’s Editor box.</p>';
    else html+='<table class="metbl"><thead><tr><th>Ep</th><th class="hide-sm">Season</th><th>TX</th><th></th></tr></thead><tbody>'
      +mine.map(function(x){var st=x.aired?'<span class="st aired">Aired</span>':(x.tx&&nextMine&&x.ep===nextMine.ep?'<span class="st next">Next</span>':(x.tx?'<span class="st up">Coming</span>':''));
        return '<tr'+(x.aired?' class="past"':'')+'><td><b>'+esc(x.ep)+'</b></td><td class="hide-sm">'+seasonOf(x.ep)+'</td><td>'+txHtml(x.tx)+'</td><td>'+st+'</td></tr>'}).join('')+'</tbody></table>';
    html+='</section>';
    var scs=(me.scenes||[]).slice().sort(function(a,b){return (a.doneAt?1:0)-(b.doneAt?1:0)||a.ep-b.ep||(a.at<b.at?1:-1)});
    if(scs.length||!me.admin){
      html+='<section class="tablewrap mesec"><div class="seasonhead"><b>Scene updates</b><span class="muted">Missing or newly added scenes in your episodes</span></div>';
      if(!scs.length)html+='<p class="empty">None.</p>';
      else html+='<ul class="notelist">'+scs.map(function(x){
          return '<li class="'+(x.doneAt||me.admin?'':'unread')+'"><div class="nhead"><span><b>Episode '+esc(x.ep)+'</b> <span class="mono">'+esc(x.ep+'/'+x.sc)+'</span> <span class="tag kind'+esc(x.kind)+'">'+esc(KIND[x.kind]||x.kind)+'</span></span><span class="muted">From '+esc(x.by)+' \u00b7 '+esc(fmtStamp(x.at))+'</span></div>'
            +(x.comment?'<p class="ntext">'+esc(x.comment)+'</p>':'')
            +(me.admin?'':(x.doneAt?'<p class="nread">Done \u2713 '+esc(fmtStamp(x.doneAt))+' <button type="button" class="linkbtn" data-scenedone="'+esc(x.id)+'" data-undo="1">Undo</button></p>':'<button type="button" class="btn small primary" data-scenedone="'+esc(x.id)+'">Mark done</button>'))+'</li>'}).join('')+'</ul>';
      html+='</section>';
    }
    var drops=[];mine.forEach(function(x){(x.dropped||[]).forEach(function(d){drops.push({ep:x.ep,sc:d.sc,why:d.why,note:d.note})})});
    if(drops.length)html+='<section class="tablewrap mesec"><div class="seasonhead"><b>Dropped scenes</b><span class="muted">Shot, but not in the final episode</span></div><ul class="droplist">'
      +drops.map(function(d){return '<li><span class="mono">'+esc(d.ep+'/'+d.sc)+'</span><span class="why '+esc(d.why)+'">'+esc(WHY[d.why]||d.why)+'</span>'+(d.note?'<span class="muted note">'+esc(d.note)+'</span>':'')+'</li>'}).join('')+'</ul></section>';
    var notes=(me.notes||[]).slice().sort(function(a,b){return a.ep-b.ep||(a.at<b.at?1:-1)});
    html+='<section class="tablewrap mesec"><div class="seasonhead"><b>Notes from the producer / director</b><span class="muted">On your episodes only</span></div>';
    if(!notes.length)html+='<p class="empty">No notes yet.</p>';
    else html+='<ul class="notelist">'+notes.map(function(x){
        return '<li class="'+(x.readAt||me.admin?'':'unread')+'"><div class="nhead"><b>Episode '+esc(x.ep)+'</b><span class="muted">'+(x.by?'From '+esc(x.by)+' \u00b7 ':'')+esc(fmtStamp(x.at))+'</span></div><p class="ntext">'+esc(x.text)+'</p>'
          +(me.admin?'':(x.readAt?'<p class="nread">Read ✓ '+esc(fmtStamp(x.readAt))+'</p>':'<button type="button" class="btn small primary" data-noteseen="'+esc(x.id)+'">Mark as read</button>'))+'</li>'}).join('')+'</ul>';
    return html+'</section>';
  }

  function noteCount(n){return (post.notes||[]).filter(function(x){return x.ep===n}).length}
  /* Producer: an episode's editors with their badges, read only. */
  function editorsRO(v){var L=peopleIn(v);if(!L.length)return '<span class="cellro muted">No editor yet</span>';
    return '<span class="cellro">'+L.map(function(x){var p=(post.logins||[]).filter(function(q){return nkey(q.name)===nkey(x)})[0];return '<span class="who2">'+badge(p&&p.animal,'sm')+esc(x)+'</span>'}).join('')+'</span>'}
  /* Post production (admin and producers): the Notes button and panel of one episode. */
  function noteBtn(n){
    var list=(post.notes||[]).filter(function(x){return x.ep===n}),eds=peopleIn((post.eps[n]||{}).editor);
    var unread=list.filter(function(x){return eds.some(function(e){return !(x.read||{})[nkey(e)]})}).length;
    var sc=(post.scenes||[]).filter(function(x){return x.ep===n}),open=sc.filter(function(x){return eds.some(function(e){return !(x.done||{})[nkey(e)]})}).length;
    var parts=[];if(list.length)parts.push(list.length+' note'+(list.length===1?'':'s')+(unread?' ('+unread+' unread)':''));if(sc.length)parts.push(sc.length+' scene'+(sc.length===1?'':'s')+(open?' ('+open+' open)':''));
    return '<button type="button" class="dropbtn'+(list.length||sc.length?' has':'')+'" data-notes="'+n+'" aria-expanded="'+(post.openNotes===n)+'"><span class="dlbl">Notes</span><span>'+(parts.length?parts.join(' \u00b7 '):'None')+'</span><span class="chev" aria-hidden="true">›</span></button>';
  }
  function notesPanel(n){
    var list=(post.notes||[]).filter(function(x){return x.ep===n}).sort(function(a,b){return a.at<b.at?1:-1}),eds=peopleIn((post.eps[n]||{}).editor);
    return '<div class="drophead"><b>Notes on Episode '+n+'</b><span class="muted">Only '+(eds.length?esc(eds.join(' and ')):'the editor (none yet)')+', the producers and the admin can read these.</span></div>'
      +(list.length?'<ul class="notelist">'+list.map(function(x){
          var reads=eds.map(function(e){var w=(x.read||{})[nkey(e)];return '<span class="'+(w?'nread':'nunread')+'">'+(w?'Read by '+esc(e)+' · '+esc(fmtStamp(w)):'Not read by '+esc(e)+' yet')+'</span>'}).join(' ');
          var mineN=isEditor()||nkey(x.by)===nkey(myProfile().name);
          return '<li><div class="nhead"><span class="muted">'+(x.by?'From <b>'+esc(x.by)+'</b> \u00b7 ':'')+esc(fmtStamp(x.at))+'</span>'+(mineN?'<button type="button" class="rm" data-notedel="'+esc(x.id)+'" aria-label="Delete this note">\u2715</button>':'')+'</div><p class="ntext">'+esc(x.text)+'</p>'+(reads?'<p class="nstat">'+reads+'</p>':'')+'</li>'}).join('')+'</ul>'
        :'<p class="muted nodrop">No notes yet.</p>')
      +'<form class="noteadd" data-pep="'+n+'"><textarea name="text" rows="3" maxlength="2000" placeholder="Note for the editor of Episode '+n+'" aria-label="New note" required></textarea><button type="submit" class="btn small primary">Add note</button></form>'
      +scenesPanel(n,eds);
  }
  function noteCall(body,done){
    return callScript(body).then(function(r){
      if(!r.ok){toast(r.error==='bad_request'?(body.action.indexOf('scene')===0?'Scene updates need the Google script at version 20.':'Notes need the Google script at version 18.'):r.error==='not_yours'?'You can only delete your own notes.':errText(r));return r}
      applyPost(r);renderPostKeep('',true);toast(done);return r;
    });
  }
  /* Scene updates on one episode: a missing scene or a newly added one, for its editor to tick done. */
  var KIND={Missing:'Missing scene',New:'New scene added'};
  function scenesPanel(n,eds){
    var list=(post.scenes||[]).filter(function(x){return x.ep===n}).sort(function(a,b){return a.at<b.at?1:-1});
    return '<div class="drophead scenehead"><b>Scene updates</b><span class="muted">A scene that is missing, or was added after the script went out. The editor ticks it done.</span></div>'
      +(list.length?'<ul class="notelist">'+list.map(function(x){
          var mineS=isEditor()||nkey(x.by)===nkey(myProfile().name);
          var st=eds.map(function(e){var w=(x.done||{})[nkey(e)];return '<span class="'+(w?'nread':'nunread')+'">'+(w?'Done by '+esc(e)+' \u00b7 '+esc(fmtStamp(w)):'Not done by '+esc(e)+' yet')+'</span>'}).join(' ');
          return '<li><div class="nhead"><span><span class="mono">'+esc(n+'/'+x.sc)+'</span> <span class="tag kind'+esc(x.kind)+'">'+esc(KIND[x.kind]||x.kind)+'</span></span><span class="muted">From <b>'+esc(x.by)+'</b> \u00b7 '+esc(fmtStamp(x.at))+'</span>'
            +(mineS?'<button type="button" class="rm" data-scenedel="'+esc(x.id)+'" aria-label="Delete this scene update">\u2715</button>':'')+'</div>'
            +(x.comment?'<p class="ntext">'+esc(x.comment)+'</p>':'')+(st?'<p class="nstat">'+st+'</p>':'')+'</li>'}).join('')+'</ul>'
        :'<p class="muted nodrop">No scene updates yet.</p>')
      +'<form class="sceneadd" data-pep="'+n+'"><input name="sc" class="mono" placeholder="Scene" maxlength="4" autocomplete="off" aria-label="Scene number" required>'
      +'<select name="kind" aria-label="What changed"><option value="Missing">Missing scene</option><option value="New">New scene added</option></select>'
      +'<input name="comment" placeholder="Comment (optional)" maxlength="500" autocomplete="off" aria-label="Comment">'
      +'<button type="submit" class="btn small primary">Send</button></form>';
  }
  function onSceneAdd(form){
    var sc=normSc(form.sc.value.trim()),btn=form.querySelector('button');
    if(!/^\d{1,3}[A-Z]?$/.test(sc)){toast(ERR.bad_scene);return}
    btn.disabled=true;btn.textContent='Sending\u2026';
    noteCall({action:'sceneAdd',ep:+form.dataset.pep,sc:sc,kind:form.kind.value,comment:form.comment.value.trim()},'Scene '+form.dataset.pep+'/'+sc+' sent to the editor.').then(function(r){
      var f=document.querySelector('form.sceneadd[data-pep="'+form.dataset.pep+'"]');if(!f)return;
      var b2=f.querySelector('button');b2.disabled=false;b2.textContent='Send';
      if(r&&r.ok){f.sc.value='';f.comment.value='';f.sc.blur();f.comment.blur()}
    });
  }
  function onNoteAdd(form){
    var ta=form.querySelector('textarea'),btn=form.querySelector('button'),text=ta.value.trim();if(!text)return;
    btn.disabled=true;btn.textContent='Saving…';
    noteCall({action:'noteAdd',ep:+form.dataset.pep,text:text},'Note added. The editor of Episode '+form.dataset.pep+' will see it.').then(function(r){
      var f=document.querySelector('form.noteadd[data-pep="'+form.dataset.pep+'"]');if(!f)return;
      var t2=f.querySelector('textarea'),b2=f.querySelector('button');b2.disabled=false;b2.textContent='Add note';
      if(r&&r.ok){t2.value='';t2.blur()}
    });
  }
  /* Admin, Post production: editor names that match nobody who can sign in. */
  function nameCheckHtml(){
    if(!post.logins||!post.logins.length)return '';
    var known={};post.logins.forEach(function(p){known[nkey(p.name)]=1});
    var miss={};for(var n=1;n<=EPISODES;n++)peopleIn((post.eps[n]||{}).editor).forEach(function(e){if(!known[nkey(e)]){(miss[e]=miss[e]||[]).push(n)}});
    var names=Object.keys(miss);if(!names.length)return '';
    return '<p class="warnbar"><b>No sign-in for '+(names.length===1?'this editor':'these editors')+':</b> '+names.map(function(e){return esc(e)+' (Ep '+esc(epList(miss[e]))+')'}).join(', ')
      +'. They cannot see their episodes or notes. Check the spelling, or add <span class="mono">PASS_'+esc(nkey(names[0]).replace(/ /g,'_'))+'</span> in Script Properties.</p>';
  }
  /* Admin, Activity: everyone who can sign in, when they last opened the app, unread notes. */
  function teamHtml(people){
    return '<section class="tablewrap adm admsec"><div class="seasonhead"><b>Team</b><span class="muted">Everyone who can sign in. Last seen: when they last opened the app.</span></div>'
      +'<table class="teamtbl"><thead><tr><th>Person</th><th>Last seen</th><th class="num">Eps</th><th class="num">Unread</th></tr></thead><tbody>'
      +people.map(function(p){return '<tr><td><span class="who2">'+badge(p.animal,'md')+'<span><b>'+esc(p.name)+'</b><br><span class="muted"><span class="anl">'+esc(animalLabel(p.animal))+' · </span>'+(p.role==='admin'?'Admin':p.role==='producer'?'Producer, view only':'View only')+'</span></span></span></td>'
        +'<td class="seen">'+(p.lastSeen?esc(fmtStamp(p.lastSeen)):'<span class="muted">Never</span>')+'</td><td class="num">'+esc(p.episodes)+'</td><td class="num">'+(p.unread?'<span class="bad">'+esc(p.unread)+'</span>':'0')+'</td></tr>'}).join('')
      +'</tbody></table></section>';
  }

  function renderPost(){
    if(!isSignedIn())return '';
    var ed=isEditor(),pr=!ed,cols=7;   /* pr: a producer, who sees it all read only */
    if(!post.loaded){
      if(post.err)return '<div class="tablewrap"><p class="empty">'+esc(postErrText(post.err))+'</p></div>';
      return '<div class="tablewrap"><p class="empty">Loading post production…</p></div>';
    }
    var s=curSeason(),a=(s-1)*PER_SEASON+1,b=s*PER_SEASON,t=todayIso(),air=airingEp(),nx=upNextEp();
    if(post.openEp==null)post.openEp=air||nx||0;
    var html='<div class="txbar"><div class="txfld"><label for="tx">Episode 1 TX</label>'+(ed?'<input id="tx" type="date" value="'+esc(post.tx)+'">':'<span class="cellro">'+(post.tx?txHtml(post.tx):'TBC')+'</span>')+'</div>'
      +'<button type="button" class="btn small exportbtn" data-act="export"><span aria-hidden="true">\u2913</span> Export</button>'
      +'<p class="muted">'+(post.tx?'One episode a week, every '+esc(weekday(post.tx))+(movedCount()?', with '+movedCount()+' episode'+(movedCount()===1?'':'s')+' moved':'')+'. Episode 52 airs '+esc(weekday(txOf(EPISODES)).slice(0,3)+' '+fmtDate(txOf(EPISODES)))+'.'
        :'Not confirmed by the broadcaster yet.'+(ed?' Set it here and all 52 dates fill in, one week apart.':''))+'</p>'
      +(air||nx?'<button type="button" class="onairnow" data-act="goto-air"><span class="st onair">'+(air?(txOf(air)===t?'On air today':'On air'):'Airs next')+'</span> Episode '+(air||nx)+' \u00b7 '+esc(weekday(txOf(air||nx)).slice(0,3)+' '+fmtDate(txOf(air||nx)))+(air&&nx?'<span class="muted"> \u00b7 next: Episode '+nx+', '+esc(fmtDate(txOf(nx)))+'</span>':'')+'</button>':'')
      +(ed?'<p class="savestate" id="savestate" role="status">'+saveStateHtml()+'</p>':'<p class="muted">Read only. Open an episode, then Notes, to write to its editor or send a missing or new scene.</p>')+'</div>';
    if(post.err)html+='<p class="sync err">'+esc(postErrText(post.err))+'</p>';
    if(ed)html+=nameCheckHtml();
    for(var q0=1;q0<s;q0++)html+=seasonFold(q0);
    html+='<div class="tablewrap seasonopen"><div class="seasonhead"><b>Season '+s+'</b><span class="muted">Episodes '+a+' to '+b+(post.tx?' · '+esc(fmtDate(txOf(a)))+' to '+esc(fmtDate(txOf(b))):'')+'</span></div><table class="posttbl">'
      +'<thead><tr><th>Ep</th><th>Editor</th><th>Sound</th><th>TX</th><th>Trailer</th><th>Dropped</th><th>Notes</th></tr></thead><tbody>';
    for(var n=a;n<=b;n++){
      var e=post.eps[n]||{},tx=txOf(n),drop=e.dropped||[],open=post.openDrop===n,mv=post.openMove===n,sh=shiftOf(n),tl=trailerUrl(e.trailer);
      var st=n===air?'<span class="st onair">'+(tx===t?'On air today':'On air')+'</span>':(tx?(tx<t?'<span class="st aired">Aired</span>':(n===nx?'<span class="st next">Next</span>':'')):'');
      var exp=post.openEp===n,ed0=pendingOr(n,'editor',e.editor),sd0=pendingOr(n,'sound',e.sound);
      var sum=[ed0?'Editor: '+esc(ed0):'No editor yet',sd0?'Sound: '+esc(sd0):'No sound yet'].concat(drop.length?[drop.length+' dropped']:[]).concat(trailerUrl(pendingOr(n,'trailer',e.trailer))?['Trailer \u2713']:[]).join(' \u00b7 ');
      html+='<tr class="pe'+(open?' open':'')+(exp?' expanded':' collapsed')+(n===air?' airing':'')+(n===nx?' nextup':'')+(tx&&tx<t&&n!==air?' past':'')+'" id="pe'+n+'">'
        +'<td class="epn"><button type="button" class="pexp" data-pexp="'+n+'" aria-expanded="'+exp+'"><b>'+n+'</b>'+st+'</button></td>'
        +'<td class="sum"><button type="button" class="pexp sumbtn" data-pexp="'+n+'" aria-expanded="'+exp+'"><span>'+sum+'</span><span class="chev" aria-hidden="true">\u203A</span></button></td>'
        +'<td data-l="Editor">'+(pr?editorsRO(e.editor):cellInput(n,'editor',e.editor,'Who is editing'))+'</td>'
        +'<td data-l="Sound">'+cellInput(n,'sound',e.sound,'Who is on sound')+'</td>'
        +'<td class="txd" data-l="TX"><div class="txcell">'+(ed&&tx&&n>1?'<button type="button" class="datebtn" data-move="'+n+'" title="Move this episode\u2019s TX date" aria-label="'+esc(weekday(tx)+' '+fmtDate(tx))+', move Episode '+n+' TX">'+txHtml(tx)+'</button>':txHtml(tx))+(ed&&tx&&n>1?'<button type="button" class="movebtn'+(sh?' moved':'')+'" data-move="'+n+'" aria-expanded="'+mv+'" title="Move this episode\u2019s TX date">'+(sh?esc(shiftLabel(sh)):'Move')+'</button>':'')+'</div></td>'
        +'<td data-l="Trailer" class="trl"><div class="trlwrap">'+cellInput(n,'trailer',e.trailer,'Paste link')+(tl?'<a class="go" href="'+esc(tl)+'" target="_blank" rel="noopener" aria-label="Open Episode '+n+' trailer">↗</a>':'')+'</div></td>'
        +'<td data-l="Dropped" class="drp"><button type="button" class="dropbtn'+(drop.length?' has':'')+'" data-drop="'+n+'" aria-expanded="'+open+'"><span class="dlbl">Dropped scenes</span><span>'+(drop.length?drop.length+' dropped':'None')+'</span><span class="chev" aria-hidden="true">\u203a</span></button></td>'
        +'<td data-l="Notes" class="drp">'+noteBtn(n)+'</td></tr>';
      if(open)html+='<tr class="dropdet"><td colspan="'+cols+'">'+dropPanel(n,drop)+'</td></tr>';
      if(ed&&mv&&tx)html+='<tr class="dropdet movedet"><td colspan="'+cols+'">'+movePanel(n)+'</td></tr>';
      if(post.openNotes===n)html+='<tr class="dropdet notedet"><td colspan="'+cols+'">'+notesPanel(n)+'</td></tr>';
    }
    html+='</tbody></table>'+seasonCrewHtml(s)+'</div>';
    for(var q1=s+1;q1<=SEASONS;q1++)html+=seasonFold(q1);
    return html;
  }
  /* A closed season in Post production: one line with its dates and how much is assigned. Tap to open it. */
  function seasonFold(q){
    var eps=seasonEps(q),a=eps[0],b=eps[eps.length-1];
    var ed=eps.filter(function(m){return peopleIn(pendingOr(m,'editor',(post.eps[m]||{}).editor)).length}).length;
    var sd=eps.filter(function(m){return peopleIn(pendingOr(m,'sound',(post.eps[m]||{}).sound)).length}).length;
    var air=airingEp(),nx=upNextEp(),hasAir=(air&&seasonOf(air)===q)||(!air&&nx&&seasonOf(nx)===q);
    return '<div class="tablewrap seasonfold"><button type="button" class="foldbtn" data-season="'+q+'" aria-expanded="false">'
      +'<span class="fh"><b>Season '+q+'</b>'+(hasAir?'<span class="st onair">'+(air?'On air':'Airs next')+'</span>':'')+'</span>'
      +'<span class="fm muted">Episodes '+a+' to '+b+(post.tx?' \u00b7 '+esc(fmtDate(txOf(a)))+' to '+esc(fmtDate(txOf(b))):'')+'</span>'
      +'<span class="fa"><span class="'+(ed===eps.length?'ok':'')+'">Editors '+ed+'/'+eps.length+'</span><span class="'+(sd===eps.length?'ok':'')+'">Sound '+sd+'/'+eps.length+'</span></span>'
      +'<span class="chev" aria-hidden="true">\u203A</span></button></div>';
  }
  /* Who edits and who does sound in this season, with each person's episodes. */
  function seasonCrewHtml(s){
    var eps=seasonEps(s);
    function block(label,field){
      var list=crewFor(field).map(function(p){return {name:p.name,eps:p.eps.filter(function(m){return seasonOf(m)===s})}}).filter(function(p){return p.eps.length})
        .sort(function(x,y){return y.eps.length-x.eps.length||x.name.localeCompare(y.name)});
      var none=eps.filter(function(m){return !peopleIn(pendingOr(m,field,(post.eps[m]||{})[field])).length});
      return '<div class="crewcol"><h3>'+label+'</h3>'
        +(list.length?'<ul class="crewlist">'+list.map(function(p){return '<li><span class="cn">'+esc(p.name)+'</span><span class="cc">'+p.eps.length+' ep'+(p.eps.length===1?'':'s')+'</span><span class="ce muted">'+esc(epList(p.eps))+'</span></li>'}).join('')+'</ul>':'<p class="muted">Nobody assigned yet.</p>')
        +(none.length?'<p class="crewnone">Not assigned: '+esc(epList(none))+'</p>':'<p class="crewall">Every episode assigned \u2713</p>')+'</div>';
    }
    return '<section class="crew"><div class="crewhead"><b>Season '+s+' crew</b><span class="muted">Episodes per person this season. Export for all four seasons side by side.</span></div>'
      +'<div class="crewgrid">'+block('Editors','editor')+block('Sound','sound')+'</div></section>';
  }
  function cellInput(n,f,v,ph){
    if(!isEditor())return f==='trailer'?(trailerUrl(v)?'':'<span class="cellro muted">None</span>'):'<span class="cellro">'+(v?esc(v):'<span class="muted">Not set</span>')+'</span>';
    var k=n+':'+f,fl=post.flash&&post.flash[k]||'';
    if(pending[k]!=null){v=pending[k];fl=(fl?fl+' ':'')+'unsaved'}
    return '<input class="cell'+(fl?' '+fl:'')+'" '+(f==='trailer'?'type="url" inputmode="url" ':'type="text" ')+'data-pep="'+n+'" data-pf="'+f+'" value="'+esc(v||'')+'" placeholder="'+ph+'" maxlength="'+(f==='trailer'?500:80)+'" autocomplete="off" aria-label="Episode '+n+' '+f+'">';
  }
  function movePanel(n){
    var prev=txOf(n-1),normal=isoAdd(prev,7),cur=txOf(n),sh=shiftOf(n),wk=function(i){return weekday(i).slice(0,3)+' '+fmtDate(i)};
    return '<div class="drophead"><b>Move Episode '+n+' TX</b><span class="muted">For a skipped week, a holiday or a special. Episode '+(n<EPISODES?(n+1)+(n+1<EPISODES?' to '+EPISODES:''):n)+(n<EPISODES?' move with it, still one week apart.':' is the last episode.')+'</span></div>'
      +'<p class="movenote">Normally '+esc(wk(normal))+', one week after Episode '+(n-1)+' ('+esc(wk(prev))+').'+(sh?' <b>Now '+esc(wk(cur))+'.</b>':'')+'</p>'
      +'<div class="moverow"><button type="button" class="btn small primary" data-skip="'+n+'">Skip a week</button>'
      +'<label class="mvfld">or pick a date<input type="date" data-pep="'+n+'" data-pf="mv" value="'+esc(cur)+'" min="'+esc(isoAdd(prev,1))+'"></label>'
      +(sh?'<button type="button" class="btn small" data-unmove="'+n+'">Back to normal</button>':'')+'</div>';
  }
  function moveTo(n,iso){
    var prev=txOf(n-1);
    if(!isoParts(iso)||iso<=prev){toast('Episode '+n+' has to air after Episode '+(n-1)+' ('+fmtDate(prev)+').');renderPostKeep();return}
    var sh=dayDiff(prev,iso)-7;
    if(sh===shiftOf(n))return;
    savePost({ep:n,set:{shift:sh}},'').then(function(r){if(r&&r.ok)toast(sh?'Episode '+n+' now airs '+weekday(iso).slice(0,3)+' '+fmtDate(iso)+(n<EPISODES?'. Later episodes moved with it.':'.'):'Episode '+n+' is back on the normal week.')});
  }
  function dropPanel(n,drop){
    var list=drop.slice().sort(function(x,y){return cmpKey(n+'/'+x.sc,n+'/'+y.sc)});
    return '<div class="drophead"><b>Dropped from Episode '+n+'</b><span class="muted">Shot, but not in the final episode.</span></div>'
      +(list.length?'<ul class="droplist">'+list.map(function(d){
          return '<li><span class="mono">'+esc(n+'/'+d.sc)+'</span><span class="why '+esc(d.why)+'">'+esc(WHY[d.why]||d.why)+'</span>'+(d.note?'<span class="muted note">'+esc(d.note)+'</span>':'')
            +(isEditor()?'<button type="button" class="rm" data-dropdel="'+esc(d.sc)+'" data-pep="'+n+'" aria-label="Remove '+esc(n+'/'+d.sc)+'">✕</button>':'')+'</li>'}).join('')+'</ul>'
        :'<p class="muted nodrop">No dropped scenes yet.</p>')
      +(!isEditor()?'':'<form class="dropadd" data-pep="'+n+'"><input name="sc" class="mono" placeholder="Scene" maxlength="4" autocomplete="off" aria-label="Scene number" required>'
      +'<select name="why" aria-label="Reason"><option value="Length">Episode too long</option><option value="Performance">Performance</option><option value="Other">Other</option></select>'
      +'<input name="note" placeholder="Note (optional)" maxlength="200" autocomplete="off" aria-label="Note">'
      +'<button type="submit" class="btn small primary">Add</button></form>');
  }
  function postErrText(code){
    if(code==='old'||code==='old_robot')return ERR.old_robot;
    return ERR[code]||ERR.server;
  }
  function cachePost(){try{localStorage.setItem('njw-post',JSON.stringify({tx:post.tx,eps:post.eps,at:post.at,me:post.me,notes:post.notes,scenes:post.scenes,logins:post.logins}))}catch(e){}}
  /* Redraw without losing what someone is typing, or where the cursor is. */
  /* ---------- post production: nothing typed is ever lost ----------
     Every keystroke in Editor, Sound or Trailer is kept on this device until Google confirms
     it, saved about a second after typing stops, and sent again after a reload, a sign-out
     or a lost signal. */
  var pending={};try{pending=JSON.parse(localStorage.getItem('njw-pending')||'{}')||{}}catch(e){pending={}}
  var inflight={},saveTimers={};
  function savePending(){try{if(Object.keys(pending).length)localStorage.setItem('njw-pending',JSON.stringify(pending));else localStorage.removeItem('njw-pending')}catch(e){}}
  function pendingOr(n,f,v){var k=n+':'+f;return pending[k]!=null?pending[k]:(v||'')}
  function serverVal(n,f){return ((post.eps[n]||{})[f])||''}
  function cleanVal(f,v){v=String(v==null?'':v).trim();if(f==='trailer'&&v&&!/^[a-z][a-z0-9+.-]*:\/\//i.test(v))v='https://'+v;return v}
  function cellEl(k){var p=k.split(':');return document.querySelector('input.cell[data-pep="'+p[0]+'"][data-pf="'+p[1]+'"]')}
  function markCell(k,cls){var el=cellEl(k);if(!el)return;el.classList.remove('saving','saved','bad','unsaved');if(cls)el.classList.add(cls)}
  function saveStateHtml(){
    var n=Object.keys(pending).length,busy=Object.keys(inflight).length||post.saving;
    if(busy)return '<span class="ss busy">Saving\u2026</span>';
    if(!n)return post.at?'<span class="ss ok">\u2713 All changes saved</span>':'';
    return '<span class="ss warn">'+n+' change'+(n===1?'':'s')+' not saved to Google yet. '+(navigator.onLine?'Kept on this device.':'No signal: kept on this device and sent when you are back online.')+'</span> <button type="button" class="linkbtn" data-act="retry-save">Save now</button>';
  }
  function renderSaveState(){var el=document.getElementById('savestate');if(el)el.innerHTML=saveStateHtml()}
  function onCellInput(el){
    var k=el.dataset.pep+':'+el.dataset.pf;
    pending[k]=el.value;savePending();markCell(k,'unsaved');
    clearTimeout(saveTimers[k]);saveTimers[k]=setTimeout(function(){flushKey(k)},1200);
    renderSaveState();
  }
  function flushKey(k){
    clearTimeout(saveTimers[k]);
    if(pending[k]==null)return;
    if(!isEditor()||!post.loaded||!navigator.onLine){renderSaveState();return}
    if(inflight[k]){inflight[k]=2;return}
    var p=k.split(':'),n=+p[0],f=p[1],v=cleanVal(f,pending[k]);
    if(f==='trailer'&&v&&!trailerUrl(v)){markCell(k,'bad');toast(ERR.bad_link_any);return}
    if(v===serverVal(n,f)){delete pending[k];savePending();markCell(k,'');renderSaveState();return}
    inflight[k]=1;var set={};set[f]=v;markCell(k,'saving');renderSaveState();
    savePost({ep:n,set:set},k).then(function(r){
      var again=inflight[k]===2;delete inflight[k];
      if(r&&r.ok&&pending[k]!=null&&cleanVal(f,pending[k])===serverVal(n,f)){delete pending[k];savePending();markCell(k,'saved')}
      else if(pending[k]!=null)markCell(k,r&&r.ok?'unsaved':'bad');
      renderSaveState();
      if(again&&pending[k]!=null)flushKey(k);
    });
  }
  function flushAll(){Object.keys(pending).forEach(flushKey)}
  /* Closing the app or switching away: send what is waiting, without waiting for an answer. */
  function flushOnLeave(){
    if(!isEditor()||!navigator.onLine)return;
    Object.keys(pending).forEach(function(k){
      if(inflight[k])return;var p=k.split(':'),set={};set[p[1]]=cleanVal(p[1],pending[k]);
      if(p[1]==='trailer'&&set.trailer&&!trailerUrl(set.trailer))return;
      try{fetch(SCRIPT_URL,{method:'POST',keepalive:true,headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'postSave',token:auth.token,ep:+p[0],set:set})})}catch(e){}
    });
  }
  function typingInPost(){var a=document.activeElement;return !!(a&&a.matches&&a.matches('input.cell, form.noteadd textarea, form.sceneadd input')&&document.getElementById('main').contains(a))}

  function renderPostKeep(clearForm,force){
    if(ui.view==='me'){renderMain();return}
    if(ui.view!=='post')return;
    /* Never redraw under someone's fingers: wait until they leave the box. */
    if(!force&&typingInPost()){post.deferRender=true;return}
    post.deferRender=false;
    var main=document.getElementById('main'),keep={},act=document.activeElement,fk='',sel=null;
    function keyOf2(el){if(el.dataset&&el.dataset.pf)return el.dataset.pep+':'+el.dataset.pf;var fm=el.closest&&el.closest('form.dropadd');if(fm)return 'd'+fm.dataset.pep+':'+el.name;var fn=el.closest&&el.closest('form.noteadd,form.sceneadd');return fn?(fn.classList.contains('sceneadd')?'s':'n')+fn.dataset.pep+':'+el.name:''}
    main.querySelectorAll('input,select,textarea').forEach(function(el){var k=keyOf2(el);if(k&&(el.value!==el.defaultValue||el===act||el.tagName==='SELECT'))keep[k]=el.value});
    if(act&&main.contains(act)){fk=keyOf2(act);try{sel=[act.selectionStart,act.selectionEnd]}catch(e){}}
    if(clearForm)Object.keys(keep).forEach(function(k){if(k.indexOf('d'+clearForm+':')===0)delete keep[k]});
    /* Replacing a box someone is typing in makes the browser fire "change" on it; ignore that. */
    post.redrawing=true;try{main.innerHTML=renderPost()}finally{post.redrawing=false}
    main.querySelectorAll('input,select,textarea').forEach(function(el){var k=keyOf2(el);if(k&&keep[k]!=null)el.value=keep[k];if(k&&k===fk){el.focus();if(sel&&sel[0]!=null)try{el.setSelectionRange(sel[0],sel[1])}catch(e){}}});
    if(clearForm){var f=main.querySelector('form.dropadd [name="sc"]');if(f)f.focus()}
  }
  function applyPost(r){
    post.tx=r.tx||'';post.eps=r.eps||{};post.notes=Array.isArray(r.notes)?r.notes:[];post.scenes=Array.isArray(r.scenes)?r.scenes:[];post.logins=Array.isArray(r.logins)?r.logins:[];
    if(r.me){post.me=r.me;if(r.me.profile&&r.me.profile.name){auth.profile=r.me.profile;saveAuth()}}
    post.loaded=true;post.err='';post.at=Date.now();cachePost();
    /* Opening the app or signing in: show the season that is on air now (Season 2 from Episode 14's TX, and so on). */
    if(ui.autoSeason&&r.me&&r.me.season>=1&&r.me.season<=SEASONS){ui.autoSeason=false;if(ui.season!==r.me.season){setSeason(r.me.season);renderControls()}}
  }
  /* quiet: the 30-second background refresh, which must not keep a sign-in alive. */
  function loadPost(quiet){
    if(!isSignedIn()||post.loading)return;
    post.loading=true;var ver=post.ver||0;
    callScript({action:'post'},quiet).then(function(r){
      post.loading=false;
      if(!isSignedIn()){renderAll();return}
      if((post.ver||0)!==ver)return;            /* a save finished meanwhile; its answer is newer */
      if(r.ok)applyPost(r);else if(r.error!=='network'||!post.loaded)post.err=r.error==='bad_request'?'old':r.error;
      if(ui.view==='me')renderMain();else renderPostKeep();
      if(r.ok)flushAll();
    });
  }
  function savePost(body,key,clearForm){
    if(!isEditor())return Promise.resolve({ok:false,error:'admin_only'});
    post.ver=(post.ver||0)+1;post.saving=(post.saving||0)+1;
    body.action='postSave';
    return callScript(body).then(function(r){
      post.saving--;
      if(!isEditor()){renderAll();return r}
      post.flash={};
      if(r.ok)applyPost(r);
      else if(r.error!=='signed_out')toast(r.error==='bad_request'?postErrText('old'):(r.error==='network'?'No signal. Your change is kept on this device and sent when you are back online.':errText(r)));
      renderPostKeep(r.ok?clearForm:0);
      if(key&&r.ok&&pending[key]==null)setTimeout(function(){var el=cellEl(key);if(el)el.classList.remove('saved')},2200);
      return r;
    });
  }
  function onPostChange(el){
    if(post.redrawing||!el.isConnected)return;
    if(el.id==='tx'){savePost({tx:el.value||''},'');return}
    if(el.dataset.pf==='mv'){if(el.value)moveTo(+el.dataset.pep,el.value);return}
    if(!el.matches('input.cell'))return;
    if(pending[el.dataset.pep+':'+el.dataset.pf]!=null){flushKey(el.dataset.pep+':'+el.dataset.pf);return}
    var n=+el.dataset.pep,f=el.dataset.pf,v=el.value.trim();
    if(f==='trailer'&&v&&!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)){v='https://'+v;el.value=v}
    if(f==='trailer'&&v&&!trailerUrl(v)){el.classList.add('bad');toast(ERR.bad_link_any);return}
    var cur=(post.eps[n]||{})[f]||'';if(v===cur){el.classList.remove('bad');return}
    var set={};set[f]=v;el.classList.add('saving');
    savePost({ep:n,set:set},n+':'+f);
  }
  function onDropAdd(form){
    var n=+form.dataset.pep,sc=normSc(form.sc.value.trim()),why=form.why.value,note=form.note.value.trim();
    if(!/^\d{1,3}[A-Z]?$/.test(sc)){toast(ERR.bad_scene);form.sc.focus();return}
    var L=sceneList(n),warn=L.length&&L.indexOf(scParts(sc)[0])<0;
    var btn=form.querySelector('button');btn.disabled=true;btn.textContent='Adding…';
    savePost({ep:n,set:{dropAdd:{sc:sc,why:why,note:note}}},'',n).then(function(r){
      if(r&&r.ok)toast(warn?'Added. Note: scene '+sc+' is not in the Episode '+n+' script.':n+'/'+sc+' added to dropped scenes');
      var b2=document.querySelector('form.dropadd button');if(b2){b2.disabled=false;b2.textContent='Add'}
    });
  }

  /* ---------- repeated scenes: reshoot or duplicate ---------- */
  function repeatList(){
    var pending=[],decided=[];
    daysAsc().forEach(function(d){(d.shot||[]).forEach(function(x){
      if(!x.firstDay)return;
      var it={key:keyOf(x.ep,x.sc),day:d,first:dayByNum(x.firstDay),note:x.note,decided:x.decided};
      if(x.tags.indexOf('Check')>=0)pending.push(it);else if(x.decided&&x.decided.decision!=='Continued')decided.push(it);   // Continued: shown only on the episode's scene line
    })});
    return {pending:pending,decided:decided};
  }
  /* Not sure? Open either day's report to fix a wrong scene number. */
  function editBtns(it){
    return '<span class="rpedit"><span class="muted">Edit:</span>'
      +(it.first?'<button type="button" class="btn small" data-act="edit-day" data-day="'+it.first.day+'">Day '+it.first.day+'</button>':'')
      +'<button type="button" class="btn small" data-act="edit-day" data-day="'+it.day.day+'">Day '+it.day.day+'</button></span>';
  }
  function renderRepeats(){
    if(ui.view!=='scenes'&&ui.view!=='days')return '';
    var r=repeatList();if(!r.pending.length)return '';
    var ed=isEditor(),html='<section class="repeats'+(r.pending.length?' pending':'')+(ui.rpOpen?' rpopen':'')+'" aria-label="Repeated scenes">'
      +'<button type="button" class="rpphone" data-act="rp-toggle" aria-expanded="'+!!ui.rpOpen+'"><span class="rpn">'+r.pending.length+'</span><span>Repeated scene'+(r.pending.length===1?'':'s')+' to decide</span><span class="rpchev" aria-hidden="true">\u203A</span></button>';
    if(r.pending.length){
      html+='<div class="rphead"><b>'+r.pending.length+' repeated scene'+(r.pending.length===1?'':'s')+' need'+(r.pending.length===1?'s':'')+' a decision</b>'
        +'<span><button type="button" class="linkbtn rphelp" data-act="rp-help" aria-expanded="'+!!ui.rpHelp+'">What do these mean?</button></span>'
        +(ui.rpHelp?'<span class="rphelptxt"><b>Reshoot</b>: shot again on purpose. <b>Duplicate</b>: logged twice by mistake, only the first day counts. <b>Continued</b>: the same scene finished on another day, like a phone-call VO. Wrong scene number? Edit the report.</span>':'')+'</div><ul class="rplist">'
        +r.pending.map(function(it){
          return '<li><div class="rpwhat"><span class="mono rpsc">'+esc(it.key)+'</span><span>Day '+(it.first?it.first.day:'?')+' <span class="muted">'+esc(it.first?fmtShort(it.first.iso):'')+'</span> and Day '+it.day.day+' <span class="muted">'+esc(fmtShort(it.day.iso))+'</span>'+(it.note?' <span class="muted">('+esc(it.note)+')</span>':'')+'</span></div>'
            +(ed?'<div class="rpacts"><button type="button" class="btn small rpre" data-decide="Reshoot" data-scene="'+esc(it.key)+'" data-day="'+it.day.day+'">Reshoot</button><button type="button" class="btn small rpdup" data-decide="Duplicate" data-scene="'+esc(it.key)+'" data-day="'+it.day.day+'">Duplicate</button>'+'<button type="button" class="btn small rpcont" data-decide="Continued" data-scene="'+esc(it.key)+'" data-day="'+it.day.day+'">Continued</button>'+editBtns(it)+'</div>'
              :'<span class="muted rpsign">Sign in to decide</span>')+'</li>';
        }).join('')+'</ul>';
    }
    return html+'</section>';
  }
  /* The day's report with "continued" written on the scene's line. A line that also lists other
     scenes keeps them, and the scene moves to its own line just below. */
  function reportWithContinued(raw,scene){
    var p=parseReport(raw),hit=p.shot.filter(function(s){return keyOf(s.ep,s.sc)===scene})[0];
    if(!hit||hit.line==null)return '';
    var lines=raw.split(/\r?\n/),line=lines[hit.line],re=/(?:^|[^\d\/])(\d{1,3})\s*\/\s*(\d{1,3}[A-Za-z]?)(?![\d\/A-Za-z])/g,m,n=0;
    while((m=re.exec(line)))n++;
    if(n<=1)lines[hit.line]=line.replace(/\s+$/,'')+' continued';
    else{
      var rm=new RegExp('(^|[^\\d\\/])'+hit.ep+'\\s*\\/\\s*0*'+hit.sc.replace(/[^0-9A-Za-z]/g,'')+'(?![\\d\\/A-Za-z])','i');
      lines[hit.line]=line.replace(rm,'$1').replace(/\s*[,;&]\s*(?=[,;&]|$)/g,'').replace(/^\s*[,;&]\s*/,'').replace(/\s{2,}/g,' ');
      lines.splice(hit.line+1,0,scene+' continued');
    }
    return lines.join('\n');
  }
  /* Continued on a robot older than version 9 (or one that did not keep the choice):
     the app writes "continued" into that day's report, which every version understands. */
  function continuedViaReport(scene,day){
    var d=dayByNum(+day),txt=d&&reportWithContinued(d.raw,scene);
    if(!txt){toast('Could not find '+scene+' in the Day '+day+' report. Edit the report and add the word continued to that line.');return}
    toast('Marking '+scene+' on Day '+day+' as continued\u2026');
    callScript({action:'save',report:txt,log:'',originalDay:+day}).then(function(r){
      if(!r.ok){toast(errText(r));return}
      if(!applyServerRows(r))refresh();
      toast(scene+' on Day '+day+' marked Continued');
    });
  }
  function decideRepeat(scene,day,decision){
    if(!isEditor()){openLogin();return}
    if(decision==='Continued'&&ui.robot&&ui.robot<9){continuedViaReport(scene,day);return}
    var k=scene+'@'+day,before=state.repeats[k];
    if(decision)state.repeats[k]={decision:decision,by:auth.name,when:'now'};else delete state.repeats[k];
    state.days=buildDays(state.rows,[]);renderMain();
    callScript({action:'decide',scene:scene,day:day,decision:decision}).then(function(r){
      if(!r.ok){
        if(before)state.repeats[k]=before;else delete state.repeats[k];state.days=buildDays(state.rows,[]);renderMain();
        if(decision==='Continued'&&r.error==='bad_request'){continuedViaReport(scene,day);return}
        toast(errText(r));return;
      }
      applyServerRows(r);
      /* An older robot answers ok but drops a choice it does not know. */
      if(decision==='Continued'&&!(state.repeats[k]&&state.repeats[k].decision==='Continued')){continuedViaReport(scene,day);return}
      toast(decision?scene+' on Day '+day+' marked '+decision:'Decision undone for '+scene+' on Day '+day);
    });
  }
  function checkDrive(){
    if(!isEditor()){openLogin();return}
    toast('Checking Drive for new log sheets and scripts. This can take a minute.');
    callScript({action:'drive'}).then(function(r){
      if(!r.ok){toast(errText(r));return}
      applyServerRows(r);
      toast('Drive checked: '+(r.logs||0)+' log sheet'+(r.logs===1?'':'s')+' attached, '+(r.scripts||0)+' episode scripts found');
    });
  }

  /* ---------- post production export (Excel) ---------- */
  function loadXlsx(){
    if(window.ExcelJS)return Promise.resolve(window.ExcelJS);
    return new Promise(function(res,rej){var sc=document.createElement('script');sc.src='vendor/exceljs.min.js';sc.onload=function(){window.ExcelJS?res(window.ExcelJS):rej(new Error('xlsx'))};sc.onerror=function(){rej(new Error('xlsx'))};document.head.appendChild(sc)});
  }
  /* One cell can hold two people: "Wanjiru / Otieno", "Wanjiru & Otieno", "Wanjiru, Otieno", "Wanjiru and Otieno". */
  function peopleIn(v){return String(v||'').split(/\s*(?:[,\/&+;]|\band\b)\s*/i).map(function(x){return x.replace(/\s+/g,' ').trim()}).filter(Boolean)}
  /* Who did which episodes, for one role. Names are grouped ignoring capitals and extra spaces. */
  function crewFor(field){
    var by={},order=[];
    for(var n=1;n<=EPISODES;n++){
      peopleIn((post.eps[n]||{})[field]).forEach(function(name){
        var k=name.toLowerCase();if(!by[k]){by[k]={name:name,eps:[]};order.push(k)}
        if(by[k].eps.indexOf(n)<0)by[k].eps.push(n);
      });
    }
    return order.map(function(k){return by[k]}).sort(function(a,b){return b.eps.length-a.eps.length||a.name.localeCompare(b.name)});
  }
  function epList(eps){
    var out=[],i=0;
    while(i<eps.length){var j=i;while(j+1<eps.length&&eps[j+1]===eps[j]+1)j++;out.push(j>i+1?eps[i]+' to '+eps[j]:(j===i+1?eps[i]+', '+eps[j]:String(eps[i])));i=j+1}
    return out.join(', ');
  }
  /* The Excel backup, laid out as formatted tables in the tracker's own colours. */
  var XC={forest:'FF13522B',deep:'FF176F38',green:'FF409646',leaf:'FF9FC63B',lime:'FFCEE05C',head:'FFEBF2E0',band:'FFF6F9F1',line:'FFDCE6D2',air:'FFEEF7D3',next:'FFF4F9DC',white:'FFFFFFFF',ink:'FF1F2A20',muted:'FF5E6B5E',grey:'FFF0F1EE',red:'FFC11F26',redbg:'FFFBE9EA'};
  function epStatus(n,air,nx){var tx=txOf(n),t=todayIso();if(!tx)return 'TBC';if(n===air)return tx===t?'Airs today':'On air';if(n===nx)return 'Next';return tx<t?'Aired':'Upcoming'}
  function buildPostWorkbook(ExcelJS){
    var wb=new ExcelJS.Workbook(),t=todayIso(),air=airingEp(),nx=upNextEp(),C=XC;
    wb.creator='Njoro wa Uba Scene Tracker';wb.created=new Date();
    function fill(c){return {type:'pattern',pattern:'solid',fgColor:{argb:c}}}
    function font(o){var f={name:'Arial',size:10,color:{argb:C.ink}};for(var k in o)f[k]=o[k];return f}
    var thin={style:'thin',color:{argb:C.line}};
    function grid(cell){cell.border={top:thin,left:thin,bottom:thin,right:thin}}
    function xdate(iso){var p=isoParts(iso);return p?new Date(Date.UTC(p[0],p[1]-1,p[2])):null}
    function sheet(name,widths,landscape){
      var ws=wb.addWorksheet(name,{properties:{tabColor:{argb:C.deep}},pageSetup:{paperSize:9,orientation:landscape?'landscape':'portrait',fitToPage:true,fitToWidth:1,fitToHeight:0,margins:{left:0.4,right:0.4,top:0.5,bottom:0.5,header:0.3,footer:0.3}},headerFooter:{oddFooter:'&L&8Njoro wa Uba post production&R&8Page &P of &N'}});
      widths.forEach(function(w,i){ws.getColumn(i+1).width=w});
      ws.views=[{showGridLines:false}];
      return ws;
    }
    /* Title band and the line under it */
    function title(ws,cols,text,sub){
      ws.mergeCells(1,1,1,cols);ws.mergeCells(2,1,2,cols);
      var a=ws.getCell(1,1);a.value=text;a.font=font({size:16,bold:true,color:{argb:C.white}});a.fill=fill(C.forest);a.alignment={vertical:'middle',indent:1};
      var b=ws.getCell(2,1);b.value=sub;b.font=font({size:10,bold:true,color:{argb:C.lime}});b.fill=fill(C.deep);b.alignment={vertical:'middle',indent:1,wrapText:true};
      ws.getRow(1).height=32;ws.getRow(2).height=22;ws.getRow(3).height=8;
      return 4;
    }
    /* A section heading across the table */
    function band(ws,r,cols,text){
      ws.mergeCells(r,1,r,cols);var c=ws.getCell(r,1);c.value=text;c.font=font({size:12,bold:true,color:{argb:C.white}});c.fill=fill(C.green);c.alignment={vertical:'middle',indent:1};ws.getRow(r).height=22;
      return r+1;
    }
    function header(ws,r,labels,aligns){
      labels.forEach(function(l,i){var c=ws.getCell(r,i+1);c.value=l;c.font=font({bold:true,color:{argb:C.deep}});c.fill=fill(C.head);c.alignment={vertical:'middle',horizontal:(aligns&&aligns[i])||'left',wrapText:true};c.border={top:thin,left:thin,right:thin,bottom:{style:'medium',color:{argb:C.leaf}}}});
      ws.getRow(r).height=20;return r+1;
    }
    /* One table row: banded, bordered, Arial. Numbers centred. */
    function row(ws,r,vals,i,aligns,bg){
      vals.forEach(function(v,j){var c=ws.getCell(r,j+1);c.value=v;c.font=font();c.fill=fill(bg||(i%2?C.band:C.white));c.alignment={vertical:'middle',horizontal:(aligns&&aligns[j])||(typeof v==='number'?'center':'left'),wrapText:true};grid(c)});
      ws.getRow(r).height=18;return r+1;
    }
    function total(ws,r,vals,aligns){
      vals.forEach(function(v,j){var c=ws.getCell(r,j+1);c.value=v;c.font=font({bold:true,color:{argb:C.forest}});c.fill=fill(C.head);c.alignment={vertical:'middle',horizontal:(aligns&&aligns[j])||(typeof v==='number'?'center':'left')};c.border={top:{style:'medium',color:{argb:C.forest}},bottom:thin,left:thin,right:thin}});
      ws.getRow(r).height=20;return r+1;
    }
    /* Status as a coloured label, the same colours as the app */
    function status(c,s){
      var st={'On air':[C.forest,C.lime],'Airs today':[C.forest,C.lime],'Next':[C.lime,C.forest],'Aired':[C.head,C.deep],'Upcoming':[C.white,C.muted],'TBC':[C.grey,C.muted]}[s]||[C.white,C.ink];
      c.value=s;c.fill=fill(st[0]);c.font=font({bold:s!=='Upcoming'&&s!=='TBC',italic:s==='TBC',color:{argb:st[1]}});c.alignment={vertical:'middle',horizontal:'center'};
    }
    function dateCell(c,iso){var d=xdate(iso);if(d){c.value=d;c.numFmt='ddd dd.mm.yyyy'}else{c.value='TBC';c.font=font({italic:true,color:{argb:C.muted}})}c.alignment={vertical:'middle',horizontal:'center'}}
    var editors=crewFor('editor'),sound=crewFor('sound'),aired=0,withEd=0,withSd=0,trailers=0,drops=0,noEd=[],noSd=[];
    for(var n=1;n<=EPISODES;n++){
      var e0=post.eps[n]||{},x=txOf(n);
      if(x&&x<t&&n!==air)aired++;
      if(peopleIn(e0.editor).length)withEd++;else noEd.push(n);
      if(peopleIn(e0.sound).length)withSd++;else noSd.push(n);
      if(trailerUrl(e0.trailer))trailers++;
      drops+=(e0.dropped||[]).length;
    }
    var who=' · exported '+fmtDate(t)+' by '+(auth.name||'Team');
    var txLine=post.tx?'Episode 1 TX '+weekday(post.tx)+' '+fmtDate(post.tx)+(nx?' · next to air: Episode '+nx+', '+weekday(txOf(nx)).slice(0,3)+' '+fmtDate(txOf(nx)):''):'Episode 1 TX not confirmed yet';

    /* 1. Summary */
    var ws=sheet('Summary',[26,12,12,12,34,16,16,10],false),r=title(ws,8,'Njoro wa Uba · Post production',txLine+who);
    [['Episodes with an editor',withEd+' of '+EPISODES],['Episodes with sound',withSd+' of '+EPISODES],['Aired so far',(aired+(air?1:0))+' of '+EPISODES],['Dropped scenes',String(drops)]].forEach(function(k,i){
      var c0=i*2+1;ws.mergeCells(r,c0,r,c0+1);ws.mergeCells(r+1,c0,r+1,c0+1);
      var l=ws.getCell(r,c0),v=ws.getCell(r+1,c0);
      l.value=k[0].toUpperCase();l.font=font({size:8,bold:true,color:{argb:C.muted}});l.fill=fill(C.head);l.alignment={horizontal:'center',vertical:'middle'};
      v.value=k[1];v.font=font({size:18,bold:true,color:{argb:C.forest}});v.fill=fill(C.white);v.alignment={horizontal:'center',vertical:'middle'};
      var side={style:'medium',color:{argb:C.leaf}};
      [l,ws.getCell(r,c0+1)].forEach(function(c){c.border={top:side,left:c===l?side:undefined,right:c===l?undefined:side}});
      [v,ws.getCell(r+1,c0+1)].forEach(function(c){c.border={bottom:side,left:c===v?side:undefined,right:c===v?undefined:side}});
    });
    ws.getRow(r).height=20;ws.getRow(r+1).height=34;r+=3;
    var CREW=['Name','Episodes','Aired','Still to air','Episode numbers','First TX','Last TX','Share'],CA=['left','center','center','center','left','center','center','center'];
    function crewTable(label,list){
      r=band(ws,r,8,label+' ('+list.length+(list.length===1?' person':' people')+')');r=header(ws,r,CREW,CA);
      if(!list.length){ws.mergeCells(r,1,r,8);var c=ws.getCell(r,1);c.value='Nobody assigned yet';c.font=font({italic:true,color:{argb:C.muted}});grid(c);r+=2;return}
      var sumE=0,sumA=0;
      list.forEach(function(p,i){
        var a=p.eps.filter(function(m){var y=txOf(m);return y&&y<t}).length;sumE+=p.eps.length;sumA+=a;
        row(ws,r,[p.name,p.eps.length,a,p.eps.length-a,epList(p.eps),'','',p.eps.length/EPISODES],i,CA);
        ws.getCell(r,1).font=font({bold:true});
        dateCell(ws.getCell(r,6),txOf(p.eps[0]));dateCell(ws.getCell(r,7),txOf(p.eps[p.eps.length-1]));
        ws.getCell(r,8).numFmt='0%';r++;
      });
      r=total(ws,r,['Total',sumE,sumA,sumE-sumA,'','','',sumE/EPISODES],CA);ws.getCell(r-1,8).numFmt='0%';
      r++;
    }
    crewTable('Editors',editors);crewTable('Sound',sound);
    r=band(ws,r,8,'Still to assign');r=header(ws,r,['Role','Episodes','','','Episode numbers','','',''],CA);
    [['No editor yet',noEd],['No sound yet',noSd]].forEach(function(g,i){
      row(ws,r,[g[0],g[1].length,'','',g[1].length?epList(g[1]):'All assigned','','',''],i,CA);
      ws.mergeCells(r,5,r,8);if(g[1].length)ws.getCell(r,2).font=font({bold:true,color:{argb:C.red}});
      ws.getRow(r).height=Math.max(18,15*Math.ceil(epList(g[1]).length/70));r++;
    });

    /* 2. Every episode */
    var EP=['Season','Ep','TX date','Status','TX moved','Editor','Sound','Trailer','Dropped','Dropped scene numbers'],EA=['center','center','center','center','left','left','left','left','center','left'];
    ws=sheet('All episodes',[9,6,17,12,18,22,22,16,10,28],true);r=title(ws,EP.length,'All 52 episodes',txLine+who);
    r=header(ws,r,EP,EA);var head0=r-1;
    for(n=1;n<=EPISODES;n++){
      var e=post.eps[n]||{},tx=txOf(n),sh=shiftOf(n),tl=trailerUrl(e.trailer),dr=(e.dropped||[]).slice().sort(function(p,q){return cmpKey(n+'/'+p.sc,n+'/'+q.sc)});
      var bg=n===air?C.air:(n===nx?C.next:null),s=seasonOf(n);
      row(ws,r,['Season '+s,n,'','',sh?shiftLabel(sh):'',e.editor||'',e.sound||'','',dr.length,dr.map(function(d){return d.sc}).join(', ')],s%2?0:1,EA,bg||(s%2?C.white:C.band));
      dateCell(ws.getCell(r,3),tx);status(ws.getCell(r,4),epStatus(n,air,nx));
      ws.getCell(r,2).font=font({bold:true,color:{argb:C.forest}});
      if(!e.editor)ws.getCell(r,6).font=font({italic:true,color:{argb:C.muted}}),ws.getCell(r,6).value='Not set';
      if(!e.sound)ws.getCell(r,7).font=font({italic:true,color:{argb:C.muted}}),ws.getCell(r,7).value='Not set';
      if(tl){var lc=ws.getCell(r,8);lc.value={text:'Open trailer',hyperlink:tl};lc.font=font({underline:true,color:{argb:C.deep}})}
      ws.getCell(r,9).font=dr.length?font({bold:true,color:{argb:C.red}}):font({color:{argb:C.muted}});
      if(sh)ws.getCell(r,5).font=font({bold:true,color:{argb:C.deep}});
      if(n%PER_SEASON===1&&n>1)for(var j=1;j<=EP.length;j++){var bc=ws.getCell(r,j);bc.border=Object.assign({},bc.border,{top:{style:'medium',color:{argb:C.deep}}})}
      if(bg)for(j=1;j<=EP.length;j++){var hc=ws.getCell(r,j);hc.border=Object.assign({},hc.border,{top:{style:'medium',color:{argb:n===air?C.forest:C.leaf}},bottom:{style:'medium',color:{argb:n===air?C.forest:C.leaf}}})}
      r++;
    }
    /* One merged Season cell per season instead of the same word on 13 rows. */
    for(var sq=1;sq<=SEASONS;sq++){
      var r0=head0+1+(sq-1)*PER_SEASON,r1=r0+PER_SEASON-1;
      ws.mergeCells(r0,1,r1,1);
      var mc=ws.getCell(r0,1);mc.value='Season '+sq;mc.font=font({bold:true,size:11,color:{argb:C.white}});mc.fill=fill(sq%2?C.deep:C.green);
      mc.alignment={vertical:'middle',horizontal:'center',textRotation:90};
      mc.border={top:{style:'medium',color:{argb:C.forest}},bottom:{style:'medium',color:{argb:C.forest}},left:thin,right:thin};
    }
    r=total(ws,r,['Total',EPISODES,aired+(air?1:0)+' aired','',movedCount()+' moved',withEd+' set',withSd+' set',trailers+' trailers',drops,''],EA);
    ws.views=[{state:'frozen',ySplit:head0,showGridLines:false}];
    ws.autoFilter={from:{row:head0,column:2},to:{row:head0+EPISODES,column:EP.length}};
    ws.pageSetup.printTitlesRow=head0+':'+head0;
    r++;ws.mergeCells(r,1,r,EP.length);var key=ws.getCell(r,1);
    key.value='Status: On air = the episode airing this week. Next = the next one to air. Aired, Upcoming, or TBC when the TX date is not set.';key.font=font({size:9,italic:true,color:{argb:C.muted}});

    /* 3. Crew by season: one matrix per role. How many episodes each person has in each
       season, with the episode numbers right under the counts. */
    (function(){
      var cols=SEASONS+3,W=[26].concat(Array(SEASONS).fill(16)).concat([10,30]);
      ws=sheet('Crew by season',W,true);
      r=title(ws,cols,'Editors and sound, season by season','Episodes per person in each season'+who);
      [['Editors',editors,'editor'],['Sound',sound,'sound']].forEach(function(role){
        var list=role[1];
        r=band(ws,r,cols,role[0]+' ('+list.length+(list.length===1?' person':' people')+')');
        var H=['Name'];for(var q=1;q<=SEASONS;q++)H.push('Season '+q+' (Ep '+((q-1)*PER_SEASON+1)+' to '+q*PER_SEASON+')');H.push('Total','All episodes');
        var A=['left'].concat(Array(SEASONS).fill('center')).concat(['center','left']);
        r=header(ws,r,H,A);
        if(!list.length){ws.mergeCells(r,1,r,cols);var c0=ws.getCell(r,1);c0.value='Nobody assigned yet';c0.font=font({italic:true,color:{argb:C.muted}});grid(c0);r+=2;return}
        var colTot=Array(SEASONS).fill(0),all=0;
        list.forEach(function(pp,i){
          var by=[];for(var q=1;q<=SEASONS;q++)by.push(pp.eps.filter(function(m){return seasonOf(m)===q}));
          var vals=[pp.name].concat(by.map(function(x){return x.length?x.length+' ep'+(x.length===1?'':'s')+'\n'+epList(x):''})).concat([pp.eps.length,epList(pp.eps)]);
          row(ws,r,vals,i,A);
          ws.getCell(r,1).font=font({bold:true});
          by.forEach(function(x,q){colTot[q]+=x.length;var c=ws.getCell(r,q+2);if(x.length)c.font=font({color:{argb:C.forest}});else{c.value='–';c.font=font({color:{argb:C.muted}})}});
          ws.getCell(r,SEASONS+2).font=font({bold:true,color:{argb:C.forest}});
          all+=pp.eps.length;
          ws.getRow(r).height=Math.max(30,15*(1+Math.ceil(Math.max.apply(null,by.map(function(x){return epList(x).length}))/16)));r++;
        });
        var unassigned=[];for(var q2=1;q2<=SEASONS;q2++)unassigned.push(seasonEps(q2).filter(function(m){return !peopleIn((post.eps[m]||{})[role[2]]).length}));
        r=row(ws,r,['Not assigned yet'].concat(unassigned.map(function(x){return x.length?x.length+' ep'+(x.length===1?'':'s')+'\n'+epList(x):'All assigned'})).concat(['','']),1,A,C.grey);
        ws.getCell(r-1,1).font=font({italic:true,color:{argb:C.muted}});
        unassigned.forEach(function(x,q){ws.getCell(r-1,q+2).font=font({italic:!x.length,color:{argb:x.length?C.red:C.muted}})});
        ws.getRow(r-1).height=Math.max(30,15*(1+Math.ceil(Math.max.apply(null,unassigned.map(function(x){return epList(x).length}))/16)));
        r=total(ws,r,['Episodes covered'].concat(unassigned.map(function(x){return (PER_SEASON-x.length)+' of '+PER_SEASON})).concat([all+' jobs','']),A);
        r++;
      });
      ws.mergeCells(r,1,r,cols);var nt=ws.getCell(r,1);
      nt.value='An episode with two people (for example "Wanjiru / Otieno") counts once for each of them in their own row.';
      nt.font=font({size:9,italic:true,color:{argb:C.muted}});
    })();

    /* 5. Dropped scenes */
    var DW=['Season','Episode','Scene','Reason','Note'],DA=['center','center','center','left','left'];
    ws=sheet('Dropped scenes',[11,10,10,20,60],true);r=title(ws,5,'Dropped scenes',drops+' scene'+(drops===1?'':'s')+' dropped in the edit'+who);
    r=header(ws,r,DW,DA);var dh=r-1,k=0;
    for(n=1;n<=EPISODES;n++)(post.eps[n]&&post.eps[n].dropped||[]).slice().sort(function(p,q){return cmpKey(n+'/'+p.sc,n+'/'+q.sc)}).forEach(function(d){
      row(ws,r,['Season '+seasonOf(n),n,n+'/'+d.sc,WHY[d.why]||d.why||'',d.note||''],k++,DA);ws.getCell(r,3).font=font({bold:true,color:{argb:C.red}});r++;
    });
    if(!k){ws.mergeCells(r,1,r,5);var nc=ws.getCell(r,1);nc.value='No dropped scenes yet';nc.font=font({italic:true,color:{argb:C.muted}});grid(nc)}
    else{r=total(ws,r,['Total','','',k+' scene'+(k===1?'':'s'),''],DA);ws.autoFilter={from:{row:dh,column:1},to:{row:dh+k,column:5}}}
    ws.views=[{state:'frozen',ySplit:dh,showGridLines:false}];
    return wb;
  }
  /* Export: open as a Google Sheet (made by the Google robot in the owner's Drive) or download the Excel file. */
  function exportPost(){
    if(!post.loaded){toast('Post production has not loaded yet.');return}
    openDlg('<div class="dlgbody"><div class="dlghead"><h2 id="dlg-title">Export post production</h2><button type="button" class="x" data-dlg="close" aria-label="Close">✕</button></div>'
      +'<p class="muted">All 52 episodes, the crew season by season and the dropped scenes, in the tracker colours.</p>'
      +'<div class="expopts">'
      +(!isEditor()?'':'<button type="button" class="expopt" data-dlg="exp-sheets"><b>Open in Google Sheets</b><span>A Google Sheet in Drive: 02. NJORO WA UBA SN 25-28 &gt; N.W.U Cycle 7 | SCENE TRACKER &gt; POST PRODUCTION EXPORTS. Only the newest export is kept. Anyone you send the link to can view it.</span></button>')
      +'<button type="button" class="expopt" data-dlg="exp-xlsx"><b>Download Excel file</b><span>An .xlsx file for this phone or computer. Opens in Excel, Numbers or Google Sheets.</span></button>'
      +'</div><p class="dlgerr" id="dlgerr" role="alert"></p></div>');
  }
  function postWorkbookBuffer(){return loadXlsx().then(function(ExcelJS){return buildPostWorkbook(ExcelJS).xlsx.writeBuffer()})}
  function exportXlsx(){
    closeDlg();toast('Building the Excel file…');
    postWorkbookBuffer().then(function(buf){
      var name='Njoro wa Uba Post Production '+todayIso()+'.xlsx';
      var blob=new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),u=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=u;a.download=name;a.rel='noopener';document.body.appendChild(a);a.click();
      setTimeout(function(){URL.revokeObjectURL(u);a.remove()},8000);
      callScript({action:'note',what:'export'});
      toast('Excel file saved to your downloads');
    }).catch(function(){toast('Could not build the Excel file. Check your connection and try again.')});
  }
  function b64OfBuffer(buf){var bytes=new Uint8Array(buf),out='',CH=0x8000;for(var i=0;i<bytes.length;i+=CH)out+=String.fromCharCode.apply(null,bytes.subarray(i,i+CH));return btoa(out)}
  var SETUP_URL='https://github.com/nickovins/njoro-tracker/blob/main/apps-script/SETUP.md';
  var CODE_URL='https://raw.githubusercontent.com/nickovins/njoro-tracker/main/apps-script/Code.gs';
  function updateLinks(){return '<a href="'+SETUP_URL+'" target="_blank" rel="noopener">Install guide \u2197</a> \u00b7 <a href="'+CODE_URL+'" target="_blank" rel="noopener">Code.gs to paste \u2197</a>'}
  function exportSheets(){
    var err=document.getElementById('dlgerr'),btn=document.querySelector('[data-dlg="exp-sheets"]');
    if(ui.robot&&ui.robot<10){err.innerHTML='Opening in Google Sheets needs the Google script at version 11. Download the Excel file for now. '+updateLinks();return}
    if(!navigator.onLine){err.textContent='No signal. Download the Excel file instead, or try again with signal.';return}
    /* Open the tab now, while the tap still counts, so the phone does not block it as a pop-up. */
    var w=null;try{w=window.open('','_blank')}catch(e){}
    if(w){try{w.document.write('<title>Opening Google Sheets</title><p style="font:16px sans-serif;padding:24px">Building the Google Sheet…</p>')}catch(e){}}
    btn.disabled=true;btn.querySelector('b').textContent='Building the Google Sheet…';err.textContent='';
    postWorkbookBuffer().then(function(buf){return callScript({action:'exportSheet',xlsx:b64OfBuffer(buf)})}).then(function(r){
      btn.disabled=false;btn.querySelector('b').textContent='Open in Google Sheets';
      if(!r||!r.ok){if(w)try{w.close()}catch(e){}if(r&&r.error==='bad_request')err.innerHTML='Opening in Google Sheets needs the Google script at version 11. Download the Excel file for now. '+updateLinks();else err.textContent=errText(r);return}
      var url=safeUrl(r.url);if(!url){if(w)try{w.close()}catch(e){}err.textContent=ERR.server;return}
      if(w&&!w.closed){try{w.location.href=url}catch(e){window.open(url,'_blank')}}
      else window.open(url,'_blank');
      openDlg('<div class="dlgbody done"><h2 id="dlg-title">Google Sheet ready</h2><p>'+esc(r.name||'Post production')+'</p>'
        +'<p class="muted">Saved in Drive under N.W.U Cycle 7 | SCENE TRACKER \u203a POST PRODUCTION EXPORTS. The one before it went to the Drive bin. It is not shared by link: it opens only for people that folder is shared with.</p>'
        +(safeUrl(r.folder)?'<p><a href="'+esc(r.folder)+'" target="_blank" rel="noopener">Open the exports folder \u2197</a></p>':'')
        +'<div class="dlgacts"><button type="button" class="btn" data-dlg="close">Done</button><a class="btn primary" href="'+esc(url)+'" target="_blank" rel="noopener">Open it ↗</a></div></div>');
    }).catch(function(){if(w)try{w.close()}catch(e){}btn.disabled=false;btn.querySelector('b').textContent='Open in Google Sheets';err.textContent='Could not build the sheet. Check your connection and try again.'});
  }

  /* ---------- admin: recent activity ---------- */
  function loadAdmin(){
    if(!isAdmin())return;
    admin.err='';
    callScript({action:'activity'},true).then(function(r){if(r.ok){admin.activity=r.rows;admin.private=r.private;admin.deleted=Array.isArray(r.deleted)?r.deleted:null;admin.people=Array.isArray(r.people)?r.people:null}else admin.err=errText(r);if(ui.view==='admin')renderMain()});
  }
  function renderAdmin(){
    if(!isAdmin())return '';
    var html='';
    if(admin.err)html+='<p class="sync err">'+esc(admin.err)+'</p>';
    var act=admin.activity;
    if(admin.people&&admin.people.length)html+=teamHtml(admin.people);
    html+='<section class="tablewrap adm"><div class="seasonhead"><b>Recent activity</b><span class="muted">Sign-ins and changes, newest first. Also kept in the Activity tab of the Google Sheet.</span><button type="button" class="linkbtn" data-act="adm-refresh">Refresh</button></div>'
      +'<div class="actbar"><span class="muted">Group by</span><div class="seg" role="group" aria-label="Group activity by">'+[['day','Day'],['week','Week'],['month','Month']].map(function(g){return '<button type="button" data-actgroup="'+g[0]+'" aria-pressed="'+((ui.actGroup||'day')===g[0])+'">'+g[1]+'</button>'}).join('')+'</div></div>';
    if(admin.private===false)html+='<p class="warnbar">The Google Sheet is still shared with anyone who has the link, so the Activity tab is off and only the last few entries are kept. In the Sheet: Share > General access > <b>Restricted</b>.</p>';
    if(!act)html+='<p class="empty">Loading activity\u2026</p>';
    else if(!act.length)html+='<p class="empty">Nothing yet.</p>';
    else html+=activityTable(act);
    html+='</section>';
    if(admin.deleted&&admin.deleted.length)html+='<section class="tablewrap adm admsec"><div class="seasonhead"><b>Recently deleted</b><span class="muted">Days taken out with Remove day, newest first. Kept in the Deleted tab of the Google Sheet.</span></div>'
      +admin.deleted.map(function(x){var live=dayByNum(x.day);return '<div class="admrow"><span><b>Day '+esc(x.day)+'</b> <span class="muted">deleted '+esc(x.when)+(x.by?' by '+esc(x.by):'')+(live?' \u00b7 Day '+esc(x.day)+' is in the tracker again; putting this back replaces it':'')+'</span></span><button type="button" class="btn small" data-act="adm-restore" data-row="'+esc(x.row)+'" data-day="'+esc(x.day)+'">Put back</button></div>'}).join('')
      +'</section>';
    html+=''+(ui.robot&&ui.robot<16?'<section class="tablewrap adm admsec upd"><div class="seasonhead"><b>Google script update</b><span class="muted">'+(ui.robot>=6?'Version '+esc(ui.robot)+' is':'An older version is')+' installed. Version 16 stops sending Drive links to people who are not signed in, adds personal passwords, keeps strangers from locking the team out, and adds Recently deleted.</span></div><p class="updlinks">'+updateLinks()+'</p></section>':'')+'<section class="tablewrap adm admsec"><div class="seasonhead"><b>Team sign-in</b><span class="muted">One master password for everyone. Sign-ins last '+esc(idleWords())+'. To change the password, change PASSCODE in the Google script\u2019s Script Properties: every device is then signed out.</span></div>'
      +'<div class="admrow">'
      +(admin.confirmAll?'<span class="confirm">Sign out every device, including this one?</span><button type="button" class="btn small danger" data-act="adm-all-yes">Sign everyone out</button><button type="button" class="btn small" data-act="adm-cancel">Cancel</button>'
        :'<button type="button" class="btn small" data-act="adm-all">Sign everyone out</button>')+'</div></section>';
    return html;
  }
  /* Activity grouped by day, week (Monday to Sunday) or month, newest first. Each group shows
     how many sign-ins and changes it holds; each line shows the time (and the day, for weeks and months). */
  var MONTHS_LONG=['January','February','March','April','May','June','July','August','September','October','November','December'];
  var DAYS_SHORT=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  function actParts(w){var m=/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?/.exec(w||'');return m?{d:new Date(+m[1],+m[2]-1,+m[3]),iso:m[1]+'-'+m[2]+'-'+m[3],time:m[4]?m[4]+':'+m[5]:''}:null}
  function mondayOf(d){var x=new Date(d.getFullYear(),d.getMonth(),d.getDate());x.setDate(x.getDate()-((x.getDay()+6)%7));return x}
  function dm(d){return pad(d.getDate())+'.'+pad(d.getMonth()+1)}
  function actGroupOf(p,mode){
    var now=new Date(),today=new Date(now.getFullYear(),now.getMonth(),now.getDate()),diff=Math.round((today-p.d)/864e5);
    if(mode==='month'){var k=p.d.getFullYear()+'-'+pad(p.d.getMonth()+1);var same=p.d.getFullYear()===today.getFullYear()&&p.d.getMonth()===today.getMonth();return {k:k,label:(same?'This month \u00b7 ':'')+MONTHS_LONG[p.d.getMonth()]+' '+p.d.getFullYear()}}
    if(mode==='week'){var mo=mondayOf(p.d),su=new Date(mo);su.setDate(su.getDate()+6);var w=Math.round((mondayOf(today)-mo)/(7*864e5));
      return {k:'w'+mo.getTime(),label:(w===0?'This week \u00b7 ':w===1?'Last week \u00b7 ':'')+dm(mo)+' to '+dm(su)+'.'+su.getFullYear()}}
    return {k:p.iso,label:(diff===0?'Today \u00b7 ':diff===1?'Yesterday \u00b7 ':'')+DAYS_SHORT[p.d.getDay()]+' '+dm(p.d)+'.'+p.d.getFullYear()};
  }
  function activityTable(act){
    var mode=ui.actGroup=ui.actGroup||'day',groups=[],byKey={};
    act.forEach(function(r){
      var p=actParts(r[0]),g=p?actGroupOf(p,mode):{k:'?',label:'Unknown date'};
      if(!byKey[g.k]){byKey[g.k]={key:g.k,label:g.label,rows:[]};groups.push(byKey[g.k])}
      byKey[g.k].rows.push({r:r,p:p});
    });
    /* Each day, week or month folds. The newest is open; tap a heading to open or close it. */
    ui.actOpen=ui.actOpen||{};if(ui.actOpenMode!==mode){ui.actOpen={};ui.actOpenMode=mode}
    var anySet=Object.keys(ui.actOpen).length;
    return '<table class="acttbl grouped"><thead><tr><th>'+(mode==='day'?'Time':'When')+'</th><th>Who</th><th>What</th><th class="hide-sm">Details</th></tr></thead>'+groups.map(function(g,gi){
      var open=anySet?!!ui.actOpen[g.key]:gi===0;
      var bad=g.rows.filter(function(x){return /fail|block/i.test(x.r[2])}).length,signin=g.rows.filter(function(x){return /sign/i.test(x.r[2])&&!/fail|block/i.test(x.r[2])}).length,chg=g.rows.length-signin-bad;
      var sum=[g.rows.length+' entr'+(g.rows.length===1?'y':'ies')].concat(chg>0?[chg+' change'+(chg===1?'':'s')]:[]).concat(signin?[signin+' sign-in'+(signin===1?'':'s')]:[]).concat(bad?[bad+' failed']:[]).join(' \u00b7 ');
      return '<tbody><tr class="actgrp'+(open?' open':'')+'"><th colspan="4" scope="rowgroup"><button type="button" class="actfold" data-actkey="'+esc(g.key)+'" aria-expanded="'+open+'"><span class="chev" aria-hidden="true">\u203A</span><span>'+esc(g.label)+'</span><span class="muted">'+esc(sum)+'</span></button></th></tr>'+(!open?'':g.rows.map(function(x){
        var r=x.r,p=x.p,when=p?(mode==='day'?p.time:DAYS_SHORT[p.d.getDay()]+' '+dm(p.d)+' '+p.time):r[0];
        return '<tr class="'+(/fail|block/i.test(r[2])?'bad':'')+'"><td class="mono when" title="'+esc(r[0])+'">'+esc(when)+'</td><td>'+esc(r[1])+'</td><td>'+esc(r[2])+'<div class="sub show-sm">'+esc(r[3]||'')+'</div></td><td class="hide-sm muted">'+esc(r[3]||'')+'</td></tr>';
      }).join(''))+'</tbody>';
    }).join('')+'</table>';
  }
  function adminAction(act,b){
    if(act==='adm-restore'){
      var day=+b.dataset.day;b.disabled=true;b.textContent='Putting back\u2026';
      callScript({action:'restore',row:+b.dataset.row,day:day}).then(function(r){
        if(!r.ok){toast(r.error==='bad_request'?'Putting days back needs the Google script at version 16.':r.error==='not_found'?'That list was out of date. Try again.':errText(r));loadAdmin();return}
        applyServerRows(r);loadAdmin();toast('Day '+day+' is back');
      });
      return;
    }
    if(act==='adm-refresh'){admin.activity=null;renderMain();loadAdmin();return}
    if(act==='adm-cancel'){admin.confirmAll=false;renderMain();return}
    if(act==='adm-all'){admin.confirmAll=true;renderMain();return}
    if(act==='adm-all-yes'){admin.confirmAll=false;callScript({action:'signoutAll'}).then(function(r){if(!r.ok){toast(errText(r));return}signOut('')})}
  }

  /* ---------- reading the reports ---------- */
  /* A report pasted into a cell that was only selected (not opened) lands one line per row.
     Stitch those rows back into whole reports. Rows that already hold a whole report are left alone. */
  function stitch(rows){
    var out=[],cur=null;
    rows.forEach(function(r){
      var txt=(r.raw||'').replace(/\r/g,'');
      if(!txt.trim()){if(cur){cur.raw+='\n';if(!cur.log&&r.log)cur.log=r.log}return}
      if(/\n/.test(txt.trim())){cur=null;out.push({raw:txt,log:r.log,time:r.time});return}
      var header=/njoro\s*wa\s*uba\s*report/i.test(txt),dayLine=/shoot\s*day/i.test(txt);
      var start=!cur||header||(dayLine&&/shoot\s*day/i.test(cur.raw));
      if(start){cur={raw:txt,log:r.log,time:r.time};out.push(cur)}
      else{cur.raw+='\n'+txt;if(!cur.log&&r.log)cur.log=r.log}
    });
    return out;
  }
  /* sheetRows: the Reports tab, in sheet order. formRows: Google Form replies, if a form is linked.
     The report that comes last wins: lower rows beat higher rows, form replies beat the sheet. */
  /* Scripts tab: Episode | Script | Link | Updated, written by the Apps Script. */
  /* Scripts tab rows: Episode | Script | Link | Updated | Scenes, written by the robot. */
  function scriptsFromRows(rows){
    var out={};(rows||[]).forEach(function(v){var ep=parseInt(v[0],10),url=safeUrl(String(v[2]||'').trim());
      if(ep>0&&(url||v[4]||v[5]))out[ep]={url:url,name:String(v[1]||''),scenes:String(v[4]||'').split(/[\s,]+/).filter(function(x){return /^\d{1,3}[A-Za-z]?$/.test(x)}),notes:notesOf(v[5]),vo:voOf(v[5])}});
    return out;
  }
  /* Voice-overs per scene from the robot (Notes "vo", version 3 rules and later). */
  function voOf(v){var o=null;try{o=JSON.parse(String(v||''))}catch(e){return null}if(!o||!(o._v>=5)||!o.vo||typeof o.vo!=='object')return null;
    var out={};Object.keys(o.vo).forEach(function(k){if(/^\d{1,3}[A-Za-z]?$/.test(k)&&Array.isArray(o.vo[k]))out[normSc(k)]=o.vo[k].map(function(x){return String(x).slice(0,40)}).filter(Boolean)});return out}
  /* Scripts tab Notes column: {"4":"E|Various activities","2":"F|Cess telling Njoro..."} */
  function notesOf(v){
    var o=null;try{o=JSON.parse(String(v||''))}catch(e){return null}
    if(!o||typeof o!=='object')return null;
    if(!(o._v>=2))return null;   /* notes from robot version 10 or 11 used older rules: the hand-checked list below is better */
    var out={};Object.keys(o).forEach(function(k){var m=/^([EF])\|([\s\S]*)$/.exec(String(o[k]||''));if(/^\d{1,3}[A-Za-z]?$/.test(k)&&m)out[normSc(k)]={type:m[1]==='E'?'Estab':'Flashback',note:m[2].slice(0,140)}});
    return out;
  }
  /* Repeats tab rows: Scene | Day | Decision | By | When. Key "7/16@10". */
  function repeatsFromRows(rows){
    var out={};(rows||[]).forEach(function(v){var m=/^(\d{1,3})\s*\/\s*(\d{1,3}[A-Za-z]?)$/.exec(String(v[0]||'').trim()),d=parseInt(v[1],10);
      if(m&&d>0&&(v[2]==='Reshoot'||v[2]==='Duplicate'||v[2]==='Continued'))out[keyOf(m[1],m[2])+'@'+d]={decision:v[2],by:String(v[3]||''),when:String(v[4]||'')}});
    return out;
  }
  /* "Joy 3/14", "3/14 Joy" or "Purity 2/11": a line that only names a VO voice of that scene records that VO,
     whether or not it also says VO. Works for any later script too, since the names come from the script. */
  function voNameHit(f){
    var names=sceneVO(+f.ep)[String(scParts(f.sc)[0])];if(!names||!names.length)return false;
    var words=String(f.note||'').toLowerCase().replace(/\bv\.?\s?o'?s?\b|voice[\s-]?overs?|recorded|done|\btv\b|\bclips?\b|\bb-?\s?rolls?\b|\bplayback\b|\bon\b|\(|\)/g,' ').split(/[^a-z0-9'\u2019]+/).filter(Boolean);
    if(!words.length)return false;
    var pool={};names.forEach(function(n){String(n).toLowerCase().split(/[^a-z0-9'\u2019]+/).forEach(function(w){if(w)pool[w]=1})});
    return words.every(function(w){return pool[w]});
  }
  function voByName(p){
    p.shot.forEach(function(f){if(f.tags.indexOf('VO')<0&&voNameHit(f))f.tags.push('VO')});
    (p.dups||[]).forEach(function(f){if(voNameHit(f)){f.tags=['VO'];p.shot.push(f)}});
  }
  function buildDays(sheetRows,formRows){
    var seen={},ordered=[];
    function add(r){var k=r.raw.replace(/\s+/g,' ').trim()+'|'+r.log;if(seen[k])return;seen[k]=1;ordered.push(r)}
    stitch(sheetRows||[]).forEach(add);
    stitch((formRows||[]).slice().sort(function(a,b){return a.time-b.time})).forEach(add);
    var byDay={};
    ordered.forEach(function(r){
      if(!r.raw||!r.raw.trim())return;
      var p=parseReport(r.raw);if(!p.day||!p.shot.length)return;
      voByName(p);
      var d={day:p.day,date:p.date,iso:p.iso,cast:p.cast,location:p.location,times:p.times,pages:p.pages,shot:p.shot,pulled:[],raw:r.raw.trim(),log:logOf(r.log)};
      var prev=byDay[p.day];if(prev&&!d.log)d.log=prev.log;
      byDay[p.day]=d;
    });
    var days=Object.keys(byDay).map(function(k){return byDay[k]}).sort(function(a,b){return a.day-b.day});
    /* A scene that shows up again on a later day needs a person to say what it is:
       a Reshoot (shot again, both takes count) or a Duplicate (logged twice by mistake).
       Until then it is tagged Check. A line that says "reshoot" or "completed" needs no check. */
    var seen={},dec=state.repeats||{};
    days.forEach(function(d){
      d.shot.forEach(function(s){
        var k=keyOf(s.ep,s.sc);
        s.tags=s.tags.filter(function(t){return t!=='Check'&&t!=='Duplicate'});s.firstDay=0;
        if(s.tags.indexOf('VO')>=0)return;   /* a VO recording is audio only: never a repeat of the picture */
        if(seen[k]&&s.tags.indexOf('Reshoot')<0&&s.tags.indexOf('Completed')<0){
          if(/\bcomplet|\bcont(inued)?\b|\bfinish/i.test(s.note)){s.tags.push('Completed');s.note=s.note.replace(/\b(completed?|continued|cont|finished)\b/ig,'').replace(/^[\s\-:,]+|[\s\-:,]+$/g,'')}
          else{
            s.firstDay=seen[k];var x=dec[k+'@'+d.day];
            if(x&&x.decision==='Reshoot'){s.tags.push('Reshoot');s.decided=x}
            else if(x&&x.decision==='Duplicate'){s.tags.push('Duplicate');s.decided=x}
            else if(x&&x.decision==='Continued'){s.tags.push('Continued');s.decided=x}
            else{s.tags.push('Check');s.decided=null}
          }
        }
        if(!seen[k])seen[k]=d.day;
      });
    });
    return days;
  }
  function saveCache(){try{localStorage.setItem(CACHE_KEY,JSON.stringify({rows:state.rows,scripts:state.scripts,repeats:state.repeats,voFix:state.voFix,fetchedAt:state.fetchedAt}))}catch(e){}}
  function loadCache(){try{var c=JSON.parse(localStorage.getItem(CACHE_KEY)||'null');if(c&&c.rows){state.rows=c.rows;state.scripts=c.scripts||{};state.repeats=c.repeats||{};state.voFix=c.voFix||{};state.fetchedAt=c.fetchedAt;state.days=buildDays(state.rows,[])}}catch(e){}}

  function sigOf(days){return days.map(function(d){return d.day+':'+d.raw.length+':'+(d.log?1:0)}).join(',')}
  /* After a save the app shows Google's own copy of the sheet straight away. For a couple of
     minutes after that, an older copy of the sheet from the normal reader is not allowed to undo it. */
  var wrote={at:0,sig:''};
  /* A log sheet link, or 'linked' when the public read says there is one but leaves the link out. */
  function logOf(u){return u==='linked'?u:safeUrl(u)}
  function reportRows(rows){return (rows||[]).map(function(v,i){var t=Date.parse(String(v[0]||'').replace(' ','T'));return {raw:String(v[1]||''),log:String(v[2]||'').trim(),time:isNaN(t)?0:t,order:i}})}
  /* Everything the robot sends: reports, scripts and repeat decisions. */
  function applyData(d,fromWrite){
    if(!d||!d.ok||!Array.isArray(d.reports))return false;
    state.rows=reportRows(d.reports);state.scripts=scriptsFromRows(d.scripts);state.repeats=repeatsFromRows(d.repeats);state.voFix=(d.voFix&&typeof d.voFix==='object')?d.voFix:(state.voFix||{});
    state.days=buildDays(state.rows,[]);state.fetchedAt=Date.now();saveCache();
    if(fromWrite)wrote={at:Date.now(),sig:sigOf(state.days)};
    ui.stale=false;ui.offline=false;ui.error='';ui.via='robot';ui.robot=+d.version||0;
    return true;
  }
  function applyServerRows(r){
    if(r&&r.data&&applyData(r.data,true)){renderAll();return true}
    if(r&&Array.isArray(r.rows)){state.rows=reportRows(r.rows);state.days=buildDays(state.rows,[]);state.fetchedAt=Date.now();saveCache();wrote={at:Date.now(),sig:sigOf(state.days)};renderAll();return true}
    return false;
  }
  /* The robot's public read (version 6 and later). Works even when the Sheet is private.
     From version 16 it leaves out the Drive links; a signed-in device gets them from fullRead. */
  function robotRead(){
    if(!SCRIPT_URL)return Promise.reject(new Error('none'));
    var ctl=window.AbortController?new AbortController():null,t=setTimeout(function(){if(ctl)ctl.abort()},20000);
    return fetch(SCRIPT_URL+'?read=1&_='+Date.now(),{redirect:'follow',signal:ctl?ctl.signal:undefined})
      .then(function(r){clearTimeout(t);return r.json()})
      .then(function(d){if(!d||!d.ok||!(d.version>=6)||!Array.isArray(d.reports))throw new Error('old');return d});
  }
  /* Signed in: the same data with the log sheet and script links. null = use the public read
     (signed out, or a robot older than version 16). */
  function fullRead(){
    if(!isSignedIn())return Promise.resolve(null);
    return callScript({action:'read'},true).then(function(r){return r&&r.ok&&Array.isArray(r.reports)&&r.version>=16?r:null});
  }
  async function refresh(quiet){
    if(ui.loading){ui.again=true;return}
    ui.loading=true;ui.error='';if(!quiet)renderStatus();
    var before=sigOf(state.days)+'|'+JSON.stringify(state.scripts)+'|'+JSON.stringify(state.repeats),changed=true;
    try{
      var d=null;
      try{d=await fullRead()}catch(e){d=null}
      if(!d)d=await robotRead();
      var keep=Date.now()-wrote.at<150000&&sigOf(buildDays(reportRows(d.reports),[]))!==wrote.sig;
      if(!keep)applyData(d,false);
      changed=before!==sigOf(state.days)+'|'+JSON.stringify(state.scripts)+'|'+JSON.stringify(state.repeats)||ui.stale;
      ui.offline=false;ui.stale=false;
    }catch(e){
      ui.offline=!navigator.onLine;ui.stale=true;
      ui.error=state.days.length?'':(ui.offline?'You are offline and nothing has been saved on this phone yet. Open the app once with signal.':'Could not load the reports. Check your connection and tap Refresh.');
    }
    ui.loading=false;
    if(changed||!quiet)renderAll();else renderStatus();
    if(ui.again){ui.again=false;refresh(true)}
  }

  /* ---------- rendering ---------- */
  function fmtWhen(ms){
    if(!ms)return '';var d=new Date(ms),now=new Date();
    var t=pad(d.getHours())+':'+pad(d.getMinutes());
    return d.toDateString()===now.toDateString()?'today '+t:pad(d.getDate())+'.'+pad(d.getMonth()+1)+' '+t;
  }
  function isIos(){return /iphone|ipad|ipod/i.test(navigator.userAgent)&&!window.MSStream}
  function standalone(){return (window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)||navigator.standalone===true}

  function renderShell(){
    document.getElementById('app').innerHTML=
      /* v45 layout (Nick 08.12.2026): design A on desktop (green sidebar, KPI tiles, slim rows), design C on phones
         (call-sheet card, bottom tab bar). Same ids as before, so the rest of the app is unchanged. */
      '<aside class="side"><header class="mast"><div class="plate"><img src="logo.webp" alt="Njoro wa Uba" width="230" height="144">'
      +'<div class="right"><h1 class="kicker"><span class="sr">Njoro wa Uba </span>Scene Tracker</h1><div class="acts" id="acts"></div></div></div>'
      +'<dl class="stats" id="stats"></dl></header>'
      +'<nav class="sidenav" aria-label="Main"><div class="seg" role="group" aria-label="View" id="views"></div></nav>'
      +'<p class="sync" id="sync" role="status"></p>'
      +'<div class="sidefoot" id="sidefoot"></div></aside>'
      +'<div class="content">'
      +'<div id="installhint"></div>'
      +'<div class="pagehead"><div class="ptitle" id="ptitle"></div>'
      +'<section class="search"><div class="searchgrid">'
      +'<div><label for="q">Episode and scene</label><input id="q" type="search" inputmode="text" placeholder="Scene, e.g. 7/4" autocomplete="off" spellcheck="false">'
      +'<p class="hint">Type <span class="mono">7/4</span> for Episode 7, Scene 4, or <span class="mono">7</span> for the whole episode.</p></div>'
      +'<div><label for="loc">Location</label><input id="loc" type="search" placeholder="Location" autocomplete="off">'
      +'<p class="hint">Finds the shoot days at a location, even with typos. Use it to track down unlogged establishing shots.</p></div>'
      +'</div></section></div><div id="answer"></div>'
      +'<div class="bar"><div class="filters" id="filters"></div></div>'
      +'<div class="mainwrap"><div id="main"></div><aside class="rpanel" id="rpanel" aria-label="Side panel"></aside></div>'
      +'<p class="foot" id="foot"></p></div>';
    document.getElementById('q').addEventListener('input',function(){if(this.value){document.getElementById('loc').value='';ui.view='scenes';var pq=parseQuery(),pe=pq&&pq.type==='ep'?pq.ep:(pq&&pq.type==='scene'?+pq.key.split('/')[0]:0);if(pe>=1&&pe<=EPISODES)setSeason(seasonOf(pe));renderControls()}renderAnswer();renderMain()});
    document.getElementById('loc').addEventListener('input',function(){if(this.value){document.getElementById('q').value='';ui.view='days';var h=locHits(this.value.trim());ui.openDay=h.length===1?h[0].day:null;renderControls()}renderAnswer();renderMain()});
    var app=document.getElementById('app');
    app.addEventListener('click',onClick);
    app.addEventListener('input',function(e){if(e.target.id==='f-day'){ui.dq=e.target.value;var h=(ui.dq||'').trim()?daysAsc().filter(function(d){return dayHit(d,ui.dq)}):[];ui.openDay=h.length===1?h[0].day:ui.openDay;renderMain()}});
    app.addEventListener('change',function(e){
      if(e.target.id==='f-show'){ui.show=e.target.value;renderMain();return}
      if(e.target.id==='f-day'){ui.dq=e.target.value;renderMain();return}
      if(ui.view==='post')onPostChange(e.target);
    });
    app.addEventListener('input',function(e){if(ui.view==='post'&&e.target.matches&&e.target.matches('input.cell'))onCellInput(e.target)});
    app.addEventListener('focusout',function(e){
      if(e.target.matches&&e.target.matches('form.noteadd textarea, form.sceneadd input')){setTimeout(function(){if(post.deferRender&&!typingInPost())renderPostKeep()},0);return}
      if(!(e.target.matches&&e.target.matches('input.cell')))return;
      flushKey(e.target.dataset.pep+':'+e.target.dataset.pf);
      setTimeout(function(){if(post.deferRender&&!typingInPost())renderPostKeep()},0);
    });
    app.addEventListener('submit',function(e){var f=e.target.closest&&e.target.closest('form.dropadd');if(f){e.preventDefault();onDropAdd(f);return}var fn=e.target.closest&&e.target.closest('form.noteadd');if(fn){e.preventDefault();onNoteAdd(fn);return}var fs=e.target.closest&&e.target.closest('form.sceneadd');if(fs){e.preventDefault();onSceneAdd(fs)}});
    app.addEventListener('keydown',function(e){if(e.key==='Enter'&&e.target.matches&&e.target.matches('input.cell')){e.preventDefault();e.target.blur();return}var r=e.target.closest&&e.target.closest('tr.d');if(r&&(e.key==='Enter'||e.key===' ')){e.preventDefault();toggleDay(+r.dataset.day)}});
  }

  function renderHeader(){
    var last=daysAsc().slice(-1)[0];
    document.getElementById('stats').innerHTML='<div class="cyc">'+esc(CYCLE)+'</div><div><dt>Last report</dt><dd>'+(last?esc(dayRef(last)):'None')+'</dd></div>';
    var signed=isSignedIn();
    document.getElementById('acts').innerHTML=
      (installPrompt?'<button type="button" class="btn primary wide" data-act="install">Install app</button>':'')
      +(isEditor()?'<div class="menuwrap wide"><button type="button" class="btn primary" data-act="menu" aria-haspopup="true" aria-expanded="'+!!ui.menu+'">Daily reports <span class="caret2" aria-hidden="true">\u25BE</span></button>'
        +(ui.menu?'<div class="menu" role="menu">'
          +'<button type="button" role="menuitem" data-act="add"><b>Add a day</b><span>Paste one report</span></button>'
          +'<button type="button" role="menuitem" data-act="add-many"><b>Add several days</b><span>Paste many reports at once</span></button>'
          +'<button type="button" role="menuitem" data-act="pick-edit"><b>Update a day</b><span>Fix or replace a report</span></button>'
          +'<button type="button" role="menuitem" data-act="drive"><b>Check Drive now</b><span>Attach new log sheets and scripts</span></button>'
          +'<button type="button" role="menuitem" data-act="pick-del" class="del"><b>Delete a day</b><span>Take a day out of the tracker</span></button>'
          +'</div>':'')+'</div>':'')
      +folderLink(LOG_FOLDER,'Log sheets ↗','btn')
      +(SCRIPTS_FOLDER?folderLink(SCRIPTS_FOLDER,'Scripts ↗','btn'):'')
      +(SCRIPT_URL?(signed?'<div class="menuwrap wide"><button type="button" class="btn ghost acct" data-act="acct" aria-haspopup="true" aria-expanded="'+!!ui.acct+'">'+badge(myProfile().animal,'sm')+'<span class="who">Signed in as '+esc(myProfile().name)+'</span> <span class="caret2" aria-hidden="true">\u25BE</span></button>'
          +(ui.acct?'<div class="menu" role="menu"><p class="menuhead"><b>'+esc(myProfile().name)+(isEditor()?' \u00b7 admin':isProducer()?' \u00b7 producer':' \u00b7 view only')+'</b><br><span>'+(auth.idle>=1440?'Stays signed in for '+esc(idleWords())+'.':'Signs out by itself after '+esc(idleWords())+' without use.')+'</span></p>'
            +'<button type="button" role="menuitem" data-act="logout" class="del"><b>Sign out</b><span>On this device</span></button></div>':'')+'</div>'
        :'<button type="button" class="btn ghost wide" data-act="login"><span aria-hidden="true">\uD83D\uDD12</span> Sign in</button>'):'');
    document.getElementById('stats').innerHTML+=signed?'<div class="mode">Signed in</div>':'';
    var sf=document.getElementById('sidefoot');
    if(sf)sf.innerHTML=(SCRIPT_URL?(signed?'<div class="sfacct"><button type="button" class="sfme" data-view="me">'+badge(myProfile().animal,'sm')+'<span><b>'+esc(myProfile().name)+'</b><small>'+(isEditor()?'Admin':isProducer()?'Producer':'View only')+(auth.idle>=1440?' \u00b7 signed in for '+esc(idleWords()):'')+'</small></span></button><button type="button" class="linkbtn sfout" data-act="logout">Sign out</button></div>'
        :'<button type="button" class="sfsign" data-act="login">Sign in</button>'):'');
    document.getElementById('foot').innerHTML='Created by Nicholas Kibathi';
    var hint=document.getElementById('installhint'),dismissed=false;
    try{dismissed=localStorage.getItem('njw-ios-hint')==='1'}catch(e){}
    hint.innerHTML=(isIos()&&!standalone()&&!dismissed)?'<div class="installnote"><span>Install on iPhone: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</span><button type="button" class="btn small" data-act="hide-hint">OK</button></div>':'';
  }

  function renderStatus(){
    var el=document.getElementById('sync');if(!el)return;
    var n=state.days.length,parts=[];
    if(ui.loading)parts.push('Checking for new reports…');
    else if(ui.offline&&n)parts.push('<strong>Offline.</strong> Showing reports saved on this phone ('+esc(fmtWhen(state.fetchedAt))+').');
    else if(ui.stale&&n)parts.push('<strong>Could not reach Google.</strong> Showing the copy saved on this phone ('+esc(fmtWhen(state.fetchedAt))+').');
    else if(state.fetchedAt)parts.push('Up to date, '+esc(fmtWhen(state.fetchedAt))+' · '+n+' shoot day'+(n===1?'':'s'));
    el.className='sync'+((ui.offline||ui.stale)&&!ui.loading?' off':'')+(ui.error?' err':'');
    el.innerHTML=(ui.error?esc(ui.error):parts.join(' '))+(ui.loading?'':' <button type="button" class="linkbtn" data-act="refresh">Refresh</button>');
  }

  function toggleDay(day){ui.openDay=ui.openDay===day?null:day;renderMain()}
  function renderMain(){
    if(ui.view==='post'){renderPostKeep();return}
    var m=document.getElementById('main');
    if(ui.view==='admin'){m.innerHTML=renderAdmin();return}
    if(ui.view==='me'){m.innerHTML=renderMe();return}
    var rp=document.getElementById('rpanel'),pn=renderPanel();
    if(rp){rp.innerHTML=pn;rp.hidden=!pn}
    var mw=document.querySelector('.mainwrap');if(mw)mw.classList.toggle('haspanel',!!pn);
    var qv=document.getElementById('q');
    m.innerHTML=(ui.view==='scenes'&&!(qv&&qv.value.trim())?renderKpis():'')+(ui.view==='scenes'&&isEditor()?missingBar():'')+renderRepeats()+(ui.view==='scenes'?renderScenes():renderDays());
  }
  function renderAll(){renderHeader();renderStatus();renderAnswer();renderControls();renderMain()}

  function onClick(ev){
    var b=ev.target.closest('button,tr.d');if(!b)return;
    if(b.matches('tr.d')){toggleDay(+b.dataset.day);return}
    if(b.dataset.ep){var e=+b.dataset.ep;ui.openEp=ui.openEp===e?null:e;var q=document.getElementById('q');if(q.value){q.value='';renderAnswer()}renderMain();return}
    if(b.dataset.view){ui.view=b.dataset.view;try{localStorage.setItem('njw-view',ui.view)}catch(e){}if(ui.view==='post'||ui.view==='admin'||ui.view==='me'){var qq=document.getElementById('q'),ll=document.getElementById('loc');if(qq.value||ll.value){qq.value='';ll.value='';renderAnswer()}}if(ui.view==='post'||ui.view==='me')loadPost();if(ui.view==='admin')loadAdmin();renderControls();renderMain();return}
    if(b.dataset.actkey!=null){
      /* One day, week or month open at a time: opening one folds the others; tapping the open one folds it. */
      var ak=b.dataset.actkey,wasOpen=b.getAttribute('aria-expanded')==='true';
      ui.actOpen=wasOpen?{__none:false}:{};if(!wasOpen)ui.actOpen[ak]=true;
      renderMain();var nb=document.querySelector('.actfold[data-actkey="'+ak.replace(/"/g,'')+'"]');if(nb&&!wasOpen&&nb.scrollIntoView)nb.scrollIntoView({block:'nearest'});return}
    if(b.dataset.actgroup){ui.actGroup=b.dataset.actgroup;try{localStorage.setItem('njw-actgroup',ui.actGroup)}catch(e){}renderMain();return}
    if(b.dataset.season){setSeason(+b.dataset.season);post.openDrop=null;post.openMove=null;ui.openEp=null;var q2=document.getElementById('q');if(q2&&q2.value&&ui.view==='scenes'){q2.value='';renderAnswer()}renderControls();renderMain();if(ui.view==='post'&&b.classList.contains('foldbtn'))setTimeout(function(){var so=document.querySelector('.seasonopen');if(so&&so.scrollIntoView)so.scrollIntoView({block:'start',behavior:'smooth'})},30);return}
    if(b.dataset.pexp){var pn=+b.dataset.pexp;post.openEp=post.openEp===pn?0:pn;if(post.openDrop!==pn)post.openDrop=null;if(post.openMove!==pn)post.openMove=null;renderPostKeep(0,true);return}
    if(b.hasAttribute('data-decide')){decideRepeat(b.dataset.scene,+b.dataset.day,b.dataset.decide);return}
    if(b.dataset.move){var mn=+b.dataset.move;post.openMove=post.openMove===mn?null:mn;post.openDrop=null;renderMain();return}
    if(b.dataset.skip){var sn=+b.dataset.skip;moveTo(sn,isoAdd(txOf(sn),7));return}
    if(b.dataset.unmove){var un=+b.dataset.unmove;moveTo(un,isoAdd(txOf(un-1),7));return}
    if(b.dataset.notes){var nn=+b.dataset.notes;post.openNotes=post.openNotes===nn?null:nn;post.openDrop=null;post.openMove=null;renderMain();return}
    if(b.dataset.notedel){if(window.confirm('Delete this note? The editor will no longer see it.'))noteCall({action:'noteDel',id:b.dataset.notedel},'Note deleted');return}
    if(b.dataset.scenedel){if(window.confirm('Delete this scene update? The editor will no longer see it.'))noteCall({action:'sceneDel',id:b.dataset.scenedel},'Scene update deleted');return}
    if(b.dataset.scenedone){var undo=b.dataset.undo==='1';b.disabled=true;callScript({action:'sceneDone',id:b.dataset.scenedone,undo:undo}).then(function(r){if(r.ok&&r.me){post.me=r.me;cachePost();renderMain();toast(undo?'Back to not done':'Marked done')}else{toast(errText(r));renderMain()}});return}
    if(b.dataset.noteseen){b.disabled=true;b.textContent='Saving\u2026';callScript({action:'noteSeen',id:b.dataset.noteseen}).then(function(r){if(r.ok&&r.me){post.me=r.me;cachePost();renderMain();toast('Marked as read')}else{toast(errText(r));renderMain()}});return}
    if(b.dataset.drop){var dn=+b.dataset.drop;post.openDrop=post.openDrop===dn?null:dn;post.openMove=null;post.openNotes=null;renderMain();if(post.openDrop){var fi=document.querySelector('form.dropadd [name="sc"]');if(fi&&window.matchMedia('(min-width:561px)').matches)fi.focus()}return}
    if(b.dataset.dropdel){savePost({ep:+b.dataset.pep,set:{dropRemove:b.dataset.dropdel}},'');return}
    var act=b.dataset.act;
    if(act==='menu'){ui.menu=!ui.menu;ui.acct=false;renderHeader();return}
    if(act==='acct'){ui.acct=!ui.acct;ui.menu=false;renderHeader();return}
    if(ui.menu||ui.acct){ui.menu=false;ui.acct=false;renderHeader()}
    if(act==='drive'){checkDrive();return}
    if(act==='show-decided'){ui.showDecided=!ui.showDecided;renderMain();return}
    if(act==='view-board'||act==='view-list'){ui.show=act==='view-board'?'board':'all';renderControls();renderMain();return}
    if(act==='panel-hide'||act==='panel-show'){ui.panelHidden=act==='panel-hide';try{localStorage.setItem('njw-panel',ui.panelHidden?'hidden':'shown')}catch(e){}renderMain();return}
    if(act==='decide-now'){var rs=document.querySelector('.repeats');if(rs){rs.scrollIntoView({block:'start',behavior:'smooth'});rs.classList.remove('flash');void rs.offsetWidth;rs.classList.add('flash')}return}
    if(act==='rp-help'){ui.rpHelp=!ui.rpHelp;renderMain();return}
    if(act==='rp-toggle'){ui.rpOpen=!ui.rpOpen;renderMain();return}
    if(act==='open-day'){ui.view='days';ui.openDay=+b.dataset.day;renderControls();renderMain();window.scrollTo(0,0);return}
    if(act==='board-open'){var be=+b.dataset.bep;ui.show='all';ui.openEp=be;renderControls();renderMain();var gr=document.querySelector('button.grpbtn[data-ep="'+be+'"]');if(gr&&gr.scrollIntoView)gr.scrollIntoView({block:'start'});return}
    if(act==='dq-clear'){ui.dq='';var fd=document.getElementById('f-day');if(fd)fd.value='';renderMain();return}
    if(act==='export'){exportPost();return}
    if(act==='retry-save'){flushAll();renderSaveState();return}
    if(act==='goto-air'){var ge=airingEp()||upNextEp();if(ge){setSeason(seasonOf(ge));post.openEp=ge;renderControls();renderPostKeep(0,true);var row=document.getElementById('pe'+ge);if(row)row.scrollIntoView({block:'center',behavior:'smooth'})}return}
    if(act==='edit-day'){var edd=dayByNum(+b.dataset.day);if(edd)openAdd(edd.raw,edd.day);return}
    if(act&&act.indexOf('adm-')===0){adminAction(act,b);return}
    if(act==='show-all'){ui.show='all';renderControls();renderMain();return}
    if(act==='vo-no'){var vk=(+b.dataset.vep)+'/'+(+b.dataset.sc)+'|'+b.dataset.name;voFixSet(b.dataset.vep,b.dataset.sc,b.dataset.name,(state.voFix[vk]==='add')?'':'no');return}
    if(act==='vo-undo'){voFixSet(b.dataset.vep,b.dataset.sc,b.dataset.name,'');return}
    if(act==='vo-add-open'){ui.voAdd=+b.dataset.vep;renderMain();var vi=document.getElementById('vo-name');if(vi)vi.focus();return}
    if(act==='vo-add-cancel'){ui.voAdd=null;renderMain();return}
    if(act==='vo-add-save'){var vn=(document.getElementById('vo-name')||{}).value||'',vs=(document.getElementById('vo-sc')||{}).value;
      vn=vn.replace(/[^A-Za-z0-9 '\u2019.\-]/g,'').replace(/\s+/g,' ').trim();if(!vn){toast('Type the name of the voice');return}
      ui.voAdd=null;voFixSet(b.dataset.vep,vs,vn.toUpperCase(),'add');return}
    if(act==='refresh'){refresh();if(ui.view==='post'||ui.view==='me')loadPost();return}
    if(act==='add-many'){openAdd('',null,true);return}
    if(act==='pick-edit'||act==='pick-del'){openPicker(act==='pick-del');return}
    if(act==='hide-hint'){try{localStorage.setItem('njw-ios-hint','1')}catch(e){}renderHeader();return}
    if(act==='login'){openLogin();return}
    if(act==='logout'){signOut('');return}
    if(act==='add'){openAdd('',null);return}
    if(act==='replace'){var rd=dayByNum(+b.dataset.day);if(rd)openAdd(rd.raw,rd.day);return}
    if(act==='copy'){var cd=dayByNum(+b.dataset.day);if(cd)copyText(cd.raw).then(function(ok){toast(ok?'Day '+cd.day+' report copied':'Could not copy on this phone')});return}
    if(act==='del'){ui.confirmDel=+b.dataset.day;renderMain();return}
    if(act==='del-no'){ui.confirmDel=null;renderMain();return}
    if(act==='del-yes'){removeDay(+b.dataset.day);return}
    if(act==='install'&&installPrompt){var p=installPrompt;installPrompt=null;p.prompt();p.userChoice.finally(renderHeader);return}
  }


  /* ---------- continuity tools (need the passcode; Google checks it) ---------- */
  function dayByNum(n){return state.days.filter(function(d){return d.day===n})[0]}
  function toast(msg){document.querySelectorAll('.toast').forEach(function(x){x.remove()});var t=document.createElement('div');t.className='toast';t.setAttribute('role','status');t.textContent=msg;document.body.appendChild(t);setTimeout(function(){t.remove()},3200)}
  function copyText(txt){
    if(navigator.clipboard&&window.isSecureContext)return navigator.clipboard.writeText(txt).then(function(){return true},function(){return legacyCopy(txt)});
    return Promise.resolve(legacyCopy(txt));
  }
  function legacyCopy(txt){try{var ta=document.createElement('textarea');ta.value=txt;ta.setAttribute('readonly','');ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();var ok=document.execCommand('copy');ta.remove();return ok}catch(e){return false}}
  var ERR={wrong_passcode:'That setup passcode is not right.',not_set_up:'The Google robot is not set up yet (no PASSCODE).',wrong_login:'That password is not right.',no_passcode:'No master password is set in Google yet (Script Property PASSCODE).',note_long:'That note is too long (over 2,000 characters).',admin_only:'Only the admin can make changes. Your sign-in is view only.',locked:'Too many wrong passwords. Sign-in is paused on this device for 15 minutes.',too_long:'That report is too long (over 20,000 characters). Paste one day at a time.',signed_out:'You were signed out. Sign in again.',not_allowed:'Only an admin can do that.',bad_name:'Type a name of at least 2 letters.',weak_password:'The new password needs at least 8 characters.',wrong_current:'The current password is not right.',old_robot:'The Google robot is still an old version. Follow the install steps to update it to version 8.',no_day:'No shoot day number found in the report.',no_scenes:'No scenes found in the report. Scenes are written as episode/scene, like 7/4.',bad_link:'The log sheet link must be a Google Drive link.',busy:'Someone else is saving right now. Try again in a moment.',not_found:'That day is not in the tracker any more.',network:'No connection to Google. Check your signal and try again.',server:'Google had a problem saving. Try again in a moment.',bad_link_any:'The trailer link must be a full web link, like https://youtu.be/...',bad_scene:'Type a scene number, like 12 or 12A.',bad_move:'That date could not be saved. Pick a date after the episode before.'};
  function errText(r){return ERR[r&&r.error]||ERR.server}
  /* quiet: a background check that must not count as someone using the app. */
  function callScript(body,quiet){
    if(!navigator.onLine)return Promise.resolve({ok:false,error:'network'});
    if(auth.token&&body.token==null)body.token=auth.token;
    if(quiet)body.touch=false;
    return fetch(SCRIPT_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(body),redirect:'follow'})
      .then(function(r){return r.json()}).catch(function(){return {ok:false,error:'network'}})
      .then(function(r){
        r=r||{ok:false,error:'server'};
        /* An old robot (before version 6) answers every sign-in request this way. */
        if(!r.ok&&(r.error==='wrong_passcode'||r.error==='not_set_up'||r.error==='no_users'||r.error==='not_allowed'))r.error='old_robot';
        if(!r.ok&&r.error==='wrong_login'&&ui.robot&&ui.robot<8)r.error='old_robot';
        if(!r.ok&&r.error==='signed_out'&&auth.token&&body.action!=='login')signOut('expired');
        return r;
      });
  }

  /* ---------- signing in and out ---------- */
  function saveAuth(){try{if(auth.token)localStorage.setItem('njw-auth',JSON.stringify(auth));else localStorage.removeItem('njw-auth')}catch(e){}}
  function signedIn(r){
    auth={token:r.token,name:(r.user&&r.user.name)||'Team',idle:r.idle||30,role:r.role==='viewer'||r.role==='producer'?r.role:'admin',profile:r.profile||null};saveAuth();
    lastAct=Date.now();lastPing=Date.now();try{localStorage.setItem('njw-last',String(lastAct))}catch(e){}
    post.loaded=false;post.me=null;admin.activity=null;
    /* The admin lands on Post production, everyone else on their own page; both at the season on air. */
    ui.view=auth.role==='viewer'?'me':'post';ui.autoSeason=true;try{localStorage.setItem('njw-view',ui.view)}catch(e){}
    closeDlg();renderAll();loadPost();
    refresh(true);   /* fetches the log sheet and script links, which only a signed-in device gets */
    toast('Signed in');
  }
  /* why: '' (they tapped Sign out), 'idle' (no use for too long), 'expired' (Google ended it). */
  function signOut(why){
    var tok=auth.token;if(!tok&&!why)return;
    if(tok&&why!=='expired')fetch(SCRIPT_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'logout',token:tok}),redirect:'follow'}).catch(function(){});
    var mins=auth.idle||30;
    auth={token:'',name:'',idle:mins};saveAuth();
    try{localStorage.removeItem('njw-post')}catch(e){}
    post.tx='';post.eps={};post.loaded=false;post.err='';post.openDrop=null;post.openMove=null;post.me=null;post.notes=[];post.scenes=[];post.logins=[];post.openNotes=null;
    /* Drive links stay off this device once it is signed out. */
    state.rows.forEach(function(r){if(r.log)r.log='linked'});state.days.forEach(function(d){if(d.log)d.log='linked'});
    Object.keys(state.scripts||{}).forEach(function(k){state.scripts[k].url=''});saveCache();
    admin.activity=null;ui.confirmDel=null;ui.menu=false;ui.acct=false;
    if(ui.view==='post'||ui.view==='admin'||ui.view==='me')ui.view='scenes';
    closeDlg();renderAll();
    if(why==='idle'||why==='expired')openDlg('<div class="dlgbody"><h2 id="dlg-title">Signed out</h2><p>'+(why==='idle'?'You were signed out after '+esc(mins>=1440?Math.round(mins/1440)+' days':mins+' minutes')+' without using the app.':'Your sign-in ended. This happens '+(mins>=1440?Math.round(mins/1440)+' days after signing in':'after '+esc(mins)+' minutes without use')+', or when the password is changed or someone taps Sign everyone out.')+'</p><p class="muted">Anyone can still see scenes and daily reports. Sign in again to make changes.</p><div class="dlgacts"><button type="button" class="btn" data-dlg="close">OK</button><button type="button" class="btn primary" data-act="login" data-dlg="relogin">Sign in again</button></div></div>');
    else toast('Signed out on this device');
  }
  /* Real use (taps, typing, scrolling) keeps the sign-in alive. Background refreshes do not. */
  function markActive(){
    var now=Date.now();
    if(now-lastAct>15000){try{localStorage.setItem('njw-last',String(now))}catch(e){}}
    lastAct=now;
    if(auth.token&&now-lastPing>5*60000){lastPing=now;callScript({action:'touch'})}
  }
  function idleWords(){var m=+auth.idle||30;return m>=1440?Math.round(m/1440)+' day'+(Math.round(m/1440)===1?'':'s'):m+' minutes'}
  function idleCheck(){
    if(!auth.token)return;
    var stored=0;try{stored=+localStorage.getItem('njw-last')||0}catch(e){}
    var last=Math.max(lastAct,stored);
    if(Date.now()-last>(auth.idle||30)*60000)signOut('idle');
  }

  var dlg=null;
  function dialog(){
    if(dlg)return dlg;
    dlg=document.createElement('dialog');dlg.className='sheet';dlg.setAttribute('aria-labelledby','dlg-title');
    document.body.appendChild(dlg);
    dlg.addEventListener('click',function(e){
      if(e.target!==dlg)return;
      var r=dlg.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDlg();
    });
    dlg.addEventListener('cancel',function(e){e.preventDefault();closeDlg()});
    return dlg;
  }
  function openDlg(html){var d=dialog();d.innerHTML=html;if(!d.open){if(d.showModal)d.showModal();else d.setAttribute('open','')}document.documentElement.classList.add('modal-open')}
  function closeDlg(){if(dlg&&dlg.open){if(dlg.close)dlg.close();else dlg.removeAttribute('open')}document.documentElement.classList.remove('modal-open')}

  /* A short description of this device for the activity log, like "iPhone, Safari". */
  function deviceLabel(){
    var u=navigator.userAgent||'',os=/iPhone/.test(u)?'iPhone':/iPad/.test(u)?'iPad':/Android/.test(u)?'Android':/Mac OS X/.test(u)?'Mac':/Windows/.test(u)?'Windows':/Linux/.test(u)?'Linux':'';
    var br=/Edg\//.test(u)?'Edge':/SamsungBrowser/.test(u)?'Samsung':/CriOS|Chrome\//.test(u)?'Chrome':/FxiOS|Firefox\//.test(u)?'Firefox':/Safari\//.test(u)?'Safari':'';
    return [os,br].filter(Boolean).join(', ');
  }
  function openLogin(){
    openDlg('<form class="dlgbody" id="loginform"><div class="dlghead"><h2 id="dlg-title">Team sign-in</h2><button type="button" class="x" data-dlg="close" aria-label="Close">\u2715</button></div>'
      +'<p class="muted">Shows scripts, log sheets and Post production on this device. The admin can also make changes.</p>'
      +'<input type="text" autocomplete="username" value="team" hidden>'
      +'<label class="fld" for="lpass">Password</label><div class="pwrow"><input id="lpass" type="password" autocomplete="current-password" required><button type="button" class="btn small pwtoggle" data-dlg="pwshow" aria-pressed="false" aria-controls="lpass">Show</button></div>'
      +'<p class="muted">Your own password, or the team\u2019s master password.</p>'
      +'<p class="dlgerr" id="dlgerr" role="alert"></p>'
      +'<div class="dlgacts"><button type="button" class="btn" data-dlg="close">Cancel</button><button type="submit" class="btn primary" id="loginbtn">Sign in</button></div></form>');
    document.getElementById('lpass').focus();
    document.getElementById('loginform').addEventListener('submit',function(e){
      e.preventDefault();
      var pw=document.getElementById('lpass').value,btn=document.getElementById('loginbtn'),err=document.getElementById('dlgerr');
      if(!pw)return;
      btn.disabled=true;btn.textContent='Checking…';err.textContent='';
      var dk='';try{dk=localStorage.getItem('njw-dk')||''}catch(e){}
      callScript({action:'login',password:pw,device:deviceLabel(),dk:dk}).then(function(r){
        btn.disabled=false;btn.textContent='Sign in';
        if(r.ok&&!r.token)r={ok:false,error:'old_robot'};
        if(!r.ok){err.textContent=errText(r);return}
        /* This device's key: kept after signing out, so a stranger's wrong guesses never lock it out. */
        if(/^[a-f0-9]{64}$/.test(r.dk||'')){try{localStorage.setItem('njw-dk',r.dk)}catch(e){}}
        signedIn(r);
      });
    });
  }


  var editDay=null;
  function draftKey(){return editDay?'':'njw-draft'}
  var manyMode=false;
  function openAdd(prefill,day,many){
    editDay=prefill&&day?day:null;manyMode=!!many&&!editDay;
    if(!isEditor()){openLogin();return}
    var draft='';if(!editDay){try{draft=localStorage.getItem('njw-draft')||''}catch(e){}}
    var text=prefill||draft;
    var canPaste=!!(navigator.clipboard&&navigator.clipboard.readText&&window.isSecureContext);
    openDlg('<div class="dlgbody"><div class="dlghead"><h2 id="dlg-title">'+(prefill?'Update Day '+editDay:(manyMode?'Add several days':'Add a day'))+'</h2><button type="button" class="x" data-dlg="close" aria-label="Close">\u2715</button></div>'
      +'<p class="muted">'+(manyMode?'In WhatsApp, select all the daily reports, copy, and paste them here together. Each day is found and saved on its own.':'Copy the report from the WhatsApp group and paste it here exactly as sent.')+'</p>'
      +'<div class="pasterow">'+(canPaste?'<button type="button" class="btn primary" data-dlg="paste">Paste report</button>':'')+'<button type="button" class="btn" data-dlg="clear">Clear</button></div>'
      +'<textarea id="rep" rows="10" placeholder="Long-press here and choose Paste" spellcheck="false">'+esc(text)+'</textarea>'
      +'<div id="preview" aria-live="polite"></div>'
      +'<details class="loglink"><summary>Log sheet</summary><p class="muted">Attached automatically from the log sheets folder once a PDF named like <span class="mono">Day 9 9.10.2026</span> is uploaded. Only paste a link here if the file is somewhere else.</p><input id="loglink" type="url" inputmode="url" placeholder="https://drive.google.com/file/d/..."></details>'
      +'<p class="dlgerr" id="dlgerr" role="alert"></p>'
      +'<div class="dlgacts"><button type="button" class="btn" data-dlg="close">Cancel</button><button type="button" class="btn primary" data-dlg="save" id="savebtn">Save report</button></div></div>');
    var ta=document.getElementById('rep');
    ta.addEventListener('input',function(){if(draftKey()){try{localStorage.setItem(draftKey(),ta.value)}catch(e){}}preview()});
    preview();if(!text&&!canPaste)ta.focus();
  }

  /* Scenes in this report that were already shot on an earlier day (from the tracker, or from
     earlier reports in the same paste), so they will show as Reshoot. */
  function earlierRepeats(p,extra){
    var before={};state.days.concat(extra||[]).forEach(function(d){if(d.day<p.day)d.shot.forEach(function(s){before[keyOf(s.ep,s.sc)]=d.day})});
    return p.shot.filter(function(s){var k=keyOf(s.ep,s.sc);return before[k]&&s.tags.indexOf('Reshoot')<0&&!/\bcomplet|\bcont(inued)?\b|\bfinish/i.test(s.note)}).map(function(s){var k=keyOf(s.ep,s.sc);return k+' (Day '+before[k]+')'});
  }
  /* The reports in the box, parsed. A day pasted twice keeps its last copy. */
  function pasted(){
    var ta=document.getElementById('rep');if(!ta)return [];
    var list=splitReports(ta.value).map(function(t){var p=parseReport(t);p.text=t;return p});
    var last={};list.forEach(function(p,i){if(p.day)last[p.day]=i});
    list.forEach(function(p,i){p.dup=!!(p.day&&last[p.day]!==i)});
    return list;
  }
  function preview(){
    var ta=document.getElementById('rep'),box=document.getElementById('preview'),btn=document.getElementById('savebtn');if(!ta||!box)return;
    document.getElementById('dlgerr').textContent='';
    var list=pasted(),lk=document.querySelector('.loglink');
    if(!list.length){box.innerHTML='';btn.disabled=true;btn.textContent=manyMode?'Save days':'Save report';if(lk)lk.hidden=false;return}
    if(list.length>1||manyMode){
      if(lk)lk.hidden=list.length>1;
      if(editDay){box.innerHTML='<ul class="pvwarn"><li>This box holds '+list.length+' reports. Paste only the Day '+editDay+' report here, or use <strong>Add several days</strong>.</li></ul>';btn.disabled=true;return}
      var good=list.filter(function(p){return p.day&&p.shot.length&&!p.dup}),seenDays=[];
      box.innerHTML='<p class="pvcount">'+good.length+' day'+(good.length===1?'':'s')+' found</p><ul class="pvlist">'+list.map(function(p,i){
        var bad=!p.day?'No shoot day number':(!p.shot.length?'No scenes found':(p.dup?'Pasted twice, the later copy is used':''));
        var rep=bad?[]:earlierRepeats(p,seenDays);if(!bad)seenDays.push(p);
        var odd=bad?[]:notInScript(p);
        var ex=p.day&&dayByNum(p.day);
        return '<li class="'+(bad?'skip':'')+'"><div><strong>'+(p.day?esc(dayRef({day:p.day,iso:p.iso,date:p.date})):'Report '+(i+1))+'</strong>'
          +(bad?'':'<span class="pill'+(ex?' upd':'')+'">'+(ex?'Updates':'New')+'</span>')+'</div>'
          +'<span class="muted">'+(bad?esc(bad)+'. Skipped.':p.shot.length+' scene'+(p.shot.length===1?'':'s')+(p.location?' · '+esc(p.location):'')+(rep.length?' · '+rep.length+' repeat'+(rep.length===1?'':'s')+' to check':''))+'</span>'
          +(odd.length?'<span class="bad">Not in the script: '+esc(odd.join(', '))+'. Check before saving.</span>':'')+'</li>';
      }).join('')+'</ul>';
      btn.disabled=!good.length||ui.busy;btn.textContent=good.length?'Save '+good.length+' day'+(good.length===1?'':'s'):'Save days';
      return;
    }
    if(lk)lk.hidden=false;
    var p=list[0],warn=[],ok=!!(p.day&&p.shot.length);
    if(!p.day)warn.push('No shoot day number found. The report needs a line like <span class="mono">Shoot Day: 9</span>.');
    if(!p.shot.length)warn.push('No scenes found. Scenes are written as episode/scene, like <span class="mono">7/4</span>.');
    if(p.day&&!p.iso)warn.push('The date could not be read, so the log sheet cannot be matched automatically.');
    var ex=p.day&&dayByNum(p.day);
    if(editDay&&p.day&&p.day!==editDay)warn.push('You changed the shoot day from '+editDay+' to '+p.day+'. Day '+editDay+' will be removed'+(ex?' and the existing Day '+p.day+' replaced':'')+'.');
    else if(ex&&!editDay)warn.push('Day '+p.day+' is already in the tracker. Saving updates it with this version.');
    if(p.ignored.length)warn.push('Left out because the report lists them as not shot: '+esc(p.ignored.join(', '))+'.');
    var odd=notInScript(p);
    if(odd.length)warn.unshift('<strong class="bad">Not in the script:</strong> '+esc(odd.join(', '))+'. Check these numbers against the report before saving. They are saved as written but cannot count towards an episode.');
    var rep=p.day?earlierRepeats(p):[];
    if(rep.length)warn.push('Already logged on an earlier day: '+esc(rep.join(', '))+'. After saving, they show at the top of the tracker for someone to mark <strong>Reshoot</strong> or <strong>Duplicate</strong>. If a scene was only finished today, add “completed” to its line, like <span class="mono">7/5 - completed</span>.');
    box.innerHTML=(p.day?'<div class="pv"><div class="pvhead"><strong>'+esc(dayRef({day:p.day,iso:p.iso,date:p.date}))+'</strong>'+(p.location?'<span class="muted">'+esc(p.location)+'</span>':'')+'</div>'
      +(p.shot.length?'<p class="pvsc">'+p.shot.length+' scene'+(p.shot.length===1?'':'s')+': '+p.shot.map(function(s){return '<span class="mono">'+esc(keyOf(s.ep,s.sc))+'</span>'+(s.tags.length?' '+tagsHtml(s.tags):'')}).join(', ')+'</p>':'')
      +'</div>':'')
      +(warn.length?'<ul class="pvwarn">'+warn.map(function(w){return '<li>'+w+'</li>'}).join('')+'</ul>':'');
    btn.disabled=!ok||ui.busy;btn.textContent=(ex||editDay)?'Update Day '+p.day:(p.day?'Save Day '+p.day:'Save report');
  }

  function logLine(r){return r.logFound?'Log sheet attached.':'Log sheet not in Drive yet. It attaches by itself within 30 minutes of upload.'}
  function saveReport(){
    var btn=document.getElementById('savebtn'),err=document.getElementById('dlgerr');
    var list=pasted();if(!list.length)return;
    var log=(document.getElementById('loglink').value||'').trim();
    if(!navigator.onLine){err.textContent='No signal. Your report is kept on this phone. Tap Save when you have signal.';return}
    ui.busy=true;btn.disabled=true;btn.textContent='Saving…';
    var many=list.length>1||manyMode;
    var good=list.filter(function(p){return p.day&&p.shot.length&&!p.dup});
    var job=many?saveMany(good.map(function(p){return p.text})):callScript({action:'save',report:list[0].text,log:log,originalDay:editDay});
    job.then(function(r){
      ui.busy=false;
      if(!r.ok){btn.disabled=false;preview();err.textContent=errText(r);if(r.error==='wrong_passcode'){closeDlg();openLogin()}return}
      if(!editDay){try{localStorage.removeItem('njw-draft')}catch(e){}}
      if(!applyServerRows(r))refresh();
      var body;
      if(many){
        var res=r.results||[],okd=res.filter(function(x){return x.ok}),bad=res.filter(function(x){return !x.ok});
        body='<h2 id="dlg-title">'+okd.length+' day'+(okd.length===1?'':'s')+' saved</h2><ul class="donelist">'
          +okd.map(function(x){return '<li><strong>Day '+x.day+'</strong> '+(x.replaced?'updated':'added')+'<span class="muted">'+(x.logFound?'Log sheet attached':'Log sheet not uploaded yet')+'</span></li>'}).join('')
          +bad.map(function(x){return '<li class="skip"><strong>'+(x.day?'Day '+x.day:'A report')+'</strong> not saved<span class="muted">'+esc(errText(x))+'</span></li>'}).join('')+'</ul>';
      }else body='<h2 id="dlg-title">Day '+r.day+' '+(r.replaced?'updated':'saved')+'</h2><p>'+logLine(r)+'</p>';
      openDlg('<div class="dlgbody done">'+body+'<p class="muted">It is on the tracker now. Other phones pick it up within a minute.</p><div class="dlgacts"><button type="button" class="btn primary" data-dlg="close">Done</button></div></div>');
    });
  }
  /* Several days in one trip to Google. An older Google script without "saveMany" gets them one by one. */
  function saveMany(texts){
    return callScript({action:'saveMany',reports:texts}).then(function(r){
      if(r.ok||r.error!=='bad_request')return r;
      var results=[],rows=null,i=0;
      function next(){
        if(i>=texts.length)return {ok:true,results:results,rows:rows};
        return callScript({action:'save',report:texts[i++],log:'',originalDay:0}).then(function(x){
          if(!x.ok&&(x.error==='wrong_passcode'||x.error==='network'))return x;
          results.push(x);if(x.rows)rows=x.rows;return next();
        });
      }
      return next();
    });
  }

  /* Update a day / Delete a day: pick the day first. */
  function openPicker(del){
    if(!isEditor()){openLogin();return}
    var days=daysAsc().reverse();
    openDlg('<div class="dlgbody"><div class="dlghead"><h2 id="dlg-title">'+(del?'Delete a day':'Update a day')+'</h2><button type="button" class="x" data-dlg="close" aria-label="Close">✕</button></div>'
      +'<p class="muted">'+(del?'Pick the day to take out of the tracker. The report stays in WhatsApp and the log sheet stays in Drive.':'Pick the day to fix. You can edit the report or paste a new version.')+'</p>'
      +(days.length?'<div class="picklist">'+days.map(function(d){return '<button type="button" class="pick'+(del?' del':'')+'" data-dlg="'+(del?'pickdel':'pickedit')+'" data-day="'+d.day+'"><strong>'+esc(dayRef(d))+'</strong><span class="muted">'+esc(d.location||'')+' · '+entriesOf(d).length+' scenes</span></button>'}).join('')+'</div>'
        :'<p class="empty">No days logged yet.</p>')
      +'</div>');
  }
  function confirmDelete(n){
    var d=dayByNum(n);if(!d)return;
    openDlg('<div class="dlgbody"><h2 id="dlg-title">Delete '+esc(dayRef(d))+'?</h2>'
      +'<p>Its '+entriesOf(d).length+' scenes will no longer count as shot. You can put it back from Activity \u203a Recently deleted.</p>'
      +'<p class="dlgerr" id="dlgerr" role="alert"></p>'
      +'<div class="dlgacts"><button type="button" class="btn" data-dlg="close">Keep it</button><button type="button" class="btn danger" data-dlg="delyes" data-day="'+n+'" id="delbtn">Delete Day '+n+'</button></div></div>');
  }

  function removeDay(n,fromDlg){
    ui.busy=true;if(!fromDlg)renderMain();
    var btn=document.getElementById('delbtn');if(fromDlg&&btn){btn.disabled=true;btn.textContent='Deleting…'}
    callScript({action:'remove',day:n}).then(function(r){
      ui.busy=false;ui.confirmDel=null;
      if(!r.ok){
        if(fromDlg&&btn){btn.disabled=false;btn.textContent='Delete Day '+n;document.getElementById('dlgerr').textContent=errText(r)}
        else{renderMain();toast(errText(r))}
        return;
      }
      if(fromDlg)closeDlg();
      if(ui.openDay===n)ui.openDay=null;
      if(!applyServerRows(r)){state.days=state.days.filter(function(d){return d.day!==n});wrote={at:Date.now(),sig:sigOf(state.days)};saveCache();renderAll()}
      toast('Day '+n+' deleted. Put it back from Activity if needed.');
    });
  }

  document.addEventListener('click',function(e){
    var b=e.target.closest&&e.target.closest('[data-dlg]');if(!b)return;
    var a=b.dataset.dlg;
    if(a==='close'){closeDlg();return}
    if(a==='editday'){var dd=dayByNum(+b.dataset.day);if(dd)openAdd(dd.raw,dd.day);return}
    if(a==='relogin'){openLogin();return}
    if(a==='pwshow'){var pi=document.getElementById('lpass');if(!pi)return;var show=pi.type==='password';pi.type=show?'text':'password';b.textContent=show?'Hide':'Show';b.setAttribute('aria-pressed',String(show));pi.focus();return}
    if(a==='clear'){var ta=document.getElementById('rep');ta.value='';if(draftKey()){try{localStorage.removeItem(draftKey())}catch(e){}}preview();ta.focus();return}
    if(a==='paste'){navigator.clipboard.readText().then(function(t){var ta=document.getElementById('rep');ta.value=t;if(draftKey()){try{localStorage.setItem(draftKey(),t)}catch(e){}}preview()},function(){var ta=document.getElementById('rep');ta.focus();document.getElementById('dlgerr').textContent='Paste was blocked. Long-press in the box and choose Paste.'});return}
    if(a==='save'){saveReport();return}
    if(a==='exp-xlsx'){exportXlsx();return}
    if(a==='exp-sheets'){exportSheets();return}
    if(a==='pickedit'){var d=dayByNum(+b.dataset.day);if(d)openAdd(d.raw,d.day);return}
    if(a==='pickdel'){confirmDelete(+b.dataset.day);return}
    if(a==='delyes'){removeDay(+b.dataset.day,true);return}
  });

  window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();installPrompt=e;renderHeader()});
  window.addEventListener('appinstalled',function(){installPrompt=null;renderHeader()});
  window.addEventListener('online',function(){ui.offline=false;refresh();if(isEditor()&&post.loaded)flushAll()});
  window.addEventListener('pagehide',flushOnLeave);
  document.addEventListener('visibilitychange',function(){if(document.hidden)flushOnLeave()});
  window.addEventListener('offline',function(){ui.offline=true;renderStatus()});
  /* Stay current while the app is open: check every 30 seconds, and straight away when it comes back to the front. */
  document.addEventListener('visibilitychange',function(){if(!document.hidden&&navigator.onLine&&Date.now()-(state.fetchedAt||0)>15000)refresh(true)});
  setInterval(function(){if(!document.hidden&&navigator.onLine){refresh(true);if((ui.view==='post'||ui.view==='me')&&!post.saving)loadPost(true)}},30000);
  document.addEventListener('click',function(e){if((ui.menu||ui.acct)&&!(e.target.closest&&e.target.closest('.menuwrap'))){ui.menu=false;ui.acct=false;renderHeader()}});
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&ui.menu){ui.menu=false;renderHeader()}});

  ['pointerdown','keydown','touchstart','wheel','scroll'].forEach(function(ev){window.addEventListener(ev,markActive,{passive:true,capture:true})});
  setInterval(idleCheck,20000);
  document.addEventListener('visibilitychange',function(){if(!document.hidden)idleCheck()});
  window.addEventListener('focus',idleCheck);

  loadCache();
  renderShell();
  renderAll();
  idleCheck();
  refresh();
  if(isSignedIn()){ui.autoSeason=true;loadPost(true)}
  if(ui.view==='admin')loadAdmin();
  if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost'))navigator.serviceWorker.register('sw.js').catch(function(){});
  window.__njw={state:state,buildDays:buildDays,parseReport:parseReport,refresh:refresh,reportWithContinued:reportWithContinued};
})();
