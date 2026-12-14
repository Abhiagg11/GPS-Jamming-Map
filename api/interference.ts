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

async function fetchFromEndpoints(suffix: string): Promise<{
  ok: boolean;
  status: number;
  data?: any;
  error?: string;
}> {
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
        return { ok: true, status: 200, data: JSON.parse(text) };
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

  return { ok: false, status: lastStatus, error: lastError };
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
  const result = await fetchFromEndpoints(suffix);

  if (result.ok) {
    res.setHeader(
      'Cache-Control',
      isValidDate
        ? 'public, s-maxage=3600, stale-while-revalidate=600'
        : 'public, s-maxage=300, stale-while-revalidate=120'
    );
    res.status(200).json(result.data);
    return;
  }

  if (isValidDate && result.status === 404) {
    const latestResult = await fetchFromEndpoints('latest');
    if (latestResult.ok && latestResult.data) {
      if (latestResult.data.history_date === suffix) {
        res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=120');
        res.status(200).json(latestResult.data);
        return;
      }
      res.status(404).json({
        error: result.error,
        latestAvailableDate: latestResult.data.history_date || null,
      });
      return;
    }
  }

  res.status(result.status).json({ error: result.error });
}
