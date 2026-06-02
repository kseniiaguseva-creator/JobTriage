/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { google } from 'googleapis';
import { Job, FitLevel, Tier } from '../types';
import { scoreJob } from './geminiService';

export async function scanGmail(auth: any, searchDate?: string): Promise<Job[]> {
  const gmail = google.gmail({ version: 'v1', auth });
  
  // Search for job alerts from LinkedIn, Indeed, StepStone
  // Simple query for demo purposes
  const query = `(from:linkedin OR from:indeed OR from:stepstone) "job alert" ${searchDate ? `after:${searchDate}` : 'newer_than:1d'}`;
  
  const res = await gmail.users.messages.list({
    userId: 'me',
    q: query,
  });

  const messages = (res.data.messages || []).slice(0, 5); // Limit to 5 for demo/perf
  
  const jobs = await Promise.all(messages.map(async (msg) => {
    try {
      const detail = await gmail.users.messages.get({
        userId: 'me',
        id: msg.id!,
      });

      const snippet = detail.data.snippet || "";
      const subject = detail.data.payload?.headers?.find(h => h.name === 'Subject')?.value || "";
      
      const jobTitle = subject.replace(/job alert: /i, "").split(/ at /i)[0] || "Unknown Role";
      const company = subject.split(/ at /i)[1] || "Unknown Company";

      const { fit, summary } = await scoreJob(jobTitle, company, snippet);

      return {
        id: msg.id!,
        title: jobTitle,
        company: company,
        city: "Based on alert",
        country: "Germany",
        summary: summary,
        url: `https://mail.google.com/mail/u/0/#inbox/${msg.id}`,
        fit: fit,
        tier: Tier.NONE,
        workType: 'Hybrid',
        dateReceived: new Date().toISOString(),
      };
    } catch (e) {
      console.error(`Error processing message ${msg.id}:`, e);
      return null;
    }
  }));

  return jobs.filter((j): j is Job => j !== null);
}
