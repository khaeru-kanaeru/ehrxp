import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GENERAL_ADMIN_EMAIL = 'khae229@gmail.com';
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

function loadFirebaseApiKey(): string {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as {
        apiKey?: string;
      };
      return String(parsed.apiKey || '');
    }
  } catch {
    // Ignore config read errors
  }
  return '';
}

const FIREBASE_API_KEY = loadFirebaseApiKey();

async function verifyGeneralAdminToken(
  authHeader: string | undefined
): Promise<{ ok: boolean; email?: string; error?: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, error: 'Sesi otentikasi tidak ditemukan.' };
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 8192) {
    return { ok: false, error: 'Token otentikasi tidak valid.' };
  }
  if (!FIREBASE_API_KEY) {
    return { ok: false, error: 'Konfigurasi Firebase server belum siap.' };
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) {
      return { ok: false, error: 'Token otentikasi ditolak atau kedaluwarsa.' };
    }
    const data = (await resp.json()) as {
      users?: Array<{ email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    const email = String(user?.email || '').toLowerCase();
    if (!user || !user.emailVerified || email !== GENERAL_ADMIN_EMAIL) {
      return {
        ok: false,
        error: 'Hanya General Admin yang diizinkan memproses dokumen PDF MP In.',
      };
    }
    return { ok: true, email };
  } catch {
    return { ok: false, error: 'Gagal memverifikasi sesi General Admin.' };
  }
}

function getGenAIClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const VALID_STATUS_SET = new Set([
  'manager',
  'leader',
  'staff',
  'karyawan',
  'magang',
  'hl',
  'pkl',
]);

function normalizeStatus(raw: unknown): string {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (VALID_STATUS_SET.has(s)) return s;
  if (s.includes('mgr') || s.includes('manag')) return 'manager';
  if (s.includes('lead') || s.includes('ldr') || s.includes('spv')) return 'leader';
  if (s.includes('staf') || s.includes('admin') || s.includes('off')) return 'staff';
  if (s.includes('magang') || s.includes('intern') || s.includes('apprentice')) return 'magang';
  if (s === 'hl' || s.includes('harian') || s.includes('daily')) return 'hl';
  if (s.includes('pkl') || s.includes('prakerin') || s.includes('siswa')) return 'pkl';
  return 'karyawan';
}

function normalizeGender(raw: unknown): '' | 'L' | 'P' {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (s === 'l' || s === 'lk' || s === 'laki' || s === 'lakilaki' || s === 'pria' || s === 'm' || s === 'male') {
    return 'L';
  }
  if (s === 'p' || s === 'pr' || s === 'perempuan' || s === 'wanita' || s === 'f' || s === 'female') {
    return 'P';
  }
  return '';
}

