/* ISO values remain in records/forms; text uses DD/MM/YYYY and native controls use the device locale. */
(() => {
  const months={jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12'};
  window.displayDate=HRDomain.date;
  function textDates(s){return s.replace(/\b(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?Z?)?\b/g,(all,y,m,d,t)=>`${d}/${m}/${y}${t?' '+t:''}`).replace(/\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{4})\b/gi,(all,d,m,y)=>`${d.padStart(2,'0')}/${months[m.slice(0,3).toLowerCase()]}/${y}`);}
  window.standardizeDates=function(root=document.body){
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node;
    while(node=walker.nextNode()){if(node.parentElement?.closest('script,style,textarea,input,[contenteditable]'))continue;const next=textDates(node.nodeValue);if(next!==node.nodeValue)node.nodeValue=next;}
    // Keep date-only values in ISO format for form submission and native constraints.
    root.querySelectorAll('input[placeholder="DD/MM/YYYY"]:not([type="date"])').forEach(input=>{
      const iso=HRDomain.isoDate(input.value);
      input.type='date';
      input.removeAttribute('inputmode');
      input.removeAttribute('maxlength');
      input.defaultValue=HRDomain.isoDate(input.defaultValue);
      input.value=iso;
    });
  };
  document.addEventListener('click',event=>{
    const field=event.target;
    if(!event.isTrusted||!field.matches?.('input[type="date"],input[type="month"],input[type="datetime-local"]')||field.disabled||field.readOnly)return;
    try{field.showPicker?.();}catch{/* The browser still provides its built-in picker button. */}
  });
  let pending=false;new MutationObserver(()=>{if(pending)return;pending=true;requestAnimationFrame(()=>{pending=false;standardizeDates();});}).observe(document.body,{childList:true,subtree:true,characterData:true});
  standardizeDates();
})();
