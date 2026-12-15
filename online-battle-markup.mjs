import './data-validation.js';
// Markup for already-filtered server data. No battle calculations or CSV reads.
export const escapeOnline = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const esc=escapeOnline;
export function onlineEnergyBadge(value){
  const count=Math.max(0,Math.floor(Number(value)||0));
  if(!count)return '<span class="energy-chip energy-chip-zero" aria-label="EN-"><span class="energy-chip-label">EN-</span></span>';
  return '<span class="energy-chip" aria-label="EN'+count+'"><span class="energy-chip-label">EN</span><span class="energy-orbs">'+Array.from({length:count},()=>'<span class="energy-orb" aria-hidden="true"></span>').join('')+'</span></span>';
}
const labels={phy_atk:'物理攻撃',phy_def:'物理防御',sp_atk:'特殊攻撃',sp_def:'特殊防御',speed:'敏捷',regen_value:'回復力'};
export function onlineStatMarkup(stat,grade,value,stage,own,bar){
  const marks=Number.isInteger(stage)?(stage>0?'▲':'▼').repeat(Math.min(6,Math.abs(stage)))+'・'.repeat(6-Math.min(6,Math.abs(stage))):'';
  const slots=[...marks].map(mark=>'<span class="go-stage-slot '+(mark==='▲'?'go-stage-up':mark==='▼'?'go-stage-down':'go-stage-empty')+'" aria-hidden="true">'+mark+'</span>').join('');
  const color=/^#[a-f\d]{6}$/i.test(grade?.color??'')?' style="--stat-rank-color:'+grade.color+'"':'';
  return '<div class="detail-stat detail-stat-'+esc(stat)+' go-battle-stat'+(own?'':' go-stat-hidden')+'"><span class="detail-stat-label">'+esc(labels[stat])+'</span><span class="go-battle-stage" aria-label="'+(Number.isInteger(stage)?'能力変化 '+marks:'')+'">'+slots+'</span><span class="detail-stat-grade"'+color+'>'+esc(grade?.letter??'')+'</span>'+globalThis.geneOrderStatBars.markup(bar)+(own?'<strong class="detail-stat-value" data-own-value>'+esc(value)+'</strong>':'')+'</div>';
}
export function onlineInspectMarkup(f,own,attributeMarkup,fields=[]){
  const chips=[...(f.hazardImmunity??[]).map(label=>'<span class="effect-chip effect-other">'+esc(label)+'</span>'),...(f.statuses??[]).map(s=>'<span class="effect-chip effect-'+(['poison','burn','paralysis'].includes(s.id)?s.id:'other')+'">'+esc(s.name)+'（'+esc(s.turns)+'）</span>'),...[...(f.protections??[]),...(f.recoveryModifiers??[]),...(f.skillSeals??[])].map(effect=>'<span class="effect-chip effect-other">'+esc(effect.name)+'（'+esc(effect.turns)+'ターン）</span>'),...(f.decoy?['<span class="effect-chip effect-other">デコイ</span>']:[]),...(f.charging?['<span class="effect-chip effect-other">溜め中</span>']:[]),...fields.map(field=>'<span class="effect-chip effect-other">'+esc(field.name)+'（'+esc(field.turns)+'）</span>')].join('')||'<span class="effect-chip effect-none">なし</span>';
  const stats=Object.keys(labels).filter(stat=>stat!=='regen_value'||own).map(stat=>onlineStatMarkup(stat,f.grades?.[stat],own?f.stats?.[stat]:undefined,f.stages?.[stat],own,f.statBars?.[stat])).join('');
  return '<div class="battle-inspect-header"><div><div class="detail-title">'+(own?'自分情報':'相手情報')+'</div><div class="detail-subtitle">'+esc(f.name)+' '+attributeMarkup+'</div></div><button type="button" class="small-button battle-inspect-back" data-online-inspect-back>戻る</button></div><div class="battle-inspect-body"><div class="dex-data-row battle-inspect-row"><span>状態</span><strong class="battle-info-chips">'+chips+'</strong></div>'+'<div class="dex-data-row battle-inspect-row"><span>回避率</span><strong>'+esc(f.evasionPercent)+'%</strong></div>'+(own?'<div class="dex-data-row battle-inspect-row"><span>EN回復</span><strong>'+esc(f.energyCharge)+' EN / ターン</strong></div>':'')+'<div class="battle-inspect-stats"><div class="detail-section-title">能力値</div><div class="detail-stats battle-inspect-stat-list">'+stats+'</div></div>'+(own&&f.passive?'<div class="detail-section-title">パッシブ</div><div class="dex-data-row"><strong>'+esc(f.passive)+'</strong></div>':'')+'</div>';
}

export function onlineStatText(text){
  const names={HP:'体力',PA:'物理攻撃',PD:'物理防御',SA:'特殊攻撃',SD:'特殊防御',SP:'敏捷'};
  return String(text??'').replace(/(?<![A-Za-z])(HP|PA|PD|SA|SD|SP)(?![A-Za-z])/g,key=>names[key]);
}
