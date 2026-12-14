const inactive=c=>/^(cancell?ed|not entered)$/i.test(c.status);
const finding=(c,title,note,phrase="",kind="warn")=>({number:c.number,title,note,phrase,kind});
export function statuses(set) {
  const out=[];
  for(const c of set) {
    const {status,edits,rawStatus,text}=c;
    if (!status || /^allow/i.test(status)) {
      out.push(finding(c,rawStatus?"Check status":"Missing status",rawStatus?
        "“("+rawStatus+")” is outside the recognized amendment statuses.":"Add a parenthesized status after the number.",rawStatus?"("+rawStatus+")":"","error"));
      continue;
    }
    const amended=status==="Currently Amended" || /currently amended/i.test(rawStatus||"");
    const plain=["Original","Previously Presented","New"].includes(status);
    if(inactive(c) && (text.trim() || edits.length))
      out.push(finding(c,"Text after status","Only the number and status are expected here.",text.slice(0,55),"error"));
    if(!inactive(c) && !text.trim())
      out.push(finding(c,"Missing claim text","Check the text following the status.","","error"));
    if(amended && !edits.length) out.push(finding(c,"No marked edits","This claim is marked as amended but has no additions or deletions."));
    if(plain && edits.length) out.push(finding(c,"Edits in ("+status+")","Review the status or remove the change markings.",edits[0].text.trim()));
  }
  return out;
}
export function changes(set) {
  return set.flatMap(c=>c.edits.map(e=>finding(c,e.type==="ins"?"Added":"Deleted",e.text.trim()?"": "Whitespace change",e.text.trim(),e.type)));
}
// A conservative English-language review aid. End a candidate at a common
// connector/verb instead of consuming the next noun phrase in the sentence.
const breaks=new Set(("a an the said of to for in on from at by through with within without about as "+ 
  "across onto into along around toward towards beyond above below before after over under between and or "+ 
  "when while then if that which wherein where such based according configured capable adapted coupled connected "+ 
  "arranged disposed positioned associated mounted attached having fixed movable located using including "+ 
  "comprises comprise comprising includes include contains containing is are being was has have further "+ 
  "generates receives determines detects selects stores moves controls causes passes reaches falls provides "+ 
  "responsive corresponding relative via indexed generated selected affixed used").split(/\s+/));
