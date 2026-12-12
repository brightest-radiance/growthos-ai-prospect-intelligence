// GrowthOS offline validation. Static checks on GrowthOS_workflow.json + logic tests of its Code nodes against
// MOCKED Google Sheets / Qwen / DuckDuckGo data. It does NOT call n8n, Ollama, Google or the internet.
// Usage: node growthos_logic_test.js [path/to/GrowthOS_workflow.json]
const fs = require('fs'), path = require('path');
const file = process.argv[2] || path.join(__dirname, 'GrowthOS_workflow.json');
const wf = JSON.parse(fs.readFileSync(file, 'utf8'));            // 1. broken JSON would throw here
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const node = n => wf.nodes.find(x => x.name === n);
const code = n => node(n).parameters.jsCode.replace('PASTE_YOUR_SPREADSHEET_ID_HERE', 'TEST_SPREADSHEET_ID');

console.log('=== STATIC CHECKS ===');
ok(new Set(wf.nodes.map(n => n.id)).size === wf.nodes.length && new Set(wf.nodes.map(n => n.name)).size === wf.nodes.length, 'unique node ids and names');
const names = new Set(wf.nodes.map(n => n.name));
let badConn = [];
for (const [f, v] of Object.entries(wf.connections)) { if (!names.has(f)) badConn.push(f); v.main.flat().forEach(c => { if (!names.has(c.node)) badConn.push(c.node); }); }
ok(!badConn.length, 'all connection endpoints exist ' + badConn.join());
const reach = new Set(); (function walk(n) { if (reach.has(n)) return; reach.add(n); (wf.connections[n]?.main || []).flat().forEach(c => walk(c.node)); })('Run GrowthOS');
const unreachable = wf.nodes.filter(n => !reach.has(n.name) && n.type !== 'n8n-nodes-base.stickyNote').map(n => n.name);
ok(!unreachable.length, 'every working node reachable from trigger ' + unreachable.join());
const out = (n, i) => (wf.connections[n].main[i] || []).map(c => c.node);
ok(out('Loop Over Prospects', 0).join() === 'Rank & Route' && out('Loop Over Prospects', 1).join() === 'Research Query', 'Loop: output0(done)->Rank & Route, output1(loop)->Research Query');
ok(out('Parse & Score', 0).join() === 'Loop Over Prospects', 'Parse & Score loops back to Loop Over Prospects');
ok(out('Research Enabled?', 0).join() === 'Web Search (DuckDuckGo)' && out('Research Enabled?', 1).join() === 'Build Prompt' && out('Web Search (DuckDuckGo)', 0).join() === 'Build Prompt', 'research IF true->search->Build Prompt; false->Build Prompt');
ok(out('To Outreach Review?', 0).join() === 'Clean Outreach Rows' && out('To Outreach Review?', 1).join() === 'Clean Queue Rows', 'route IF true->Outreach, false->Queue');
ok(out('Clean Outreach Rows', 0).join() === 'Append: Outreach Review' && out('Clean Queue Rows', 0).join() === 'Append: Research Queue', 'clean nodes feed the matching Append node');
ok(node('Loop Over Prospects').parameters.batchSize === 1, 'sequential: batch size 1');
ok(!wf.nodes.some(n => /emailSend|gmail|smtp|sendgrid|mailgun|outlook|slack|twilio/i.test(n.type)), 'NO email/message-sending node in workflow');
const CRED5 = ['Sheets API: Research Queue', 'Sheets API: Outreach Review', 'Read Imase', 'Append: Outreach Review', 'Append: Research Queue'];
ok(CRED5.every(n => !node(n).credentials && /SELECT YOUR EXISTING/.test(node(n).notes) && node(n).notesInFlow), 'the 5 credential nodes carry NO invented credential and are visibly flagged');
ok(wf.nodes.filter(n => n.credentials).length === 0, 'no node contains a credential id');
// expressions + node references
let exprErr = [], refErr = [];
const exprs = []; (function scan(o, where) { if (typeof o === 'string') { if (o.startsWith('=')) exprs.push([where, o]); } else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) scan(v, where); })(null);
wf.nodes.forEach(n => (function scan(o) { if (typeof o === 'string') { if (o.startsWith('=')) exprs.push([n.name, o]); } else if (o && typeof o === 'object') Object.values(o).forEach(scan); })(n.parameters));
for (const [n, e] of exprs) for (const m of e.matchAll(/\{\{([\s\S]*?)\}\}/g)) { try { new Function('$', '$json', 'return (' + m[1] + ')'); } catch (x) { exprErr.push(n + ': ' + x.message); } }
ok(exprs.length > 10 && !exprErr.length, `${exprs.length} n8n expressions compile ` + exprErr.join('; '));
wf.nodes.forEach(n => { const txt = JSON.stringify(n.parameters); for (const m of txt.matchAll(/\$\(\\?['"]([^'"\\]+)\\?['"]\)/g)) if (!names.has(m[1])) refErr.push(`${n.name} -> ${m[1]}`); });
ok(!refErr.length, 'every $("Node") reference points at an existing node ' + refErr.join('; '));
let syn = []; wf.nodes.filter(n => n.type === 'n8n-nodes-base.code').forEach(n => { try { new Function('$', '$input', '$json', n.parameters.jsCode); } catch (e) { syn.push(n.name + ': ' + e.message); } });
ok(!syn.length, 'all Code nodes compile ' + syn.join('; '));
ok(node('Config').parameters.jsCode.includes('PASTE_YOUR_SPREADSHEET_ID_HERE') && /ENTER YOUR SPREADSHEET ID/.test(node('Config').parameters.jsCode), 'spreadsheet_id placeholder present and labelled');