function normalizeDate(raw: unknown): string {
  const str = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${mm}-${dd}`;
  }
  const today = new Date();
  return today.toISOString().slice(0, 10);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '14mb' }));

  app.post('/api/parse-mp-pdf', async (req, res) => {
    const authCheck = await verifyGeneralAdminToken(req.headers.authorization);
    if (!authCheck.ok) {
      res.status(403).json({ error: authCheck.error });
      return;
    }

    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Layanan pembacaan PDF belum dikonfigurasi (GEMINI_API_KEY belum tersedia di server).',
      });
      return;
    }

    const body = req.body as {
      fileBase64?: unknown;
      fileName?: unknown;
      knownProcesses?: unknown;
    };

    if (typeof body.fileBase64 !== 'string' || body.fileBase64.trim().length < 32) {
      res.status(400).json({ error: 'File PDF tidak valid atau kosong.' });
      return;
    }

    const cleanBase64 = body.fileBase64.replace(/^data:application\/pdf;base64,/i, '').trim();
    const pdfBuf = Buffer.from(cleanBase64, 'base64');
    if (pdfBuf.length === 0 || pdfBuf.length > MAX_PDF_BYTES) {
      res.status(400).json({ error: 'Ukuran file PDF melebihi batas 10 MB.' });
      return;
    }
    if (pdfBuf.subarray(0, 5).toString('ascii') !== '%PDF-') {
      res.status(400).json({ error: 'Format file bukan dokumen PDF yang valid.' });
      return;
    }

    const knownProcesses = Array.isArray(body.knownProcesses)
      ? body.knownProcesses
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p) => p.trim().slice(0, 80))
          .slice(0, 50)
      : [];

    const todayStr = new Date().toISOString().slice(0, 10);
    const prompt = [
      'Anda adalah parser tabel data karyawan baru (Manpower In / dokumen LnD MP New + Skill) untuk pabrik manufaktur.',
      'Ekstrak SELURUH baris karyawan yang tercantum pada dokumen PDF ini secara akurat.',
      knownProcesses.length > 0
        ? `Daftar nama Departemen/Proses resmi pabrik: ${knownProcesses.join(', ')}. Cocokkan kolom departemen/bagian/proses di PDF ke salah satu nama resmi tersebut jika mirip; jika tidak cocok, tulis apa adanya.`
        : '',
      'Ambil field berikut per karyawan: process (Dept.), line (Line detail / area / mesin), nik, name, gender (JK: "L" untuk Laki-laki, "P" untuk Perempuan, atau "" jika tidak tercantum), status, joinDate (YYYY-MM-DD), phone (no telp / HP / WA), email, position (jabatan), actualSkill (nilai skill / skor LnD 0-100 jika ada, null jika tidak ada), notes (keterangan tambahan).',
      'Status kerja harus dipetakan ke salah satu nilai: manager, leader, staff, karyawan, magang, hl, pkl (default: karyawan jika operator/tetap/kontrak).',
      `Format tanggal masuk (joinDate) harus YYYY-MM-DD (jika tidak ada di PDF, gunakan ${todayStr}).`,
      'Jika NIK/ID tidak tercantum, buat kode unik singkat seperti MP-001, MP-002 dst.',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        input: [
          {
            type: 'document',
            mime_type: 'application/pdf',
            data: cleanBase64,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              employees: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    nik: { type: 'string' },
                    name: { type: 'string' },
                    gender: { type: 'string' },
                    process: { type: 'string' },
                    status: { type: 'string' },
                    position: { type: 'string' },
                    line: { type: 'string' },
                    email: { type: 'string' },
                    phone: { type: 'string' },
                    joinDate: { type: 'string' },
                    actualSkill: { type: ['number', 'null'] },
                    notes: { type: 'string' },
                  },
                  required: ['nik', 'name', 'process', 'status', 'joinDate'],
                },
              },
            },
            required: ['employees'],
          },
        } as unknown as Record<string, unknown>,
      });

      const interactionAny = interaction as unknown as {
        output_text?: string;
        outputs?: Array<{ type?: string; text?: string }>;
      };
      const rawText =
        interactionAny.output_text ||
        interactionAny.outputs
          ?.filter((o) => o.type === 'text' && typeof o.text === 'string')
          .map((o) => o.text)
          .join('') ||
        '';

      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : rawText) as {
        employees?: Array<Record<string, unknown>>;
      };

      const rows = (Array.isArray(parsed.employees) ? parsed.employees : [])
        .slice(0, 2000)
        .map((r, idx) => ({
          nik: String(r.nik || `MP-${String(idx + 1).padStart(3, '0')}`)
            .trim()
            .slice(0, 60),
          name: String(r.name || '').trim().slice(0, 120),
          gender: normalizeGender(r.gender),
          process: String(r.process || '').trim().slice(0, 80),
          status: normalizeStatus(r.status),
          position: String(r.position || '').trim().slice(0, 80),
          line: String(r.line || '').trim().slice(0, 80),
          email: String(r.email || '').trim().slice(0, 160),
          phone: String(r.phone || '').trim().slice(0, 40),
          joinDate: normalizeDate(r.joinDate),
          actualSkill:
            typeof r.actualSkill === 'number' && Number.isFinite(r.actualSkill)
              ? Math.max(0, Math.min(100, Math.round(r.actualSkill)))
              : null,
          notes: String(r.notes || '').trim().slice(0, 300),
        }))
        .filter((r) => r.name.length > 0);

      res.json({ employees: rows });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memproses dokumen PDF.';
      res.status(500).json({ error: `Gagal membaca tabel PDF: ${msg}` });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