const singular=t=>t.toLowerCase().replace(/ies$/,"y").replace(/([^s])s$/,"$1");
function mentions(s) {
  const result=[];
  for(const match of s.matchAll(/\b(a plurality of|one or more|at least one|an|a|the|said)\s+/gi)) {
    const words=[];
    const rest=s.slice(match.index+match[0].length);
    if (/^(the|said)$/i.test(match[1]) && /^(?:(?:preceding|previous|foregoing|above|earlier)\s+)?claims?\b/i.test(rest)) continue;
    for(const word of rest.split(/\s+/,6)){
      const term=word.match(/^[a-z][\w-]*/i)?.[0];
      if(!term || breaks.has(term.toLowerCase()))break;
      words.push(term);
      if(term!==word)break;
    }
    if(!words.length)continue;
    const phrase=words.join(" "), article=match[1];
    result.push({definite:/^(the|said)$/i.test(article),term:singular(phrase),phrase:article+" "+phrase,at:match.index});
  }
  return result;
}
export function basis(set) {
  const byClaim=new Map(), issues=[];
  for(const c of set) {
    if(inactive(c))continue;
    const {parents}=references(c);
    // A reference should work under every alternative dependency.
    const inherited=parents.map(p=>byClaim.get(p)||new Set());
    const available=new Set([...(inherited[0]||[])].filter(t=>inherited.every(a=>a.has(t))));
    const introduced=new Set(),reported=new Set();
    const text=c.text.replace(/\s+/g," ");
    for(const m of mentions(text)){
      const {term,phrase,at}=m;
      let title="";
      if(m.definite) {
        const preamble=at===0 && /^(?:of|according to|as (?:in|recited in|claimed in))\b/i.test(text.slice(phrase.length).trim()) &&
          (parents.length || /\b(?:(?:preceding|previous|foregoing|above)\s+)?claims?\b/i.test(text.split(/\bwherein\b/i)[0]));
        // "the processor drives" has basis in "a processor": the candidate may run into a verb.
        const words=term.split(" "), known=t=>available.has(t) || [...available].some(a=>a.endsWith(" "+t));
        const basisFound=words.some((_,i)=>known(words.slice(0,words.length-i).map(singular).join(" ")));
        if(!preamble && !basisFound) title="Check antecedent";
      } else {
        if(introduced.has(term))title="Repeated introduction";
        introduced.add(term);available.add(term);
      }
      if(!title || reported.has(title+term))continue;
      reported.add(title+term);
      const note=(at>32?"…":"")+text.slice(Math.max(0,at-32),at+phrase.length+36)+(at+phrase.length+36<text.length?"…":"");
      issues.push({...finding(c,title,note,phrase),occurrence:m.definite?0:1});
    }
    byClaim.set(c.number,available);
  }
  return issues;
}
// Read the accepted preamble, without treating later references in a limitation
// as new parents. Retain the wording so disjunctive and cumulative lists differ.
export function references(c) {
  if(inactive(c)) return {parents:[],phrase:""};
  const head=c.text.split(/\bwherein\b/i)[0].replace(/\s+/g," ");
  const relative=head.match(/\b(?:(?:any(?: one)?|one|either|each|all) of (?:the )?|any |the )(?:preceding|previous|foregoing|above) claims?\b/i);
  if(relative)return {parents:[],phrase:relative[0],unclear:true,relative:true};
  const match=head.match(/\b(?:(?:any(?: one)?|one|either|each) of (?:the )?)?claims? (\d{1,5}\b(?:\s*(?:,\s*(?:(?:and|or)\s+)?|[-–—]|\bthrough\b|\bto\b|\bor\b|\band(?:\/or)?\b)\s*(?:claims?\s+)?\d{1,5}\b)*)/i);
  if(!match) return {parents:[],phrase:"",unclear:/\b(?:preceding|previous|foregoing) claims?\b/i.test(head)};
  const parents=new Set(), phrase=match[0];
  let unclear=false;
  for(const m of match[1].matchAll(/(\d+)(?:\s*(?:[-–—]|through|to)\s*(\d+))?/gi)){
    const a=Number(m[1]), b=Number(m[2]||a);
    if(b<a || b-a>1000) {unclear=true;continue;}
    for(let n=a;n<=b;n++)parents.add(n);
  }
  const alternative=/\b(?:or|any|either)\b|\bone of\b/i.test(phrase) && !/\band\/or\b|\beach\b/i.test(phrase);
  return {parents:[...parents],phrase,alternative,unclear};
}
export function dependencies(set,{full=true}={}) {
  const out=[], nodes=set.map(c=>({...c,...references(c)})), lookup=new Map(nodes.map(c=>[c.number,c]));
  let last=full?0:null;
  for(const c of nodes) {
    const {number:n,parents,phrase}=c;
    if(last!=null && n>last+1){
      const gap=n===last+2?String(last+1):(last+1)+"–"+(n-1);
      out.push(finding(c,"Numbering gap","Missing before this claim: "+gap+".","","error"));
    }
    if(last!=null && n<=last) out.push(finding(c,"Repeated or out-of-order number","Review the sequence at claim "+n+".","","error"));
    last=Math.max(last||0,n);
    if(c.unclear) out.push(finding(c,"Check the parent numbers","The dependency could not be resolved from this wording.",phrase));
    for(const p of parents) {
      const parent=lookup.get(p);
      if(p>=n) out.push(finding(c,"Forward or self-reference","Claim "+p+" does not precede this claim.",phrase,"error"));
      else if(!parent) out.push(finding(c,"Parent not found","Claim "+p+" is absent from the listing.",phrase,"error"));
      else if(inactive(parent)) out.push(finding(c,"Inactive parent","Claim "+p+" is marked ("+parent.status+").",phrase,"error"));
      else if(parent.status==="Withdrawn") out.push(finding(c,"Withdrawn parent","Check the status of claim "+p+".",phrase));
    }
    if(parents.length<2)continue;
    if(!c.alternative) out.push(finding(c,"Check alternative wording","The reference appears to require several parents together.",phrase));
    const pending=parents.slice(), seen=new Set([n]);
    while(pending.length){
      const at=pending.pop(), parent=lookup.get(at);
      if(!parent || seen.has(at))continue;
      seen.add(at);
      if(parent.parents.length>1){
        out.push(finding(c,"Multiple-dependent chain","Claim "+at+" is itself multiple dependent, directly or through an intermediate claim.",phrase,"error"));
        break;
      }
      pending.push(...parent.parents);
    }
  }
  return out;
}
export function tree(set) {
  const roots=[], byNumber=new Map();
  for(const c of set) {
    const node={...c,...references(c),children:[]};
    // One visual position per claim. Show all references on the row.
    const parent=node.parents.map(n=>byNumber.get(n)).find(p=>p && p.number<c.number && !inactive(p));
    if(parent)parent.children.push(node);else roots.push(node);
    byNumber.set(c.number,node);
  }
  return roots;
}

// Suggestions only. A medium referenced inside another claim is not the claimed article.
export function mediumOpening(c) {
  if(inactive(c) || c.status==="Withdrawn")return null;
  const match=c.text.match(/^(a\s+(?:tangible(?:,\s*|\s+))?)((?:(?:computer|machine)[\s\u2010\u2011-]+readable\s+(?:storage\s+)?|storage\s+)medi(?:um|a)|computer\s+program\s+product)\b/i);
  return match && {prefix:match[1],phrase:match[2]};
}
export function grammar(set) {
  const out=[];
  for(const c of set) {
    if(inactive(c) || !c.text.trim())continue;
    const medium=mediumOpening(c);
    if(medium)out.push({...finding(c,"Consider “non-transitory”","Check support and intended scope before inserting this qualifier.",medium.phrase,"suggest"),amendable:true});
    for(const m of c.text.matchAll(/\b(the|a|an|in|to|of|and|or|for|is|are|wherein|said|comprising)\s+\1\b/gi))
      out.push(finding(c,"Repeated word","Check whether both words are needed.",m[0]));
    for(const m of c.text.matchAll(/\b(?:a\s+(?:electronic|optical|electrical|input|output|image|array|apparatus|element|actuator|encoder|antenna|interface|axis|object)|an\s+(?:system|device|method|controller|unit|user|processor|medium|module|sensor|machine|computer|circuit))\b/gi))
      out.push(finding(c,"Check the article","Check “a” or “an” against the next sound.",m[0]));
    if(!/[.。]$/.test(c.text.trim())) out.push(finding(c,"Check ending","The claim does not end with a period.",c.text.trim().slice(-38)));
  }
  return out;
}
