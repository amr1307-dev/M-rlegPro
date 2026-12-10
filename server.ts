import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  getOrCreateUser,
  loadOrSeedWorkspaceForUser,
  saveWorkspaceForUser,
} from './src/db/workspaceStore.ts';
import type { WorkspaceState } from './src/types/accounting.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const MNB_SOAP_URL = 'http://www.mnb.hu/arfolyamok.asmx';
const MNB_SOAP_ENVELOPE = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:mnb="http://www.mnb.hu/webservices/">
  <soap:Body>
    <mnb:GetCurrentExchangeRates />
  </soap:Body>
</soap:Envelope>`;

const ocrRequestSchema = z.object({
  base64Data: z.string().min(10),
  mimeType: z.string().min(3),
  fileName: z.string().max(260).optional(),
});

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  // 1. Official MNB EUR/HUF Exchange Rate API Proxy with graceful fallback
  app.get('/api/mnb-rate', async (_req, res) => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const response = await fetch(MNB_SOAP_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          SOAPAction:
            '"http://www.mnb.hu/webservices/MNBArfolyamServiceSoap/GetCurrentExchangeRates"',
        },
        body: MNB_SOAP_ENVELOPE,
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!response.ok) {
        throw new Error(`MNB HTTP ${response.status}`);
      }

      const rawXml = await response.text();
      const decoded = rawXml
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"');
      const eurMatch = decoded.match(/<Rate[^>]*curr="EUR"[^>]*>([0-9.,]+)<\/Rate>/i);
      const dateMatch = decoded.match(/<Day[^>]*date="([^"]+)"/i);

      if (eurMatch && eurMatch[1]) {
        const parsedRate = Number(eurMatch[1].replace(',', '.'));
        if (!Number.isNaN(parsedRate) && parsedRate > 100 && parsedRate < 1000) {
          res.json({
            currency: 'EUR',
            rate: parsedRate,
            date: dateMatch?.[1] ?? new Date().toISOString().slice(0, 10),
            source: 'MNB Official SOAP API',
            fallback: false,
          });
          return;
        }
      }
      throw new Error('Could not parse EUR rate from MNB XML response');
    } catch (error) {
      console.warn('MNB API fallback activated:', error instanceof Error ? error.message : error);
      res.json({
        currency: 'EUR',
        rate: 370.25,
        date: '2026-11-30',
        source: 'MNB Fallback (offline / manual override)',
        fallback: true,
      });
    }
  });

  // 2. Server-Side Gemini API Invoice & Proforma OCR Endpoint
  app.post('/api/ocr/extract-invoice', async (req, res) => {
    const parsed = ocrRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid upload payload. Provide base64 file data and mimeType.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in Settings > Secrets. Add a Gemini API key to enable live document extraction.',
      });
      return;
    }

    const { base64Data, mimeType, fileName } = parsed.data;
    const normalizedMime = mimeType === 'image/heic' || mimeType === 'image/heif' ? 'image/jpeg' : mimeType;

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: normalizedMime,
                data: base64Data,
              },
            },
            {
              text: `You are a certified Hungarian accountant (Mérlegképes könyvelő) extracting fields from a Hungarian or EU supplier invoice, proforma invoice (Proforma Számla), or fuel receipt (${fileName ?? 'document'}).
Return strictly structured JSON:
- supplierName: Full legal supplier name (Szállító neve).
- supplierTaxId: Hungarian Adószám in exact XXXXXXXX-X-XX format (if EU VAT or partially unclear, provide best match and lower confidence below 90).
- invoiceNumber: Számla sorszáma.
- issueDate: YYYY-MM-DD (Kiállítás kelte).
- fulfillmentDate: YYYY-MM-DD (Teljesítés kelte; if absent use issueDate with confidence <= 90).
- currency: "HUF" or "EUR".
- netAmount: Numeric Nettó összeg.
- vatRate: Integer Hungarian ÁFA kulcs (27, 18, 5, or 0).
- vatAmount: Numeric ÁFA összeg.
- grossAmount: Numeric Bruttó összeg.
- category: One of "Üzemanyag", "Útdíj", "Szerviz", "Irodaszer", "Egyéb".
- confidences: Honest 0-100 confidence score for every extracted field.`,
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
                required: [
                  'supplierName',
                  'supplierTaxId',
                  'invoiceNumber',
                  'issueDate',
                  'fulfillmentDate',
                  'netAmount',
                  'vatRate',
                  'vatAmount',
                  'grossAmount',
                  'category',
                ],
              },
            },
            required: [
              'supplierName',
              'supplierTaxId',
              'invoiceNumber',
              'issueDate',
              'fulfillmentDate',
              'currency',
              'netAmount',
              'vatRate',
              'vatAmount',
              'grossAmount',
              'category',
              'confidences',
            ],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty extraction response.' });
        return;
      }

      const data = JSON.parse(rawText);
      res.json({ extracted: data });
    } catch (error) {
      console.error('Gemini invoice OCR error:', error);
      const message =
        error instanceof Error ? error.message : 'Failed to extract invoice via Gemini API';
      res.status(502).json({ error: message });
    }
  });

  // 2B. Server-Side Gemini AI Automated Client Report & Email Generator (HU & EN)
  app.post('/api/reports/client-summary', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in Settings > Secrets. Add a Gemini API key to generate AI client reports.',
      });
      return;
    }

    const { company, run, metrics } = req.body ?? {};
    if (!company || !run || !metrics) {
      res.status(400).json({ error: 'Missing company, payroll run, or financial metrics.' });
      return;
    }

    try {
      const prompt = `You are a senior Hungarian certified accountant (Mérlegképes könyvelő) writing the formal monthly financial summary email and executive report for a client company owner.

