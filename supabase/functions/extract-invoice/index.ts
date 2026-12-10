// Supabase Edge Function (Deno): AI Hungarian Invoice & Proforma OCR via Gemini API
import { GoogleGenAI, Type } from 'npm:@google/genai@latest';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const apiKey = Deno.env.get('GEMINI_API_KEY');
    if (!apiKey) {
      return new Response(JSON.stringify({ error: 'GEMINI_API_KEY is not configured' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { base64Data, mimeType, fileName } = await req.json();
    if (!base64Data || !mimeType) {
      return new Response(JSON.stringify({ error: 'Missing file payload' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          { inlineData: { mimeType, data: base64Data } },
          {
            text: `Extract structured Hungarian accounting invoice or proforma data from file "${fileName ?? 'document'}". Return exact supplier name, Hungarian tax ID (XXXXXXXX-X-XX), invoice number, issueDate (YYYY-MM-DD), fulfillmentDate (YYYY-MM-DD), currency (HUF or EUR), netAmount, vatRate (27, 18, 5, or 0), vatAmount, grossAmount, accounting category (Üzemanyag, Útdíj, Szerviz, Irodaszer, or Egyéb), and per-field confidence scores (0 to 100).`,
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            supplierName: { type: Type.STRING },
            supplierTaxId: { type: Type.STRING },
            invoiceNumber: { type: Type.STRING },
            issueDate: { type: Type.STRING },
            fulfillmentDate: { type: Type.STRING },
            currency: { type: Type.STRING },
            netAmount: { type: Type.NUMBER },
            vatRate: { type: Type.INTEGER },
            vatAmount: { type: Type.NUMBER },
            grossAmount: { type: Type.NUMBER },
            category: { type: Type.STRING },
            confidences: {
              type: Type.OBJECT,
              properties: {
                supplierName: { type: Type.NUMBER },
                supplierTaxId: { type: Type.NUMBER },
                invoiceNumber: { type: Type.NUMBER },
                issueDate: { type: Type.NUMBER },
                fulfillmentDate: { type: Type.NUMBER },
                netAmount: { type: Type.NUMBER },
                vatRate: { type: Type.NUMBER },
                vatAmount: { type: Type.NUMBER },
                grossAmount: { type: Type.NUMBER },
                category: { type: Type.NUMBER },
              },
            },
          },
        },
      },
    });

    return new Response(response.text ?? '{}', {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : 'Extraction failed' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
