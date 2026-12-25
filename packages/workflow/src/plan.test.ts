import {test,expect} from "vitest"
import {validate,local,schedule,checkFields,type Step} from "./plan"

const task:Step={kind:"task",title:"Artwork",offset:-1,role:null,parent:null}
test("calendar days and elapsed hours differ at the London DST boundary",()=>{
 const zone="Europe/London"
 const at=local("2030-03-31T17:00",zone)
 expect(schedule(validate([task,{...task,unit:"hours",offset:-24},{...task,anchor:0,offset:2,unit:"hours"}]),at,null,zone)).toEqual(["2030-03-30T17:00:00Z","2030-03-30T16:00:00Z","2030-03-30T19:00:00Z"])
 expect(()=>local("2030-03-31T01:30",zone)).toThrow()
 expect(()=>local("2030-10-27T01:30",zone)).toThrow()
 expect(()=>schedule(validate([{...task,anchor:"end"}]),at,null,zone)).toThrow()
})
test("validate timing, containment and implied completion independently",()=>{
 expect(()=>validate([{...task,anchor:1},{...task,anchor:0}])).toThrow()
 expect(()=>validate([{...task,kind:"milestone"},{...task,parent:0,needs:[0]}])).toThrow()
 expect(()=>validate([task,{...task,parent:0}])).toThrow()
 expect(()=>validate([task,{...task,needs:[0,0]}])).toThrow()
 expect(()=>validate([task,{...task,needs:[2]}])).toThrow()
 expect(()=>validate([{...task,anchor:1},{...task,needs:[0]}])).not.toThrow()
})
test("field keys, options and input types are enforced",()=>{
 const f={label:"Audience",type:"multiselect",options:["VIP"],key:"fa",required:true}
 expect(()=>checkFields([f],{fa:["VIP"]})).not.toThrow()
 for(const v of [{},{fa:["bad"]},{fa:"VIP"},{fa:["VIP"],other:1}])expect(()=>checkFields([f],v)).toThrow()
})
