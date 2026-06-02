/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { google } from 'googleapis';
import cron from 'node-cron';
import fs from 'fs';
import { scanGmail } from "./src/services/gmailService";
import dotenv from 'dotenv';

import admin from 'firebase-admin';
import { sendJobToNotion } from "./src/services/notionService";
import { generateJobDocs } from "./src/services/geminiService";
import PDFDocument from 'pdfkit';

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Let Express trust the proxy (necessary for x-forwarded-* headers in cloud environments)
  app.set('trust proxy', true);

  const TOKEN_PATH = path.join(process.cwd(), 'tokens.json');

  // Lazy Firebase initialization
  let adminDb: admin.firestore.Firestore | null = null;
  const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
  
  if (fs.existsSync(configPath)) {
    try {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (!admin.apps.length) {
        admin.initializeApp({
          projectId: config.projectId,
        });
      }
      // named database support in firebase-admin
      adminDb = admin.firestore(config.firestoreDatabaseId || '(default)');
      console.log(`Firebase Admin initialized for project: ${config.projectId}, database: ${config.firestoreDatabaseId || '(default)'}`);
    } catch (e) {
      console.error("Failed to initialize Firebase Admin:", e);
    }
  } else {
    console.warn("firebase-applet-config.json missing. Database features will be unavailable.");
  }

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  const getBaseUrl = (req: express.Request) => {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.headers['host'] || `localhost:${PORT}`;
    const cleanProto = String(protocol).split(',')[0].trim();
    const cleanHost = String(host).split(',')[0].trim();
    return `${cleanProto}://${cleanHost}`.replace(/\/$/, "");
  };

  const getRedirectUri = (req: express.Request) => {
    return `${getBaseUrl(req)}/api/auth/google/callback`;
  };

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
    // Redirect URI will be set per-request to be robust
  );

  // Load tokens if they exist
  if (fs.existsSync(TOKEN_PATH)) {
    const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf-8'));
    oauth2Client.setCredentials(tokens);
  }

  // --- API Routes ---

  app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
    next();
  });

  const BACKEND_VERSION = "1.0.7";

  app.get("/api/health", (req, res) => {
    res.set('X-Backend-Server', 'Express-Custom');
    res.set('X-Backend-Version', BACKEND_VERSION);
    res.json({ 
      status: "ok", 
      message: "Backend is running", 
      version: BACKEND_VERSION,
      database: adminDb ? "connected" : "missing",
      configExists: fs.existsSync(configPath)
    });
  });

  // Combined Scan/Refresh Route for debugging
  app.all('/api/scan', async (req, res) => {
    console.log(`[SCAN_ROUTe] Method: ${req.method}, Body:`, req.body);
    
    if (req.method === 'GET') {
      return res.json({ error: "Use POST", version: BACKEND_VERSION });
    }

    try {
      if (!adminDb) {
        console.error('Scan error: adminDb is null');
        return res.status(503).json({ 
          error: 'Firestore not available. Check server logs.',
          details: 'adminDb was null at request time.'
        });
      }
      const { userId } = req.body;
      if (!userId) {
        return res.status(400).json({ error: 'userId is required in JSON body' });
      }

      if (!oauth2Client.credentials.access_token) {
        console.warn('Scan rejected: No access token');
        const baseUrl = getBaseUrl(req);
        return res.status(401).json({ 
          error: 'Not authenticated. Please connect your Google account using the button in the header.',
          authUrl: `${baseUrl}/api/auth/google`
        });
      }
      
      console.log(`[SCAN] Starting Gmail scan for user: ${userId}`);
      const jobs = await scanGmail(oauth2Client);
      console.log(`[SCAN] Found ${jobs.length} jobs. Saving to Firestore...`);
      
      if (jobs.length > 0) {
        const batch = adminDb.batch();
        for (const job of jobs) {
          const docRef = adminDb.collection('jobs').doc(job.id);
          batch.set(docRef, { ...job, userId }, { merge: true });
        }
        await batch.commit();
        console.log('[SCAN] Batch commit successful.');
      }

      res.json({ 
        jobs, 
        summary: { 
          timestamp: new Date().toISOString(), 
          newRoles: jobs.length,
          version: BACKEND_VERSION 
        } 
      });
    } catch (error: any) {
      console.error('[SCAN_CRITICAL_ERROR]:', error);
      res.status(500).json({ 
        error: error.message || 'Internal server error during scan',
        stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
      });
    }
  });

  // Auth Routes
  app.get('/api/auth/google', (req, res) => {
    const redirectUri = getRedirectUri(req);
    console.log(`[AUTH] Generating auth URL with redirect: ${redirectUri}`);
    
    const client = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      redirectUri
    );

    const url = client.generateAuthUrl({
      access_type: 'offline',
      scope: [
        'https://www.googleapis.com/auth/gmail.readonly', 
        'https://www.googleapis.com/auth/drive.file',
        'https://www.googleapis.com/auth/userinfo.email'
      ],
      prompt: 'select_account consent'
    });
    res.redirect(url);
  });

  app.get('/api/auth/status', async (req, res) => {
    try {
      const isConnected = !!oauth2Client.credentials.access_token;
      let email = null;
      if (isConnected) {
        const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
        const userInfo = await oauth2.userinfo.get();
        email = userInfo.data.email;
      }
      res.json({ connected: isConnected, email });
    } catch (e) {
      res.json({ connected: false, email: null });
    }
  });

  app.get('/api/auth/google/callback', async (req, res) => {
    const { code } = req.query;
    const redirectUri = getRedirectUri(req);
    console.log(`[AUTH_CALLBACK] Exchanging code with redirect: ${redirectUri}`);

    try {
      const client = new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        redirectUri
      );

      const { tokens } = await client.getToken(code as string);
      oauth2Client.setCredentials(tokens);
      fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens));
      res.send('Authentication successful! You can close this window.');
    } catch (err: any) {
      console.error('[AUTH_CALLBACK_ERROR]:', err);
      res.status(500).send(`Auth failed: ${err.message}`);
    }
  });

  app.post('/api/notion/sync', async (req, res) => {
    try {
      if (!adminDb) {
        return res.status(503).json({ error: 'Firestore not available' });
      }
      const { jobIds } = req.body;
      for (const id of jobIds) {
        const doc = await adminDb.collection('jobs').doc(id).get();
        if (doc.exists) {
          const jobData = doc.data() as any;
          await sendJobToNotion(jobData);
          await adminDb.collection('jobs').doc(id).update({ sentToNotion: true });
        }
      }
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Docs Generation Route
  app.post('/api/docs/generate', async (req, res) => {
    try {
      if (!adminDb) {
        return res.status(503).json({ error: 'Firestore not available' });
      }
      const { jobIds } = req.body;
      for (const id of jobIds) {
        const docRef = adminDb.collection('jobs').doc(id);
        const docSnap = await docRef.get();
        if (docSnap.exists) {
          const jobData = docSnap.data() as any;
          
          // 1. Generate text with Gemini
          const { profile, coverLetter } = await generateJobDocs(jobData.title, jobData.company, jobData.summary);
          
          // 2. Generate PDF (simplified for demo)
          const pdfDir = path.join(process.cwd(), 'temp_pdfs', jobData.company);
          if (!fs.existsSync(pdfDir)) fs.mkdirSync(pdfDir, { recursive: true });
          
          const cvPath = path.join(pdfDir, 'CV_Profile.pdf');
          const clPath = path.join(pdfDir, 'Cover_Letter.pdf');
          
          // Mocking Drive upload by saving locally in this environment
          const cvStream = fs.createWriteStream(cvPath);
          const cvDoc = new PDFDocument();
          cvDoc.pipe(cvStream);
          cvDoc.fontSize(12).text(profile);
          cvDoc.end();
          
          const clStream = fs.createWriteStream(clPath);
          const clDoc = new PDFDocument();
          clDoc.pipe(clStream);
          clDoc.fontSize(12).text(coverLetter);
          clDoc.end();

          await docRef.update({ hasDocs: true });
        }
      }
      res.json({ success: true });
    } catch (error: any) {
      console.error('Doc gen error:', error);
      res.status(500).json({ error: error.message });
    }
  });

  // API 404 Fallback
  app.all('/api/*', (req, res) => {
    res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
  });

  // --- Cron Jobs ---

  // Mode A: Daily 8am scheduled scan
  cron.schedule('0 8 * * *', async () => {
    console.log('Running daily 8am cleanup and scan...');
    try {
      if (!adminDb) {
        console.error('Daily cron failed: Firestore not initialized');
        return;
      }
      // 1. Cleanup unprocessed jobs from previous day
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      
      const snapshot = await adminDb.collection('jobs')
        .where('tier', '==', '-')
        .where('hasDocs', '==', false)
        .where('sentToNotion', '==', false)
        // .where('dateReceived', '<', yesterday.toISOString()) // Simplified: all untiered
        .get();

      const batch = adminDb.batch();
      snapshot.docs.forEach(doc => batch.delete(doc.ref));
      await batch.commit();
      console.log(`Cleaned up ${snapshot.size} unprocessed jobs.`);

      // 2. Scan Gmail
      if (oauth2Client.credentials.access_token) {
        const jobs = await scanGmail(oauth2Client);
        const scanBatch = adminDb.batch();
        for (const job of jobs) {
          const docRef = adminDb.collection('jobs').doc(job.id);
          scanBatch.set(docRef, { ...job, userId: 'system' }, { merge: true }); // System scan placeholder
        }
        await scanBatch.commit();
        console.log(`Daily scan complete: found ${jobs.length} jobs`);
      }
    } catch (err) {
      console.error('Daily cron task failed:', err);
    }
  }, {
    timezone: "Europe/Berlin"
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch(err => {
  console.error("FATAL ERROR STARTING SERVER:", err);
  process.exit(1);
});
