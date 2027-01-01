// Immutable fv1 positions. Change the key when changing targets.
export const targets=[[2589,40],[2318,20],[2770,20],[2771,20],[10940,20],[10939,4],[10978,6],[11084,2],[2997,6],[4305,10],[4233,2],[2450,2],[3355,2],[3356,2,3,4],[3369,2],[3819,2],[4357,2],[4625,2],[8831,2],[8836,2],[8839,2],[8845,2],[8846,2,3],[13463,2,3],[13464,2,3],[13466,2]]
export const keys=targets.flatMap(([id,...ns])=>ns.map(n=>[id,n]))
const byId=new Map(targets.map(([id,...ns])=>[id,ns]))
export function collect(map,id,levels){
 const ns=byId.get(id)
 if(!ns)return
 const values=new Map()
 let i=0,n=0,total=0,last=0
 for(const [p,q] of levels){
  if(!Number.isSafeInteger(p)||p<=last||typeof q!=='bigint'||q<=0n)return
  last=p
  const end=n+Number(q>40n?40n:q)
  while(i<ns.length&&ns[i]<=end){
   const cost=total+p*(ns[i]-n)
   if(Number.isSafeInteger(cost))values.set(ns[i],cost)
   i++
  }
  if(i===ns.length)break
  total+=p*(end-n);n=end
 }
 map.set(id,values)
}
export function commitBody(body,items,feeds){
 const fv1=keys.map(([id,n])=>{
  const row=items.find(r=>r.id===id)
  if(row?.status!=='OK'||!(row.pricedQuantity>=n))return null
  const feed=feeds.find(f=>f.meta.kind===row.feed&&f.meta.at===row.at&&f.meta.status===200)
  return feed?.lotCosts?.get(id)?.get(n)??null
 })
 if(!fv1.some(x=>x!==null))return body
 const out={...body,fv1}
 return body.items&&Buffer.byteLength(JSON.stringify(out))>1500000?body:out
}
