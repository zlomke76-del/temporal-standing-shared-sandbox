const $=id=>document.getElementById(id);
let token=null,user=null,exam=null,rows=[],generation=0,cfg,base;
const canCreate=()=>String(user?.app_metadata?.ts_admin)==='true';
const bucket='ts-shared-evidence',jsonHeaders={'Content-Type':'application/json'};
function status(message='',kind='info'){const el=$('status');el.textContent=message;el.dataset.kind=kind;el.hidden=!message;}
function node(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function empty(title,detail){const n=node('div','empty');n.append(node('strong','',title),node('p','',detail));return n;}
async function req(path,options={}){const r=await fetch(new URL(path,base),{...options,headers:{apikey:cfg.key,...(token?{Authorization:`Bearer ${token}`} : {}),...options.headers}});if(!r.ok){let message='';try{const data=await r.json();message=data.msg||data.message||data.error_description||data.error||'';}catch{}throw Error(typeof message==='string'&&message?message.slice(0,400):`Request failed (${r.status})`);}return r;}
const rest=(table,query='',options={})=>req(`/rest/v1/${table}${query}`,{...options,headers:{...jsonHeaders,...options.headers}});
async function action(button,fn){if(button.disabled)return;button.disabled=true;status();try{await fn();}catch(e){status(e.message||'Unexpected error.','error');}finally{button.disabled=false;}}
function section(name){$('home').hidden=name!=='home';$('workspace').hidden=name==='home';for(const el of document.querySelectorAll('.workspace-section'))el.hidden=el.id!==name;for(const b of document.querySelectorAll('[data-section]')){b.classList.toggle('active',b.dataset.section===name);b.setAttribute('aria-current',b.dataset.section===name?'page':'false');}$('nav-home').classList.toggle('active',name==='home');$('nav-home').setAttribute('aria-current',name==='home'?'page':'false');}
function home(){generation++;exam=null;$('workspace-nav').hidden=true;section('home');status();}
function renderExams(){const list=$('exam-list');list.replaceChildren();const owned=rows.filter(r=>r.owner_id===user.id).length;$('exam-count').textContent=rows.length;$('owned-count').textContent=owned;$('review-count').textContent=rows.length-owned;$('list-label').textContent=`${rows.length} available`;$('new-exam').hidden=!canCreate();if(!rows.length){list.append(empty('No examinations yet',canCreate()?'Create an examination to define its scope and invite reviewers.':'When an administrator grants access to this email, the examination will appear here.'));return;}for(const row of rows){const b=node('button','exam-card');b.type='button';const copy=node('div');copy.append(node('strong','',row.title),node('small','',row.owner_id===user.id?'Owner · Manage access and evidence':'Reviewer · Read-only evidence access'));b.append(copy,node('span','arrow','→'));b.onclick=()=>action(b,()=>openExam(row));list.append(b);}}
async function loadExams(){rows=await rest('ts_examinations','?select=id,title,scope,owner_id&order=created_at.desc').then(r=>r.json());renderExams();}
async function openExam(row){generation++;exam=row;$('workspace-nav').hidden=false;$('exam-title').textContent=row.title;$('role-label').textContent=row.owner_id===user.id?'Examination owner · Evidence publisher':'Independent reviewer · Read-only evidence';$('scope-view').textContent=row.scope||'No scope has been recorded.';$('exam-id').textContent=row.id;$('manage').hidden=row.owner_id!==user.id;$('reviewer-info').hidden=row.owner_id===user.id;$('invite-email').value='';$('members').replaceChildren();$('items').replaceChildren();section('overview');await loadLifecycle();}
async function list(prefix){let all=[],offset=0;while(true){const part=await req(`/storage/v1/object/list/${bucket}`,{method:'POST',headers:jsonHeaders,body:JSON.stringify({prefix,limit:100,offset,sortBy:{column:'name',order:'asc'}})}).then(r=>r.json());all.push(...part);if(part.length<100)return all;offset+=100;}}
async function download(path,run,name){const get=async n=>req(`/storage/v1/object/authenticated/${bucket}/${path}/${encodeURIComponent(n)}`).then(r=>r.arrayBuffer());const manifest=await get('SHA256SUMS'),lines=new TextDecoder().decode(manifest).trim().split('\n'),blobs=[],seen=new Set();for(const line of lines){const m=line.match(/^([a-f0-9]{64})  ([\w.-]+)$/);if(!m||m[2]==='.'||m[2]==='..'||m[2]==='SHA256SUMS'||seen.has(m[2]))throw Error('Invalid manifest');seen.add(m[2]);const bytes=await get(m[2]);const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');if(digest!==m[1])throw Error(`Digest mismatch: ${m[2]}`);blobs.push([m[2],bytes]);}blobs.push(['SHA256SUMS',manifest]);for(const [filename,bytes] of blobs){const a=node('a');a.href=URL.createObjectURL(new Blob([bytes]));a.download=`${run}-${name}-${filename}`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}status('All listed file digests matched. Your browser may ask to allow multiple downloads.');}
async function refresh(){if(!exam)return;$('clean-rehearsal').hidden=true;const selected=exam.id,epoch=generation,el=$('items');el.replaceChildren(node('p','muted','Loading published checkpoints…'));const cards=[];for(const run of ['REHEARSAL-01','A','B','C','D']){const card=node('article','run'),h=node('h3');h.append(node('span','run-id',run),node('span','',run==='REHEARSAL-01'?'Reviewer access rehearsal':'Run '+run));card.append(h);let count=0;for(const item of await list(`${selected}/${run}`)){if(item.id!==null||!(/^[\w-]{1,80}$/.test(item.name))||(run==='REHEARSAL-01'&&item.name!=='CLEAN'))continue;const path=`${selected}/${run}/${item.name}`,files=await list(path);if(!files.some(f=>f.name==='SHA256SUMS'))continue;count++;const row=node('div','checkpoint'),b=node('button','secondary','Download & verify ↓');b.onclick=()=>action(b,()=>download(path,run,item.name));row.append(node('strong','',item.name),b);card.append(row);}if(!count)card.append(node('p','','No published checkpoints.'));cards.push(card);}const canRehearse=rows.find(row=>row.id===selected)?.owner_id===user.id
  && (await lifecycle(selected,'read')).phase==='draft';
if(epoch===generation&&exam?.id===selected){
  el.replaceChildren(...cards);
  $('clean-rehearsal').hidden=!canRehearse;
}}
async function members(){if(!exam||exam.owner_id!==user.id)return;const selected=exam.id,epoch=generation,el=$('members');el.replaceChildren(node('p','muted','Loading reviewer access…'));const data=await rest('ts_members',`?examination_id=eq.${selected}&select=email`).then(r=>r.json());if(epoch!==generation||exam?.id!==selected)return;el.replaceChildren();if(!data.length){el.append(empty('No reviewers authorized','Add a verified email above to grant scoped read access.'));return;}for(const row of data){const li=node('div','member'),b=node('button','quiet','Revoke access');b.onclick=()=>action(b,async()=>{if(!confirm('Revoke access for '+row.email+'?'))return;await lifecycle(selected,'revoke',{email:row.email});await members();status('Reviewer access revoked. Previously downloaded copies remain outside portal control.');});const resend=node('button','secondary','Send invitation');resend.onclick=()=>action(resend,async()=>status(await sendInvite(selected,row.email)));li.append(node('span','',row.email),resend,b);el.append(li);}}
$('nav-home').onclick=home;$('back-home').onclick=home;
for(const b of document.querySelectorAll('[data-section]'))b.onclick=()=>action(b,async()=>{if(!exam)return;const name=b.dataset.section;section(name);if(name==='participants')await members();if(name==='evidence')await refresh();if(name==='overview'||name==='findings')await loadLifecycle();});
$('new-exam').onclick=()=>{$('create').hidden=false;$('title').focus();};$('cancel-create').onclick=()=>{$('create').hidden=true;};
$('create').onsubmit=e=>{e.preventDefault();action(e.submitter||e.target.querySelector('button[type="submit"],button:not([type])'),async()=>{const title=$('title').value.trim();if(!title)throw Error('Enter an examination name.');await rest('ts_examinations','',{method:'POST',body:JSON.stringify({title,scope:$('scope').value.trim()})});e.target.reset();$('create').hidden=true;await loadExams();status('Examination created. Select it to manage the workspace.');});};
$('invite').onsubmit=e=>{
  e.preventDefault();
  action(e.submitter,async()=>{
    const selected=exam.id,email=$('invite-email').value.trim().toLowerCase();
    await lifecycle(selected,'authorize',{email});
    if(exam?.id===selected){$('invite-email').value='';await members();}
    status(await sendInvite(selected,email));
  });
};
$('copy-id').onclick=()=>action($('copy-id'),async()=>{await navigator.clipboard.writeText(exam.id);status('Examination identifier copied.');});$('refresh').onclick=()=>action($('refresh'),refresh);
async function signedIn(data){token=data.access_token;user=data.user;$('password').value='';$('auth').hidden=true;$('logout').hidden=false;$('dashboard').hidden=false;$('account-email').textContent=user.email||'Signed in';$('account-role').textContent=canCreate()?'Administrator':'Researcher';home();await loadExams();}
$('login').onsubmit = event => {
  event.preventDefault();
  const button = event.submitter || event.target.querySelector('.primary');
  action(button, async () => {
    const body = JSON.stringify({email: $('email').value.trim(), password: $('password').value});
    if (button.id === 'admin-login') {
      const response = await fetch('/api/admin-login', {method: 'POST', headers: jsonHeaders, body});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.message || 'Admin sign-in is unavailable.');
      await signedIn(data);
    } else {
      const response = await req('/auth/v1/token?grant_type=password', {method:'POST', headers:jsonHeaders, body});
      await signedIn(await response.json());
    }
  });
};
$('reset-password').onclick = () => action($('reset-password'), async () => {
  const email = $('email').value.trim();
  if (!email || !$('email').checkValidity()) throw Error('Enter your account email first.');
  const redirect = encodeURIComponent(location.origin);
  await req('/auth/v1/recover?redirect_to=' + redirect, {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({email})
  });
  status('If this email has a Studio account, check your inbox for the password reset link.');
});
$('recovery').onsubmit = event => {
  event.preventDefault();
  action(event.submitter, async () => {
    const password = $('new-password').value;
    if (password !== $('confirm-password').value) throw Error('The two passwords must match.');
    await req('/auth/v1/user', {
      method: 'PUT', headers: jsonHeaders, body: JSON.stringify({password})
    });
    try {
      await req('/auth/v1/logout?scope=local', {method: 'POST'});
    } catch {
      // Discard the recovery session even if network sign-out fails.
    }
    token = null;
    event.target.reset();
    $('recovery').hidden = true;
    $('login').hidden = false;
    status('Password saved. Use Sign in with your new password.');
  });
};
$('send-code').onclick=()=>action($('send-code'),async()=>{const email=$('email').value.trim();if(!email||!$('email').checkValidity())throw Error('Enter a valid email address.');await req('/auth/v1/otp?redirect_to='+encodeURIComponent(location.origin),{method:'POST',headers:jsonHeaders,body:JSON.stringify({email,create_user:false})});$('otp').hidden=false;status('Check your email for a sign-in link or code.');});
$('otp').onsubmit=e=>{e.preventDefault();action(e.submitter||e.target.querySelector('button[type="submit"],button:not([type])'),async()=>{await signedIn(await req('/auth/v1/verify',{method:'POST',headers:jsonHeaders,body:JSON.stringify({email:$('email').value.trim(),token:$('code').value.trim(),type:'email'})}).then(r=>r.json()));});};
$('logout').onclick=()=>action($('logout'),async()=>{try{await req('/auth/v1/logout',{method:'POST'});}finally{token=null;location.reload();}});
// Remove credentials from the address before configuration or other requests.
const hash=new URLSearchParams(location.hash.slice(1)),access=hash.get('access_token');if(location.hash)history.replaceState(null,'',location.pathname+location.search);
try{cfg=await fetch('/config.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Portal configuration is unavailable.');return r.json();});base=new URL(cfg.url);if(base.protocol!=='https:'||!cfg.key)throw Error('Portal configuration is incomplete.');const inviteToken=hash.get('studio_invite'),inviteType=hash.get('type');
if(inviteToken && ['invite','email'].includes(inviteType)){
  $('login').hidden=true;
  const invitation=$('accept-invitation');
  invitation.hidden=false;
  invitation.onsubmit=event=>{
    event.preventDefault();
    action(event.submitter,async()=>{
      const session=await req('/auth/v1/verify',{
        method:'POST',headers:jsonHeaders,body:JSON.stringify({token_hash:inviteToken,type:inviteType})
      }).then(r=>r.json());
      invitation.hidden=true;
      await signedIn(session);
    });
  };
}else if(access){token=access;const u=await req('/auth/v1/user').then(r=>r.json());if(hash.get('type')==='recovery'){
  $('email').value=u.email||'';
  $('login').hidden=true;
  $('recovery').hidden=false;
  $('new-password').focus();
}else await signedIn({access_token:access,user:u});}else if(hash.has('error_description'))status(hash.get('error_description'),'error');}catch(e){if(!$('dashboard').hidden){status(e.message,'error');}else{token=null;status(e.message,'error');}}

