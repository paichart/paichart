async () => {
  const want = ['action','source','clientIP','clientCountryName','clientAsn','clientASNDescription','clientRequestPath','userAgent','datetime','ruleId'];
  const out = {probe: 'cloudflare-edge-shape/1', zones: null, events: null, missingFields: [], typeIssues: [], rulesets: null, errors: []};
  try {
    const z = await cloudflare.request({method:'GET', path:'/zones?per_page=20'});
    const zs = (z && z.result) || [];
    out.zones = {count: zs.length, firstHasId: !!(zs[0] && zs[0].id), firstHasName: !!(zs[0] && zs[0].name), firstHasPlanName: !!(zs[0] && zs[0].plan && zs[0].plan.name)};
    if (!zs.length) return JSON.stringify(out);
    const until = new Date().toISOString(); const since = new Date(Date.now() - 7*24*3600*1000 + 60000).toISOString();
    const q = 'query { viewer { zones(filter:{zoneTag:"' + zs[0].id + '"}) { firewallEventsAdaptive(limit:1000, filter:{datetime_geq:"' + since + '", datetime_leq:"' + until + '"}, orderBy:[datetime_ASC]) { ' + want.join(' ') + ' } } } }';
    const r = await cloudflare.request({method:'POST', path:'/graphql', body:{query:q}});
    const root = r && (r.viewer ? r : (r.data || r));
    const ev = root && root.viewer && root.viewer.zones && root.viewer.zones[0] && root.viewer.zones[0].firewallEventsAdaptive;
    if (!Array.isArray(ev)) { out.errors.push('events-not-an-array'); if (r && r.errors) out.errors.push('graphql-errors:' + r.errors.length); return JSON.stringify(out); }
    out.events = {count: ev.length, capped: ev.length >= 1000};
    const missing = {}, types = {};
    ev.forEach(function (e) { want.forEach(function (k) { if (!(k in e)) missing[k] = (missing[k] || 0) + 1; else { const t = e[k] === null ? 'null' : typeof e[k]; types[k + ':' + t] = 1; } }); });
    out.missingFields = Object.keys(missing).map(function (k) { return k + ' ' + missing[k]; });
    const expect = {action:'string', source:'string', clientIP:'string', clientCountryName:'string', clientAsn:'string', clientASNDescription:'string', clientRequestPath:'string', userAgent:'string', datetime:'string', ruleId:'string'};
    Object.keys(types).forEach(function (kt) { const p = kt.split(':'); if (p[1] !== expect[p[0]] && p[1] !== 'null') out.typeIssues.push(kt); });
    try { const rs = await cloudflare.request({method:'GET', path:'/zones/' + zs[0].id + '/rulesets'}); out.rulesets = {reachable: true, customPhase: ((rs && rs.result) || []).some(function (s) { return s.phase === 'http_request_firewall_custom'; })}; }
    catch (e) { out.rulesets = {reachable: false}; }
  } catch (e) { out.errors.push(String(e).slice(0, 120)); }
  return JSON.stringify(out);
}
