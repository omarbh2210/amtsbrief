import { useState, useRef } from 'react';

const MAX_PAGES = 5;

const SAMPLE_LETTER = `Österreichische Gesundheitskasse (ÖGK)
Kundenservice Oberösterreich
Gruberstraße 77, 4021 Linz

Kundennummer: 4829-109384
Aktenzeichen: ÖGK-OÖ-2026-8841
Linz, am 28.11.2026

Vorschreibung Krankenversicherung Selbstversicherung für Studierende

Sehr geehrte(r) Versicherte(r),
für den Zeitraum 01.12.2026 bis 31.12.2026 ergibt sich ein offener Beitragsrückstand in Höhe von EUR 73,48.
Bitte überweisen Sie den Betrag bis spätestens 15.12.2026 unter Angabe Ihrer Kundennummer 4829-109384 auf folgendes Konto:
IBAN: AT48 1200 0007 0344 7102
BIC: BKAUATWW

Sollten Sie bereits einen Dauerauftrag eingerichtet haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.
Mit freundlichen Grüßen
Ihre ÖGK`;

// Automatically trims non-paper background margins, enhances contrast for text readability, and compresses size
function processDocumentImage(file, autoCrop = true) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1400;
      let w = img.width;
      let h = img.height;
      if (w > maxDim || h > maxDim) {
        const ratio = Math.min(maxDim / w, maxDim / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);

      let cropX = 0;
      let cropY = 0;
      let cropW = w;
      let cropH = h;

      if (autoCrop) {
        const imgData = ctx.getImageData(0, 0, w, h).data;
        // Estimate border brightness (desk/table background)
        let borderSum = 0;
        let borderCount = 0;
        for (let x = 0; x < w; x += 4) {
          for (const y of [2, h - 3]) {
            const idx = (y * w + x) * 4;
            borderSum += (imgData[idx] + imgData[idx + 1] + imgData[idx + 2]) / 3;
            borderCount++;
          }
        }
        const borderAvg = borderSum / Math.max(1, borderCount);

        // If background is noticeably darker than bright paper, find the paper bounding box
        if (borderAvg < 165) {
          const threshold = Math.min(210, borderAvg + 42);
          let minX = w, minY = h, maxX = 0, maxY = 0, hits = 0;

          for (let y = 0; y < h; y += 3) {
            for (let x = 0; x < w; x += 3) {
              const idx = (y * w + x) * 4;
              const lum = (imgData[idx] + imgData[idx + 1] + imgData[idx + 2]) / 3;
              if (lum > threshold) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                hits++;
              }
            }
          }

          const boxW = maxX - minX;
          const boxH = maxY - minY;
          if (hits > 100 && boxW > w * 0.25 && boxH > h * 0.25) {
            const pad = 16;
            cropX = Math.max(0, minX - pad);
            cropY = Math.max(0, minY - pad);
            cropW = Math.min(w - cropX, boxW + pad * 2);
            cropH = Math.min(h - cropY, boxH + pad * 2);
          }
        }
      }

      const outCanvas = document.createElement('canvas');
      outCanvas.width = cropW;
      outCanvas.height = cropH;
      const outCtx = outCanvas.getContext('2d');
      // Subtle scan filter: boosts contrast & sharpness for crisp OCR without washing out text
      outCtx.filter = 'contrast(1.14) brightness(1.03)';
      outCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

      const dataUrl = outCanvas.toDataURL('image/jpeg', 0.82);
      resolve({
        base64: dataUrl.split(',')[1],
        mimeType: 'image/jpeg',
        previewUrl: dataUrl,
      });
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Could not read image ${file.name}`));
    };

    img.src = url;
  });
}

function readPdfAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      resolve({
        base64: dataUrl.split(',')[1],
        mimeType: 'application/pdf',
        previewUrl: null,
      });
    };
    reader.onerror = () => reject(new Error(`Could not read PDF ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const [targetLanguage, setTargetLanguage] = useState('English');
  const [text, setText] = useState('');
  const [userContext, setUserContext] = useState('');
  const [pages, setPages] = useState([]); // [{ id, name, base64, mimeType, previewUrl }]
  const [autoCropPaper, setAutoCropPaper] = useState(true);
  const [processingFiles, setProcessingFiles] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');

  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  const isRtl = targetLanguage === 'Arabic';

  const handleFilesAdded = async (e) => {
    const incoming = Array.from(e.target.files || []);
    e.target.value = '';
    if (!incoming.length) return;

    const remainingSlots = MAX_PAGES - pages.length;
    if (remainingSlots <= 0) {
      setErrorMsg(`Maximum ${MAX_PAGES} pages per document.`);
      return;
    }

    const batch = incoming.slice(0, remainingSlots);
    setProcessingFiles(true);
    setErrorMsg('');

    try {
      const processed = [];
      for (const file of batch) {
        if (file.type === 'application/pdf') {
          if (file.size > 4 * 1024 * 1024) {
            throw new Error(`PDF "${file.name}" is larger than 4 MB.`);
          }
          const pdfData = await readPdfAsBase64(file);
          processed.push({
            id: `${Date.now()}-${Math.random()}`,
            name: file.name,
            ...pdfData,
          });
        } else if (file.type.startsWith('image/')) {
          const imgData = await processDocumentImage(file, autoCropPaper);
          processed.push({
            id: `${Date.now()}-${Math.random()}`,
            name: file.name,
            ...imgData,
          });
        }
      }
      setPages((prev) => [...prev, ...processed]);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setProcessingFiles(false);
    }
  };

  const movePage = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= pages.length) return;
    setPages((prev) => {
      const copy = [...prev];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    });
  };

  const removePage = (id) => {
    setPages((prev) => prev.filter((p) => p.id !== id));
  };

  const handleDecode = async (e) => {
    e.preventDefault();
    if (!text.trim() && pages.length === 0) {
      setErrorMsg('Scan/upload at least 1 page or paste German letter text first.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    setResult(null);

    try {
      const res = await fetch('/api/decode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          files: pages.map((p) => ({ base64: p.base64, mimeType: p.mimeType })),
          targetLanguage,
          userContext,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to analyze document.');
      }
      setResult(data);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const copyValue = async (val, key) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      prompt('Copy:', val);
    }
  };

  const urgencyColors = {
    'Payment Due': { bg: '#fef3c7', text: '#92400e', border: '#f59e0b' },
    'Action Required': { bg: '#fee2e2', text: '#991b1b', border: '#ef4444' },
    'Informational Only': { bg: '#dcfce7', text: '#166534', border: '#22c55e' },
  };

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <h1 style={styles.title}>AmtsBrief</h1>
        <p style={styles.subtitle}>
          Scan multi-page German letters & bills into English, French, or Arabic
        </p>
      </header>

      <form onSubmit={handleDecode} style={styles.card}>
        <div style={styles.rowBetween}>
          <label style={styles.label}>Output Language</label>
          <div style={styles.langRow}>
            {['English', 'French', 'Arabic'].map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setTargetLanguage(lang)}
                style={{
                  ...styles.langBtn,
                  background: targetLanguage === lang ? '#2563eb' : '#f1f5f9',
                  color: targetLanguage === lang ? '#ffffff' : '#334155',
                }}
              >
                {lang}
              </button>
            ))}
          </div>
        </div>

        {/* Multi-page Camera Scan & File Upload */}
        <div style={{ marginTop: '14px' }}>
          <div style={styles.rowBetween}>
            <label style={styles.label}>
              1. Scan or Upload Pages ({pages.length}/{MAX_PAGES})
            </label>
            <label style={styles.cropToggle}>
              <input
                type="checkbox"
                checked={autoCropPaper}
                onChange={(e) => setAutoCropPaper(e.target.checked)}
              />
              Auto-crop paper edges
            </label>
          </div>

          <div style={styles.scanActionRow}>
            {/* Direct mobile camera capture for scanning page-by-page */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFilesAdded}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              disabled={pages.length >= MAX_PAGES || processingFiles}
              onClick={() => cameraInputRef.current?.click()}
              style={styles.scanBtn}
            >
              📷 Scan Page {pages.length + 1}
            </button>

            {/* Multi-select photos or PDFs */}
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*,application/pdf"
              multiple
              onChange={handleFilesAdded}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              disabled={pages.length >= MAX_PAGES || processingFiles}
              onClick={() => galleryInputRef.current?.click()}
              style={styles.uploadBtn}
            >
              📄 Choose Photos / PDF
            </button>
          </div>

          {processingFiles && (
            <p style={{ fontSize: '0.82rem', color: '#2563eb', marginTop: '8px' }}>
              Cropping & enhancing scan...
            </p>
          )}

          {pages.length > 0 && (
            <div style={styles.pageGrid}>
              {pages.map((p, idx) => (
                <div key={p.id} style={styles.pageCard}>
                  <div style={styles.pageHeader}>
                    <span style={styles.pageBadge}>Page {idx + 1}</span>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      {idx > 0 && (
                        <button
                          type="button"
                          onClick={() => movePage(idx, -1)}
                          style={styles.iconBtn}
                          title="Move earlier"
                        >
                          ←
                        </button>
                      )}
                      {idx < pages.length - 1 && (
                        <button
                          type="button"
                          onClick={() => movePage(idx, 1)}
                          style={styles.iconBtn}
                          title="Move later"
                        >
                          →
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removePage(p.id)}
                        style={styles.iconBtn}
                        title="Remove page"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                  {p.previewUrl ? (
                    <img src={p.previewUrl} alt={`Page ${idx + 1}`} style={styles.thumbImg} />
                  ) : (
                    <div style={styles.pdfThumb}>PDF: {p.name}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Text Paste */}
        <div style={{ marginTop: '14px' }}>
          <div style={styles.rowBetween}>
            <label style={styles.label}>2. Or Paste German Text</label>
            <button
              type="button"
              onClick={() => {
                setText(SAMPLE_LETTER);
                setPages([]);
              }}
              style={styles.linkBtn}
            >
              Try Sample ÖGK Letter
            </button>
          </div>
          <textarea
            rows={4}
            style={styles.textarea}
            placeholder="Paste text from Magistrat, ÖGK, Finanzamt, landlord, or university..."
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>

        {/* Optional User Note */}
        <div style={{ marginTop: '10px' }}>
          <input
            style={styles.input}
            placeholder="Optional context (e.g. 'I already paid last week' or 'Ask for installment plan')"
            value={userContext}
            onChange={(e) => setUserContext(e.target.value)}
          />
        </div>

        <button
          type="submit"
          disabled={loading || processingFiles}
          style={{
            ...styles.primaryBtn,
            marginTop: '14px',
            opacity: loading || processingFiles ? 0.6 : 1,
          }}
        >
          {loading
            ? `Analyzing ${pages.length > 1 ? `${pages.length} pages` : 'document'}...`
            : `Decode ${pages.length > 1 ? `All ${pages.length} Pages` : 'Document'} →`}
        </button>
      </form>

      {errorMsg && <div style={styles.errorBanner}>{errorMsg}</div>}

      {result && (
        <div dir={isRtl ? 'rtl' : 'ltr'} style={styles.card}>
          <div style={styles.rowBetween}>
            <div>
              <div style={styles.senderText}>{result.sender}</div>
              <h2 style={styles.docTitle}>{result.documentType}</h2>
            </div>
            <span
              style={{
                ...styles.urgencyBadge,
                background: (urgencyColors[result.urgency] || urgencyColors['Informational Only']).bg,
                color: (urgencyColors[result.urgency] || urgencyColors['Informational Only']).text,
                borderColor: (urgencyColors[result.urgency] || urgencyColors['Informational Only']).border,
              }}
            >
              {result.urgency}
            </span>
          </div>

          <p style={styles.summaryBox}>{result.summary}</p>

          <div style={styles.metaGrid}>
            <div style={styles.metaItem}>
              <span style={styles.metaLabel}>Deadline</span>
              <strong>{result.deadline}</strong>
            </div>
            <div style={styles.metaItem}>
              <span style={styles.metaLabel}>Amount Due</span>
              <strong>{result.amountDue}</strong>
            </div>
            <div style={styles.metaItem}>
              <span style={styles.metaLabel}>Reference / Aktenzeichen</span>
              <div style={styles.copyRow}>
                <strong>{result.referenceNumber}</strong>
                {result.referenceNumber !== 'None' && (
                  <button
                    type="button"
                    onClick={() => copyValue(result.referenceNumber, 'ref')}
                    style={styles.miniCopyBtn}
                  >
                    {copiedKey === 'ref' ? '✓' : 'Copy'}
                  </button>
                )}
              </div>
            </div>
            <div style={styles.metaItem}>
              <span style={styles.metaLabel}>IBAN</span>
              <div style={styles.copyRow}>
                <strong style={{ fontSize: '0.82rem' }}>{result.iban}</strong>
                {result.iban !== 'None' && (
                  <button
                    type="button"
                    onClick={() => copyValue(result.iban, 'iban')}
                    style={styles.miniCopyBtn}
                  >
                    {copiedKey === 'iban' ? '✓' : 'Copy'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <h3 style={styles.subHeading}>What You Need To Do</h3>
          <ol style={styles.stepList}>
            {result.actionSteps?.map((step, i) => (
              <li key={i} style={{ marginBottom: '6px' }}>
                {step}
              </li>
            ))}
          </ol>

          <div dir="ltr" style={styles.replySection}>
            <div style={styles.rowBetween}>
              <h3 style={{ ...styles.subHeading, margin: 0 }}>Formal German Reply Draft</h3>
              <button
                type="button"
                onClick={() => copyValue(result.germanReplyDraft, 'reply')}
                style={styles.miniCopyBtn}
              >
                {copiedKey === 'reply' ? '✓ Copied!' : 'Copy German Reply'}
              </button>
            </div>
            <pre style={styles.replyBox}>{result.germanReplyDraft}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

const styles = {
  container: {
    maxWidth: '580px',
    margin: '0 auto',
    padding: '20px 16px',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    color: '#0f172a',
  },
  header: { textAlign: 'center', marginBottom: '18px' },
  title: { margin: 0, fontSize: '1.9rem', color: '#0f172a' },
  subtitle: { margin: '6px 0 0', color: '#475569', fontSize: '0.95rem' },
  card: {
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '14px',
    padding: '18px',
    marginBottom: '16px',
    boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
  },
  rowBetween: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  label: { fontWeight: 600, fontSize: '0.88rem', color: '#334155' },
  cropToggle: {
    display: 'flex',
    alignItems: 'center',
    gap: '5px',
    fontSize: '0.78rem',
    color: '#475569',
    cursor: 'pointer',
  },
  langRow: { display: 'flex', gap: '6px' },
  langBtn: {
    padding: '6px 12px',
    borderRadius: '999px',
    border: 'none',
    fontWeight: 600,
    fontSize: '0.82rem',
    cursor: 'pointer',
  },
  scanActionRow: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '8px',
    marginTop: '8px',
  },
  scanBtn: {
    padding: '11px 10px',
    borderRadius: '10px',
    border: '1px solid #2563eb',
    background: '#eff6ff',
    color: '#1d4ed8',
    fontWeight: 600,
    fontSize: '0.88rem',
    cursor: 'pointer',
  },
  uploadBtn: {
    padding: '11px 10px',
    borderRadius: '10px',
    border: '1px solid #cbd5e1',
    background: '#f8fafc',
    color: '#334155',
    fontWeight: 600,
    fontSize: '0.88rem',
    cursor: 'pointer',
  },
  pageGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
    gap: '10px',
    marginTop: '12px',
  },
  pageCard: {
    border: '1px solid #cbd5e1',
    borderRadius: '10px',
    padding: '6px',
    background: '#f8fafc',
  },
  pageHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '6px',
  },
  pageBadge: {
    fontSize: '0.75rem',
    fontWeight: 700,
    color: '#1e40af',
    background: '#dbeafe',
    padding: '2px 7px',
    borderRadius: '6px',
  },
  iconBtn: {
    border: '1px solid #cbd5e1',
    background: '#ffffff',
    borderRadius: '5px',
    padding: '1px 5px',
    fontSize: '0.72rem',
    cursor: 'pointer',
    color: '#334155',
  },
  thumbImg: {
    width: '100%',
    height: '130px',
    objectFit: 'cover',
    borderRadius: '6px',
    display: 'block',
  },
  pdfThumb: {
    height: '130px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    fontSize: '0.78rem',
    fontWeight: 600,
    color: '#475569',
    padding: '8px',
  },
  linkBtn: {
    border: 'none',
    background: 'transparent',
    color: '#2563eb',
    fontWeight: 600,
    fontSize: '0.82rem',
    cursor: 'pointer',
    padding: 0,
  },
  textarea: {
    width: '100%',
    boxSizing: 'border-box',
    marginTop: '6px',
    padding: '10px',
    borderRadius: '10px',
    border: '1px solid #cbd5e1',
    fontSize: '0.9rem',
    fontFamily: 'inherit',
    resize: 'vertical',
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '10px',
    borderRadius: '10px',
    border: '1px solid #cbd5e1',
    fontSize: '0.88rem',
  },
  primaryBtn: {
    width: '100%',
    padding: '12px',
    borderRadius: '10px',
    border: 'none',
    background: '#2563eb',
    color: '#ffffff',
    fontWeight: 600,
    fontSize: '1rem',
    cursor: 'pointer',
  },
  errorBanner: {
    background: '#fee2e2',
    color: '#991b1b',
    padding: '12px',
    borderRadius: '10px',
    marginBottom: '14px',
    fontSize: '0.88rem',
    textAlign: 'center',
  },
  senderText: { fontSize: '0.82rem', color: '#64748b', fontWeight: 600 },
  docTitle: { margin: '2px 0 0', fontSize: '1.2rem', color: '#0f172a' },
  urgencyBadge: {
    padding: '5px 10px',
    borderRadius: '999px',
    border: '1px solid',
    fontSize: '0.78rem',
    fontWeight: 700,
  },
  summaryBox: {
    background: '#f8fafc',
    padding: '12px',
    borderRadius: '10px',
    lineHeight: 1.5,
    fontSize: '0.94rem',
    margin: '14px 0',
  },
  metaGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '10px',
    marginBottom: '16px',
  },
  metaItem: {
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: '10px',
    padding: '10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  metaLabel: { fontSize: '0.75rem', color: '#64748b', fontWeight: 600 },
  copyRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '6px',
  },
  miniCopyBtn: {
    padding: '3px 8px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    background: '#ffffff',
    color: '#2563eb',
    fontSize: '0.75rem',
    fontWeight: 600,
    cursor: 'pointer',
  },
  subHeading: { margin: '0 0 8px', fontSize: '0.98rem', color: '#1e293b' },
  stepList: {
    margin: '0 0 16px',
    paddingInlineStart: '20px',
    lineHeight: 1.5,
    fontSize: '0.92rem',
  },
  replySection: {
    borderTop: '1px solid #e2e8f0',
    paddingTop: '14px',
  },
  replyBox: {
    background: '#f8fafc',
    border: '1px solid #e2e8f0',
    borderRadius: '10px',
    padding: '12px',
    whiteSpace: 'pre-wrap',
    fontFamily: 'inherit',
    fontSize: '0.86rem',
    lineHeight: 1.5,
    marginTop: '8px',
  },
};