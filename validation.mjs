export function requireValue(ok,message,status=400) {
  if (!ok) throw Object.assign(new Error(message),{status});
}
export function clean(value,max,optional=false) {
  requireValue(typeof value==='string' && value.length<=max && (optional || value.trim()),'Eingaben oder Dateigrösse prüfen.');
  return value.trim();
}
export function fileName(value) {
  const f=clean(value,260);
  requireValue(!/[\\:\x00-\x1f]/.test(f) && f.split('/').every(x=>x && !x.startsWith('.') && !x.endsWith('.') && !x.endsWith(' ')), 'Ungültiger Dateipfad.');
  return f;
}

export function mutate(source, { fault, before, after }) {
  if (!fault || typeof before !== 'string' || !before || typeof after !== 'string'
      || before === after || source.split(before).length !== 2) {
    throw new Error('Mutation must change exactly one unique snippet: ' + fault);
  }
  return source.replace(before, () => after);
}

const string = {type:'string'};
const object = properties => ({type:'object', properties, required:Object.keys(properties), additionalProperties:false});
export const schema = object({
  destination:string,
  test:string, review:string,
  mutations:{type:'array', items:object({fault:string, before:string, after:string})}
});

