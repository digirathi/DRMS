/* Workbook data stays in the browser. Only validated profiles go to DRMS. */
(function(root){
  'use strict';
  const D=typeof module==='object'?require('./domain.js'):root.HRDomain;
  const columns=D.onboardingSteps.flatMap(([,fields])=>fields)
    .filter(([, ,type])=>!['file','image'].includes(type));
  const headers=columns.map(([,label,,optional])=>label+(optional?'':' *'));

  const accessLabels={EMPLOYEE:'Employee',TEAM_LEAD:'Team Lead',HR_ADMIN:'HR'};
  async function template(Excel,actor='Super Admin'){
    const book=new Excel.Workbook();
    const sheet=book.addWorksheet('Employees',{views:[{state:'frozen',xSplit:1,ySplit:1}]});
    const guide=book.addWorksheet('Instructions');
    guide.columns=[{width:48},{width:82}];
    guide.addRow(['Employees · one person per row','* Required. Keep the header row unchanged. Use values, not formulas.']);
    sheet.addRow(headers);
    columns.forEach(([key,label,type,optional],i)=>{
      if(key==='role')type=type.filter(role=>D.canAssignAccess(actor,role)).map(role=>accessLabels[role]);
      const col=sheet.getColumn(i+1);
      col.width=Math.min(44,Math.max(22,label.length+6));
      col.numFmt=type==='date'?'dd/mm/yyyy':type==='number'?'0.00':'@';
      const hint=Array.isArray(type)?type.join(', '):({
        date:'DD/MM/YYYY or YYYY-MM-DD',tel:'10 digits',manager:'Active employee ID',number:'Monthly amount in rupees. Enter 0 if none.'
      })[type]||({shift:'Example: 09:00 AM - 06:00 PM',accountNumber:'9–18 digits. Keep this column formatted as text.'})[key]||'';
      guide.addRow([headers[i],hint]);
      if(Array.isArray(type))sheet.dataValidations.add(col.letter+'2:'+col.letter+'1001',{
        type:'list',allowBlank:!!optional,formulae:['"'+type.join(',')+'"'],showErrorMessage:true,error:'Choose a listed value.'
      });
    });
    for(const page of [sheet,guide]){
      const row=page.getRow(1);
      row.height=28;
      row.eachCell(cell=>{
        cell.font={bold:true,color:{argb:'FFFFFFFF'}};
        cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF184B66'}};
        cell.alignment={vertical:'middle'};
      });
    }
    return book.xlsx.writeBuffer();
  }

  async function read(Excel,buffer,role){
    const book=new Excel.Workbook();
    try{await book.xlsx.load(buffer);}catch{throw Error('Choose a readable, unprotected Excel template (.xlsx).');}
    const sheet=book.getWorksheet('Employees');
    D.requireValue(sheet&&headers.every((h,i)=>sheet.getRow(1).getCell(i+1).text===h),
      'Use the downloaded Employees sheet with the original headings.');
    const entries=[],errors=[],seen=new Set();
    sheet.eachRow((row,n)=>{
      if(n===1)return;
      try{
        const input={};
        row.eachCell((cell,index)=>{
          const value=cell.value;
          if(value==null||typeof value==='string'&&!value.trim())return;
          const field=columns[index-1];
          D.requireValue(field,'Remove data outside the template columns.');
          const [key,label,type]=field;
          D.requireValue(typeof value==='string'||typeof value==='number'||type==='date'&&value instanceof Date,
            'Use a plain value for '+label+'.');
          if(key==='accountNumber'&&typeof value==='number')D.requireValue(Number.isSafeInteger(value)&&value<1e15,'Enter the account number as text to preserve all digits.');
          input[key]=value instanceof Date?value.toISOString().slice(0,10):String(value).trim();
        });
        if(!Object.keys(input).length)return;
        if(input.role)input.role=input.role.toUpperCase()==='HR'?'HR_ADMIN':D.adminRole(input.role);
        const profile=D.onboarding(input);
        D.requireValue(D.canAssignAccess(role,profile.role),'You cannot assign this access level.');
        const email=profile.email.toLowerCase();
        D.requireValue(!seen.has(email),'Duplicate official email.');
        seen.add(email);
        entries.push({n,profile});
      }catch(err){errors.push('Row '+n+' · '+err.message);}
    });
    D.requireValue(!errors.length,errors.slice(0,10).join(' • ')+(errors.length>10?' • and '+(errors.length-10)+' more':''));
    D.requireValue(entries.length,'Add at least one employee below the headings.');
    return entries;
  }

  if(typeof module==='object'){module.exports={template,read,columns};return;}
  let loading;
  function library(){
    if(!loading)loading=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='exceljs.min.js?v=4.4.0';
      script.onload=()=>resolve(root.ExcelJS);
      script.onerror=()=>{loading=null;reject(Error('Could not load Excel support. Try again.'));};
      document.head.append(script);
    });
    return loading;
  }

  root.loadExcelLibrary=library;
  root.openEmployeeImport=function({actor,status,reload,deliveryLabel}){
    const U=HRWorkspaceUI,e=escapeHtml;
    const modal=document.getElementById('moduleDialog');
    const active=form=>form.isConnected&&modal.open&&appState.backendUser&&currentUser().id===actor;
    const post=(path,body)=>apiRequest('/api/v1/employees/'+path,{method:'POST',body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
    const refresh=async()=>{try{await reload();renderAll();}catch{showToast('Refresh the employee list to see the latest changes.');}};
    const summary=row=>'Row '+row.n+' · '+e(row.profile.name)+' · '+e(row.profile.email)+' · '+e(accessLabels[row.profile.role]);
    function upload(){
      U.dialog('Onboard from Excel','Add one or more employees using the DRMS template.',
        '<button type="button" class="secondary-button" id="downloadEmployeeTemplate">Download Excel template</button>'+
        '<p>Fill one row per employee. See Instructions for required fields, dates and access types. Use the individual form for attachments or inventory assignments.</p>'+
        '<label>Completed workbook (.xlsx)<input type="file" name="workbook" accept=".xlsx" required></label>',
        async({workbook},form)=>{
          D.requireValue(/\.xlsx$/i.test(workbook.name),'Select an .xlsx file.');
          const rows=await read(await library(),await workbook.arrayBuffer(),appState.role);
          if(active(form))review(rows);
        },'Review employees');
      modal.querySelector('#downloadEmployeeTemplate').onclick=async ev=>{
        const btn=ev.currentTarget;
        btn.disabled=true;
        try{
          const link=document.createElement('a');
          link.href=URL.createObjectURL(new Blob([await template(await library(),appState.role)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
          link.download='DRMS-employees.xlsx';
          link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        }catch(err){if(btn.isConnected)modal.querySelector('.module-error').textContent=err.message;}
        finally{btn.disabled=false;}
      };
    }

    function review(rows){
      U.dialog('Review '+rows.length+' employee(s)','Check official emails and access. Welcome emails are sent separately.',
        '<button type="button" class="secondary-button" id="replaceWorkbook">Choose another workbook</button>'+
        rows.map(row=>'<p>'+summary(row)+'</p>').join('')+
        '<label><input type="checkbox" required> I verified these employees and their access.</label><p role="status"></p>',
        async(_,form)=>{
          form.querySelector('#replaceWorkbook').disabled=true;
          for(const [i,row] of rows.entries()){
            if(!active(form))break;
            form.querySelector('[role=status]').textContent='Creating '+(i+1)+' of '+rows.length;
            try{
              const result=await post('onboard',{profile:row.profile,sendWelcome:false});
              row.id=result.employee.id;
            }catch(err){row.error=err.message;}
          }
          if(active(form))welcome(rows);
          await refresh();
        },'Onboard all');
      modal.querySelector('#replaceWorkbook').onclick=upload;
    }

    function welcome(rows){
      const saved=rows.filter(row=>row.id);
      const eligible=saved.filter(row=>!row.delivery);
      const send=status.configured&&eligible.length;
      const body=rows.map((row,i)=>{
        if(!row.id)return '<p>'+summary(row)+' · Could not confirm creation: '+e(row.error)+'</p>';
        if(row.delivery)return '<p>'+summary(row)+' · '+e(row.delivery)+'</p>';
        return '<p><label>'+(send?'<input type="checkbox" name="recipient" value="'+i+'" '+(row.skipped?'':'checked')+'> ':'')+summary(row)+' · Not sent</label></p>';
      }).join('');
      U.dialog('Welcome emails · '+saved.length+' of '+rows.length+' onboarded',
        !saved.length?'Check the employee list before retrying failed rows.':send?'Send sign-in details to selected employees. You can also send later from Employee accounts.':
        !status.configured?'Configure email, then send from Employee accounts.':'Check delivery or resend from Employee accounts.',
        body+'<p role="status"></p>',send?async(_,form)=>{
          const selected=new FormData(form).getAll('recipient');
          D.requireValue(selected.length,'Select at least one employee.');
          rows.forEach((row,i)=>{row.skipped=!selected.includes(String(i));});
          form.querySelectorAll('input').forEach(input=>input.disabled=true);
          for(const [i,index] of selected.entries()){
            if(!active(form))break;
            const row=rows[index];
            form.querySelector('[role=status]').textContent='Sending '+(i+1)+' of '+selected.length;
            try{
              const {emailDelivery:d}=await post(encodeURIComponent(row.id)+'/welcome-email',{});
              row.delivery=deliveryLabel(d.status,d.errorCode);
            }catch(err){row.delivery='Check delivery · '+err.message;}
          }
          if(active(form))welcome(rows);
          await refresh();
        }:null,'Send welcome emails');
    }
    upload();
  };
})(globalThis);
