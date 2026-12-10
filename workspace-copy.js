// Cross-workspace copies are new independent entries. Only the fields shown by the
// preview cross the boundary; device identifiers, reminders and attachments stay behind.
(() => {
  const stores = [
    {key:'todo-app-v2', list:'todos', label:['Task','待办'], fields:['text','completed','dueDate','dueTime','notes']},
    {key:'dayfly-notes-v1', list:'notes', label:['Note','笔记'], fields:['title','body','tags','createdAt','updatedAt']},
    {key:'tally-book-v1', list:'records', label:['Expense','支出'], fields:['date','amount','currency','category','note','fxRate']}
  ];
  function state(raw, list) {
    const data = JSON.parse(raw ?? '{}');
    if (!data || typeof data !== 'object' || Array.isArray(data) || (Object.keys(data).length && !Array.isArray(data[list]))) {
      throw new Error('Invalid stored records');
    }
    return data;
  }
  function entries(scope, unavailable = []) {
    return stores.flatMap(store => {
      let data;
      try { data = state(scope.deviceValue(store.key), store.list); }
      catch (_) { unavailable.push(store.label); return []; }
      return (data[store.list] || []).filter(row => row?.id && (store.list !== 'records' || row.scope !== 'shared')).map(row => {
        const record = {id:row.id};
        for (const field of store.fields) if (row[field] != null) record[field] = row[field];
        return {store, record, baseCurrency:data.baseCurrency || 'JPY',
          title: row.text || row.title || row.body || [row.date,row.currency || data.baseCurrency,row.amount,row.category].filter(Boolean).join(' · ')};
      });
    });
  }
  function append(entry, payload) {
    const {store} = entry;
    let record = entry.record;
    let target = state(payload[store.key], store.list);
    const previous = target[store.list] || [];
    if (previous.some(item => item?.id === record.id)) throw Error('duplicate');
    if (store.list === 'records') {
      const core = window.DailySpaceTallyCore;
      if (!Object.keys(target).length) target = core.normalizeState({baseCurrency:entry.baseCurrency});
      const ledger = core.normalizeState({...target, records:[]});
      if (ledger.baseCurrency !== entry.baseCurrency) throw Error('currency');
      const normalized = core.normalizeState({...ledger, records:[record]}).records[0];
      if (!normalized || normalized.id !== record.id) throw Error('invalid');
      record = normalized;
    }
    if (store.list === 'notes') {
      const now = Date.now();
      const note = {...record, createdAt:record.createdAt || now, updatedAt:record.updatedAt || now};
      const normalized = window.DailySpaceNotesCore.normalize({...target, notes:[note, ...previous]});
      if (normalized.notes.length !== previous.length + 1 || normalized.notes[0]?.id !== record.id) throw Error('invalid');
      record = normalized.notes[0];
      if (!Object.keys(target).length) target = {version:1, categories:[]};
    }
    target[store.list] = [record, ...previous];
    return {...payload,[store.key]:JSON.stringify(target)};
  }
  window.DayflyWorkspaceCopy = {entries, append};
})();
