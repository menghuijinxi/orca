#pragma once

inline constexpr char ORCA_ADMIN_PAGE[] = R"ORCA_ADMIN_PAGE(<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>Orca 服务管理</title>
<style>
:root{font-family:Inter,"Microsoft YaHei",system-ui,sans-serif;color:#142128;background:#f3f6f7;font-synthesis:none;text-rendering:optimizeLegibility}
*{box-sizing:border-box}body{margin:0}button,input{font:inherit}button{cursor:pointer;border:1px solid #bfd0d5;border-radius:8px;background:#fff;color:#142128;padding:9px 13px}button:hover{background:#edf5f6}button:disabled{opacity:.55;cursor:default}.primary{background:#087e8b;border-color:#087e8b;color:white}.primary:hover{background:#066a75}.danger{color:#a32638;border-color:#e1b5bc}.muted{color:#61727b}.small{font-size:12px}.hidden{display:none!important}
header{height:64px;padding:0 max(24px,calc((100vw - 1240px)/2));display:flex;align-items:center;justify-content:space-between;background:#fff;border-bottom:1px solid #dfe7e9}header strong{font-size:18px}main{max-width:1240px;margin:24px auto;padding:0 20px}.topline{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:18px}h1{font-size:24px;margin:0}h2{font-size:16px;margin:0 0 14px}.grid{display:grid;grid-template-columns:minmax(350px,1fr) minmax(360px,1fr);gap:16px}.card{background:#fff;border:1px solid #dfe7e9;border-radius:12px;padding:18px;min-width:0}.wide{grid-column:1/-1}.scroll{overflow:auto}table{border-collapse:collapse;width:100%;white-space:nowrap;font-size:13px}th,td{text-align:left;padding:10px 9px;border-bottom:1px solid #ebeff0}th{color:#61727b;font-weight:600;background:#f8fafb}tbody tr{cursor:pointer}tbody tr:hover{background:#f5fafa}tbody tr.selected{background:#e9f5f6}.badge{display:inline-flex;border-radius:999px;padding:3px 8px;font-size:12px;background:#edf1f2;color:#4a6069}.online{color:#08723f;background:#e7f5ed}.offline{color:#6a7075;background:#eff1f2}.disabled{color:#a32638;background:#fae9ec}.fields{display:grid;grid-template-columns:1fr 1fr;gap:12px}.field{display:flex;flex-direction:column;gap:5px}.field label{font-size:12px;color:#61727b}.field input{height:39px;border:1px solid #cbd7da;border-radius:7px;padding:0 10px;min-width:0}.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:14px}.section{margin-top:19px}.notice{min-height:19px;color:#a32638;font-size:13px;margin-top:10px}.login-wrap{max-width:430px;margin:12vh auto;padding:28px;background:#fff;border:1px solid #dfe7e9;border-radius:14px}.login-wrap h1{margin-bottom:8px}.login-wrap .field{margin-top:14px}.empty{padding:18px;color:#61727b;text-align:center}.logs td:last-child{white-space:normal;min-width:180px;max-width:460px;overflow-wrap:anywhere}
@media(max-width:800px){main{padding:0 12px;margin:16px auto}.grid{grid-template-columns:1fr}.wide{grid-column:auto}.fields{grid-template-columns:1fr}header{padding:0 15px}.topline{align-items:flex-start}h1{font-size:20px}}
.auth-screen{
  --radius:.625rem;--muted:#f5f5f5;--muted-foreground:#696969;--card:#fff;--card-foreground:#0a0a0a;
  --primary:#171717;--primary-foreground:#fafafa;--border:#e5e5e5;--input:#e5e5e5;--ring:#a1a1a1;--destructive:#e40014;
  min-height:100vh;background:var(--muted);color:var(--card-foreground);
  font:14px/1.5 "Geist",-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif
}
@media(prefers-color-scheme:dark){
  .auth-screen{
    color-scheme:dark;--muted:#262626;--muted-foreground:#acacac;--card:#171717;--card-foreground:#f0f0f0;
    --primary:#e5e5e5;--primary-foreground:#171717;--border:rgb(255 255 255 / .07);--input:rgb(255 255 255 / .15);--ring:#737373;--destructive:#ff6568
  }
}
.auth-screen header,.login-wrap{background:var(--card);border-color:var(--border)}
.login-wrap{width:min(430px,calc(100% - 24px));margin:clamp(16px,6vh,56px) auto;padding:24px;border-radius:calc(var(--radius)*1.4)}
.login-wrap h1{font-size:20px;margin:0}
.login-wrap p{margin:4px 0 16px}
.auth-screen .muted{color:var(--muted-foreground)}
.login-wrap .field{gap:4px;margin-top:12px}
.login-wrap .field label{color:inherit;font-size:14px;font-weight:500}
.login-wrap .field input,.login-wrap button{height:38px;border-radius:calc(var(--radius)*.8);background:transparent;color:inherit;border-color:var(--input)}
.login-wrap :focus-visible{outline:2px solid var(--ring);outline-offset:2px}
.login-wrap .actions{margin-top:20px}
.login-wrap button{padding:0 16px;font-weight:500}
.login-wrap button:hover{background:var(--muted)}
.login-wrap .primary{width:144px;background:var(--primary);color:var(--primary-foreground);border-color:transparent}
.login-wrap .primary:hover{background:color-mix(in srgb,var(--primary) 90%,var(--card))}
.login-wrap .back{border-color:transparent}
.login-wrap .notice{min-height:0;color:var(--destructive);overflow-wrap:anywhere}
.login-wrap .notice:empty,.login-wrap [role=status]:empty{display:none}
.login-wrap [role=status]{padding:12px;border-radius:calc(var(--radius)*.8);background:var(--muted)}
.login-wrap input[aria-invalid=true]{border-color:var(--destructive)}
@media(max-width:480px){.login-wrap{padding:16px}.login-wrap .field input{font-size:16px}.login-wrap .actions button{flex:1;padding:0 8px;white-space:nowrap}}
</style>
</head>
<body class="auth-screen">
<header><strong>Orca · 自建服务管理</strong><span id="identity" class="muted small"></span></header>
<section id="login" class="login-wrap">
  <h1>管理员登录</h1>
  <p class="muted">只有管理员可以进入后台。首次使用可在这里注册。</p>
  <p id="loginStatus" role="status"></p>
  <form id="loginForm" method="post">
    <div class="field"><label for="loginName">用户名、邮箱或手机号</label><input id="loginName" autocomplete="username" required></div>
    <div class="field"><label for="loginPassword">密码</label><input id="loginPassword" type="password" autocomplete="current-password" required></div>
    <div id="loginError" class="notice" role="alert"></div>
    <div class="actions">
      <button class="primary" type="submit">登录管理后台</button>
      <button id="openRegister" type="button">注册账号</button>
    </div>
  </form>
</section>
<section id="register" class="login-wrap hidden">
  <h1 id="registerTitle">注册账号</h1>
  <p id="registerHint" class="muted"></p>
  <form id="registerForm" method="post">
    <div class="field"><label for="registerName">用户名</label><input id="registerName" autocomplete="username" pattern=".*\S.*" required></div>
    <div class="field"><label for="registerEmail">邮箱</label><input id="registerEmail" type="email" autocomplete="email" required></div>
    <div class="field"><label for="registerPhone">手机号</label><input id="registerPhone" type="tel" autocomplete="tel" pattern=".*\S.*" required></div>
    <div class="field"><label for="registerPassword">密码</label><input id="registerPassword" type="password" autocomplete="new-password" required></div>
    <div class="field"><label for="confirmPassword">确认密码</label><input id="confirmPassword" type="password" autocomplete="new-password" aria-describedby="registerError" required></div>
    <div id="registerError" class="notice" role="alert"></div>
    <div class="actions">
      <button class="primary" type="submit" id="registerSubmit">注册账号</button>
      <button class="back" type="button" id="cancelRegister">返回登录</button>
    </div>
  </form>
</section>
<main id="dashboard" class="hidden">
  <div class="topline"><h1>服务管理</h1><div class="actions"><button id="addUser">新增用户</button><button id="refresh">刷新</button><button id="logout">退出登录</button></div></div>
  <div id="createdUser" role="status"></div>
  <div id="message" class="notice"></div>
  <div class="grid">
    <section class="card wide"><h2>用户 <span id="userCount" class="muted small"></span></h2><div class="field"><input id="search" placeholder="搜索用户、邮箱、手机号或 ID" aria-label="搜索用户"></div><div class="scroll section"><table><thead><tr><th>ID</th><th>用户名</th><th>邮箱</th><th>手机号</th><th>客户端</th><th>状态</th><th>权限</th></tr></thead><tbody id="users"></tbody></table></div></section>
    <section class="card"><h2>用户资料</h2><div id="profileEmpty" class="empty">请选择用户</div><div id="profile" class="hidden">
      <div class="fields"><div class="field"><label for="username">用户名</label><input id="username"></div><div class="field"><label for="email">邮箱</label><input id="email" type="email"></div><div class="field"><label for="phone">手机号</label><input id="phone"></div><div class="field"><label>注册时间</label><input id="registerTime" disabled></div></div>
      <div class="actions"><button id="saveProfile" class="primary">保存资料</button><button id="toggleDisabled" class="danger"></button></div>
      <div class="section"><h2>重置密码</h2><div class="field"><label for="newPassword">新密码</label><input id="newPassword" type="password" autocomplete="new-password"></div><div class="actions"><button id="resetPassword">重置密码并断开该账号</button></div></div>
      <div class="section"><h2>该用户的客户端</h2><div class="scroll"><table><thead><tr><th>设备</th><th>类型</th><th>最近登录</th><th>连接</th></tr></thead><tbody id="clients"></tbody></table></div></div>
    </div></section>
    <section class="card"><h2>当前连接状态</h2><p class="muted small">展示已认证的信令连接及双方确认的 P2P 加密直连；服务器不转发会话数据。</p><div class="scroll"><table><thead><tr><th>用户</th><th>客户端</th><th>对端</th><th>状态</th><th>开始时间</th></tr></thead><tbody id="connections"></tbody></table></div></section>
    <section class="card wide"><h2>后台操作与连接日志</h2><div class="scroll"><table class="logs"><thead><tr><th>时间</th><th>操作人</th><th>事件</th><th>目标用户</th><th>详情</th></tr></thead><tbody id="logs"></tbody></table></div></section>
  </div>
</main>
)ORCA_ADMIN_PAGE"
R"ORCA_ADMIN_PAGE(<script>
const el=id=>document.getElementById(id)
let savedAuth=null
try{savedAuth=JSON.parse(sessionStorage.getItem('orca-admin-auth')||'null')}catch{sessionStorage.removeItem('orca-admin-auth')}
const state={auth:savedAuth&&typeof savedAuth.loginCode==='string'&&savedAuth.user? savedAuth:null,users:[],connections:[]}
const deviceName=sessionStorage.getItem('orca-admin-device')||`Orca Admin ${crypto.randomUUID?.()||crypto.getRandomValues(new Uint32Array(4)).join('-')}`
sessionStorage.setItem('orca-admin-device',deviceName)
function text(node,value){node.textContent=value??''}
function date(value){return value?new Date(value*1000).toLocaleString():'—'}
function badge(value,kind=''){const node=document.createElement('span');node.className=`badge ${kind}`;node.textContent=value;return node}
async function digest(password,salt){const bytes=new TextEncoder().encode(password), first=await crypto.subtle.digest('SHA-256',bytes), hex=[...new Uint8Array(first)].map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase(), second=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(hex+salt));return [...new Uint8Array(second)].map(x=>x.toString(16).padStart(2,'0')).join('').toUpperCase()}
async function api(path,options={}){const headers={'Content-Type':'application/json',...(state.auth?{Authorization:`Bearer ${state.auth.loginCode}`,'X-Orca-Device':state.auth.deviceName}:{}),...(options.headers||{})};const response=await fetch(path,{...options,headers,credentials:'same-origin',cache:'no-store'});const body=await response.json().catch(()=>({}));if(!response.ok){if(response.status===401&&state.auth){sessionStorage.removeItem('orca-admin-auth');state.auth=null;showLogin()}throw new Error(body.error||`请求失败：${response.status}`)}return body}
function showPage(page){
  for(const id of ['login','register','dashboard']) el(id).classList.toggle('hidden',id!==page)
  document.body.classList.toggle('auth-screen',page!=='dashboard')
  text(el('identity'),state.auth?`${state.auth.user.username} · 管理员`:'')
  el('loginPassword').value=''
  el('registerForm').reset()
  el('confirmPassword').removeAttribute('aria-invalid')
  for(const id of ['loginError','registerError','loginStatus','createdUser']) text(el(id),'')
}
function showLogin(){showPage('login')}
function showDashboard(){showPage('dashboard')}
function showRegister(){
  showPage('register')
  const title=state.auth?'新增用户':'注册账号'
  text(el('registerTitle'),title)
  text(el('registerSubmit'),title)
  text(el('cancelRegister'),state.auth?'返回后台':'返回登录')
  text(el('registerHint'),state.auth
    ?'新用户可登录电脑端和手机端，没有后台管理权限。'
    :'全新数据库的首个账号会自动成为管理员并进入后台。后续账号只能登录电脑端和手机端。')
  el('registerName').focus()
}
function renderUsers(){const needle=el('search').value.trim().toLowerCase(), body=el('users');body.replaceChildren();const matches=state.users.filter(u=>[u.id,u.username,u.email,u.phone].some(v=>String(v).toLowerCase().includes(needle)));text(el('userCount'),`(${matches.length})`);for(const user of matches){const row=document.createElement('tr');if(state.selected?.id===user.id)row.className='selected';for(const value of [user.id,user.username,user.email,user.phone,user.clients.length]){const cell=document.createElement('td');text(cell,value);row.append(cell)}const status=document.createElement('td');status.append(badge(user.disabled?'已停用':'正常',user.disabled?'disabled':'online'));row.append(status);const permissions=document.createElement('td');text(permissions,(user.permissions&4)?'管理员':'普通用户');row.append(permissions);row.addEventListener('click',()=>selectUser(user));body.append(row)}}
function selectUser(user){state.selected=user;el('profileEmpty').classList.toggle('hidden',Boolean(user));el('profile').classList.toggle('hidden',!user);if(!user)return;for(const [id,value] of [['username',user.username],['email',user.email],['phone',user.phone],['registerTime',date(user.registerTime)]])el(id).value=value;text(el('toggleDisabled'),user.disabled?'启用账号':'停用账号');el('toggleDisabled').className=user.disabled?'':'danger';renderClients();renderUsers()}
function renderClients(){const body=el('clients');body.replaceChildren();for(const client of state.selected?.clients||[]){const row=document.createElement('tr');for(const value of [client.deviceName,client.clientKind,date(client.lastLoginTime)]){const cell=document.createElement('td');text(cell,value);row.append(cell)}const status=document.createElement('td');status.append(badge(client.connectionState,client.online?'online':'offline'));row.append(status);body.append(row)}if(!body.children.length){const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=4;cell.className='empty';text(cell,'暂无客户端登录记录');row.append(cell);body.append(row)}}
function userLabel(id){return state.users.find(u=>u.id===id)?.username|| (id?`用户 ${id}`:'系统')}
function renderConnections(){const body=el('connections');body.replaceChildren();for(const c of state.connections){const row=document.createElement('tr');for(const value of [userLabel(c.userId),c.deviceName,c.role==='viewer'?`${userLabel(c.peerUserId)} · ${c.peerDeviceName||c.hostId}`:'等待查看端']){const cell=document.createElement('td');text(cell,value);row.append(cell)}const status=document.createElement('td');status.append(badge(c.state,c.state.includes('已建立')?'online':'offline'));row.append(status);const when=document.createElement('td');text(when,date(c.connectedAt));row.append(when);body.append(row)}if(!body.children.length){const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=5;cell.className='empty';text(cell,'当前没有已认证的信令连接');row.append(cell);body.append(row)}}
const labels={user_registered:'用户注册',client_login:'客户端登录',admin_login:'管理员登录',admin_logout:'管理员退出',user_profile_updated:'修改用户资料',user_disabled:'停用用户',user_enabled:'启用用户',user_password_reset:'重置用户密码',host_signal_connected:'主机信令上线',host_signal_disconnected:'主机信令断开',viewer_signal_connected:'查看端信令上线',viewer_signal_disconnected:'查看端信令断开',p2p_connected:'P2P 加密直连建立',p2p_disconnected:'P2P 连接断开',pairing_created:'创建设备授权码',pairing_redeemed:'兑换设备授权码',pairing_revoked:'撤销设备授权'}
async function load(){if(!state.auth)return;try{const [users,connections,logs]=await Promise.all([api('/v1/admin/users'),api('/v1/admin/connections'),api('/v1/admin/logs?limit=200')]);state.users=users.users;state.connections=connections.connections;if(state.selected)state.selected=state.users.find(u=>u.id===state.selected.id)||null;renderUsers();selectUser(state.selected);renderConnections();const body=el('logs');body.replaceChildren();for(const entry of logs.logs){const row=document.createElement('tr');for(const value of [date(entry.createdAt),userLabel(entry.actorUserId),labels[entry.action]||entry.action,userLabel(entry.targetUserId),entry.details]){const cell=document.createElement('td');text(cell,value);row.append(cell)}body.append(row)}text(el('message'),'')}catch(error){text(el('message'),error.message)}}
)ORCA_ADMIN_PAGE"
R"ORCA_ADMIN_PAGE(
async function passwordDigest(password){
  if(!window.isSecureContext||!crypto.subtle) throw new Error('请使用 HTTPS 或本机 127.0.0.1 打开后台')
  const config=await api('/v1/config')
  if(!config.clientPasswordSalt) throw new Error('服务器账号配置不完整')
  return digest(password,config.clientPasswordSalt)
}
async function loginAdmin(loginName,passwordHash){
  const result=await api('/v1/admin/login',{method:'POST',body:JSON.stringify({loginName,passwordHash,deviceName})})
  sessionStorage.setItem('orca-admin-auth',JSON.stringify(result))
  state.auth=result
  showDashboard()
  await load()
}
function handleSubmit(form,progress,submit){
  const button=form.querySelector('button[type=submit]')
  const errorBox=form.querySelector('[role=alert]')
  form.addEventListener('submit',async event=>{
    event.preventDefault()
    if(button.disabled)return
    text(errorBox,'')
    const label=button.textContent
    for(const control of form.elements) control.disabled=true
    const delay=setTimeout(()=>text(button,progress),200)
    try{
      await submit()
    }catch(error){
      text(errorBox.closest('section').classList.contains('hidden')?el('loginError'):errorBox,error.message)
    }finally{
      clearTimeout(delay)
      text(button,label)
      for(const control of form.elements) control.disabled=false
    }
  })
}
handleSubmit(el('loginForm'),'正在登录…',async()=>{
  const loginName=el('loginName').value.trim()
  const passwordHash=await passwordDigest(el('loginPassword').value)
  await loginAdmin(loginName,passwordHash)
})
el('openRegister').addEventListener('click',showRegister)
el('addUser').addEventListener('click',showRegister)
el('cancelRegister').addEventListener('click',()=>{
  if(state.auth)showDashboard()
  else showLogin()
  el(state.auth?'addUser':'loginName').focus()
})
el('registerForm').addEventListener('keydown',event=>{
  if(event.key==='Escape')el('cancelRegister').click()
})
el('registerForm').addEventListener('input',()=>{
  el('confirmPassword').removeAttribute('aria-invalid')
  text(el('registerError'),'')
})
handleSubmit(el('registerForm'),'正在创建…',async()=>{
  const username=el('registerName').value.trim()
  const email=el('registerEmail').value.trim()
  const phone=el('registerPhone').value.trim()
  const password=el('registerPassword').value
  if(password!==el('confirmPassword').value){
    el('confirmPassword').setAttribute('aria-invalid','true')
    throw new Error('两次输入的密码不一致')
  }
  const path=state.auth?'/v1/admin/users':'/v1/auth/register'
  const passwordHash=await passwordDigest(password)
  const {user}=await api(path,{method:'POST',body:JSON.stringify({username,email,phone,passwordHash})})
  if(!user)throw new Error('服务器未返回注册结果，请确认账号是否已创建')
  if(state.auth){
    el('search').value=''
    showDashboard()
    text(el('createdUser'),`已创建普通用户「${user.username}」`)
    await load()
    selectUser(state.users.find(entry=>entry.id===user.id))
    return
  }
  if(!(user.permissions&4)){
    showLogin()
    text(el('loginStatus'),`普通账号「${user.username}」注册成功。请在电脑端或手机端登录，该账号没有后台权限。`)
    return
  }
  el('registerForm').reset()
  el('loginName').value=user.username
  try{
    await loginAdmin(user.username,passwordHash)
  }catch(error){
    showLogin()
    text(el('loginStatus'),'管理员已创建。自动登录失败，请手动登录。')
    text(el('loginError'),error.message)
  }
})
el('refresh').addEventListener('click',()=>void load());el('search').addEventListener('input',renderUsers)
el('saveProfile').addEventListener('click',async()=>{if(!state.selected)return;try{await api(`/v1/admin/users/${state.selected.id}`,{method:'PATCH',body:JSON.stringify({username:el('username').value.trim(),email:el('email').value.trim(),phone:el('phone').value.trim()})});await load()}catch(error){text(el('message'),error.message)}})
el('toggleDisabled').addEventListener('click',async()=>{if(!state.selected)return;const disabled=!state.selected.disabled;if(!confirm(disabled?'停用此用户会立即撤销登录并断开所有连接，继续吗？':'重新启用此用户？'))return;try{await api(`/v1/admin/users/${state.selected.id}/disabled`,{method:'PATCH',body:JSON.stringify({disabled})});await load()}catch(error){text(el('message'),error.message)}})
el('resetPassword').addEventListener('click',async()=>{if(!state.selected||!el('newPassword').value)return;const target=state.selected;if(!confirm(`重置 ${target.username} 的密码并断开其所有客户端？`))return;try{const passwordHash=await passwordDigest(el('newPassword').value);await api(`/v1/admin/users/${target.id}/password`,{method:'POST',body:JSON.stringify({passwordHash})});el('newPassword').value='';await load()}catch(error){text(el('message'),error.message)}})
el('logout').addEventListener('click',async()=>{try{await api('/v1/admin/logout',{method:'POST',body:'{}'})}catch{}sessionStorage.removeItem('orca-admin-auth');state.auth=null;state.selected=null;showLogin()})
if(state.auth){showDashboard();void load()}else showLogin()
setInterval(()=>{if(state.auth&&!document.hidden&&el('dashboard').classList.contains('hidden')===false)void load()},10000)
</script>
</body>
</html>)ORCA_ADMIN_PAGE";