// ---------- mock engine ----------
function run(name, { all = [], each = null, reg, cur = {}, src }) {
  const $ = n => { const a = reg[n]; if (!a) throw new Error('node not run yet: ' + n); return { first: () => a[0], last: () => a[a.length - 1], all: () => a, item: cur[n] || a[0] }; };
  return new Function('$', '$input', '$json', src || code(name))($, { all: () => all, first: () => all[0], item: each }, each ? each.json : undefined);
}
const evalExpr = (nodeName, field, reg) => { const e = node(nodeName).parameters[field].replace(/^=\{\{|\}\}$/g, ''); const $ = n => ({ first: () => reg[n][0] }); return new Function('$', 'return (' + e + ')')($); };
function pipeline({ researchEnabled = true, maxProspects = 0, imase, queueSheet, outreachSheet, qwen, ddg, cfgPatch }) {
  const reg = {}; reg['Config'] = run('Config', { reg }); const cfg = reg['Config'][0].json.config;
  cfg.run.research_enabled = researchEnabled; cfg.run.max_prospects = maxProspects; if (cfgPatch) cfgPatch(cfg);
  reg['Sheets API: Research Queue'] = [{ json: { values: queueSheet } }]; reg['Sheets API: Outreach Review'] = [{ json: { values: outreachSheet } }];
  const prep = run('Prepare Prospects', { all: imase.map((r, i) => ({ json: { ...r, row_number: i + 2 } })), reg }); reg['Prepare Prospects'] = prep;
  const scored = [];
  for (const it of prep) {
    const rq = [{ json: run('Research Query', { each: it, reg }).json }]; reg['Research Query'] = rq;
    const bp = run('Build Prompt', { each: researchEnabled ? { json: ddg(it.json.prospect.company_name) } : rq[0], reg, cur: { 'Research Query': rq[0] } }); reg['Build Prompt'] = [bp];
    scored.push(run('Parse & Score', { each: { json: qwen(it.json.prospect.company_name, bp.json.ollama_body.prompt, it.json.prospect) }, reg, cur: { 'Build Prompt': bp } }));
  }
  const routed = scored.length ? run('Rank & Route', { all: scored, reg }) : [];
  const summary = routed.length ? run('Batch Summary', { all: routed, reg })[0].json.batch_summary : null;
  return { prep, scored, routed, summary, reg, cfg };
}
const st = (status, type, evidence) => ({ status, evidence_type: type, evidence });
const good = (name, key, extra = {}) => JSON.stringify({ prospect_key: key, company_name: name, company_overview: 'B2B software vendor.', supplied_facts: ['recently hired SDRs'],
  search_result_evidence: [{ fact: `${name} builds analytics software for retailers`, source_url: `https://${name.toLowerCase().replace(/\W/g, '')}.example/about` }], hypotheses: ['manual qualification slows reps'], unknowns: ['budget owner'],
  problem_alignment: st('confirmed', 'supplied', 'manual lead qualification'), buying_trigger: st('confirmed', 'supplied', 'Series B announced last quarter'),
  bant: { budget: st('inferred', 'hypothesis', 'recent funding suggests budget'), authority: st('confirmed', 'supplied', 'Head of Growth'), need: st('confirmed', 'supplied', 'manual lead qualification'), timeline: st('unknown', 'none', '') },
  pain_points: ['manual lead qualification', 'slow follow-up'], pain_hypotheses: ['reps spend time on low-fit leads'], buying_signals: ['hiring SDRs'], negative_signals: [],
  potential_solutions: ['AI lead qualification workflow'], missing_information: ['budget owner'], research_actions: ['Confirm who owns sales-tooling budget'], reasons_to_pursue: ['fit + trigger'], reasons_to_avoid: [], contradictions: [],
  recommended_contact_timing: 'unknown', recommended_next_action: 'Send reviewed intro email', pitch_angle: 'Scale SDR output without more headcount', value_hypothesis: 'Cut qualification time',
  email_subject: 'Qualifying leads faster?', email_draft: 'Hi, noticed you hired SDRs. Is lead qualification manual today? [Your Name]', ...extra });
