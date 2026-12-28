// Existing scheduler observation only. No new queue or authority.
const VALID_ID=/^[a-zA-Z0-9_.-]{1,100}$/;
export function scheduledEventTime(event) {
 const value=event?.scheduledTime;
 if(!Number.isFinite(value)||value<=0)throw new Error("invalid_scheduled_event_time");
 return new Date(value);
}
export function scheduleEvidence({now,triggerId,jobId}){
 if(!(now instanceof Date)||!Number.isFinite(now.getTime())||!VALID_ID.test(triggerId||"")||!VALID_ID.test(jobId||""))throw new Error("invalid_schedule_evidence");
 const slot=new Date(Math.floor(now.getTime()/60000)*60000).toISOString();
 return {schema:"sourcea_native_schedule_evidence_v1",source:"sourcea-loop-specialist-tick-v1",tenant:"sourcea",scheduled_at:slot,event_key:"sourcea:"+triggerId+":"+jobId+":"+slot,execution_authority:false};
}
export function ownerIntentRequired(event){
 if(!event?.event_key)return {ok:false,state:"BLOCKED",reason:"MISSING_SCHEDULE_EVIDENCE",execution_authority:false,execution_attempted:false};
 return {ok:false,schema:"sourcea_loop_review_v1",state:"BLOCKED",reason:"OWNER_INTENT_AND_GOVERNOR_PERMIT_UNCOMMISSIONED",event_key:event.event_key,tenant:"sourcea",execution_authority:false,execution_attempted:false,model_calls:0,next_action:"Source owner must resolve authenticated Founder Intent and native WorkPacket/permit before dispatch. Preserve current goal."};
}
