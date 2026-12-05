const TTL = {
  openMeteo: 900,
  ims: 900,
  stop: 86400,
  siri: 25
};

async function proxyWithEdgeCache(request, env, targetUrl, ttlSec, init = {}) {
  const cache = caches.default;
  const cacheKey = new Request(request.url, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    const h = new Headers(cached.headers);
    h.set('X-Edge-Cache', 'HIT');
    return new Response(cached.body, { status: cached.status, headers: h });
  }

  const upstream = await fetch(targetUrl, init);
  if (!upstream.ok) {
    return new Response(upstream.body, { status: upstream.status, headers: upstream.headers });
  }
  const body = await upstream.arrayBuffer();
  const headers = new Headers(upstream.headers);
  headers.set('Cache-Control', `public, max-age=${ttlSec}`);
  headers.set('X-Edge-Cache', 'MISS');
  const res = new Response(body, { status: upstream.status, headers });
  await cache.put(cacheKey, res.clone());
  return res;
}

export default {
  async fetch(request, env) {
    const sec = String(env.CACHE_SECRET || '').trim();
    if (sec) {
      const got = String(request.headers.get('x-downloader-secret') || '').trim();
      if (got !== sec) return new Response(JSON.stringify({ ok: false, error: 'forbidden' }), { status: 403 });
    }

    const u = new URL(request.url);
    if (u.pathname === '/cache/health' || u.pathname === '/cache/stats') {
      return Response.json({ ok: true, runtime: 'cloudflare-workers-edge-cache', cache_api: true });
    }
    if (u.pathname === '/cache/open-meteo' || u.pathname === '/open-meteo') {
      const target = `https://api.open-meteo.com/v1/forecast?${u.searchParams.toString()}`;
      return proxyWithEdgeCache(request, env, target, TTL.openMeteo, { headers: { 'User-Agent': 'KavAI-Edge/1.0' } });
    }
    if (u.pathname === '/cache/ims') {
      const cache = caches.default;
      const cacheKey = new Request(request.url, { method: 'GET' });
      const cached = await cache.match(cacheKey);
      if (cached) {
        const h = new Headers(cached.headers);
        h.set('X-Edge-Cache', 'HIT');
        return new Response(cached.body, { status: 200, headers: h });
      }
      const [r1, r2] = await Promise.allSettled([
        fetch('https://ims.gov.il/sites/default/files/ims_data/xml_files/isr_country.xml', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
        fetch('https://ims.gov.il/sites/default/files/ims_data/xml_files/isr_cities.xml', { headers: { 'User-Agent': 'Mozilla/5.0' } })
      ]);
      const toB64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
      const countryXmlB64 = r1.status === 'fulfilled' && r1.value.ok ? toB64(await r1.value.arrayBuffer()) : '';
      const citiesXmlB64 = r2.status === 'fulfilled' && r2.value.ok ? toB64(await r2.value.arrayBuffer()) : '';
      if (!countryXmlB64 && !citiesXmlB64) {
        return Response.json({ ok: false, error: 'ims upstream unavailable' }, { status: 502 });
      }
      const payload = JSON.stringify({ ok: true, countryXmlB64, citiesXmlB64, cachedAt: Date.now() });
      const res = new Response(payload, {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${TTL.ims}`, 'X-Edge-Cache': 'MISS' }
      });
      await cache.put(cacheKey, res.clone());
      return res;
    }
    const stopM = /^\/cache\/stop\/(\d{4,5})$/.exec(u.pathname);
    if (stopM) {
      return proxyWithEdgeCache(
        request,
        env,
        `https://open-bus-stride-api.hasadna.org.il/gtfs_stops/list?code=${stopM[1]}&limit=5`,
        TTL.stop,
        { headers: { Accept: 'application/json', 'User-Agent': 'KavAI-Edge/1.0' } }
      );
    }
    const siriM = /^\/cache\/siri\/(\d{4,5})$/.exec(u.pathname);
    if (siriM) {
      return proxyWithEdgeCache(
        request,
        env,
        `https://curlbus.app/${siriM[1]}`,
        TTL.siri,
        { headers: { Accept: 'application/json', 'User-Agent': 'KavAI-Edge/1.0' } }
      );
    }
    return Response.json({ ok: false, error: 'not found' }, { status: 404 });
  }
};