const imase = [
  { company_name: 'Northwind Analytics', industry: 'B2B SaaS', employee_count: '220', country: 'United Kingdom', decision_maker: 'Head of Growth', observed_fact: 'Recently hired SDRs and launched pricing page', pain_hypothesis: 'manual lead qualification', buying_trigger: 'Series B announced last quarter', source_status: 'verified – company website' },
  { company_name: 'CloudCove', industry: 'Cloud Services', employee_count: '120', country: 'USA', decision_maker: 'CTO', observed_fact: 'Offers managed cloud', pain_hypothesis: 'manual lead qualification', buying_trigger: 'Series B announced', source_status: 'synthetic' },
  { company_name: 'Bluefin Logistics', industry: 'Logistics', employee_count: '300', country: 'Canada', decision_maker: 'VP Sales', observed_fact: 'Expanding to 3 new regions', pain_hypothesis: 'manual lead qualification', buying_trigger: 'Expansion', source_status: 'verified' },
  { company_name: 'Maple Retail', industry: 'Retail', employee_count: '80', country: 'Canada', decision_maker: 'Marketing Manager', observed_fact: 'New e-commerce site', pain_hypothesis: 'low conversion', buying_trigger: '', source_status: 'verified' },
  { company_name: 'Orchid Health', industry: 'Veterinary clinics', employee_count: '12', country: 'Brazil', decision_maker: 'Clinic owner', observed_fact: 'Opened second site', pain_hypothesis: '', buying_trigger: '', source_status: 'verified' },
  { company_name: 'Delta Fintech', industry: 'Fintech', employee_count: '150', country: 'Ireland', decision_maker: 'COO', observed_fact: 'Launched SME product', pain_hypothesis: 'manual lead qualification', buying_trigger: 'Product launch', source_status: 'verified' },
  { company_name: 'Apex Cloud Services', industry: 'IT services', employee_count: '90-120', country: 'Germany', decision_maker: 'Managing Director', observed_fact: 'Hiring two sales reps. MD approves all vendor purchases.', pain_hypothesis: 'inconsistent outreach', buying_trigger: 'Hiring sales reps', source_status: 'verified' },
  { company_name: 'Halcyon Partners', industry: '', employee_count: '', country: 'USA', decision_maker: '', observed_fact: '', pain_hypothesis: '', buying_trigger: '', source_status: 'unverified' },
  { company_name: 'Old Co', industry: 'SaaS', employee_count: '100', country: 'USA', decision_maker: 'CEO', observed_fact: 'x', pain_hypothesis: 'y', buying_trigger: 'z', source_status: 'verified' },
  { company_name: 'northwind analytics', industry: 'SaaS', employee_count: '1', country: 'USA', decision_maker: 'CEO', observed_fact: 'dupe', pain_hypothesis: '', buying_trigger: '', source_status: '' },
  { company_name: 'Zenith Software', industry: 'Software', employee_count: '40', country: 'France', decision_maker: 'CEO', observed_fact: 'Small team', pain_hypothesis: 'manual lead qualification', buying_trigger: 'Seed round', source_status: 'verified' },
  { company_name: '', industry: '', employee_count: '', country: '', decision_maker: '', observed_fact: '', pain_hypothesis: '', buying_trigger: '', source_status: '' }
];
const FIELDS = Object.keys(run('Config', { reg: {} })[0].json.config.field_aliases);
const queueSheet = [['prospect_key', 'company_name', 'rank', 'priority_tier', 'overall_priority_score', 'icp_fit_score', 'bant_readiness_score', 'budget_status', 'budget_evidence', 'authority_status', 'authority_evidence', 'need_status', 'need_evidence', 'timeline_status', 'timeline_evidence', 'unknown_information', 'research_actions', 'source_count', 'research_sources', 'evidence_confidence', 'review_status', 'review_eligible', 'queue_reason', 'next_step', 'human_approval_status', 'outreach_allowed'], ['old_co_r10', 'Old Co', '1']];
const outreachSheet = [['Prospect Key', 'Company', 'Rank', 'Tier', 'Overall Priority Score', 'ICP Fit Score', 'BANT Readiness Score', 'Budget Status', 'Budget Evidence', 'Authority Status', 'Authority Evidence', 'Need Status', 'Need Evidence', 'Timeline Status', 'Timeline Evidence', 'Recommended Contact Timing', 'Unknown Information', 'Research Actions', 'Source Count', 'Research Sources', 'Evidence Confidence', 'Recommended Solution', 'Value Hypothesis', 'Pitch Angle', 'Subject', 'Email Draft', 'Review Status', 'Review Eligible', 'Outreach Allowed', 'Approval Status', 'Evidence']];
const qwen = (name, prompt, p) => {
  const key = p.prospect_id;
  if (name === 'Bluefin Logistics') return { response: 'Sure! {"company_name": "Bluefin", "oops": ' };
  if (name === 'Maple Retail') return { error: 'connect ECONNREFUSED 127.0.0.1:11434' };
  if (name === 'Delta Fintech') return { response: good('Northwind Analytics', 'northwind_analytics_r2') };
  if (name === 'Zenith Software') return { response: good(name, 'WRONG_KEY') };
  if (name === 'Orchid Health') return { response: good(name, key, { bant: { budget: st('confirmed', 'supplied', 'invented annual budget of 2 million'), authority: st('unknown', 'none', ''), need: st('unknown', 'none', ''), timeline: st('unknown', 'none', '') }, problem_alignment: st('unknown', 'none', ''), buying_trigger: st('unknown', 'none', '') }) };
  if (name === 'Halcyon Partners') return { response: good(name, key, { problem_alignment: st('unknown', 'none', ''), buying_trigger: st('unknown', 'none', '') }) };
  if (name === 'Apex Cloud Services') return { response: '<think>hmm</think>\n```json\n' + good(name, key, { problem_alignment: st('confirmed', 'supplied', 'inconsistent outreach'), buying_trigger: st('confirmed', 'supplied', 'Hiring sales reps'), bant: { budget: st('unknown', 'none', ''), authority: st('confirmed', 'supplied', 'MD approves all vendor purchases'), need: st('inferred', 'hypothesis', 'growth hiring'), timeline: st('confirmed', 'supplied', 'Hiring two sales reps') }, recommended_contact_timing: 'Within the current hiring window', email_draft: 'Hi, saw you grow 300% this year. [Your Name]' }) + '\n```' };
  if (name === 'CloudCove') return { response: good(name, key, { contradictions: [] }) };
  return { response: good(name, key) };
};
const ddgHtml = name => { const slug = name.toLowerCase().replace(/\W/g, ''); return `<div class="result results_links web-result "><h2><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2F${slug}.example%2Fabout&amp;rut=abc">${name} – About us</a></h2><a class="result__snippet" href="x">${name} builds <b>analytics</b> software for retailers.</a></div>
<div class="result results_links web-result "><h2><a rel="nofollow" class="result__a" href="https://news.example.org/${slug}">${name} raises funding</a></h2><a class="result__snippet" href="x">${name} announced a new funding round.</a></div>
<div class="result results_links web-result"><h2><a rel="nofollow" class="result__a" href="https://other.example">Unrelated Corp</a></h2><a class="result__snippet" href="x">Nothing relevant</a></div>`; };
const ddgOK = n => ({ statusCode: 200, body: ddgHtml(n) });
const base = { imase, queueSheet, outreachSheet, qwen, ddg: ddgOK };

