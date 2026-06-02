/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  RefreshCw, 
  MapPin, 
  ExternalLink, 
  FileText,
  Send,
  Info,
  LayoutGrid,
  List,
  AlertCircle
} from 'lucide-react';
import { collection, onSnapshot, query, where, doc, updateDoc, deleteDoc } from 'firebase/firestore';
import { db, auth } from './lib/firebase';
import { onAuthStateChanged, signInAnonymously } from 'firebase/auth'; // For demo, using anonymous or checking if user exists
import { Job, FitLevel, Tier } from './types';
import { MOCK_JOBS } from './mockData';

export default function App() {
  const [jobs, setJobs] = useState<Job[]>(MOCK_JOBS);
  const [selectedFit, setSelectedFit] = useState<FitLevel | 'All'>('All');
  const [selectedTier, setSelectedTier] = useState<Tier | 'All'>('All');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isGoogleConnected, setIsGoogleConnected] = useState<boolean | null>(null);
  const [connectedEmail, setConnectedEmail] = useState<string | null>(null);
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [scanSummary, setScanSummary] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  // Check Google connection status
  const checkGoogleStatus = async () => {
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const data = await res.json();
        setIsGoogleConnected(data.connected);
        setConnectedEmail(data.email);
      }
    } catch (e) {
      console.warn("Could not check Google status");
    }
  };

  // Setup Auth and Firestore Listener
  useEffect(() => {
    checkGoogleStatus();
    // Attempt anonymous sign-in
    signInAnonymously(auth).catch(err => {
      console.warn("Auth check failed. Using demo mode.", err);
    });

    let unsubscribeSnap: (() => void) | null = null;
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (unsubscribeSnap) unsubscribeSnap();
      
      const currentId = user ? user.uid : 'demo_user';
      const q = query(collection(db, 'jobs'), where('userId', '==', currentId));
      
      unsubscribeSnap = onSnapshot(q, (snapshot) => {
        if (!snapshot.empty) {
          const jobsData = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Job));
          setJobs(jobsData);
        }
      }, (err) => {
        console.error("Firestore error:", err);
      });
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeSnap) unsubscribeSnap();
    };
  }, []);

  // Stats
  const stats = useMemo(() => {
    return {
      total: jobs.length,
      untiered: jobs.filter(j => j.tier === Tier.NONE).length,
      fitCounts: {
        [FitLevel.TOP]: jobs.filter(j => j.fit === FitLevel.TOP).length,
        [FitLevel.HIGH]: jobs.filter(j => j.fit === FitLevel.HIGH).length,
        [FitLevel.MEDIUM]: jobs.filter(j => j.fit === FitLevel.MEDIUM).length,
        [FitLevel.LOW]: jobs.filter(j => j.fit === FitLevel.LOW).length,
      },
      tierCounts: {
        [Tier.A]: jobs.filter(j => j.tier === Tier.A).length,
        [Tier.B]: jobs.filter(j => j.tier === Tier.B).length,
      },
      actionableCount: jobs.filter(j => j.tier === Tier.A || j.tier === Tier.B).length
    };
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    return jobs.filter(job => {
      const matchesFit = selectedFit === 'All' ? true : job.fit === selectedFit;
      const matchesTier = selectedTier === 'All' ? true : job.tier === selectedTier;
      return matchesFit && matchesTier;
    });
  }, [jobs, selectedFit, selectedTier]);

  const setJobTier = async (id: string, tier: Tier) => {
    try {
      if (tier === Tier.NONE) {
        await deleteDoc(doc(db, 'jobs', id));
      } else {
        await updateDoc(doc(db, 'jobs', id), { tier });
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRefresh = async () => {
    const currentId = auth.currentUser ? auth.currentUser.uid : 'demo_user';
    setIsRefreshing(true);
    setError(null);
    try {
      // First check if backend is alive
      const healthRes = await fetch('/api/health').catch(() => null);
      if (!healthRes || !healthRes.ok) {
        throw new Error("Backend server is currently restarting or unavailable. Please wait a few seconds and try again.");
      }
      const healthData = await healthRes.json().catch(() => ({}));
      const remoteVersion = healthData.version || "unknown";
      console.log("Backend Version:", remoteVersion);

      const res = await fetch('/api/scan', { 
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({ userId: currentId })
      });
      
      const resultText = await res.text();
      
      if (!res.ok) {
        let errMsg = "Scan failed";
        try {
          const errJson = JSON.parse(resultText);
          errMsg = errJson.error || errMsg;
        } catch (e) {
          errMsg = `Server error (${res.status}) [v${remoteVersion}]: ${resultText.substring(0, 100)}`;
        }
        
        if (res.status === 401) throw new Error("Please connect your Google account in the dashboard header.");
        throw new Error(errMsg);
      }
      
      try {
        const json = JSON.parse(resultText);
        if (json.jobs) {
          setScanSummary(json.summary);
        } else if (json.error) {
          throw new Error(json.error);
        }
      } catch (err: any) {
        console.error("Non-JSON response for /api/scan:", resultText);
        throw new Error(`Server v${remoteVersion} returned non-JSON response: ${resultText.substring(0, 80)}...`);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleGenerateDocs = async () => {
    setIsRefreshing(true);
    setError(null);
    try {
      const actionableJobs = jobs.filter(j => j.tier === Tier.A || j.tier === Tier.B);
      const res = await fetch('/api/docs/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobIds: actionableJobs.map(j => j.id) })
      });
      if (!res.ok) throw new Error("Document generation failed");
      alert("Documents generated and saved to Drive!");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSendToNotion = async () => {
    setIsRefreshing(true);
    setError(null);
    try {
      const actionableJobs = jobs.filter(j => j.tier === Tier.A || j.tier === Tier.B);
      const res = await fetch('/api/notion/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobIds: actionableJobs.map(j => j.id) })
      });
      if (!res.ok) throw new Error("Notion sync failed");
      alert("Jobs sent to Notion!");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsRefreshing(false);
    }
  };

  const today = new Date().toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#1E293B] font-sans pb-40">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 px-6 py-4 sticky top-0 z-20">
        <div className="max-w-5xl mx-auto flex justify-between items-end">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">Job Triage</h1>
            <p className="text-sm text-slate-500 mt-1 font-medium">
              {stats.untiered} roles · tier each to continue
            </p>
          </div>
          <div className="text-right flex flex-col items-end gap-2">
            <div className="text-sm font-semibold text-[#64748B] uppercase tracking-wider">{today}</div>
            {isGoogleConnected === false && (
              <div className="flex flex-col items-end gap-1">
                <a 
                  href="/api/auth/google" 
                  target="_blank" 
                  className="text-[10px] bg-rose-100 text-rose-700 px-2 py-1 rounded font-bold uppercase tracking-tight hover:bg-rose-200 transition-colors"
                  onClick={() => setTimeout(checkGoogleStatus, 5000)}
                >
                  Connect Google Gmail
                </a>
                <div className="bg-slate-50 p-3 rounded border border-slate-200 mt-2 max-w-[240px] shadow-sm">
                  <p className="text-[10px] font-bold text-slate-600 uppercase mb-1 flex items-center gap-1">
                    <span className="w-2 h-2 bg-rose-500 rounded-full animate-pulse"></span>
                    Action Required in Google Cloud
                  </p>
                  <p className="text-[9px] text-slate-500 leading-relaxed mb-2">
                    1. Create <strong>Web application</strong> credentials.<br/>
                    2. Add <strong>AUTHORIZED REDIRECT URI</strong> (below).<br/>
                    3. <strong>CRITICAL:</strong> In Google Console, go to <strong>OAuth consent screen</strong> and add <code>kseniia.guseva@gmail.com</code> (and any other users) to <strong>Test users</strong>.
                  </p>
                  <p className="text-[9px] text-slate-400 font-semibold mb-1 uppercase">Copy this URI:</p>
                  <div className="flex gap-1 mb-2">
                    <code className="text-[9px] bg-white border border-slate-200 px-1.5 py-1 rounded flex-1 truncate select-all font-mono">
                      {window.location.origin}/api/auth/google/callback
                    </code>
                    <button 
                      onClick={() => {
                        navigator.clipboard.writeText(`${window.location.origin}/api/auth/google/callback`);
                        alert("Copied!");
                      }}
                      className="text-[9px] bg-slate-200 hover:bg-slate-300 px-2 rounded font-bold transition-colors"
                    >
                      Copy
                    </button>
                  </div>
                  <p className="text-[8px] text-slate-400 italic">
                    Then update your Client ID & Secret in AI Studio Settings.
                  </p>
                </div>
              </div>
            )}
            {isGoogleConnected === true && (
              <div className="flex flex-col items-end">
                <span className="text-[10px] bg-emerald-100 text-emerald-700 px-2 py-1 rounded font-bold uppercase tracking-tight flex items-center gap-1">
                  <div className="w-1 h-1 bg-emerald-500 rounded-full animate-pulse" />
                  Gmail Connected
                </span>
                {connectedEmail && (
                  <span className="text-[9px] text-slate-400 mt-1 font-mono italic">{connectedEmail}</span>
                )}
                <a 
                  href="/api/auth/google"
                  target="_blank"
                  className="text-[8px] text-slate-300 hover:text-rose-400 mt-1 uppercase font-bold transition-colors"
                  onClick={() => setTimeout(checkGoogleStatus, 5000)}
                >
                  Switch Account?
                </a>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto px-6 py-6 space-y-6">
        
        {/* Error Banner */}
        {error && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-4 flex items-start gap-3 text-sm text-rose-800 shadow-sm"
          >
            <AlertCircle size={18} className="text-rose-500 mt-0.5 shrink-0" />
            <div className="flex-1">
              <p className="font-semibold mb-1 uppercase tracking-wider text-[10px]">Error occurred</p>
              <p>{error}</p>
              {error.includes('/api/auth/google') && (
                <a href="/api/auth/google" target="_blank" className="mt-2 inline-block font-bold text-rose-600 underline underline-offset-4 decoration-rose-300 hover:text-rose-700">
                  Connect Google Account &rarr;
                </a>
              )}
            </div>
            <button onClick={() => setError(null)} className="text-rose-400 hover:text-rose-600 font-bold text-lg leading-none">&times;</button>
          </motion.div>
        )}

        {/* Scan Summary Banner */}
        {scanSummary && (
          <motion.div 
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-[#EFF6FF] border border-[#DBEAFE] rounded-xl px-4 py-3 flex items-center gap-3 text-sm text-[#1E40AF]"
          >
            <Info size={18} className="text-[#3B82F6]" />
            <span>
              {new Date(scanSummary.timestamp).toLocaleTimeString()}: <strong>{scanSummary.newRoles} new roles discovered</strong> in your Gmail
            </span>
          </motion.div>
        )}

        {/* Filter Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-2 flex items-center justify-between gap-4 sticky top-24 z-10 shadow-sm shadow-slate-100/50">
          <div className="flex items-center gap-6 divide-x divide-slate-200">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest pl-2">Fit</span>
              <div className="flex gap-1 bg-slate-50 p-1 rounded-lg">
                <button
                  onClick={() => setSelectedFit('All')}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${
                    selectedFit === 'All' 
                      ? 'bg-white text-slate-900 shadow-sm border border-slate-200' 
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  All
                  <span className="ml-1 opacity-50 font-normal">{stats.total}</span>
                </button>
                {(Object.values(FitLevel)).map(fit => (
                  <button
                    key={fit}
                    onClick={() => setSelectedFit(fit)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-all flex items-center gap-2 ${
                      selectedFit === fit 
                        ? 'bg-white text-slate-900 shadow-sm border border-slate-200' 
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    <div className={`w-1.5 h-1.5 rounded-full ${
                      fit === FitLevel.TOP ? 'bg-emerald-500' :
                      fit === FitLevel.HIGH ? 'bg-blue-500' :
                      fit === FitLevel.MEDIUM ? 'bg-amber-500' : 'bg-rose-500'
                    }`} />
                    {fit}
                    <span className="opacity-50 font-normal">{stats.fitCounts[fit]}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 pl-6">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Tier</span>
              <div className="flex gap-1 bg-slate-50 p-1 rounded-lg">
                {(['All', Tier.A, Tier.B] as const).map(t => (
                  <button
                    key={t}
                    onClick={() => setSelectedTier(t)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${
                      selectedTier === t 
                        ? 'bg-white text-slate-900 shadow-sm border border-slate-200' 
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {t}
                    {t !== 'All' && <span className="ml-1 opacity-50 font-normal">{stats.tierCounts[t as Tier]}</span>}
                  </button>
                ))}
              </div>
            </div>
          </div>

            <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-lg mr-2">
              <button
                onClick={() => setLayout('list')}
                className={`p-1.5 rounded-md transition-all ${
                  layout === 'list' 
                    ? 'bg-white text-slate-900 shadow-sm border border-slate-200' 
                    : 'text-slate-400 hover:text-slate-600'
                }`}
              >
                <List size={16} />
              </button>
              <button
                onClick={() => setLayout('grid')}
                className={`p-1.5 rounded-md transition-all ${
                  layout === 'grid' 
                    ? 'bg-white text-slate-900 shadow-sm border border-slate-200' 
                    : 'text-slate-400 hover:text-slate-600'
                }`}
              >
                <LayoutGrid size={16} />
              </button>
            </div>

            <button 
              onClick={handleRefresh}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-all ${isRefreshing ? 'opacity-50' : ''}`}
          >
            <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>

        {/* Job List */}
        <div className={`grid gap-4 ${layout === 'grid' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
          <AnimatePresence mode="popLayout">
            {filteredJobs.map(job => (
              <motion.div
                layout
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                key={job.id}
                className={`bg-white rounded-xl p-5 border-l-4 transition-all shadow-sm hover:shadow-md border-y border-r border-y-slate-200 border-r-slate-200 ${
                  job.tier === Tier.A ? 'border-l-emerald-500' :
                  job.tier === Tier.B ? 'border-l-amber-400' :
                  'border-l-transparent'
                }`}
              >
                <div className="flex justify-between items-start mb-4">
                  <div className="space-y-1">
                    <h3 className="text-lg font-bold text-[#0F172A] leading-tight">{job.title}</h3>
                    <div className="flex items-center gap-3 text-sm text-slate-500">
                      <span className="font-semibold text-slate-700 uppercase tracking-tight text-[11px]">{job.company}</span>
                      <span className="flex items-center gap-1">
                        <MapPin size={14} />
                        {job.city}, {job.country}
                      </span>
                      <span className="bg-slate-100 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider">
                        {job.workType}
                      </span>
                    </div>
                  </div>
                  
                  {/* Tier Buttons */}
                  <div className="flex gap-1.5">
                    {[Tier.A, Tier.B, Tier.NONE].map(t => (
                      <button
                        key={t}
                        onClick={() => setJobTier(job.id, t)}
                        className={`w-10 h-10 rounded-lg flex items-center justify-center font-bold text-sm transition-all border ${
                          job.tier === t
                            ? (t === Tier.A ? 'bg-emerald-500 border-emerald-600 text-white shadow-lg shadow-emerald-200' :
                               t === Tier.B ? 'bg-amber-400 border-amber-500 text-slate-900 shadow-lg shadow-amber-100' :
                               'bg-slate-900 border-black text-white')
                            : 'bg-white text-slate-400 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-[#475569] italic text-sm leading-relaxed mb-6">
                  "{job.summary}"
                </p>

                <div className="flex justify-between items-center mt-auto">
                  <div className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-widest flex items-center gap-1.5 ${
                    job.fit === FitLevel.TOP ? 'bg-emerald-50 text-emerald-700' :
                    job.fit === FitLevel.HIGH ? 'bg-blue-50 text-blue-700' :
                    job.fit === FitLevel.MEDIUM ? 'bg-amber-50 text-amber-700' :
                    'bg-rose-50 text-rose-700'
                  }`}>
                     <div className={`w-1.5 h-1.5 rounded-full ${
                      job.fit === FitLevel.TOP ? 'bg-emerald-500' :
                      job.fit === FitLevel.HIGH ? 'bg-blue-500' :
                      job.fit === FitLevel.MEDIUM ? 'bg-amber-500' : 'bg-rose-500'
                    }`} />
                    {job.fit} Fit
                  </div>
                  
                  <div className="flex items-center gap-4">
                    {job.hasDocs && (
                      <div className="flex gap-2">
                        <button className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 hover:text-emerald-700">
                          <FileText size={14} /> CV
                        </button>
                        <button className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 hover:text-emerald-700">
                          <FileText size={14} /> CL
                        </button>
                      </div>
                    )}
                    <a 
                      href={job.url} 
                      target="_blank" 
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 transition-colors"
                    >
                      View job <ExternalLink size={14} />
                    </a>
                  </div>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </main>

      {/* Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 p-6 z-30 shadow-[0_-8px_30px_rgb(0,0,0,0.04)]">
        <div className="max-w-5xl mx-auto flex flex-col gap-3">
          <button
            onClick={handleGenerateDocs}
            disabled={stats.actionableCount === 0 || isRefreshing}
            className={`w-full py-4 rounded-xl flex items-center justify-center gap-3 font-bold text-sm transition-all shadow-xl ${
              stats.actionableCount > 0
                ? 'bg-slate-900 text-white hover:bg-black shadow-slate-200'
                : 'bg-slate-100 text-slate-400 cursor-not-allowed border border-slate-200'
            }`}
          >
            <FileText size={18} />
            Generate docs for {stats.actionableCount} roles
          </button>
          <button
            onClick={handleSendToNotion}
            disabled={stats.actionableCount === 0 || isRefreshing}
            className={`w-full py-4 rounded-xl flex items-center justify-center gap-3 font-bold text-sm transition-all shadow-xl ${
              stats.actionableCount > 0
                ? 'bg-[#E9F0FD] text-[#2563EB] hover:bg-[#DCE7FC] shadow-blue-50 border border-[#BFDBFE]'
                : 'bg-slate-50 text-slate-400 cursor-not-allowed'
            }`}
          >
            <Send size={18} />
            Send {stats.actionableCount} roles to Notion
          </button>
        </div>
      </div>
    </div>
  );
}
