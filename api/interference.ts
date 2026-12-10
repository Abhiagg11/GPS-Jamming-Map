const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function extractDateParam(req: any): string {
  if (typeof req?.query?.date === 'string') {
    return req.query.date.trim();
  }
  if (typeof req?.url === 'string') {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      return (parsed.searchParams.get('date') || '').trim();
    } catch {
      return '';
    }
  }
  return '';
}

export default async function handler(req: any, res: any) {
  if (req?.method && req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const rawDate = extractDateParam(req);
  const isValidDate = DATE_RE.test(rawDate);

  if (rawDate && rawDate !== 'latest' && !isValidDate) {
    res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    return;
  }

  const suffix = isValidDate ? rawDate : 'latest';
  const endpoints = [
    `https://api.gpsinterference.com/v1/interference/${suffix}`,
    `https://www.gpsinterference.com/v1/interference/${suffix}`,
  ];

  let lastStatus = 502;
  let lastError = 'Upstream interference feed unavailable';

  for (const url of endpoints) {
    try {
      const upstream = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        headers: {
          Accept: 'application/json, text/plain, */*',
          Referer: 'https://gpsinterference.com/',
          Origin: 'https://gpsinterference.com',
          'User-Agent': 'GPS-Interference-Monitor/1.0',
        },
      });

      if (upstream.ok) {
        const text = await upstream.text();
        const data = JSON.parse(text);
        res.setHeader(
          'Cache-Control',
          isValidDate
            ? 'public, s-maxage=3600, stale-while-revalidate=600'
            : 'public, s-maxage=300, stale-while-revalidate=120'
        );
        res.status(200).json(data);
        return;
      }

      lastStatus = upstream.status >= 400 ? upstream.status : 502;
      lastError = `Upstream returned ${upstream.status} from ${new URL(url).hostname}`;
    } catch (err) {
      lastStatus = 502;
      lastError =
        err instanceof Error
          ? `${new URL(url).hostname}: ${err.message}`
          : 'Network error reaching upstream';
    }
  }

  res.status(lastStatus).json({ error: lastError });
}
