// Authenticated browser operations only. Never persist a bearer key in the workspace.
window.GhostlyProjects = (() => {
  function current() {
    const owner=window.DailySpaceView?.owner();
    if (!owner || owner==='guest' || window.DayflyWorkspace?.local || window.DayflyWorkspace?.departing ||
        !window.DailySpaceWorkbenchPreferences?.ready()) return null;
    try {
      const data=JSON.parse(localStorage.getItem('planner-app-v1'));
      const board=data?.selectedPlannerId;
      const shareable=x=>x && !x.private && !x.localOnly && !['private','local-only'].includes(x.visibility);
      if (!/^[\w.:-]{1,128}$/.test(board||'') || !Object.hasOwn(data.boards,board) ||
          ![data,data.boards,data.boards[board],data.planners.find(p=>p.id===board)].every(shareable)) return null;
      return {owner,board};
    } catch { return null; }
  }
  const same=ctx=>{ const live=current(); return !!live && ctx?.owner===live.owner && ctx.board===live.board; };
  async function request(ctx,resource='key',body,method=body?'POST':'GET') {
    if (!same(ctx)) throw Error('CHANGED');
    const bridge=resource.startsWith('plan');
    const url=bridge?'/api/bridge/phone/'+resource:'/api/mcp/p/'+encodeURIComponent(ctx.board)+'/'+resource;
    const response=await fetch(url,{method,cache:'no-store',redirect:'error',
      headers:{'X-Dayfly-Workspace-Owner':ctx.owner,'Content-Type':'application/json'},
      body:body?JSON.stringify(bridge?{...body,board:ctx.board}:body):undefined});
    if (!response.ok) throw Error(String(response.status));
    const result=await response.json();
    if (!same(ctx) || result.owner!==ctx.owner || (!bridge && result.board!==ctx.board)) throw Error('CHANGED');
    if (resource==='card' && body?.action==='accept') {
      await window.DailySpaceDayPlanSync?.refresh();
      if (!same(ctx)) throw Error('CHANGED');
    }
    return result;
  }
  function select(ctx,state) {
    if (!same(ctx)) return [];
    const data=JSON.parse(localStorage.getItem('planner-app-v1'));
    return state.cards.filter(c=>window.DailySpaceAgentSources.plannerCardTitle(data,ctx.board,c.id)===c.title);
  }
  return {current,same,request,select};
})();
