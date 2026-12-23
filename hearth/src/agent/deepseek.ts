// The loopback gateway is a separate, remote-billing route. Never forward
// the official API credential or a Harness account token to this endpoint.
export const magpieURL = 'http://127.0.0.1:3425/v1'
export const flash = 'deepseek-flash'
export const models = [flash, 'deepseek-v4-pro']
export const magpieModels = models.map(m => 'deepseek/' + m)
export const magpieFlash = magpieModels[0]
export async function magpieStatus() {
  try {
    const r = await fetch(magpieURL+'/models', {redirect:'error',signal:AbortSignal.timeout(4500)})
    if (!r.ok) return {available:false, message:'Magpie 返回 HTTP '+r.status+'，请检查网关设置。'}
    const v = await r.json() as {data?: {id?:string}[]}
    const registered = magpieModels.filter(id=>v.data?.some(m=>m.id===id))
    return {available:true, registered}
  } catch {
    return {available:false, message:'无法连接本机 Magpie，请启动网关并确认端口 3425。'}
  }
}
