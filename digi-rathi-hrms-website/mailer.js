'use strict';

const fs = require('node:fs');
const path = require('node:path');

const logoContentId = 'drms-logo@digirathi.com';
const logo = fs.readFileSync(path.join(__dirname, 'assets', 'drms-email-logo.png'));
const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

function brandedEmail({companyName, title, greeting, intro, details = [], steps = [], action, footer, showUrl = false}) {
  const rows = details.map(([label, value]) => `<tr>
    <th scope="row" align="left" valign="top" style="padding:6px 12px 6px 14px;font-weight:600;">${escape(label)}</th>
    <td valign="top" style="padding:6px 14px 6px 0;overflow-wrap:anywhere;">${escape(value)}</td>
  </tr>`).join('');
  const detailTable = rows ? `<table width="100%" cellspacing="0" cellpadding="0" border="0" aria-label="${escape(title)} details" style="background:#efedff;border-radius:8px;font-size:15px;">${rows}</table>` : '';
  const instructions = steps.length ? `<ol style="margin:20px 0;padding-left:24px;">${steps.map(step => `<li>${escape(step)}</li>`).join('')}</ol>` : '';
  const url = escape(action.url);
  const fallback = showUrl ? `<p style="margin:9px 0 0;font-size:13px;overflow-wrap:anywhere;"><a href="${url}" style="color:#4f46d8;">${url}</a></p>` : '';
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escape(title)}</title>
</head>
<body style="margin:0;background:#f4f6fa;color:#17243b;font-family:Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f4f6fa">
    <tr><td align="center" style="padding:26px 14px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background:#fff;border:1px solid #dce3ed;border-top:4px solid #4f46d8;">
        <tr><td style="padding:24px 26px;border-bottom:1px solid #dce3ed;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
            <td style="padding-right:12px;"><img src="cid:${logoContentId}" alt="${escape(companyName)} logo" width="48" height="48" style="display:block;border:0;"></td>
            <td style="font-size:19px;font-weight:bold;line-height:24px;">${escape(companyName)}<br><span style="font-size:12px;font-weight:normal;color:#53627a;">DRMS</span></td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:26px;font-size:16px;line-height:1.55;">
          <h1 style="margin:0 0 14px;color:#4f46d8;font-size:26px;line-height:1.2;">${escape(title)}</h1>
          <p style="margin:0 0 12px;">${escape(greeting)}</p>
          <p style="margin:0 0 20px;">${escape(intro)}</p>
          ${detailTable}
          ${instructions}
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-top:18px;"><tr>
            <td bgcolor="#4f46d8" style="border-radius:6px;"><a href="${url}" style="display:inline-block;padding:12px 19px;color:#fff;text-decoration:none;font-size:15px;font-weight:bold;">${escape(action.label)}</a></td>
          </tr></table>
          ${fallback}
          <p style="margin:22px 0 0;color:#53627a;font-size:14px;">${escape(footer)}</p>
          <p style="margin:10px 0 0;">${escape(companyName)} HR Team</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return {html, attachments: [{
    filename: 'drms-logo.png',
    content: logo,
    contentType: 'image/png',
    contentDisposition: 'inline',
    cid: logoContentId
  }]};
}

function welcomeMessage({name, email, employeeId, role, temporaryPassword, websiteUrl, expiresAt, companyName = 'Digi Rathi'}) {
  const expiry = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).format(expiresAt);
  const title = 'Get set up for your first day';
  const greeting = `Hi ${name},`;
  const intro = `Welcome aboard! Your ${role} account is ready. Here’s how to get your ${companyName} DRMS account set up.`;
  const details = [['Work email', email], ['Employee ID', employeeId], ['Temporary password', temporaryPassword], ['Expires', `${expiry} IST`]];
  const steps = [
    'Open DRMS using the link below.',
    'Sign in with your work email or employee ID and the temporary password.',
    'You must set a new password before you can open your dashboard.'
  ];
  const action = {url: new URL('/first-login', websiteUrl).href, label: 'Set up my DRMS access'};
  const footer = 'Keep these details private. If you need help or did not expect this email, contact the HR team.';
  const text = [
    greeting, intro, details.map(([label, value]) => `${label}: ${value}`).join('\n'),
    steps.map((step, index) => `${index + 1}. ${step}`).join('\n'), action.url, footer, `${companyName} HR Team`
  ].join('\n\n');
  return {
    to: email,
    subject: `${name.replace(/\s+/g, ' ').trim()}, set up DRMS before your first day`,
    text,
    ...brandedEmail({companyName, title, greeting, intro, details, steps, action, footer, showUrl: true})
  };
}

