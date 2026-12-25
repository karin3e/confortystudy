/* ComfortStudy — recomendações, retrospectiva e controles da conta.
   Sem bibliotecas extras, IA externa ou dados de exemplo inseridos na conta. */
(() => {
  "use strict";
  const $=id=>document.getElementById(id);
  const read=(key, fallback)=>{try{return JSON.parse(localStorage.getItem(key)||"null")??fallback;}catch{return fallback;}};
  const list=key=>{const rows=read(key,[]);return Array.isArray(rows)?rows:[];};
  const date=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
  const today=()=>date(new Date());
  const shift=(day,offset)=>{const d=new Date(day+"T12:00:00");d.setDate(d.getDate()+offset);return date(d);};
  const minutes=n=>Math.max(0,Math.floor(Number(n)||0));
  const duration=seconds=>{const min=minutes(Number(seconds)/60);return Math.floor(min/60)+"h "+String(min%60).padStart(2,"0")+"min";};
  const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
  function action(text,fn,cls="small-button"){const b=node("button",cls,text);b.type="button";b.addEventListener("click",fn);return b;}
  function row(title,desc){const e=node("div","cs-insight-row");const content=node("div");content.append(node("strong","",title),node("p","",desc));e.append(content);return e;}
  const getSubjects=()=>[...new Set(["Matemática","Português","História","Geografia","Física","Química","Biologia","Inglês",...list("comfortSubjects").map(s=>s?.name).filter(Boolean)])];
  const go=page=>window.openPage?.(page);
  function stats(month){
    const log=read("comfortStudyLog",{});
    const sum=Object.entries(log).filter(([d])=>d.slice(0,7)===month).reduce((n,[,s])=>n+Math.max(0,Number(s)||0),0);
    const days=Object.keys(log).filter(d=>d.slice(0,7)===month&&Number(log[d])>0).length;
    const tasks=list("comfortTasks").filter(t=>t.completed&&String(t.completedAt||"").slice(0,7)===month).length;
    const quizzes=list("comfortQuizResults").filter(q=>String(q.date||"").slice(0,7)===month);
    const answers=quizzes.reduce((n,q)=>n+Math.max(0,Number(q.total)||0),0);
    const right=quizzes.reduce((n,q)=>n+Math.max(0,Number(q.correct)||0),0);
    const subjects={};
    for(const [day,entries] of Object.entries(read("comfortStudySubjectLog",{})))if(day.slice(0,7)===month&&entries)for(const [s,v] of Object.entries(entries))subjects[s]=(subjects[s]||0)+Math.max(0,Number(v)||0);
    return {sum,days,tasks,quiz:answers?Math.round(right/answers*100):null,subjects};
  }
  function renderMonthly(){
    const select=$("csMonthPicker"),host=$("csRetrospective");if(!select||!host)return;
    const now=today().slice(0,7);if(!select.value)select.value=now;
    select.max=now;const month=select.value;
    if(!/^\d{4}-\d{2}$/.test(month))return;
    const prev=new Date(month+"-15T12:00:00");prev.setMonth(prev.getMonth()-1);
    const current=stats(month),previous=stats(date(prev).slice(0,7));
    function metric(label,value,detail){const e=node("div","cs-metric");e.append(node("span","cs-muted",label),node("strong","",value),node("small","",detail));return e;}
    const diff=Math.round((current.sum-previous.sum)/60);
    const metrics=node("div","cs-metric-grid");
    metrics.append(metric("Tempo de estudo",duration(current.sum),(diff===0?"Mesmo tempo":(diff>0?"+":"−")+Math.abs(diff)+" min")+" em relação ao mês anterior"),metric("Dias de estudo",String(current.days),previous.days+" no mês anterior"),metric("Tarefas concluídas",String(current.tasks),previous.tasks+" no mês anterior"),metric("Acertos em simulados",current.quiz===null?"—":current.quiz+"%",previous.quiz===null?"Sem resultado no mês anterior":previous.quiz+"% no mês anterior"));
    const chart=node("div","cs-subject-chart");
    const entries=Object.entries(current.subjects).filter(([,v])=>v>0).sort((a,b)=>b[1]-a[1]);
    chart.append(node("h4","","Tempo por matéria"));
    if(!entries.length)chart.append(node("p","cs-muted","As sessões registradas no cronômetro aparecerão aqui."));
    const largest=Math.max(1,...entries.map(([,v])=>v));
    for(const [name,value] of entries){
      const line=node("div","cs-chart-row");const label=node("div","cs-chart-label");
      label.append(node("span","",name),node("strong","",duration(value)));const track=node("div","cs-chart-track");const fill=node("span");fill.style.width=Math.round(value/largest*100)+"%";track.append(fill);line.append(label,track);chart.append(line);
    }
    host.replaceChildren(metrics,chart);
  }
  function renderGoal(){
    const form=$("csMonthlyGoalForm");if(!form)return;
    const target=Math.min(18000,Math.max(60,Number(read("comfortMonthlyGoalMinutes",1200))||1200));
    const input=$("csMonthlyGoalHours");
    if(document.activeElement!==input)input.value=target/60;
    const seconds=stats(today().slice(0,7)).sum, percent=Math.min(100,Math.round(seconds/(target*60)*100));
    $("csMonthlyGoalBar").style.width=percent+"%";
    $("csMonthlyGoalText").textContent=duration(seconds)+" de "+duration(target*60)+" neste mês · "+percent+"%";
    $("csMonthlyGoalProgress").setAttribute("aria-valuenow",String(percent));
  }
  function recommended(){
    const current=today(), tomorrow=shift(current,7), recent=shift(current,-30), result=new Map();
    const ensure=subject=>{if(!subject)return null;if(!result.has(subject))result.set(subject,{subject,exam:null,tasks:0,reviews:0,wrong:0,total:0,studied:0});return result.get(subject);};
    getSubjects().forEach(ensure);
    for(const q of list("comfortQuizResults"))if(q.date>=recent)for(const [subject,x] of Object.entries(q.bySubject||{})){const r=ensure(subject);if(!r)continue;r.total+=Number(x.total)||0;r.wrong+=Math.max(0,(Number(x.total)||0)-(Number(x.correct)||0));}
    for(const e of list("comfortExams"))if(!e.completed&&e.date>=current&&e.date<=tomorrow){const r=ensure(e.subject);if(r&&(!r.exam||r.exam>e.date))r.exam=e.date;}
    for(const t of list("comfortTasks"))if(!t.completed&&t.date&&t.date<=tomorrow){const r=ensure(t.subject);if(r)r.tasks++;}
    const addReview=(subject,due)=>{if(due&&due<=current){const r=ensure(subject);if(r)r.reviews++;}};
    for(const f of list("comfortFlashcards"))addReview(f.subject,f.dueAt);
    for(const d of list("comfortStudyDiary"))if(d.review)addReview(d.subject,d.nextReviewAt);
    for(const [subject,notes] of Object.entries(read("comfortSubjectContents",{})))for(const n of Array.isArray(notes)?notes:[])if(n.important)addReview(subject,n.nextReviewAt);
    for(const [day,subjects] of Object.entries(read("comfortStudySubjectLog",{})))if(day>=shift(current,-6)&&day<=current)for(const [name,seconds] of Object.entries(subjects||{})){const r=ensure(name);if(r)r.studied+=Number(seconds)||0;}
    return [...result.values()].map(r=>{
      const accuracy=r.total?Math.round(100*(1-r.wrong/r.total)):null;
      const reasons=[];
      if(r.exam)reasons.push("prova em "+r.exam.split("-").reverse().join("/"));
      if(r.tasks)reasons.push(r.tasks+" tarefa(s) pendente(s)");
      if(r.reviews)reasons.push(r.reviews+" revisão(ões) pendente(s)");
      if(accuracy!==null&&accuracy<70)reasons.push(accuracy+"% de acertos nos últimos 30 dias");
      const score=(r.exam?45:0)+Math.min(30,r.tasks*10)+Math.min(25,r.reviews*7)+(accuracy!==null&&accuracy<70?70-accuracy:0);
      return {...r,accuracy,reasons,score};
    }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||a.studied-b.studied||a.subject.localeCompare(b.subject));
  }
  function addSession(subject){
    const sessions=list("comfortStudyPlans"), day=today();
    if(sessions.some(s=>s.date===day&&s.subject===subject&&s.source==="recommendation"&&!s.done)){window.comfortNotify?.("Já existe uma revisão de "+subject+" para hoje.","info");return;}
    sessions.push({id:crypto.randomUUID?crypto.randomUUID():String(Date.now()),date:day,subject,title:"Revisão de "+subject,done:false,source:"recommendation"});
    try{localStorage.setItem("comfortStudyPlans",JSON.stringify(sessions));window.dispatchEvent(new Event("comfort-data-updated"));window.comfortNotify?.("Revisão adicionada ao seu plano e calendário.","success");renderReview();}
    catch(e){window.comfortNotify?.("Não foi possível salvar a revisão.","error");}
  }
  function renderReview(){
    const host=$("csReviewList");if(!host)return;
    const recs=recommended().slice(0,5);
    if(!recs.length){host.replaceChildren(node("p","cs-muted","Sem prioridades registradas. Cadastre tarefas, provas ou responda aos simulados para receber recomendações."));return;}
    host.replaceChildren(...recs.map(r=>{const e=row(r.subject,r.reasons.join(" · "));e.append(action("Planejar revisão",()=>addSession(r.subject)));return e;}));
  }
  function renderSync(detail){
    const data=detail||window.comfortSyncStatus||{state:"waiting",pending:0};
    const labels={waiting:"Aguardando conexão",offline:"Sem internet",error:"Sincronização pendente",syncing:"Sincronizando…",pending:"Alterações pendentes",synced:"Sincronizado"};
    const state=labels[data.state]||labels.waiting;
    const out=$("csSyncStatus");if(out){out.textContent=state;out.dataset.state=data.state;}
    if($("csSyncDetail"))$("csSyncDetail").textContent=(data.pending?data.pending+" conjunto(s) de dados na fila. ":"")+(data.lastSync?"Última confirmação: "+new Date(data.lastSync).toLocaleString("pt-BR")+". ":"")+ (data.message||"");
    const mini=$("csSyncMini");if(mini){mini.textContent=state;mini.dataset.state=data.state;mini.title="Ver sincronização e configurações";}
  }
  function renderAll(){if(window.comfortAuth?.currentUser?.uid===localStorage.getItem("comfortDataOwnerUid")){renderGoal();renderMonthly();renderReview();}renderSync();}
  function init(){
    $("csMonthlyGoalForm")?.addEventListener("submit",e=>{e.preventDefault();const value=Number($("csMonthlyGoalHours").value);if(!Number.isFinite(value)||value<1||value>300)return;localStorage.setItem("comfortMonthlyGoalMinutes",JSON.stringify(Math.round(value*60)));renderGoal();window.comfortNotify?.("Meta mensal salva.","success");});
    $("csMonthPicker")?.addEventListener("change",renderMonthly);
    $("csSyncMini")?.addEventListener("click",()=>{go("perfil");setTimeout(()=>$("csSyncCard")?.scrollIntoView({block:"nearest"}),120);});
    $("csSyncNow")?.addEventListener("click",async e=>{const b=e.currentTarget;b.disabled=true;try{const ok=await Promise.race([window.comfortSyncNow?.(),new Promise(r=>setTimeout(()=>r(false),12000))]);window.comfortNotify?.(ok?"Dados sincronizados.":"Não foi possível confirmar a nuvem. As alterações locais continuam preservadas.",ok?"success":"info");}finally{b.disabled=false;renderSync();}});
    $("csGoReminders")?.addEventListener("click",()=>{go("planejamento");setTimeout(()=>$("reminderSettingsForm")?.scrollIntoView({block:"start"}),150);});
    $("csGoSecurity")?.addEventListener("click",()=>{const user=window.comfortAuth?.currentUser;if(!user?.email){window.comfortNotify?.("Não foi possível identificar o e-mail da conta.");return;}if(confirm("Enviar um link de redefinição de senha para o e-mail desta conta?"))window.comfortAuth.sendPasswordResetEmail(user.email).then(()=>window.comfortNotify?.("Confira a caixa de entrada do e-mail da conta.","success")).catch(()=>window.comfortNotify?.("Não foi possível enviar o link. Verifique sua conexão."));});
    let renderTimer;
    const schedule=()=>{clearTimeout(renderTimer);renderTimer=setTimeout(renderAll,120);};
    window.addEventListener("comfort-data-updated",schedule);
    window.addEventListener("comfort-cloud-data",schedule);
    window.addEventListener("comfort-cloud-ready",schedule);
    window.addEventListener("comfort-page-changed",schedule);
    window.addEventListener("comfort-sync-status",e=>renderSync(e.detail));
    renderAll();
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
})();