console.log('\n=== RANGE / URL ===');
const cfg0 = run('Config', { reg: {} })[0].json; const reg0 = { Config: [{ json: cfg0 }] };
const u1 = evalExpr('Sheets API: Research Queue', 'url', reg0), u2 = evalExpr('Sheets API: Outreach Review', 'url', reg0);
console.log(u1); console.log(u2);
ok(decodeURIComponent(u1.split('/values/')[1]) === "'Research Queue'!A:ZZ" && decodeURIComponent(u2.split('/values/')[1]) === "'Outreach Review'!A:ZZ", "ranges decode to 'Research Queue'!A:ZZ and 'Outreach Review'!A:ZZ");
ok(!/ /.test(u1 + u2) && /%20/.test(u1) && /%3AZZ/.test(u1), 'ranges are URL-encoded (no raw spaces/colons)');
let threw = ''; try { new Function('$', '$input', '$json', node('Config').parameters.jsCode)($ => ({}), {}, {}); } catch (e) { threw = e.message; }
ok(/replace PASTE_YOUR_SPREADSHEET_ID_HERE/.test(threw), 'Config fails with a clear message while the spreadsheet ID is still the placeholder');

console.log('\n=== RUN 1: research ON (default config), all prospects ===');
const r1 = pipeline(base);
const pnames = r1.scored.map(s => s.json.prospect.company_name);
console.log('processed:', pnames.join(', '));
ok(r1.cfg.run.research_enabled && r1.cfg.routing.require_research_for_outreach && r1.cfg.routing.min_icp_for_outreach === 70 && r1.cfg.routing.min_overall_for_outreach === 60, 'config: research on, research required, ICP>=70, overall>=60');
ok(pnames.length === 9 && !pnames.includes('Old Co') && pnames.filter(n => /northwind/i.test(n)).length === 1, '12 rows -> 9 processed (blank row, in-sheet duplicate, Old Co already in queue removed)');
const by = n => r1.routed.find(r => r.json.__s.company === n).json;
const inRow = n => r1.scored.find(s => s.json.prospect.company_name === n).json;
ok(by('Northwind Analytics').__route === 'outreach', 'Northwind -> Outreach Review (all gates pass)');
ok(by('Apex Cloud Services').__route === 'outreach', 'Apex -> Outreach Review');
ok(by('CloudCove').__route === 'research_queue' && /synthetic/.test(by('CloudCove')['queue_reason']), 'CloudCove (synthetic) -> Queue with reason');
ok(by('Bluefin Logistics').__s.failed && by('Bluefin Logistics').__route === 'research_queue', 'malformed JSON -> failed -> Queue');
ok(by('Maple Retail').__s.failed, 'Ollama error -> failed -> Queue');
ok(by('Delta Fintech').__s.failed && /mismatch/.test(inRow('Delta Fintech').errors.join()), "other company's analysis REJECTED (name/key mismatch)");
ok(by('Zenith Software').__s.failed && /prospect_key_mismatch/.test(inRow('Zenith Software').errors.join()), 'wrong prospect_key echo REJECTED');
ok(inRow('Orchid Health').flags.includes('budget_downgraded') && by('Orchid Health').__route === 'research_queue', 'invented "confirmed" budget downgraded; low ICP -> Queue');
ok(by('Halcyon Partners').__route === 'research_queue', 'missing essentials -> Queue');
const nwj = inRow('Northwind Analytics').analysis.judged, apj = inRow('Apex Cloud Services').analysis.judged;
ok(nwj.authority.status === 'inferred' && inRow('Northwind Analytics').flags.includes('authority_title_only'), 'AUTHORITY: title-only "confirmed" downgraded to inferred');
ok(apj.authority.status === 'confirmed', 'AUTHORITY: explicit "approves vendor purchases" evidence -> confirmed');
ok(apj.timeline.status === 'inferred' && inRow('Apex Cloud Services').flags.includes('timeline_evidence_not_about_timing'), 'TIMELINE: traceable but non-timing evidence downgraded to inferred');
console.log('  Apex timeline ->', apj.timeline.status, '|', inRow('Apex Cloud Services').analysis.recommended_contact_timing);
ok(inRow('Northwind Analytics').analysis.recommended_contact_timing.startsWith('Timing unknown'), 'unknown timeline -> contact timing says unknown (not invented)');
const nwSR = inRow('Northwind Analytics').analysis.search_result_evidence[0];
ok(nwSR && /not independently verified/.test(nwSR.level) && nwSR.source_url.startsWith('https://') && nwSR.excerpt, 'search evidence labelled "search-result evidence", URL + excerpt preserved');
const nw = inRow('Northwind Analytics').scores;
console.log('  Northwind ICP/BANT/overall/tier', nw.icp_score, nw.bant_score, nw.overall, nw.tier, '| confidence:', inRow('Northwind Analytics').evidence_confidence);
ok(nw.bant_breakdown.length === 4 && nw.bant_breakdown.map(x => x.criterion).join() === 'budget,authority,need,timeline', 'BANT has all four dimensions');
ok(Math.abs(nw.overall - (nw.icp_score * .7 + nw.bant_score * .3)) < .06, 'overall = ICP*0.7 + BANT*0.3');
const ov = r1.routed.map(r => r.json.__s.overall); ok(ov.every((v, i) => i === 0 || ov[i - 1] >= v), 'whole-batch ranking descending');
const keyOf = n => imase.find(x => x.company_name === n); 
ok(r1.routed.every(r => { const p = r1.scored.find(s => s.json.prospect.prospect_id === r.json.__s.key).json.prospect; return p.company_name === r.json.__s.company; }), 'prospect_key stays attached to the right company across the loop');
const oRows = run('Clean Outreach Rows', { all: r1.routed.filter(r => r.json.__route === 'outreach'), reg: {} });
const qRows = run('Clean Queue Rows', { all: r1.routed.filter(r => r.json.__route !== 'outreach'), reg: {} });
ok(oRows.every(r => Object.keys(r.json).join() === outreachSheet[0].join()) && qRows.every(r => Object.keys(r.json).join() === queueSheet[0].join()), 'row keys == real sheet headers exactly (both sheets)');
const o1 = oRows.find(r => r.json['Company'] === 'Northwind Analytics').json; console.log('  sample Outreach row:', JSON.stringify(o1).slice(0, 1100));
const MUST = ['Prospect Key', 'Budget Status', 'Budget Evidence', 'Authority Status', 'Authority Evidence', 'Need Status', 'Need Evidence', 'Timeline Status', 'Timeline Evidence', 'Recommended Contact Timing', 'Unknown Information', 'Research Actions', 'Source Count', 'Research Sources', 'Evidence Confidence', 'Review Status', 'Review Eligible', 'Recommended Solution', 'Subject', 'Email Draft'];
const blanks = MUST.filter(h => o1[h] === '' || o1[h] === undefined); ok(!blanks.length, 'no important Outreach column blank ' + blanks.join());
ok(o1['Outreach Allowed'] === false && o1['Approval Status'] === 'PENDING' && o1['Review Status'] === 'PENDING_HUMAN_REVIEW', 'Outreach Allowed=FALSE, approval PENDING, review PENDING_HUMAN_REVIEW');
ok(oRows.length > 0 && oRows.concat(qRows).every(r => (r.json['Outreach Allowed'] ?? r.json['outreach_allowed']) === false), 'outreach_allowed FALSE on every record, both sheets');
ok(qRows.every(r => r.json.review_eligible === false && r.json.review_status === 'RESEARCH_REQUIRED'), 'queue rows: review_eligible FALSE, RESEARCH_REQUIRED');
ok(qRows.every(r => r.json.queue_reason && r.json.next_step), 'queue rows always carry reason + next step');
console.log('  warnings:', JSON.stringify(r1.summary.warnings));
console.log('  tiers', JSON.stringify(r1.summary.tier_counts), 'routing', JSON.stringify(r1.summary.routing_counts));

