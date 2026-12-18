/*
 * Sincronização automática pelo navegador: um favorito (bookmarklet) aberto UMA vez na aba do Soccer Manager
 * já logada. Ele lê tabela, copas, notas e números das partidas e os elencos dos clubes da liga, manda para o
 * app pelo atalho com token (aplica direto, sem precisar tocar em "Aplicar") e repete a cada N minutos enquanto
 * a aba ficar aberta. Não guarda senha: usa a sessão que já está aberta no navegador.
 */

/** Script que roda na página do SM (sem crase nem ${} dentro: vai embutido num template). */
export function autoSyncCode(apiUrl: string, token: string, gw: string, clubs: string[], everyMin: number, divs = 2) {
  const C = JSON.stringify(clubs.map(String));
  const once = everyMin <= 0;
  return `(async()=>{
${once ? 'window.__dbSyncDone=null;' : 'if(window.__dbAuto){window.__dbAuto.run();return}'}
const ONCE=${once},T=${JSON.stringify(token)},A=${JSON.stringify(apiUrl + (token ? '/capture' : '/capture/inbox'))},GW=${JSON.stringify(gw)},C=${C},EVERY=${once ? 0 : Math.max(10, Math.min(240, everyMin))};
const B=document.createElement('div');B.style.cssText='position:fixed;z-index:2147483647;right:12px;bottom:12px;max-width:340px;padding:12px 14px;border-radius:12px;background:#4B1E8C;color:#fff;font:600 14px/1.35 sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4)';document.body.appendChild(B);
const say=m=>{B.innerHTML='';const t=document.createElement('div');t.textContent='Donos da Bola · '+m;B.appendChild(t);const x=document.createElement('button');x.textContent='Parar';x.style.cssText='margin-top:8px;padding:4px 10px;border:0;border-radius:8px;background:#fff;color:#4B1E8C;font-weight:800;cursor:pointer';x.onclick=()=>{clearInterval(st.timer);B.remove();delete window.__dbAuto};B.appendChild(x)};
const j=u=>fetch(u,{credentials:'include'}).then(r=>r.json()).catch(()=>null);
const Q='&donav=true&tabletype=goals&isXGW=false&gettemplate=0';
const MR=(typeof MATCH_REPORT_SET_URL!=='undefined'&&MATCH_REPORT_SET_URL)||'matchreport-ajax-mobile.php';
const side=(d,p)=>(d[p+'_playerid']||[]).map((mid,i)=>({mid:String(mid),pid:String((d[p+'_playerdataid']||[])[i]??''),name:String((d[p+'_playerSurname']||{})[i]||''),pos:Number((d[p+'_playerPos']||{})[i])||0,rating:Number((d[p+'_rating']||[])[i]),min:Number((d[p+'_timefinished']||[])[i])||0,img:String((d[(p==='h'?'Home':'Away')+'PlayerImage']||{})[i]||'')}));
const grab=(h,n)=>{let i=h.indexOf(n+' = ');if(i<0)return null;i=h.indexOf('{',i);let d=0,q=false,e=false;for(let k=i;k<h.length;k++){const c=h[k];if(q){if(e)e=false;else if(c==='\\\\')e=true;else if(c==='"')q=false;continue}if(c==='"')q=true;else if(c==='{')d++;else if(c==='}'){d--;if(!d){try{return JSON.parse(h.slice(i,k+1))}catch(x){return null}}}}return null};
const st={timer:null,busy:false,last:null};
const run=async()=>{if(st.busy)return;st.busy=true;say('sincronizando…');try{
const responses=[],raw=[],fix=new Set();
for(let dv=1;dv<=${Math.max(1, Math.min(6, divs))};dv++){const u=location.origin+'/competition-ajax.php?action=league&div='+dv+'&country=CUS'+Q;const d=await j(u);if(!d||!d.tables)break;responses.push(d);raw.push({url:u,data:d});for(const m of Object.values((d.results&&d.results._data)||{}).flat())if(m&&String(m.played)==='1'&&(C.includes(String(m.homeTeam))||C.includes(String(m.awayTeam))))fix.add(String(m.fixID))}
for(const a of ['leaguecup&div=2&country=CUS','smfacup&country=ENG','supercup&country=ENG','smfashield&country=ENG']){const u=location.origin+'/competition-ajax.php?action='+a+Q;const d=await j(u);if(d&&d.compInfo&&d.compInfo.type){raw.push({url:u,data:d});for(const m of Object.values((d.results&&d.results._data)||{}).flat())if(m&&String(m.played)==='1'&&(C.includes(String(m.homeTeam))||C.includes(String(m.awayTeam))))fix.add(String(m.fixID))}}
try{const bm=await j('/club-ajax-mobile.php?action=GWBestManagers');if(bm&&bm.CurrManagers&&String(bm.CurrManagers.SetupID)===GW)raw.push({url:location.origin+'/club-ajax-mobile.php?action=GWBestManagers',data:{CurrManagers:bm.CurrManagers,ProfilePics:bm.ProfilePics}});const h0=await j('/club-ajax-mobile.php?action=GWHistory&sid=');if(h0&&h0.Rules&&String(h0.Rules.SetupID)===GW){for(const sid of (h0.SeasonID||[]).slice(0,12)){const h=await j('/club-ajax-mobile.php?action=GWHistory&sid='+sid);if(h&&h.Honours)raw.push({url:location.origin+'/club-ajax-mobile.php?action=GWHistory&sid='+sid,data:{SetupID:GW,SeasonID:h0.SeasonID,SeasonName:h0.SeasonName,season:String(sid),Honours:h.Honours,AllTimeManagers:h.AllTimeManagers}})}}}catch(x){}
const reports=[];for(const f of [...fix].slice(-30)){const d=await j('/'+MR.replace(/^\\//,'')+'?fixtureid='+f+'&action=mr&ajx=y&scorecentre=1&as=0&cc=0&gettemplate=0');if(!d||!d.fixtureID)continue;reports.push({fix:String(d.fixtureID),date:d.TurnDate||null,comp:d.CompType||null,home:{club:String(d.HomeClubID),score:Number(d.HomeTeamScore)},away:{club:String(d.AwayClubID),score:Number(d.AwayTeamScore)},mom:String(d.ManOfMatch||''),goals:d.GoalScorers||{},assists:d.Assists||{},yc:d.YellowCards||{},rc:d.RedCards||{},subsOn:(d.SubsOn||[]).map(String),inj:(d.Injuries||[]).map(String),h:side(d,'h'),a:side(d,'a'),tm:{poss:[d.HomePoss,d.AwayPoss],shots:[d.HomeShotsOnGoal,d.AwayShotsOnGoal],onT:[d.HomeShotsOnTarget,d.AwayShotsOnTarget],corners:[d.HomeCorners,d.AwayCorners],yc:[d.HomeYellowCards,d.AwayYellowCards],rc:[d.HomeRedCards,d.AwayRedCards],pens:Number(d.bPenalties)?[d.HomeTeamPenalties,d.AwayTeamPenalties]:null,form:[(d.h_formationNames||[])[0]||null,(d.a_formationNames||[])[0]||null],attack:[(d.h_attackingStyleName||[])[0]||null,(d.a_attackingStyleName||[])[0]||null],tempo:[(d.h_tempoName||[])[0]||null,(d.a_tempoName||[])[0]||null],press:[(d.h_pressingName||[])[0]||null,(d.a_pressingName||[])[0]||null],gt:{h:[d.HomeGS_PlayerID||[],d.HomeGS_GoalTimes||[]],a:[d.AwayGS_PlayerID||[],d.AwayGS_GoalTimes||[]]},stadium:d.StadiumName||null,crowd:d.Attendance||null,ref:d.RefName||null,round:d.TurnName||null}})}
const squads=[];for(const c of C){try{const h=await fetch('/multiplayer.php?action=oppclub&clubid='+c+'&xgw=0',{credentials:'include'}).then(r=>r.text());const o=grab(h,'g_oppclubinitdata');const L=o&&o.SquadList&&o.SquadList.Players&&o.SquadList.Players.Full;if(Array.isArray(L))squads.push({club:String(o.clubID||c),players:L.filter(p=>!p.youth).map(p=>({id:String(p.playerdataid),name:String(p.playername||''),surname:String(p.playersurname||''),rating:Number(p.rating)||null,value:Number(p.valueraw)||null,age:Number(p.age)||null,pos:String(p.playerpositionmainpos||'').replace(/<[^>]+>/g,''),apps:Number(p.app)||0,goals:Number(p.gs)||0,loaned:!!p.loaned}))})}catch(x){}}
if(!responses.length&&!raw.length){say('não achei a liga. Abra o SM dentro do game world da liga e toque de novo.');st.busy=false;return}
const r=await fetch(A,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({token:T,gw:GW,responses:responses.slice(0,10),raw:raw.slice(0,40),squads,reports})});
const k=await r.json().catch(()=>({}));st.last=new Date();
const nx=new Date(Date.now()+EVERY*60000);
say(r.ok?('sincronizado às '+st.last.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})+' ('+squads.length+' elencos, '+reports.length+' partidas)'+(ONCE?'':'. Próxima às '+nx.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}))+(ONCE?'.':'. Deixe esta aba aberta.')):('erro: '+(k.error||k.message||r.status)))
}catch(x){say('erro: '+(x&&x.message||x))}st.busy=false};
if(ONCE){await run();window.__dbSyncDone=B.textContent;return}st.run=run;window.__dbAuto=st;st.timer=setInterval(run,EVERY*60000);run();
})()`;
}

export function autoSyncBookmarklet(apiUrl: string, token: string, gw: string, clubs: string[], everyMin = 30, divs = 2) {
  return `javascript:${encodeURIComponent(autoSyncCode(apiUrl, token, gw, clubs, everyMin, divs).replace(/\n/g, ''))}`;
}
