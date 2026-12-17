const {test}=require('node:test'),assert=require('node:assert/strict'),{createMailer,welcomeMessage,notificationMessage}=require('../mailer');
const env={SMTP_USER:'sender@example.test',SMTP_PASSWORD:'fake-app-password',HRMS_PUBLIC_URL:'https://hrms.company.test/'};
test('welcome email contains recipient-specific ID, temporary password, website and password-change instructions',()=>{const m=welcomeMessage({name:'Akash <script>',email:'employee@example.test',employeeId:'DR-001',role:'HR Admin',temporaryPassword:'Temporary!1234567890',websiteUrl:env.HRMS_PUBLIC_URL,expiresAt:Date.parse('2026-10-20T10:00:00Z')});for(const value of ['DR-001','Temporary!1234567890','https://hrms.company.test/','HR Admin','20/10/2026'])assert.ok(m.text.includes(value),value);assert.ok(m.html.includes('Akash &lt;script&gt;'));assert.ok(!m.html.includes('<script>'));assert.match(m.text,/must set a new password/);});
test('welcome mail uses the first-day template and sends only the inline logo to the onboarded address',async()=>{
  let captured;
  const mailer=createMailer({env,transport:{async sendMail(message){
    captured=message;
    return {accepted:['employee@example.test'],rejected:[],messageId:'fixture'};
  }}});
  assert.equal(mailer.status().configured,true);
  await mailer.sendWelcome({
    name:'Test',email:'employee@example.test',employeeId:'EMP-TEST',role:'Employee',
    temporaryPassword:'Temporary!1234567890',expiresAt:Date.now()+86400000
  });
  assert.equal(captured.from.address,env.SMTP_USER);
  assert.equal(captured.to,'employee@example.test');
  assert.deepEqual(captured.envelope.to,['employee@example.test']);
  assert.equal(captured.bcc,undefined);
  assert.equal(captured.subject,'Test, set up DRMS before your first day');
  assert.match(captured.html,/Set up my DRMS access/);
  for(const body of [captured.text,captured.html])assert.ok(body.includes('https://hrms.company.test/first-login'));
  assertBrand(captured);
  assert.equal(JSON.stringify(mailer.status()).includes(env.SMTP_PASSWORD),false);
});
test('missing configuration, localhost URLs and recipient rejection cannot claim delivery',async()=>{for(const config of [{},{...env,SMTP_PASSWORD:''},{...env,HRMS_PUBLIC_URL:'http://127.0.0.1:4174/'}]){const m=createMailer({env:config});assert.equal(m.status().configured,false);await assert.rejects(m.sendWelcome({}),/not configured/);}const mailer=createMailer({env,transport:{async sendMail(){return {accepted:[],rejected:['employee@example.test']};}}});await assert.rejects(mailer.sendWelcome({name:'Test',email:'employee@example.test',employeeId:'E1',role:'Employee',temporaryPassword:'Temporary!1234567890',expiresAt:Date.now()+86400000}),/not accepted/);});

function assertBrand(message){
  assert.equal(message.attachments.length,1);
  const [logo]=message.attachments;
  assert.equal(logo.contentDisposition,'inline');
  assert.equal(logo.contentType,'image/png');
  assert.equal(logo.content.subarray(1,4).toString(),'PNG');
  const logoPosition=message.html.indexOf('src="cid:'+logo.cid+'"');
  assert.ok(logoPosition>=0&&logoPosition<message.html.indexOf('<h1'));
  assert.match(message.html,/bgcolor="#4f46d8"/);
}

test('all employee notifications and password recovery share the branded layout',async()=>{
  const values={name:'Recipient',email:'employee@example.test',websiteUrl:env.HRMS_PUBLIC_URL,
    employeeName:'Requesting Employee',startDate:'2026-10-21',endDate:'2026-10-21',days:1,year:2026,month:10};
  const leaveEvents={
    LEAVE_SUBMITTED:'Leave application received',
    LEAVE_REVIEW:'Leave request awaiting review',
    LEAVE_APPROVED:'Leave approved',
    LEAVE_REJECTED:'Leave rejected',
    LEAVE_CANCELLED:'Leave cancelled',
    LEAVE_CANCELLATION_REQUESTED:'Leave cancellation requested',
    LEAVE_CANCELLATION_REJECTED:'Leave cancellation declined'
  };
  for(const [kind,title] of Object.entries(leaveEvents)){
    const message=notificationMessage({...values,year:null,month:null,kind,path:'/?view=leave'});
    assertBrand(message);
    assert.ok(message.subject.startsWith(title));
    assert.ok(message.html.includes('Hi Recipient,'));
    assert.ok(message.html.includes('Requesting Employee'));
    assert.match(message.text,/21\/10\/2026/);
  }
  const review=notificationMessage({...values,kind:'LEAVE_REVIEW',requestStatus:'CANCELLATION_REQUESTED'});
  assert.match(review.subject,/Leave cancellation awaiting review/);
  for(const [kind,label] of [['PAYSLIP_READY','View salary slip'],['ATTENDANCE_REMINDER','Review attendance']]){
    const message=notificationMessage({...values,kind,path:'/?view=payroll'});
    assertBrand(message);
    assert.ok(message.html.includes(label));
    assert.match(message.text,/October 2026/);
  }
  const mailer=createMailer({env,transport:{async sendMail(message){
    assertBrand(message);
    assert.match(message.html,/Set a new password/);
    assert.match(message.text,/single-use link within 30 minutes/);
    return {accepted:[values.email]};
  }}});
  await mailer.sendRecovery({...values,resetUrl:new URL('/?token=fixture',values.websiteUrl).href});
  await assert.rejects(mailer.sendRecovery({...values,resetUrl:'https://evil.example/?token=fixture'}),/Invalid recovery link/);
});

test('Decision emails use DRMS branding and omit private notes for every reviewer',()=>{
  const values={websiteUrl:env.HRMS_PUBLIC_URL,name:'Reviewer',employeeName:'Employee',reviewerName:'HR <Admin>',reason:'Private reason',decision_note:'Private decision',path:'/?view=leave'};
  for(const [outcome,title] of Object.entries({LEAVE_APPROVED:'Leave approved',LEAVE_REJECTED:'Leave rejected',LEAVE_CANCELLED:'Leave cancellation approved',LEAVE_CANCELLATION_REJECTED:'Leave cancellation declined'})){
    const m=notificationMessage({...values,kind:'LEAVE_DECISION',outcome});
    assertBrand(m);
    assert.ok(m.subject.startsWith(title));
    assert.match(m.html,/HR &lt;Admin&gt;/);
    assert.doesNotMatch(m.text+m.html,/Private|Your leave request/);
  }
  const receipt=notificationMessage({...values,kind:'LEAVE_REVIEW',alreadyHandled:true});
  assert.match(receipt.subject,/Leave request submitted/);
  assert.doesNotMatch(receipt.html,/Review request|waiting for your review/);
});