const leaveNotifications = {
  LEAVE_SUBMITTED: ['Leave application received', 'We received your leave application. You can track its status in DRMS.'],
  LEAVE_REVIEW: ['Leave request awaiting review', 'A leave request is waiting for your review.'],
  LEAVE_APPROVED: ['Leave approved', 'Your leave request has been approved.'],
  LEAVE_REJECTED: ['Leave rejected', 'Your leave request has been rejected. You can review the decision in DRMS.'],
  LEAVE_CANCELLED: ['Leave cancelled', 'Your leave request has been cancelled.'],
  LEAVE_CANCELLATION_REQUESTED: ['Leave cancellation requested', 'We received your request to cancel approved leave. You can track the decision in DRMS.'],
  LEAVE_CANCELLATION_REJECTED: ['Leave cancellation declined', 'Your request to cancel approved leave has been declined.']
};

function notificationMessage({kind, name, email, websiteUrl, path: notificationPath, companyName = 'Digi Rathi', ...data}) {
  const origin = new URL(websiteUrl);
  const target = new URL(notificationPath || '/', origin);
  if (target.origin !== origin.origin || target.pathname !== '/') throw Error('Invalid notification link.');
  const period = data.year && data.month ? new Date(Date.UTC(data.year, data.month - 1, 1))
    .toLocaleDateString('en-GB', {month: 'long', year: 'numeric', timeZone: 'UTC'}) : '';
  const greeting = `Hi ${name},`;
  const action = {url: target.href, label: 'Open DRMS'};
  const footer = 'Sign in with your own DRMS account to see the full details.';
  let title, intro;
  let details = period ? [['Period', period]] : [];
  if (kind === 'PAYSLIP_READY') {
    title = 'Your salary slip is ready';
    intro = 'Your finalized salary slip is available. Sign in to view or print it.';
    action.label = 'View salary slip';
  } else if (kind === 'CLOCK_IN_REMINDER') {
    title = data.title;
    intro = data.message;
    details = [['Shift date',data.day.split('-').reverse().join('/')]];
    action.label = 'Open clock-in card';
  } else if (kind === 'ATTENDANCE_REMINDER') {
    title = 'Review your attendance before payroll is finalized';
    intro = 'Please check your attendance, missing punches and leave records. Submit any corrections before your salary slip is finalized.';
    action.label = 'Review attendance';
  } else {
    if (kind === 'LEAVE_DECISION') {
      const outcomes = {
        LEAVE_APPROVED: 'Leave approved',
        LEAVE_REJECTED: 'Leave rejected',
        LEAVE_CANCELLED: 'Leave cancellation approved',
        LEAVE_CANCELLATION_REJECTED: 'Leave cancellation declined'
      };
      if (!Object.hasOwn(outcomes, data.outcome)) throw Error('Unknown leave decision.');
      title = outcomes[data.outcome];
      intro = 'The review is complete. No further action is needed.';
    } else {
      if (!Object.hasOwn(leaveNotifications, kind)) throw Error('Unknown notification type.');
      [title, intro] = leaveNotifications[kind];
    }
    if (kind === 'LEAVE_REVIEW' && data.requestStatus === 'CANCELLATION_REQUESTED') {
      title = 'Leave cancellation awaiting review';
      intro = 'A request to cancel approved leave is waiting for your review.';
    }
    const format = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date.split('-').reverse().join('/') : '—';
    details = [
      ['Employee', data.employeeName || name],
      ['Leave type', data.leaveName || 'Leave'],
      ['Dates', `${format(data.startDate)} – ${format(data.endDate)}`],
      ['Duration', `${data.days} ${Number(data.days) === 1 ? 'day' : 'days'}`]
    ];
    if (data.reviewerName) details.push(['Reviewed by', data.reviewerName]);
    if (kind === 'LEAVE_REVIEW' && data.alreadyHandled) {
      title = data.requestStatus === 'CANCELLATION_REQUESTED' ? 'Leave cancellation submitted' : 'Leave request submitted';
      intro = 'This request has already been processed. Open DRMS to see its current status.';
    }
    action.label = kind === 'LEAVE_REVIEW' && !data.alreadyHandled ? 'Review request' : 'View leave request';
  }
  const text = [
    greeting, title, intro, details.map(([label, value]) => `${label}: ${value}`).join('\n'),
    `${action.label}: ${target.href}`, footer, `${companyName} HR Team`
  ].filter(Boolean).join('\n\n');
  return {
    to: email,
    subject: `${title}${period ? ' · ' + period : ''} — ${companyName}`,
    text,
    ...brandedEmail({companyName, title, greeting, intro, details, action, footer}),
    ...(data.messageId ? {messageId: `<${data.messageId}@hrms.local>`} : {})
  };
}

