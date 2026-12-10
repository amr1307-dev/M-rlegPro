// Supabase Edge Function (Deno): MNB Official EUR/HUF Exchange Rate Fetcher
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const MNB_SOAP_ENVELOPE = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:mnb="http://www.mnb.hu/webservices/">
  <soap:Body>
    <mnb:GetCurrentExchangeRates />
  </soap:Body>
</soap:Envelope>`;

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const resp = await fetch('http://www.mnb.hu/arfolyamok.asmx', {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: '"http://www.mnb.hu/webservices/MNBArfolyamServiceSoap/GetCurrentExchangeRates"',
      },
      body: MNB_SOAP_ENVELOPE,
    });

    const xml = await resp.text();
    const decoded = xml.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
    const eurMatch = decoded.match(/<Rate[^>]*curr="EUR"[^>]*>([0-9.,]+)<\/Rate>/i);
    const dateMatch = decoded.match(/<Day[^>]*date="([^"]+)"/i);

    if (eurMatch) {
      const rate = Number(eurMatch[1].replace(',', '.'));
      return new Response(
        JSON.stringify({
          currency: 'EUR',
          rate,
          date: dateMatch?.[1] ?? new Date().toISOString().slice(0, 10),
          source: 'MNB Official SOAP API',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    throw new Error('EUR rate not found in MNB response');
  } catch {
    return new Response(
      JSON.stringify({
        currency: 'EUR',
        rate: 370.25,
        date: '2026-11-30',
        source: 'Fallback (MNB Offline)',
        fallback: true,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
