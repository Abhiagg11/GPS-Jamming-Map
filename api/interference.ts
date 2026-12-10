export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const upstream = await fetch(
      'https://api.gpsinterference.com/v1/interference/latest',
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'GPS-Interference-Monitor/1.0',
        },
      }
    );

    if (!upstream.ok) {
      res
        .status(upstream.status)
        .json({ error: `Upstream feed returned ${upstream.status}` });
      return;
    }

    const data = await upstream.json();
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=300');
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
