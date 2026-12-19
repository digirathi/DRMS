(() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('featureFinder'), input = byId('featureQuery'), list = byId('featureResults');
  const trigger = byId('featureTrigger');
  const aliases = {
    dashboard:'home clock in out punch wfh office overview',
    data:'analytics metrics insights charts headcount statistics',
    reports:'export csv download',directory:'contacts people phone email',
    employees:'staff accounts onboarding invite deactivate reactivate',
    attendance:'timesheet history punches late',leave:'vacation time off sick balance requests',
    payroll:'pay slip payslip salary bank deductions structure',
    assets:'equipment laptop inventory',tickets:'support issues helpdesk tickets',
    settings:'account profile password logout sign out holidays weekends'
  };
  // Only open navigation controls and forms. Do not index personal records.
  const links = [
    ['employees','Onboard employee','local','onboard','add new hire'],
    ['attendance','Attendance records','at','records','history export'],
    ['attendance','Attendance corrections','at','requests','review requests'],
    ['attendance','Attendance policy','at','policy','shift settings office location late'],
    ['attendance','New correction','local','correction','request missing punch'],
    ['leave','Apply for leave','hr','apply','request vacation'],
    ['leave','Leave requests','tab','requests','review approval'],
    ['leave','Employee balances','tab','balances','quota'],
    ['leave','Leave policies','tab','policies','assign policy'],
    ['leave','My leave','tab','personal','balance'],
    ['leave','Leave audit history','hr','leave-audit'],
    ['leave','Record absence','hr','manual'],
    ['payroll','Attendance deduction preview','hr','attendance-preview'],
    ['payroll','Prepare salary slip','hr','draft','payslip'],
    ['payroll','Request bank update','sb','bank-new','account details'],
    ['payroll','Create salary structure','sb','structure-new'],
    ['payroll','Assign salary structure','sb','structure-assign'],
    ['assets','Register asset','sb','asset-new','add equipment'],
    ['tickets','New support ticket','sb','ticket-new','raise issue'],
    ['settings','Change login ID & password','local','credentials','security reset'],
    ['settings','Edit profile','sb','profile'],
    ['settings','Profile photo','sb','profile-image','upload avatar'],
    ['settings','Add holiday','sb','holiday','calendar'],
    ['settings','Configure weekends','sb','weekends','week off'],
    ['settings','Edit company','sb','company'],
    ['settings','Company logo','sb','company-image']
  ];

  function catalog() {
    const pages = [...document.querySelectorAll('.nav-item')].filter(b=>canAccess(b.dataset.view))
      .map(b=>({view:b.dataset.view,label:b.textContent.trim(),icon:b.querySelector('[data-lucide]')?.dataset.lucide,
        tags:aliases[b.dataset.view],group:'Page'}));
    const items = [...pages];
    for (const [view,label,type,key,tags=''] of links) {
      const page = pages.find(p=>p.view===view);
      if (!page) continue;
      const attr = type==='tab' ? `[data-hr-action="leave-tab"][data-id="${key}"]` :
        type==='at' ? `[data-at="${key}"]` : `[data-${type}-action="${key}"]`;
      const selector = `#${view} button${attr}:not([disabled]):not([hidden])`;
      // Settings and payroll extensions mount only on entry.
      const cloud = window.LocalHRMS?.data?.provider==='SUPABASE';
      if (view==='settings' && type==='sb') {
        if (appState.role!=='Super Admin' && !(cloud && (key==='profile-image'||key==='holiday'&&appState.role==='HR Admin'))) continue;
        if (!cloud && key==='holiday') continue;
      } else if (view==='payroll' && type==='sb') {
        if (!cloud || (key!=='bank-new' && appState.role!=='Super Admin')) continue;
        if (key==='structure-assign' && !window.LocalHRMS.data.extra?.structures?.length) continue;
      } else if (!document.querySelector(selector)) continue;
      items.push({view,label,selector,group:page.label,tags:page.label+' '+tags,icon:page.icon});
    }
    items.push({label:'Notifications',icon:'bell',group:'Workspace',tags:'alerts inbox',control:'notificationButton'},
      {label:'Switch theme',icon:'sun-moon',group:'Workspace',tags:'light dark mode',control:'themeToggle'});
    return items;
  }

  function search(items, query) {
    const normalize = s=>s.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const q = normalize(query);
    if (!query.trim()) return items;
    if (!q) return [];
    const score = item=>{
      const title = normalize(item.label);
      if (title===q) return 0;
      if (title.startsWith(q)) return 1;
      if (title.includes(q)) return 2;
      const text = title+' '+normalize(item.tags || '');
      return q.split(' ').every(word=>text.includes(word)) ? 3 : 4;
    };
    return items.filter(item=>score(item)<4).sort((a,b)=>score(a)-score(b));
  }

  let items=[], matches=[], selected=-1;
  const ready = ()=>!!appState.backendUser && document.body.classList.contains('authenticated') &&
    !document.body.classList.contains('workspace-loading');

  function select(index) {
    if (!matches.length) return;
    list.children[selected]?.setAttribute('aria-selected','false');
    selected = (index+matches.length)%matches.length;
    const row = list.children[selected];
    row.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',row.id);
    row.scrollIntoView({block:'nearest'});
  }

  function render() {
    matches = search(items,input.value);
    selected = -1;
    input.removeAttribute('aria-activedescendant');
    byId('featureCount').textContent = !matches.length ? 'No features found. Try another search.' :
      input.value.trim() ? `${matches.length} result${matches.length===1?'':'s'}` : 'Pages and actions';
    list.innerHTML = matches.map((item,i)=>`<div role="option" id="feature-${i}" data-index="${i}" aria-selected="false">
      <i data-finder-icon="${escapeHtml(item.icon || 'arrow-right')}"></i>
      <span>${escapeHtml(item.label)}</span><small>${escapeHtml(item.group)}</small></div>`).join('');
    window.lucide?.createIcons({nameAttr:'data-finder-icon'});
    list.scrollTop=0;
    select(0);
  }

  function open() {
    if (!ready()) return;
    if (dialog.open) return input.select();
    if (document.querySelector('dialog[open]')) return;
    closeNotifications();
    items=catalog();
    input.value='';
    dialog.showModal();
    render();
    input.focus();
  }

  function activate(item) {
    if (!item) return;
    dialog.close();
    if (!ready() || (item.view && !canAccess(item.view))) return;
    closeSidebar();
    byId('mainContent').focus({preventScroll:true});
    if (item.control) return byId(item.control).click();
    setView(item.view);
    if (!item.selector) return;
    const target=document.querySelector(item.selector);
    if (!target) return showToast('This feature is currently unavailable.');
    target.scrollIntoView({block:'nearest'});
    target.click();
  }

  if (/Mac|iPhone|iPad/.test(navigator.platform)) trigger.querySelector('kbd').textContent='⌘ K';
  trigger.addEventListener('click',open);
  dialog.querySelector('button').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',e=>{if(e.target===dialog) dialog.close();});
  list.addEventListener('click',e=>{
    const option=e.target.closest('[role="option"]');
    if (option) {
      e.stopPropagation();
      activate(matches[Number(option.dataset.index)]);
    }
  });
  input.addEventListener('input',render);
  input.addEventListener('keydown',e=>{
    if (e.isComposing || !['ArrowDown','ArrowUp','Enter'].includes(e.key)) return;
    e.preventDefault();
    if (e.key==='Enter') activate(matches[selected]);
    else select(selected+(e.key==='ArrowDown'?1:-1));
  });
  document.addEventListener('keydown',e=>{
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase()==='k' && ready() && !e.isComposing) {
      if (!dialog.open && document.querySelector('dialog[open]')) return;
      e.preventDefault();
      open();
    }
  });
})();
