const $ = s => document.querySelector(s);
let currentUser = null, currentLesson = null;
$('#year').textContent = new Date().getFullYear();

async function api(url, options={}) {
  const response = await fetch(url, { headers:{'Content-Type':'application/json'}, ...options });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error || 'حدث خطأ، حاول مرة أخرى.');
  return data;
}
function show(view) {
  ['#authView','#dashboard','#lessonView'].forEach(id=>$(id).classList.add('hidden'));
  $(view).classList.remove('hidden');
}
document.querySelectorAll('.tab').forEach(tab=>tab.addEventListener('click',()=>{
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t===tab));
  $('#loginForm').classList.toggle('hidden',tab.dataset.tab!=='login');
  $('#registerForm').classList.toggle('hidden',tab.dataset.tab!=='register');
  $('#authMessage').textContent='';
}));
$('#loginForm').addEventListener('submit', async e=>{
  e.preventDefault(); await authSubmit(e.target,'/api/login');
});
$('#registerForm').addEventListener('submit', async e=>{
  e.preventDefault(); await authSubmit(e.target,'/api/register');
});
async function authSubmit(form,url){
  $('#authMessage').textContent='جارٍ تنفيذ الطلب...';
  const body=Object.fromEntries(new FormData(form).entries());
  try{const data=await api(url,{method:'POST',body:JSON.stringify(body)});currentUser=data.user;await loadDashboard();}
  catch(err){$('#authMessage').textContent=err.message;}
}
async function loadDashboard(){
  show('#dashboard');$('#studentName').textContent=currentUser.name;
  $('#headerUser').innerHTML=`${escapeHtml(currentUser.email)} <button id="logout" class="back">تسجيل الخروج</button>`;
  $('#logout').onclick=async()=>{await api('/api/logout',{method:'POST'});currentUser=null;$('#headerUser').textContent='';show('#authView');};
  const {lessons}=await api('/api/lessons');$('#lessonCount').textContent=lessons.length;
  $('#lessonGrid').innerHTML=lessons.length?lessons.map(l=>`<article class="lesson-card" data-id="${l.id}"><div class="lesson-icon">📚</div><h3>${escapeHtml(l.title)}</h3><p>${escapeHtml(l.description||'افتح الدرس لعرض الشرح والفيديو والاختبار.')}</p><span>عرض الدرس ←</span></article>`).join(''):'<p>لا توجد دروس حالياً. سيضيف مدير المنصة الدروس قريباً.</p>';
  document.querySelectorAll('.lesson-card').forEach(card=>card.onclick=()=>openLesson(Number(card.dataset.id),lessons));
  if(currentUser.role==='admin'){
    $('#adminPanel').classList.remove('hidden');
    const s=await api('/api/admin/summary');
    $('#adminStats').innerHTML=`<div><strong>${s.students}</strong><small>طالب</small></div><div><strong>${s.lessons}</strong><small>درس</small></div><div><strong>${s.results}</strong><small>محاولة اختبار</small></div>`;
  }
}
async function openLesson(id,lessons){
  currentLesson=lessons.find(l=>l.id===id);show('#lessonView');
  $('#lessonTitle').textContent=currentLesson.title;$('#lessonDescription').textContent=currentLesson.description||'';
  $('#lessonContent').textContent=currentLesson.content||'';
  $('#videoWrap').innerHTML=currentLesson.video_url?`<iframe class="video-frame" src="${safeVideoUrl(currentLesson.video_url)}" allowfullscreen title="فيديو الدرس"></iframe>`:'';
  $('#quizArea').innerHTML='<p>اضغط لعرض أسئلة هذا الدرس.</p><button id="loadQuiz" class="primary">ابدأ الاختبار</button>';
  $('#quizResult').textContent='';
  $('#loadQuiz').onclick=loadQuiz;
}
function safeVideoUrl(value){
  try{const u=new URL(value);if(!['https:'].includes(u.protocol))return '';if(u.hostname==='www.youtube.com'||u.hostname==='youtube.com'){const id=u.searchParams.get('v');return id?'https://www.youtube.com/embed/'+encodeURIComponent(id):'';}if(u.hostname==='youtu.be')return 'https://www.youtube.com/embed/'+encodeURIComponent(u.pathname.slice(1));return u.href;}catch{return '';}
}
async function loadQuiz(){
  try{
    const {questions}=await api(`/api/lessons/${currentLesson.id}/quiz`);
    if(!questions.length){$('#quizArea').textContent='لا توجد أسئلة لهذا الدرس بعد.';return;}
    $('#quizArea').innerHTML=`<form id="quizForm">${questions.map((q,i)=>`<div class="question"><strong>${i+1}. ${escapeHtml(q.question)}</strong>${q.options.map((o,j)=>`<label class="option"><input type="radio" name="q${q.id}" value="${j}" required> ${escapeHtml(o)}</label>`).join('')}</div>`).join('')}<button class="primary">إرسال الإجابات</button></form>`;
    $('#quizForm').onsubmit=async e=>{e.preventDefault();const answers={};questions.forEach(q=>{const v=new FormData(e.target).get('q'+q.id);if(v!==null)answers[q.id]=Number(v);});try{const r=await api(`/api/lessons/${currentLesson.id}/submit`,{method:'POST',body:JSON.stringify({answers})});$('#quizResult').innerHTML=`<div class="quiz-result">نتيجتك: ${r.score} من ${r.total}</div>`;}catch(err){$('#quizResult').textContent=err.message;}};
  }catch(err){$('#quizArea').textContent=err.message;}
}
$('#backButton').onclick=()=>loadDashboard();
$('#lessonForm').addEventListener('submit',async e=>{
  e.preventDefault();const body=Object.fromEntries(new FormData(e.target).entries());
  try{await api('/api/admin/lessons',{method:'POST',body:JSON.stringify(body)});e.target.reset();await loadDashboard();alert('تمت إضافة الدرس.');}catch(err){alert(err.message);}
});
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
(async()=>{try{const {user}=await api('/api/me');if(user){currentUser=user;await loadDashboard();}}catch{} })();