console.log('\n=== HEADER STRICTNESS ===');
let e1 = ''; try { pipeline({ ...base, queueSheet: [queueSheet[0].concat(['Mystery Column'])] }); } catch (e) { e1 = e.message; }
ok(/Mystery Column/.test(e1) && /not recognised/.test(e1), 'unrecognised header stops the run BEFORE any Qwen call, naming the header');
let e2 = ''; try { pipeline({ ...base, queueSheet: [queueSheet[0].concat(['Mystery Column'])], cfgPatch: c => c.routing.optional_blank_headers = ['Mystery Column'] }); } catch (e) { e2 = e.message; }
ok(!e2, 'user-owned header can be whitelisted via optional_blank_headers');
let e3 = ''; try { pipeline({ ...base, queueSheet: [queueSheet[0].concat(['Mystery Column'])], cfgPatch: c => c.header_overrides = { 'Mystery Column': 'next_step' } }); } catch (e) { e3 = e.message; }
ok(!e3, 'header_overrides can map a custom header');
// every output field is actually produced: header row = every field name, both sheets
const allSheet = [FIELDS];
const rAll = pipeline({ ...base, queueSheet: allSheet, outreachSheet: allSheet });
const aRow = run('Clean Outreach Rows', { all: rAll.routed.filter(r => r.json.__route === 'outreach'), reg: {} })[0].json;
ok(FIELDS.every(f => f in aRow), `all ${FIELDS.length} defined output fields can be written`);
console.log('  fields blank on a fully-gated Outreach row (informational):', FIELDS.filter(f => aRow[f] === '').join() || 'none');

