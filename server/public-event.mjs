// Presentation-only projection: no damage, status, or turn rules live here.
const STATS={phy_atk:'物理攻撃',phy_def:'物理防御',sp_atk:'特殊攻撃',sp_def:'特殊防御',speed:'敏捷'};
export function publicEvent(event, side, {passiveName,animation}={}) {
  const e=event,a=e.actor||'',name=e.name||'',who=e.side==='shared'?'共通フィールド':e.side===side?'自分側':'相手側';
  const descriptions={
    move:()=>a+'の「'+e.move+'」！'+({'passive-immune':'パッシブにより無効。',blocked:'攻撃は無効。','position-miss':'攻撃は届かなかった。'}[e.reason]||''),
    charge:()=>a+'は「'+e.move+'」を溜め始めた。',
    passive:()=>a+'の'+(passiveName?'「'+passiveName+'」':'パッシブ')+'が発動した。',
    stage:()=>a+'の'+STATS[e.stat]+(e.direct?'ランクが0に戻った！':e.delta===0?'は変化しなかった。':(e.delta>0?'が上がった':'が下がった')+'（'+Math.abs(e.delta)+'段階）。'),
    'stage-inverted':()=>a+'の能力ランクの正負が反転した。',
    'stat-exchanged':()=>a+'の防御能力が入れ替わった。',
    'status-cured':()=>a+'の'+e.removed.map(status=>status.name).join('・')+'が解除された！',
    'energy-set':()=>a+'のENが設定された。',
    'status-applied':()=>a+'は'+name+'状態になった。',
    residual:()=>a+'は'+name+'のダメージを受けた。',
    heal:()=>a+'のHPが回復した。',absorbed:()=>a+'は攻撃を吸収して回復した。',
    energy:()=>who+'のENが回復した。','effect-energy':()=>a+'のENが変化した。','en-drain':()=>a+'のENが吸収された。',
    'en-modifier':()=>a+'に'+name+'が付与された。',
    'insufficient-energy':()=>a+'はEN不足で技を使えなかった。','heal-blocked':()=>a+'の回復技は封印されている。',
    'action-failed':()=>a+'は状態異常により技を使えなかった。','move-failed':()=>a+'の技は成立しなかった。',
    evaded:()=>a+'は攻撃を回避した！',
    switch:()=>a+'から'+e.target+'に交代した。',replacement:()=>who+'に'+e.target+'が登場した。',
    faint:()=>a+'は戦闘不能になった。',skipped:()=>a+'は行動できなかった。','forced-skip':()=>a+'は選択可能な行動がないため行動できない。',
    'form-changed':()=>a+'は'+name+'になった！','form-ended':()=>a+'は通常フォルムに戻った。',
    transformed:()=>a+'は'+e.target+'にへんしんした！','transform-failed':()=>a+'のへんしんは失敗した。','transform-ended':()=>a+'のへんしんが解除された。',
    'field-applied':()=>who+'に'+name+'が展開された。','field-cleared':()=>who+'の解除可能なフィールドが解除された。','field-expired':()=>who+'の'+name+'が終了した。',
    'effect-expired':()=>a+'の'+name+'が終了した。','resistance-down':()=>a+'の属性耐性が低下した。',
    bind:()=>a+'は締め付けられた。','bind-ended':()=>a+'の締め付けが解除された。',awakened:()=>a+'は目を覚ました！',
    'decoy-created':()=>a+'はデコイを出した。','decoy-hit':()=>a+'のデコイが攻撃を受けた。','decoy-broken':()=>a+'のデコイが壊れた。',
    reflected:()=>a+'は攻撃を反射した。',revenge:()=>a+'は反撃した。',recoil:()=>a+'は反動ダメージを受けた。',
    'next-power-ready':()=>a+'は次の属性攻撃を強化した。','next-power-used':()=>a+'の属性攻撃強化が発動した。',
    'evasion-boost':()=>a+'の回避率上昇効果が付与された。','half-guard':()=>a+'は半減防御を構えた。','defense-ready':()=>a+'は'+name+'を構えた。',
    win:()=>e.side===side?'あなたの勝利です。':'あなたの敗北です。',draw:()=>'引き分けです。',
    'dodge-attempt':()=>'', 'defense-expired':()=>'',
  };
  return {type:e.type,side:e.side==='shared'?'shared':e.side===side?'self':'opponent',text:descriptions[e.type]?.()??(name?a+'の'+name+'が発動した。':''),
    ...(['move','charge'].includes(e.type)?{move:e.move,...(animation?{animation}:{})}:{})};
}
