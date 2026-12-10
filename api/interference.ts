cat << 'EOF' > api/interference.ts
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const rawDate =
    typeof req.query?.date === 'string' ? req.query.date.trim() : '';
  const isValidDate = DATE_RE.test(rawDate);

  if (rawDate && rawDate !== 'latest' && !isValidDate) {
    res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    return;
  }

  const upstreamUrl = isValidDate
    ? `https://api.gpsinterference.com/v1/interference/${rawDate}`
    : 'https://api.gpsinterference.com/v1/interference/latest';

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'GPS-Interference-Monitor/1.0',
      },
    });

    if (!upstream.ok) {
      res
        .status(upstream.status)
        .json({ error: `Upstream feed returned ${upstream.status}` });
      return;
    }

    const data = await upstream.json();
    res.setHeader(
      'Cache-Control',
      isValidDate
        ? 'public, s-maxage=3600, stale-while-revalidate=600'
        : 'public, s-maxage=300, stale-while-revalidate=120'
    );
    res.status(200).json(data);
  } catch (error) {
    res.status(502).json({
      error:
        error instanceof Error
          ? error.message
          : 'Failed to fetch interference feed',
    });
  }
}
EOF