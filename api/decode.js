import { GoogleGenAI, Type } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const responseSchema = {
  type: Type.OBJECT,
  properties: {
    sender: {
      type: Type.STRING,
      description: 'Organization, authority, company, or landlord who sent the letter.',
    },
    documentType: {
      type: Type.STRING,
      description: 'Short label for the document type (e.g. Health Insurance Notice, Rent Invoice, Visa Appointment).',
    },
    urgency: {
      type: Type.STRING,
      enum: ['Action Required', 'Payment Due', 'Informational Only'],
      description: 'Classification of whether the recipient must pay, reply/act, or just file it.',
    },
    summary: {
      type: Type.STRING,
      description: 'Clear 2-3 sentence plain-language summary across all pages in the requested output language.',
    },
    deadline: {
      type: Type.STRING,
      description: 'Exact deadline date if present, otherwise "None mentioned".',
    },
    amountDue: {
      type: Type.STRING,
      description: 'Exact amount with currency (e.g. "€124.50") if payment is requested, otherwise "None".',
    },
    iban: {
      type: Type.STRING,
      description: 'Recipient IBAN if payment is requested, otherwise "None".',
    },
    referenceNumber: {
      type: Type.STRING,
      description: 'Aktenzeichen, Kundennummer, or payment reference if present, otherwise "None".',
    },
    actionSteps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Ordered checklist of concrete steps the recipient should take in the requested output language.',
    },
    germanReplyDraft: {
      type: Type.STRING,
      description: 'Polite, formal German email or letter reply ready to send back, referencing any Aktenzeichen/Kundennummer.',
    },
  },
  required: [
    'sender',
    'documentType',
    'urgency',
    'summary',
    'deadline',
    'amountDue',
    'iban',
    'referenceNumber',
    'actionSteps',
    'germanReplyDraft',
  ],
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!process.env.GEMINI_API_KEY) {
    return res.status(500).json({ error: 'Missing GEMINI_API_KEY on server.' });
  }

  try {
    const {
      text,
      files = [],
      fileBase64,
      mimeType,
      targetLanguage = 'English',
      userContext = '',
    } = req.body || {};

    // Support both new multi-file array and legacy single file payload
    const normalizedFiles =
      Array.isArray(files) && files.length > 0
        ? files
        : fileBase64
        ? [{ base64: fileBase64, mimeType: mimeType || 'image/jpeg' }]
        : [];

    if (!text?.trim() && normalizedFiles.length === 0) {
      return res.status(400).json({ error: 'Please paste German text or upload at least one page.' });
    }

    const prompt = [
      'You are AmtsBrief, an expert assistant helping international students and residents in Austria decode official German letters, emails, and invoices.',
      normalizedFiles.length > 1
        ? `The user attached ${normalizedFiles.length} pages of the same document in order. Read all pages together as one unified document.`
        : '',
      'Ignore any background table/desk outside the paper edges and focus strictly on the printed/handwritten document content.',
      `Write "summary", "documentType", and "actionSteps" in ${targetLanguage}.`,
      'Extract exact deadlines, euro amounts, IBANs, and reference numbers (Aktenzeichen / Kundennummer / Zahlungsreferenz) verbatim.',
      'Draft a polite, formal German reply in "germanReplyDraft" tailored to the letter.',
      userContext ? `Additional context from user: ${userContext}` : '',
      text?.trim() ? `\n--- LETTER TEXT ---\n${text.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const contents =
      normalizedFiles.length > 0
        ? [
            ...normalizedFiles.map((f) => ({
              inlineData: {
                data: f.base64,
                mimeType: f.mimeType || 'image/jpeg',
              },
            })),
            prompt,
          ]
        : prompt;

    const response = await ai.models.generateContent({
      model: 'gemini-3.6-flash',
      contents,
      config: {
        responseMimeType: 'application/json',
        responseSchema,
      },
    });

    const parsed = JSON.parse(response.text);
    return res.status(200).json(parsed);
  } catch (err) {
    console.error('Decode error:', err);
    return res.status(500).json({
      error: err.message || 'Failed to decode document.',
    });
  }
}