async function lifecycle(examId, operation, payload = {}) {
  const response = await rest('rpc/ts_lifecycle', '', {
    method: 'POST', body: JSON.stringify({exam: examId, operation, payload})
  });
  return response.json();
}

async function sendInvite(examId, email) {
  const response = await fetch('/api/invite', {
    method: 'POST', headers: {...jsonHeaders,Authorization: 'Bearer ' + token},
    body: JSON.stringify({exam: examId, email})
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.message || 'Invitation delivery is unavailable. Reviewer access is saved.');
  return result.message;
}

function lifecycleForm(parent, legend, fields, buttonText, save) {
  const form = node('form','lifecycle-form');
  form.append(node('h3','',legend));
  const inputs = {};
  for (const [key, label, kind, initial] of fields) {
    const wrapper = node('label','',label);
    const input = node(kind === 'textarea' ? 'textarea' : 'input');
    if (kind === 'textarea') input.rows = 6;
    else input.type = kind;
    if (initial !== undefined) input.value = initial;
    if (kind === 'file') input.accept = key === 'plan' ? '.json' : '.csv,.txt';
    input.required = true;
    wrapper.append(input);
    form.append(wrapper);
    inputs[key] = input;
  }
  const button = node('button','primary',buttonText);
  form.append(button);
  form.onsubmit = event => {
    event.preventDefault();
    action(button,()=>save(inputs));
  };
  parent.append(form);
}

async function readFile(input, limit) {
  const file=input.files[0];
  if(!file || file.size>limit) throw Error('Select a file within the size limit.');
  return file.text();
}

async function loadLifecycle() {
  const selected = exam.id, epoch = generation, owner = exam.owner_id === user.id;
  const overview = $('lifecycle'), findings = $('findings-lifecycle');
  overview.replaceChildren(node('p','muted','Loading examination record…'));
  findings.replaceChildren();
  const state = await lifecycle(selected,'read');
  if (generation !== epoch || exam?.id !== selected) return;
  const phase = {draft:'Draft',frozen:'Frozen · Evidence publication open',review:'Independent review',closed:'Closed'}[state.phase];
  overview.replaceChildren(node('h2','','Examination record'),node('p','tag',phase));
  const change = async (operation, payload, message) => {
    await lifecycle(selected,operation,payload);
    if (generation===epoch && exam?.id===selected) {
      await loadLifecycle();
      status(message);
    }
  };
  const addAction = (parent, text, run) => {
    const button = node('button','primary',text);
    button.onclick = () => action(button,run);
    parent.append(button);
  };
  if (state.receiver) {
    overview.append(node('h3','','Registered receiver'));
    const fields = node('dl','receiver-record');
    for (const [key,label] of Object.entries({label:'Receiver',commit:'Git commit',manifest_sha256:'Manifest SHA-256',package_sha256:'Package SHA-256'})) {
      fields.append(node('dt','',label),node('dd','',state.receiver[key]));
    }
    overview.append(fields);
  }
  if (state.proposal) {
    const detail = node('details','lifecycle-plan'), plan = node('pre','',JSON.stringify(state.proposal,null,2));
    detail.open = state.can_approve;
    detail.append(node('summary','','Freeze record'),plan);
    overview.append(detail,node('p','muted','Owner proposed '+new Date(state.proposed_at).toLocaleString()));
    if(state.reviewer_email) overview.append(node('p','muted','Designated reviewer '+state.reviewer_email));
    if(state.approved_at) {
      overview.append(node('p','muted','Reviewer approved '+new Date(state.approved_at).toLocaleString()));
      const save = node('button','secondary','Download approved freeze ↓');
      save.onclick = () => {
        const record = {...state.proposal, status:'FROZEN', receiver:state.receiver,
          examination_id:selected, proposed_at:state.proposed_at, approved_at:state.approved_at};
        const link = node('a');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));
        link.download = 'approved-freeze.json';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      };
      overview.append(save);
    }
  }
  if (owner && state.phase==='draft') {
    lifecycleForm(overview,'Register reviewed receiver',[
      ['label','Receiver name and revision','text',state.receiver?.label],
      ['commit','Git commit','text',state.receiver?.commit],
      ['manifest_sha256','Manifest SHA-256','text',state.receiver?.manifest_sha256],
      ['package_sha256','Package SHA-256','text',state.receiver?.package_sha256]
    ],'Register receiver',async inputs=>{
      if(state.proposal && !confirm('Updating the receiver clears the pending freeze proposal. Continue?')) return;
      await change('register',Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value.trim()])), 'Receiver registered.');
    });
    if(state.receiver) {
      const template=node('a','secondary link-button','Download freeze template ↓');
      template.href='/freeze.json';
      template.download='freeze.json';
      overview.append(template);
      lifecycleForm(overview,'Propose technical freeze',[
        ['email','Authorized independent reviewer email','email',state.reviewer_email || ''],
        ['plan','Completed freeze record (JSON)','file']
      ],'Propose and approve as owner',async inputs=>{
        const plan=JSON.parse(await readFile(inputs.plan,32000));
        await change('propose',{email:inputs.email.value,plan},'Your approval is recorded. The designated reviewer can now approve the same proposal.');
      });
    }
  }
  if(state.can_approve) addAction(overview,'Approve this freeze',async()=>{
    if(confirm('Approve the receiver identity and this exact freeze record?'))
      await change('approve',{proposed_at:state.proposed_at},'Joint freeze recorded. Evidence publication is open.');
  });
  if(owner && state.phase==='frozen') addAction(overview,'Open independent review',async()=>{
    if(confirm('Open review and stop further checkpoint uploads?'))
      await change('open_review',{},'Independent review opened. Checkpoint uploads are closed.');
  });
  if(state.can_submit) {
    lifecycleForm(findings,'Submit final findings',[
      ['worksheet','Completed findings worksheet (CSV or text)','file']
    ],'Seal findings',async inputs=>{
      const document=await readFile(inputs.worksheet,64000);
      if(confirm('Seal these findings as your final submission?'))
        await change('submit',{document},'Final findings sealed.');
    });
  }
  if(state.phase==='review' && !state.both_submitted) findings.append(node('p','muted','Comparison opens when both signatories submit.'));
  for(const record of state.findings) {
    const detail=node('details','lifecycle-plan');
    detail.append(node('summary','',record.role+' · '+new Date(record.submitted_at).toLocaleString()),node('pre','',record.document));
    findings.append(detail);
  }
  if(owner && state.phase==='review' && state.both_submitted) {
    lifecycleForm(findings,'Close examination',[['reason','Closure record and any disagreements','textarea']],
      'Close examination',async inputs=>{
        if(confirm('Close the examination and finalize the record?'))
          await change('close',{reason:inputs.reason.value},'Examination closed.');
      });
  }
  if(state.closure) findings.append(node('h3','','Closure record'),node('p','scope-text',state.closure),node('p','muted',new Date(state.closed_at).toLocaleString()));
  if(state.history.length) {
    const detail=node('details','lifecycle-plan'), entries=node('ol');
    const names={authorize:'Reviewer authorized',revoke:'Reviewer revoked',register:'Receiver registered',propose:'Freeze proposed',approve:'Freeze approved',open_review:'Independent review opened',submit:'Final findings sealed',close:'Examination closed'};
    for(const event of state.history) entries.append(node('li','',names[event.event]+' · '+new Date(event.at).toLocaleString()));
    detail.append(node('summary','','Examination history'),entries);
    overview.append(detail);
  }
}