function recoveryMessage({email, name, resetUrl, websiteUrl, companyName}) {
  const target = new URL(resetUrl);
  const origin = new URL(websiteUrl);
  if (target.origin !== origin.origin || target.pathname !== '/' || !target.searchParams.has('token')) throw Error('Invalid recovery link.');
  const title = 'Reset your DRMS password';
  const greeting = name ? `Hi ${name},` : 'Hello,';
  const intro = 'A password reset was requested for your DRMS account. Use the single-use link within 30 minutes.';
  const footer = 'If you did not request a reset, you can ignore this email.';
  const action = {url: target.href, label: 'Set a new password'};
  const text = [greeting, intro, target.href, footer, `${companyName} HR Team`].join('\n\n');
  return {to: email, subject: `${title} — ${companyName}`, text, ...brandedEmail({companyName, title, greeting, intro, action, footer})};
}

function createMailer({env=process.env,transport}={}){
  const from=String(env.SMTP_USER||'').trim(),rawUrl=String(env.HRMS_PUBLIC_URL||'').trim(),companyName=String(env.HRMS_COMPANY_NAME||'Digi Rathi').trim().slice(0,100);let url;
  try{url=new URL(rawUrl);if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/'||['localhost','127.0.0.1','[::1]','0.0.0.0'].includes(url.hostname)||url.hostname.endsWith('.example')||url.hostname.endsWith('.invalid'))url=null;}catch{}
  const reasons=[];if(!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from))reasons.push('Set SMTP_USER to the Gmail or Google Workspace sender address.');if(!String(env.SMTP_PASSWORD||'').trim())reasons.push('Set SMTP_PASSWORD in the private server environment to the sender account’s Google app password.');if(!url)reasons.push('Set HRMS_PUBLIC_URL to the root website URL employees can reach.');
  let sender=transport;
  function status(){return {configured:reasons.length===0,sender:from||null,websiteUrl:url?.href||null,issues:[...reasons]};}
  async function send(values,build){if(reasons.length)throw Object.assign(new Error('Email delivery is not configured.'),{code:'MAIL_NOT_CONFIGURED'});sender||=require('nodemailer').createTransport({host:'smtp.gmail.com',port:465,secure:true,auth:{user:from,pass:String(env.SMTP_PASSWORD).replace(/\s/g,'')},tls:{minVersion:'TLSv1.2',rejectUnauthorized:true},connectionTimeout:8000,greetingTimeout:8000,socketTimeout:8000,logger:false,debug:false,disableFileAccess:true,disableUrlAccess:true});const message=build({...values,websiteUrl:url.href,companyName});const result=await sender.sendMail({...message,from:{name:companyName+' HRMS',address:from},envelope:{from,to:[values.email]}});if(!result.accepted?.some(x=>String(x).toLowerCase()===values.email.toLowerCase())||result.rejected?.length)throw Object.assign(new Error('The recipient was not accepted.'),{code:'RECIPIENT_REJECTED'});return {messageId:result.messageId||null};}
  return {status,publicOrigin:url?.origin||null,sendWelcome:values=>send(values,welcomeMessage),sendNotification:values=>send(values,notificationMessage),sendRecovery:values=>send(values,recoveryMessage)};
}

function loadMailEnvironment(){const file=path.join(__dirname,'.env.local');if(fs.existsSync(file))process.loadEnvFile(file);}
module.exports={createMailer,welcomeMessage,notificationMessage,loadMailEnvironment};
