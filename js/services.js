/* =====================================================================
   services.js  -  the Services page

     Every service the robot offers, in groups, and a form to call any of
     them. Actions show up here too, in their own group: an action "foo"
     appears as the services foo/_action/send_goal, cancel_goal, get_result.

   Loads after panels.js, which shares a few helpers through window.TB3Util.
   Everything comes from rosapi:
     /rosapi/services  /rosapi/service_type
     /rosapi/service_request_details   (to build an example request)
   ===================================================================== */

(() => {
  const { el, pretty, asName, errText, mapLimit, fillTemplate } = window.TB3Util;

  /* ===================================================================
     1. Services
     =================================================================== */
  const SV = { list: [], types: new Map(), group: null, loading: false, sel: null, fetching: false };
  const hist = [];

  /* Parameter services exist on every node, so there are many of them. They get their own group. */
  const PARAM_TYPES = {
    list_parameters: 'rcl_interfaces/srv/ListParameters', get_parameters: 'rcl_interfaces/srv/GetParameters',
    set_parameters: 'rcl_interfaces/srv/SetParameters', set_parameters_atomically: 'rcl_interfaces/srv/SetParametersAtomically',
    describe_parameters: 'rcl_interfaces/srv/DescribeParameters', get_parameter_types: 'rcl_interfaces/srv/GetParameterTypes',
  };
  const GROUPS = [['robot', 'Robot'], ['rosapi', 'rosapi'], ['params', 'Parameters'], ['actions', 'Actions'], ['system', 'System']];

  const lastPart = n => n.slice(n.lastIndexOf('/') + 1);
  function groupOf(name) {
    if (/\/_action\//.test(name)) return 'actions';
    if (/^\/rosapi\//.test(name)) return 'rosapi';
    if (PARAM_TYPES[lastPart(name)]) return 'params';
    if (/\/get_type_description$/.test(name)) return 'system';
    return 'robot';
  }
  const knownType = name => SV.types.get(name) || (groupOf(name) === 'params' ? PARAM_TYPES[lastPart(name)] : '');

  function renderCats() {
    const box = $('#svcCats'); box.textContent = '';
    const count = k => SV.list.filter(n => k === 'all' || groupOf(n) === k).length;
    const present = GROUPS.filter(g => count(g[0]));
    if (!SV.group || (SV.group !== 'all' && !count(SV.group))) SV.group = present.length && count('robot') ? 'robot' : 'all';
    [...present, ['all', 'All']].forEach(([k, label]) => {
      const b = el('button', 'chip hist', label + ' '); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(SV.group === k));
      b.appendChild(el('small', '', count(k)));
      b.addEventListener('click', () => { SV.group = k; render(); fetchTypes(); });
      box.appendChild(b);
    });
  }

  function visible() {
    const f = ($('#svcFilter').value || '').toLowerCase();
    return SV.list.filter(n => (SV.group === 'all' || groupOf(n) === SV.group) && (!f || n.toLowerCase().includes(f) || knownType(n).toLowerCase().includes(f)));
  }

  function render() {
    renderCats();
    const rows = visible(), body = $('#svcBody'); body.textContent = '';
    for (const name of rows) {
      const tr = el('tr'); tr.tabIndex = 0; tr.setAttribute('aria-selected', String(name === SV.sel));
      tr.appendChild(el('td', 't-name', name));
      tr.appendChild(el('td', 't-type', knownType(name) || (SV.fetching ? '…' : '–')));
      const pick = () => pickService(name);
      tr.addEventListener('click', pick);
      tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      body.appendChild(tr);
    }
    $('#svcCount').textContent = SV.list.length ? `${rows.length} of ${SV.list.length}` : '–';
    const empty = $('#svcEmpty');
    empty.hidden = rows.length > 0;
    empty.textContent = SV.loading ? 'Reading the services…'
      : SV.list.length ? 'No service matches that filter.'
      : ros.state === 'open' ? 'No services found. Is rosapi running?' : 'Connect to list the services your robot offers.';
  }

  /* Ask rosapi for the type of the services on screen (only those not known yet). */
  async function fetchTypes() {
    const todo = visible().filter(n => !knownType(n)).slice(0, 80);
    if (!todo.length || ros.state !== 'open') return;
    SV.fetching = true; render();
    await mapLimit(todo, 6, async n => {
      try { const v = await ros.callService('/rosapi/service_type', { service: n }, 4000); SV.types.set(n, v.type || ''); } catch (e) { /* leave it as unknown */ }
    });
    SV.fetching = false; render();
  }

  async function load() {
    if (ros.state !== 'open') { SV.list = []; render(); return; }
    if (SV.loading) return;
    SV.loading = true; render();
    try {
      const v = await ros.callService('/rosapi/services', {}, 5000);
      SV.list = (v.services || []).map(asName).sort();
    } catch (e) { SV.list = []; }
    SV.loading = false;
    const dl = $('#serviceList'); dl.textContent = '';
    SV.list.filter(n => groupOf(n) === 'robot' || groupOf(n) === 'rosapi').forEach(n => { const o = el('option'); o.value = n; dl.appendChild(o); });
    SV.group = null; render(); fetchTypes();
  }

  /* ---- the call form ---- */
  async function pickService(name) {
    SV.sel = name; render();
    $('#svcName').value = name;
    let t = knownType(name);
    if (!t) { try { const v = await ros.callService('/rosapi/service_type', { service: name }, 3000); t = v.type || ''; SV.types.set(name, t); } catch (e) { /* type stays empty */ } }
    $('#svcType').value = t;
    $('#svcOut').textContent = 'The reply appears here.'; $('#svcChip').textContent = 'Ready'; $('#svcChip').dataset.tone = '';
    if (t) { await fillTemplate('svc'); render(); }
  }
  async function onSvcNameChange() {
    const name = $('#svcName').value.trim(); if (!name) return;
    SV.sel = name;
    try { const v = await ros.callService('/rosapi/service_type', { service: name }, 3000); if (v.type) { $('#svcType').value = v.type; SV.types.set(name, v.type); } } catch (e) { /* leave the type as typed */ }
    render();
  }
  function renderHistory() {
    const box = $('#svcHist'); box.textContent = '';
    hist.forEach(h => {
      const b = el('button', 'chip hist', h.name); b.title = 'Load this call again';
      b.addEventListener('click', () => { $('#svcName').value = h.name; $('#svcType').value = h.type; $('#svcJson').value = h.json; });
      box.appendChild(b);
    });
    $('#svcHistWrap').hidden = !hist.length;
  }
  async function callSvc() {
    const name = asName($('#svcName').value.trim()), out = $('#svcOut'), chip = $('#svcChip');
    if (ros.state !== 'open') { out.textContent = 'Not connected.'; return; }
    if (!name) { out.textContent = 'Pick a service on the left, or type its name.'; return; }
    let args;
    try { args = JSON.parse($('#svcJson').value || '{}'); } catch (e) { out.textContent = 'The request JSON is not valid: ' + e.message; return; }
    chip.textContent = 'Calling…'; chip.dataset.tone = '';
    const t0 = performance.now();
    try {
      const res = await ros.callService(name, args, 8000);
      out.textContent = pretty(res);
      chip.textContent = `OK · ${Math.round(performance.now() - t0)} ms`; chip.dataset.tone = 'ok';
    } catch (e) {
      out.textContent = errText(e);
      chip.textContent = 'Failed'; chip.dataset.tone = 'crit';
    }
    const rec = { name, type: $('#svcType').value.trim(), json: $('#svcJson').value };
    const k = hist.findIndex(h => h.name === name && h.json === rec.json); if (k >= 0) hist.splice(k, 1);
    hist.unshift(rec); hist.length = Math.min(hist.length, 6); renderHistory();
  }

  $('#svcFilter').addEventListener('input', () => { render(); fetchTypes(); });
  $('#svcRefresh').addEventListener('click', () => { SV.types.clear(); load(); });
  $('#svcName').addEventListener('change', onSvcNameChange);
  $('#svcTemplate').addEventListener('click', () => fillTemplate('svc'));
  $('#svcCall').addEventListener('click', callSvc);

  /* ===================================================================
     Registration
     =================================================================== */
  VIEWS.services = ['Services', 'Ask the robot to do something, and read the answer'];
  viewHooks.services = () => { renderHistory(); if (S.connected && !SV.list.length && !SV.loading) load(); else render(); };

  ros.on('close', () => { SV.list = []; SV.types.clear(); SV.sel = null; SV.group = null; render(); });
  render();

  // app.js has already chosen the start view; if it is one of ours, show it now.
  if (wantedView === 'services' && S.view !== 'services') setView('services');
})();
