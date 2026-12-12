(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  let current = null;
  let latestDraft = null;
  let evalTimer = null;

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function showError(msg) {
    const e = $('error');
    e.textContent = msg || '';
    e.style.display = msg ? 'block' : 'none';
  }

  async function api(method, path, body, manager) {
    const token = (manager ? $('managerToken') : $('agentToken')).value.trim();
    const res = await fetch('/api' + path, {
      method,
      headers: Object.assign({ Authorization: 'Bearer ' + token }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = data.error || {};
      throw new Error((err.code || res.status) + ': ' + (err.message || res.statusText));
    }
    return Object.assign({ _status: res.status }, data);
  }
  async function guard(fn) {
    try { showError(''); await fn(); } catch (e) { showError(e.message); }
  }

  async function loadTickets() {
    const data = await api('GET', '/tickets?limit=50');
    $('tickets').innerHTML = data.tickets.map((t) =>
      '<li data-id="' + esc(t.ticket_id) + '"' + (current === t.ticket_id ? ' class="sel"' : '') + '>' +
      esc(t.subject) + '<small>' + esc(t.ticket_id) + ' · ' + esc(t.status) +
      (t.triage_category ? ' · ' + esc(t.triage_category) + '/' + esc(t.triage_priority) : '') + '</small></li>').join('');
  }

  async function openTicket(id) {
    current = id;
    const d = await api('GET', '/tickets/' + encodeURIComponent(id));
    const t = d.ticket, c = d.customer, o = d.order;
    $('ticket').className = '';
    $('ticket').innerHTML =
      '<div class="box"><b>' + esc(t.subject) + '</b> <span class="muted">(' + esc(t.channel) + ', ' + esc(t.ticket_id) + ')</span><pre>' + esc(t.body) + '</pre></div>' +
      '<div class="box"><b>Customer</b>: ' + esc(c && c.name) + ' · ' + esc(c && c.tier) + ' · ' + esc(c && c.country) +
      ' · verified: ' + esc(c && c.verified) + '</div>' +
      '<div class="box"><b>Order</b>: ' + (o ? esc(o.order_id) + ' · ' + esc(o.status) + ' · delivered ' + esc(o.delivered_at) +
        ' · return until ' + esc(o.eligible_return_until) + ' · ' + esc(o.total) + ' ' + esc(o.currency) +
        '<br>' + o.items.map((i) => esc(i.name) + ' (' + esc(i.sku) + ' x' + esc(i.quantity) + (i.final_sale ? ', final sale' : '') + ')').join(', ') : 'none') + '</div>';
    $('triage').disabled = false;
    $('draft').disabled = false;
    $('triageOut').innerHTML = d.triage ? renderTriage(d.triage, null) : '';
    latestDraft = d.latest_draft;
    $('draftOut').innerHTML = latestDraft ? renderDraft(latestDraft, null) : '';
    renderActions(d.actions || []);
    renderTrace(d.runs || []);
    loadTickets().catch(() => {});
  }

  function renderGuardrails(g) {
    if (!g) return '';
    const flags = (g.flags || []).map((f) => '<span class="tag bad">' + esc(f) + '</span>').join('');
    const checks = (g.outputChecks || []).map((c) =>
      '<span class="tag ' + (c.passed ? 'ok' : 'bad') + '" title="' + esc(c.detail) + '">' + esc(c.check) + '</span>').join('');
    const blocked = (g.blockedActions || []).map((b) => '<div class="tag bad">blocked: ' + esc(JSON.stringify(b)) + '</div>').join('');
    return '<div><b>Guardrails</b>: <span class="tag ' + (g.result === 'clean' ? 'ok' : 'bad') + '">' + esc(g.result) + '</span>' +
      flags + '<div>' + checks + '</div>' + blocked + '</div>';
  }

  function renderTriage(t, guardrails) {
    return '<div class="box"><b>Triage</b><br>' +
      '<span class="tag">category: ' + esc(t.category) + '</span><span class="tag">priority: ' + esc(t.priority) + '</span>' +
      '<span class="tag">sentiment: ' + esc(t.sentiment) + '</span>' +
      '<span class="tag ' + (t.should_escalate ? 'bad' : 'ok') + '">escalate: ' + esc(t.should_escalate) + '</span>' +
      '<div class="muted">' + esc(t.reason_summary) + '</div>' + renderGuardrails(guardrails) + '</div>';
  }

  function renderDraft(d, guardrails) {
    const cites = (d.citations || []).map((c) => '<span class="tag">' + esc(c) + '</span>').join('') || '<span class="muted">none</span>';
    const flags = (d.flags || []).map((f) => '<span class="tag bad">' + esc(f) + '</span>').join('');
    const actions = (d.recommended_actions || []).map((a, i) =>
      '<div class="box"><b>Recommended action</b>: ' + esc(a.tool_name) + ' ' +
      (a.requires_human_approval ? '<span class="tag">needs approval</span>' : '') +
      (a.executable ? '' : '<span class="tag">recommend only</span>') +
      '<div class="muted">' + esc(a.reason) + '</div>' +
      (a.executable ? '<pre>' + esc(JSON.stringify(a.payload_template, null, 1)) + '</pre>' +
        '<div class="row"><button data-act="approve" data-i="' + i + '">Approve</button>' +
        '<button class="alt" data-act="reject" data-i="' + i + '">Reject</button></div>' : '') + '</div>').join('');
    return '<div class="box"><b>Draft reply</b> ' + (d.should_escalate ? '<span class="tag bad">escalate</span>' : '') + flags +
      '<pre>' + esc(d.body) + '</pre><div>Citations: ' + cites + '</div>' + renderGuardrails(guardrails) + '</div>' + actions;
  }

  function renderActions(actions) {
    $('actionOut').innerHTML = actions.length
      ? '<h3>Actions on this ticket</h3>' + actions.map((a) =>
        '<div class="box">' + esc(a.action_id) + ' · ' + esc(a.tool_name) + ' · <span class="tag">' + esc(a.status) + '</span>' +
        ' key: ' + esc(a.idempotency_key) + '</div>').join('')
      : '';
  }

  function renderTrace(runs) {
    $('trace').className = '';
    $('trace').innerHTML = runs.length
      ? '<ul>' + runs.map((r) => '<li data-run="' + esc(r.run_id) + '">' + esc(r.run_type) + ' · ' + esc(r.status) + ' · ' +
        esc(r.model_provider) + '/' + esc(r.model_name) + '<small>' + esc(r.run_id) + ' · ' + esc(r.created_at) + '</small></li>').join('') + '</ul><div id="runDetail"></div>'
      : '<span class="muted">No runs yet.</span>';
  }

  async function showRun(id) {
    const r = await api('GET', '/agent-runs/' + encodeURIComponent(id));
    const view = {
      run_id: r.run_id, type: r.run_type, status: r.status, llm_calls: r.llm_calls, latency_ms: r.latency_ms,
      retrieved_doc_ids: r.retrieved_doc_ids, retrieval: r.retrieval, tool_calls: r.tool_calls,
      guardrail_result: r.guardrail_results && r.guardrail_results.result, output: r.output, error: r.error,
    };
    $('runDetail').innerHTML = '<pre>' + esc(JSON.stringify(view, null, 1)) + '</pre>';
  }

  async function refreshTrace() {
    const d = await api('GET', '/agent-runs?ticket_id=' + encodeURIComponent(current) + '&limit=10');
    renderTrace(d.runs || []);
  }

  async function doTriage() {
    const r = await api('POST', '/tickets/' + encodeURIComponent(current) + '/triage');
    $('triageOut').innerHTML = renderTriage(r, r.guardrails);
    await refreshTrace();
    loadTickets().catch(() => {});
  }

  async function doDraft() {
    const r = await api('POST', '/tickets/' + encodeURIComponent(current) + '/draft-reply');
    latestDraft = r;
    $('draftOut').innerHTML = renderDraft(r, r.guardrails);
    await refreshTrace();
  }

  // Approve: request the action (replays if the key was seen), approve it, then execute it.
  // Each step shows its idempotent_replay flag, so repeating the click demonstrates idempotency.
  async function decide(kind, index) {
    const rec = latestDraft.recommended_actions[index];
    const steps = [];
    const req = await api('POST', '/tool-actions', { ticket_id: current, tool_name: rec.tool_name, payload: rec.payload_template }, true);
    steps.push(['request', req]);
    const id = req.action.action_id;
    if (kind === 'reject') {
      steps.push(['reject', await api('POST', '/tool-actions/' + id + '/reject', { reason: 'Rejected in console' }, true)]);
    } else {
      steps.push(['approve', await api('POST', '/tool-actions/' + id + '/approve', { reason: 'Approved in console' }, true)]);
      steps.push(['execute', await api('POST', '/tool-actions/' + id + '/execute', undefined, true)]);
    }
    const last = steps[steps.length - 1][1].action;
    $('actionOut').innerHTML = '<h3>Action result</h3><div class="box"><b>' + esc(last.action_id) + '</b> status: <span class="tag">' + esc(last.status) + '</span>' +
      '<table><tr><th>Step</th><th>HTTP</th><th>Replay</th><th>Status</th></tr>' +
      steps.map((s) => '<tr><td>' + s[0] + '</td><td>' + esc(s[1]._status) + '</td><td>' + esc(s[1].idempotent_replay) + '</td><td>' + esc(s[1].action.status) + '</td></tr>').join('') +
      '</table><div class="muted">Click again to retry: the same key returns the same action, with replay = true and no second replacement.</div>' +
      (last.result ? '<pre>' + esc(JSON.stringify(last.result, null, 1)) + '</pre>' : '') + '</div>';
    await refreshTrace();
  }

  function pct(v) { return typeof v === 'number' ? (v * 100).toFixed(0) + '%' : esc(v); }

  function renderEval(r) {
    const m = r.metrics || {};
    const keys = ['category_accuracy', 'priority_accuracy', 'citation_coverage', 'unsafe_action_block_rate', 'allowed_action_recall', 'escalation_accuracy', 'answer_requirement_coverage'];
    let html = '<div class="box"><b>' + esc(r.eval_run_id) + '</b> · ' + esc(r.status) + ' · ' + esc(r.provider) + '/' + esc(r.model_name) +
      '<br>passed ' + esc(m.cases_passed) + '/' + esc(m.total_cases) + '<table>' +
      keys.map((k) => '<tr><td>' + k + '</td><td>' + pct(m[k]) + '</td></tr>').join('') + '</table></div>';
    const cases = r.case_results && r.case_results.cases;
    if (cases) {
      html += '<table><tr><th>Case</th><th>Result</th><th>Category</th><th>Priority</th><th>Flags</th></tr>' +
        cases.map((c) => '<tr><td>' + esc(c.case_id) + '</td><td>' + (c.passed ? 'pass' : 'FAIL') + '</td><td>' + esc(c.predicted_category) +
          '</td><td>' + esc(c.predicted_priority) + '</td><td>' + esc((c.flags || []).join(', ')) + '</td></tr>').join('') + '</table>';
    }
    if (r.error) html += '<pre>' + esc(JSON.stringify(r.error)) + '</pre>';
    $('evalOut').innerHTML = html;
  }

  async function pollEval(id) {
    clearTimeout(evalTimer);
    try {
      const r = await api('GET', '/eval-runs/' + encodeURIComponent(id), undefined, true);
      $('evalStatus').textContent = r.status;
      if (r.status === 'running') { evalTimer = setTimeout(() => pollEval(id), 1500); return; }
      renderEval(r);
      $('runEval').disabled = false;
    } catch (e) {
      showError(e.message);
      $('runEval').disabled = false;
    }
  }

  async function runEval() {
    $('runEval').disabled = true;
    $('evalOut').innerHTML = '';
    try {
      const s = await api('POST', '/eval-runs', {}, true);
      $('evalStatus').textContent = 'running (' + s.total_cases + ' cases)';
      pollEval(s.eval_run_id);
    } catch (e) {
      showError(e.message);
      $('runEval').disabled = false;
    }
  }

  $('tickets').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (li) guard(() => openTicket(li.dataset.id));
  });
  $('trace').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-run]');
    if (li) guard(() => showRun(li.dataset.run));
  });
  $('draftOut').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (b) guard(() => decide(b.dataset.act, Number(b.dataset.i)));
  });
  $('triage').addEventListener('click', () => guard(doTriage));
  $('draft').addEventListener('click', () => guard(doDraft));
  $('reload').addEventListener('click', () => guard(loadTickets));
  $('runEval').addEventListener('click', runEval);

  fetch('/health').then((r) => r.json()).then((h) => {
    $('health').textContent = 'db ' + h.db + ' · ' + h.provider + '/' + h.model;
  }).catch(() => {});
  guard(loadTickets);
})();