console.log('\n=== ROUTING GATES ===');
const gate = (patch, imaseSet, ddg) => pipeline({ ...base, imase: imaseSet || imase.slice(0, 1), ddg: ddg || ddgOK, cfgPatch: patch });
ok(gate(c => c.routing.min_overall_for_outreach = 99).routed[0].json.__route === 'research_queue' && /low_priority_score/.test(gate(c => c.routing.min_overall_for_outreach = 99).routed[0].json.queue_reason), 'overall below minimum -> Queue (low_priority_score)');
ok(/low_icp_fit/.test(gate(c => c.routing.min_icp_for_outreach = 101).routed[0].json.queue_reason), 'ICP below minimum -> Queue (low_icp_fit)');
const blocked = gate(null, null, () => ({ statusCode: 202, body: 'anomaly' }));
ok(blocked.routed[0].json.__route === 'research_queue' && /research_unavailable/.test(blocked.routed[0].json.queue_reason) && blocked.scored[0].json.research.status === 'unavailable', 'blocked search (HTTP 202) -> unavailable -> Queue');
ok(gate(null, null, () => ({ error: { message: 'ENOTFOUND' } })).routed[0].json.__route === 'research_queue', 'network error -> Queue');
const noEv = pipeline({ ...base, imase: imase.slice(0, 1), qwen: (n, p, pr) => ({ response: good(n, pr.prospect_id, { search_result_evidence: [], problem_alignment: st('confirmed', 'supplied', 'manual lead qualification'), buying_trigger: st('confirmed', 'supplied', 'Series B announced last quarter') }) }) });
ok(noEv.routed[0].json.__route === 'research_queue' && /insufficient_evidence/.test(noEv.routed[0].json.queue_reason), 'research ok but no search-result evidence -> Queue (insufficient_evidence)');
const contra = pipeline({ ...base, imase: imase.slice(0, 1), qwen: (n, p, pr) => ({ response: good(n, pr.prospect_id, { contradictions: ['Search says company has 20 staff; sheet says 220'] }) }) });
ok(/conflicting_evidence/.test(contra.routed[0].json.queue_reason) && contra.routed[0].json.__route === 'research_queue', 'unresolved contradiction -> Queue');
const fake = pipeline({ ...base, imase: imase.slice(0, 1), qwen: (n, p, pr) => ({ response: good(n, pr.prospect_id, { search_result_evidence: [{ fact: 'Northwind won an industry award in 2021', source_url: 'https://made-up.example/x' }] }) }) });
ok(fake.scored[0].json.analysis.search_result_evidence.length === 0 && fake.scored[0].json.flags.includes('unsourced_search_evidence_dropped'), 'search evidence with an invented URL is dropped');
const r2 = pipeline({ ...base, maxProspects: 1 }); ok(r2.scored.length === 1, 'max_prospects=1 processes a single prospect');
let e4 = ''; try { run('Clean Outreach Rows', { all: [{ json: { 'Outreach Allowed': true } }], reg: {} }); } catch (e) { e4 = e.message; }
ok(/SAFETY/.test(e4), 'safety guard throws if outreach_allowed is ever not FALSE');
console.log(fails ? `\n${fails} FAILED` : '\nALL CHECKS PASSED (static + mocked-data logic only; NOT executed in n8n)'); process.exit(fails ? 1 : 0);
