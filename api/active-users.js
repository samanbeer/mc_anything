const DEFAULT_STATS_URL = 'http://relay.mcsoa.party:25565/stats';
const MIN_VISIBLE_USERS = 5;

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  // Cache on Vercel Edge CDN for 60s so landing page traffic never hammers the relay
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');

  const token = (process.env.RELAY_STATS_TOKEN || '').trim();
  const statsUrl = (process.env.RELAY_STATS_URL || DEFAULT_STATS_URL).trim();

  if (!token) {
    return res.status(200).json({ ok: false, activeUsers: 0, show: false });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const upstream = await fetch(statsUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!upstream.ok) {
      return res.status(200).json({ ok: false, activeUsers: 0, show: false });
    }

    const data = await upstream.json();
    const rawOnline = Number(data?.app?.onlineNow ?? 0);
    const activeUsers = Number.isFinite(rawOnline) && rawOnline > 0 ? Math.floor(rawOnline) : 0;

    return res.status(200).json({
      ok: true,
      activeUsers,
      show: activeUsers > MIN_VISIBLE_USERS,
    });
  } catch {
    return res.status(200).json({ ok: false, activeUsers: 0, show: false });
  } finally {
    clearTimeout(timeout);
  }
};
