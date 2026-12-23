// Same byte framing as the Node adapter's dataVersion. This checks the static
// client's actual CSV bytes, not an echo of the server's claimed version.
export const CSV_PATHS = ['./data/character.csv','./data/passive.csv','./data/passive_type.csv','./data/form.csv','./data/skill.csv','./data/animation.csv','./data/effect.csv','./data/battle_effect.csv','./data/power_rule.csv','./data/element.csv','./data/element_effectiveness.csv','./data/species.csv','./data/equipment.csv','./data/individual.csv','./data/team.csv','./data/gene_assist.csv','./data/learnset.csv'];
export async function csvDataVersion(read, subtle = globalThis.crypto.subtle) {
  const encoder = new TextEncoder(), chunks = [];
  for (const path of CSV_PATHS) {
    const bytes = new Uint8Array(await read(path));
    chunks.push(encoder.encode(JSON.stringify([path, bytes.length])), bytes);
  }
  const all = new Uint8Array(chunks.reduce((n,b)=>n+b.length,0));let offset=0;
  for (const bytes of chunks) { all.set(bytes,offset); offset+=bytes.length; }
  return Array.from(new Uint8Array(await subtle.digest('SHA-256',all)),byte=>byte.toString(16).padStart(2,'0')).join('');
}
export function loadLocalDataVersion() {
  return csvDataVersion(async path => { const res=await fetch(path,{cache:'no-store'});if(!res.ok)throw Error('正式CSVを読み込めません：'+path);return res.arrayBuffer(); });
}
