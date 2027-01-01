/* Gymlogg bodyweight: calendar-day averages of actual distinct-date logs.
 * No generated raw weigh-ins, no interpolation, no data mutation. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.GymloggBodyWeight=api;
})(globalThis,function(){
  'use strict';
  const DAY=86400000;
  function day(date){
    if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
    const t=Date.parse(date+'T00:00:00Z');
    return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===date?t/DAY:null;
  }
  const key=d=>new Date(d*DAY).toISOString().slice(0,10);
  function monthStart(end,months){
    const d=new Date(end*DAY),original=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-months);
    const last=new Date(+d);last.setUTCMonth(last.getUTCMonth()+1);last.setUTCDate(0);d.setUTCDate(Math.min(original,last.getUTCDate()));
    return +d/DAY;
  }
  function summarize(entries,now,months=1){
    const today=day(now);
    if(today===null)throw new TypeError('Invalid calendar date');
    const distinct=new Map();
    for(const entry of Array.isArray(entries)?entries:[]){
      const d=day(entry?.date);
      if(d!==null&&d<=today&&Number.isFinite(entry.weight)&&entry.weight>=10&&entry.weight<=500)
        distinct.set(d,{id:entry.id,date:entry.date,day:d,weight:entry.weight});
    }
    const all=[...distinct.values()].sort((a,b)=>a.day-b.day);
    const firstDay=months==='week'?today-6:months===0?all[0]?.day??today:monthStart(today,[1,3,6].includes(months)?months:1);
    const rows=all.filter(r=>r.day>=firstDay);
    function average(end){
      let sum=0,count=0;
      for(let d=end-6;d<=end;d++){const row=distinct.get(d);if(row){sum+=row.weight;count++;}}
      return {from:key(end-6),to:key(end),count,value:count>0?sum/count:null};
    }
    const current=average(today),previous=average(today-7);
    const change=current.value!==null&&previous.value!==null?current.value-previous.value:null;
    const changePct=change!==null&&previous.value>0?change/previous.value*100:null;
    // Averages use all available distinct dates in each seven-day window.
    // The rolling trend is evaluated only on actual dates; earlier measurements
    // within the trailing window count, even outside the chart period. Break the
    // average line across gaps >7 days (no invented trend in empty windows).
    let segment=0,last=null;const trend=[];
    for(const row of rows){
      const metric=average(row.day);
      if(metric.value===null){last=null;continue;}
      if(last===null||row.day-last>7)segment++;
      trend.push({day:row.day,date:row.date,value:metric.value,count:metric.count,segment});
      last=row.day;
    }
    // Connect actual weigh-ins at their real dates across gaps; there are no
    // intermediate samples, and no synthetic observations in the statistics.
    const raw=rows.map(r=>({...r,value:r.weight,segment:0}));
    return {all,rows,raw,trend,current,previous,change,changePct,latest:all.at(-1)||null,from:firstDay,to:today,fromDate:key(firstDay),toDate:now,
      first:rows[0]||null,last:rows.at(-1)||null,periodChange:rows.length>=2?rows.at(-1).weight-rows[0].weight:null};
  }
  // Bounded drawing only. Statistics/selection retain all original points.
  function sample(points,limit=120){
    if(points.length<=limit)return points;
    const groups=Math.max(1,Math.floor((limit-2)/2)),interior=points.length-2,out=[points[0]];
    for(let i=0;i<groups;i++){
      const lo=1+Math.floor(i*interior/groups),hi=1+Math.floor((i+1)*interior/groups);
      if(lo>=hi)continue;
      let min=lo,max=lo;for(let j=lo+1;j<hi;j++){if(points[j].value<points[min].value)min=j;if(points[j].value>points[max].value)max=j;}
      for(const j of [...new Set([min,max])].sort((a,b)=>a-b))out.push(points[j]);
    }
    out.push(points.at(-1));return out;
  }
  return Object.freeze({summarize,sample,day,key,monthStart});
});
