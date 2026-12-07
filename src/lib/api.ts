export async function postJson<T>(
  url: string,
  payload: unknown,
  fallbackError: string
): Promise<T> {
  const attempt = async (): Promise<{ res: Response; text: string }> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    return { res, text };
  };

  let { res, text } = await attempt();
  const trimmed = text.trimStart();
  const looksLikeHtml =
    trimmed.startsWith('<') ||
    trimmed.toLowerCase().startsWith('<!doctype') ||
    trimmed.toLowerCase().startsWith('<html');

  // Cloud Run / preview container may return a brief HTML wake-up or proxy page on first cold hit.
  // Ping /api/health and retry once automatically before surfacing an error.
  if (looksLikeHtml) {
    try {
      await fetch('/api/health', { cache: 'no-store' });
    } catch {
      // ignore warm-up error
    }
    await new Promise((r) => setTimeout(r, 1200));
    ({ res, text } = await attempt());
  }

  const retryTrimmed = text.trimStart();
  if (
    retryTrimmed.startsWith('<') ||
    retryTrimmed.toLowerCase().startsWith('<!doctype') ||
    retryTrimmed.toLowerCase().startsWith('<html')
  ) {
    throw new Error(
      'Sunucu uyku modundan uyanıyor veya oturum süresi doldu. Tarayıcıda sayfayı yenileyip (F5) tekrar deneyin.'
    );
  }

  let data: any;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(fallbackError);
  }

  if (!res.ok) {
    throw new Error(data?.error || fallbackError);
  }

  return data as T;
}