$('clean-rehearsal').onsubmit = event => {
  event.preventDefault();
  const form = event.currentTarget;
  action(event.submitter || form.querySelector('button'), async () => {
    const selected = exam;
    if (!selected || selected.owner_id !== user.id) throw Error('Examination owner required.');
    const file = $('clean-file').files[0];
    const expected = $('clean-sha').value.toLowerCase();
    if (!file || file.name !== 'clean.sqlite') throw Error('Choose clean.sqlite.');
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())),
      byte => byte.toString(16).padStart(2, '0')).join('');
    if (digest !== expected) throw Error('The file digest differs from Annex A.');

    const prefix = `${selected.id}/REHEARSAL-01/CLEAN`;
    const existing = await list(prefix);
    if (existing.some(item => item.name === 'SHA256SUMS')) throw Error('The clean snapshot is already published.');
    const put = (name, body) => req(`/storage/v1/object/${bucket}/${prefix}/${name}`, {
      method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'false' },
    });
    if (existing.some(item => item.name === 'clean.sqlite')) {
      const stored = await req(`/storage/v1/object/authenticated/${bucket}/${prefix}/clean.sqlite`)
        .then(response => response.arrayBuffer());
      const existingDigest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', stored)),
        byte => byte.toString(16).padStart(2, '0')).join('');
      if (existingDigest !== digest) throw Error('The incomplete upload contains a different snapshot.');
    } else {
      await put('clean.sqlite', file);
    }
    await put('SHA256SUMS', `${digest}  clean.sqlite\n`);
    if (exam?.id === selected.id) {
      form.reset();
      await refresh();
      status('Clean snapshot published. The reviewer can now download and verify it.');
    }
  });
};
