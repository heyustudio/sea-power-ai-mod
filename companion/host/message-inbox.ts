import type {Context} from '@earendil-works/chord/context';
import {InboxDoc,LiveDoc,type Conversation,type ConversationId,type Harness,type InboxItem,type SubmissionId} from '@earendil-works/pi-durable';
import type {MessageMode} from '../shared/chat.ts';

const messageKind='commander.message';
type Sender=ConversationId|'operator';
export type MessageOptions={mode?:MessageMode;replaces_submission?:number};
export type OutgoingMessage=MessageOptions & {senderId:Sender;mode:MessageMode};
export class ReplacementError extends Error {
  readonly status:'already_placed'|'not_pending'|'invalid_replacement'|'request_id_conflict';
  constructor(status:ReplacementError['status'],message:string){super(message);this.status=status;}
}

function metadata(item:Readonly<InboxItem>){
  if(item.mode==='write'||item.entry?.kind!==messageKind)return;
  const data=item.entry.data;
  if(data&&typeof data==='object'&&!Array.isArray(data))return data;
}

/** Pi's inbox, rather than a second delivery queue, owns placement and ordering. */
export async function admitMessage(harness:Harness,c:Conversation,request:string,text:string,sender:string,at:number,options:OutgoingMessage,context:Context){
  const {senderId,replaces_submission:original,mode}=options;
  const prefix=`commander-message/${senderId}/`,requestId=prefix+request;
  const whenBusy=mode==='steer'?'steer':'followUp';
  const entry={kind:messageKind,data:{sender,sender_id:senderId,sent_simulation_s:at,mode,...(original===undefined?{}:{replaces_submission:original})}};
  const ticket=await c.commit(async tx=>{
    const existing=await tx.submissionByRequest(c.id,requestId);
    if(existing){
      if(existing.status==='unanswered'&&existing.entry==null)throw new ReplacementError('not_pending','The earlier message was not delivered. Send a new message if it is still needed.');
      const placed=existing.entry==null?undefined:await tx.entry(existing.entry);
      const queued=existing.status==='queued'?(await tx.doc(InboxDoc,c.id)).items.find(item=>item.id===existing.id):undefined;
      const input=placed?.model?.[0];
      const content=input?.role==='user'?input.content:queued&&queued.mode!=='write'?queued.content:undefined;
      const data=placed?.data??(queued&&metadata(queued));
      if(content!==text||!data||typeof data!=='object'||Array.isArray(data)||data.mode!==mode||data.replaces_submission!==original)
        throw new ReplacementError('request_id_conflict','This request ID already belongs to a different message.');
      return {id:existing.id,duplicate:true};
    }
    const draft={type:'input',requestId,content:text,entry,whenBusy} as const;
    if(original===undefined)return {id:await c.submit(tx,draft),duplicate:false};

    const old=await tx.submission(original as SubmissionId);
    if(!old||old.conversationId!==c.id||!old.requestId?.startsWith(prefix))throw new ReplacementError('invalid_replacement','Only your own pending message to this recipient can be replaced.');
    if(old.entry!=null)throw new ReplacementError('already_placed','Already placed. Send a new message to correct it.');
    if(old.status!=='queued')throw new ReplacementError('not_pending','That message is no longer pending.');
    const inbox=await tx.doc(InboxDoc,c.id);
    const slot=inbox.items.findIndex(item=>item.id===old.id&&metadata(item)?.sender_id===senderId);
    if(slot<0)throw new ReplacementError('not_pending','That message is no longer pending.');
    // Remove before admission so even an idle boundary cannot place the obsolete input.
    // Both the withdrawal and the replacement roll back if this commit fails.
    inbox.items.splice(slot,1);
    const id=await c.submit(tx,draft);
    const appended=inbox.items.findIndex(item=>item.id===id);
    if(appended>slot){
      inbox.items.splice(appended,1);
      inbox.items.splice(slot,0,{id,content:text,entry,mode:whenBusy});
    }
    tx.settleSubmission(old.id,{status:'unanswered',reason:'superseded',detail:{by:id}});
    return {id,duplicate:false};
  },context);
  const submitted=await harness.submission(ticket.id,context);
  if(!submitted)throw Error('Admitted message is unavailable');
  return {submitted,duplicate:ticket.duplicate};
}

export async function pendingMessages(harness:Harness,sender:Sender,recipients:readonly {id:ConversationId;name:string}[],context:Context){
  const lists=await Promise.all(recipients.map(async recipient=>{
    const inbox=await harness.snapshot(InboxDoc,recipient.id,context);
    return (inbox?.items??[]).flatMap(item=>{
      const meta=metadata(item);
      if(meta?.sender_id!==sender||item.mode==='write'||typeof item.content!=='string')return [];
      const start=sender==='operator'?0:`From ${meta.sender}: `.length;
      return [{submission:item.id,to:recipient.name,mode:meta.mode,sent_simulation_s:meta.sent_simulation_s,
        preview:item.content.slice(start,start+160)}];
    });
  }));
  return lists.flat();
}

/** Recover feed watchers before resuming the scheduler, without submitting any messages again. */
export function outstandingMessages(c:Conversation,context:Context){
  return c.commit(async tx=>{
    const inbox=await tx.doc(InboxDoc,c.id),live=await tx.doc(LiveDoc,c.id);
    const messages=inbox.items.filter(item=>metadata(item)).map(item=>({id:item.id,placed:false}));
    for(const id of live.run?.inputs??[]){
      const record=await tx.submission(id);
      if(record?.requestId?.startsWith('commander-message/'))messages.push({id,placed:true});
    }
    return messages;
  },context);
}