STRICT ACCURACY RULE: Use ONLY the exact verified HUF figures provided below. Do not invent, alter, or round any numbers.

Client Company: ${company.name} (${company.legalForm}), Adószám: ${company.taxId}
Owner / Primary Contact: ${company.contactName}
Period: ${run.periodLabelHu} (${run.periodLabelEn}) · Working days: ${run.workingDays} · EUR/HUF rate: ${run.eurHufRate}
Payout Date: ${run.payoutDate} · NAV Filing & Payment Deadline: ${company.navDeadline}
Missing Documents: ${(company.missingDocs ?? []).length > 0 ? company.missingDocs.join(', ') : 'None (all received)'}

VERIFIED MONTHLY NUMBERS (HUF):
- Staff count: ${metrics.employeeCount} (${metrics.driverCount} drivers)
- Gross Taxable Wage (Bruttó munkabér): ${metrics.totalGrossWageHuf} HUF
- Tax-Free Allowances (Adómentes napidíjak & üzemanyag): ${metrics.totalTaxFreeAllowancesHuf} HUF
- Net Payable Salary Total (Kifizetendő nettó bér): ${metrics.totalNetPayableHuf} HUF
- NAV Transfer — SZJA (15%, adónemkód 103): ${metrics.totalSzjaHuf} HUF
- NAV Transfer — TB járulék (18.5%, adónemkód 195): ${metrics.totalTbHuf} HUF
- NAV Transfer — Szocho adó (13%, adónemkód 258): ${metrics.totalSzochoHuf} HUF
- Total NAV Tax Transfers Due: ${metrics.totalNavTransferHuf} HUF
- Total Employer Payroll Cost (Teljes bérköltség): ${metrics.totalEmployerCostHuf} HUF
- Processed Incoming Invoices: ${metrics.invoiceCount} docs | Net: ${metrics.invoiceNetTotalHuf} HUF | Deductible ÁFA: ${metrics.invoiceDeductibleVatHuf} HUF | Gross: ${metrics.invoiceGrossTotalHuf} HUF | Flagged VAT discrepancies: ${metrics.invoiceDiscrepancyCount}

Generate:
1. huSubject: Concise formal Hungarian email subject line.
2. huBody: Ready-to-send formal business Hungarian email ("Tisztelt ...") clearly presenting total payroll cost, exact net payout, itemized NAV transfers with tax codes & deadline, deductible ÁFA position, and any missing document reminders.
3. enSubject: Concise formal English email subject line.
4. enBody: Ready-to-send formal business English translation preserving official Hungarian tax terms (SZJA, TB járulék, Szocho, NAV, ÁFA).
5. actionChecklistHu: 3–5 concise Hungarian bullet action items for the company owner.
6. actionChecklistEn: 3–5 concise English bullet action items for the company owner.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              huSubject: { type: Type.STRING },
              huBody: { type: Type.STRING },
              enSubject: { type: Type.STRING },
              enBody: { type: Type.STRING },
              actionChecklistHu: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              actionChecklistEn: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              'huSubject',
              'huBody',
              'enSubject',
              'enBody',
              'actionChecklistHu',
              'actionChecklistEn',
            ],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty client summary response.' });
        return;
      }

      const report = JSON.parse(rawText);
      res.json({
        report: {
          ...report,
          generatedAt: new Date().toISOString(),
        },
      });
    } catch (error) {
      console.error('Gemini client report generation error:', error);
      const message =
        error instanceof Error ? error.message : 'Failed to generate client summary report';
      res.status(502).json({ error: message });
    }
  });

  // 3. Protected PostgreSQL Workspace Routes (Firebase Auth Bearer Token)
  app.get('/api/workspace', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'accountant@merlegpro.hu';
      const user = await getOrCreateUser(uid, email);
      const workspace = await loadOrSeedWorkspaceForUser(user.id);
      res.json({ workspace });
    } catch (error) {
      console.error('GET /api/workspace failed:', error);
      const message = error instanceof Error ? error.message : 'Failed to load workspace';
      res.status(500).json({ error: message });
    }
  });

  app.put('/api/workspace/sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? 'accountant@merlegpro.hu';
      const workspace = req.body?.workspace as WorkspaceState | undefined;
      if (!workspace || !Array.isArray(workspace.companies)) {
        res.status(400).json({ error: 'Invalid workspace payload.' });
        return;
      }
      const user = await getOrCreateUser(uid, email);
      await saveWorkspaceForUser(user.id, workspace);
      res.json({ ok: true, syncedAt: new Date().toISOString() });
    } catch (error) {
      console.error('PUT /api/workspace/sync failed:', error);
      const message = error instanceof Error ? error.message : 'Failed to sync workspace';
      res.status(500).json({ error: message });
    }
  });

  // Vite dev middleware or production static bundle
  const isProd = process.env['NODE_ENV'] === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MérlegPro server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
