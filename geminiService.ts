/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { GoogleGenAI } from "@google/genai";
import { Job, FitLevel } from "../types";

const ai = new GoogleGenAI({ 
  apiKey: process.env.GEMINI_API_KEY!,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

const CV_CONTEXT = `
Kseniia Guseva. Senior digital health strategy and product discovery consultant. Hamburg, Germany.
15+ years experience.
Roles: Innovation Manager, Ecosystem/Partnership Lead, Product Lead, AI Use Case Lead, Digital Health Strategy Consultant.
Experience:
- Co-Founder HealthPilot (2024-2025): AI care coordination startup, solo product discovery, clinical partnerships.
- Ecosystem Owner Digital Health SDA SE (2022-2024): health insurer ecosystem strategy, Health Concierge platform, Microsoft and DiGA partnerships.
- Innovation Manager SDA SE (2020-2024): AI health tools for stroke risk, influenza prediction, diabetes prevention.
- Innovation Manager Hannover Re (2016-2017): cyber insurance funding, FinLeap venture build.
- Pricing and Market Access Bayer HealthCare (2010-2015): 15+ pharma products, oncology agreements.
Education: MBA ESCP Business School, UX/UI Design IronHack.
Languages: Russian native, English fluent, Italian fluent, German upper intermediate.
`;

export async function scoreJob(jobTitle: string, company: string, snippet: string): Promise<{ fit: FitLevel, summary: string }> {
  const prompt = `
    You are an expert career coach helping Kseniia Guseva evaluate job postings.
    
    Kseniia's CV Context:
    ${CV_CONTEXT}
    
    Job to evaluate:
    Title: ${jobTitle}
    Company: ${company}
    Snippet: ${snippet}
    
    Tasks:
    1. Score the job fit as: Top, High, Medium, or Low.
       - Top: Matches her seniority (Lead/Head/Senior), industry (Digital Health/Venture Build/Strategy), and skills (AI, Product Discovery, Ecosystems).
       - High: Good match but maybe missing one specific sector or slightly lower seniority.
       - Medium: Related but maybe too general or different industry.
       - Low: Not relevant.
    2. Provide a one-sentence plain-language summary of the role.
    
    Output format (JSON):
    {
      "fit": "Top" | "High" | "Medium" | "Low",
      "summary": "..."
    }
  `;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
      config: {
        responseMimeType: "application/json"
      }
    });
    const text = response.text;
    if (!text) throw new Error("Empty response from Gemini");
    return JSON.parse(text);
  } catch (error) {
    console.error("Error scoring job:", error);
    return { fit: FitLevel.MEDIUM, summary: "Could not generate summary." };
  }
}

export async function generateJobDocs(jobTitle: string, company: string, jobDescription: string): Promise<{ profile: string, coverLetter: string }> {
  const prompt = `
    You are an expert career consultant for Kseniia Guseva.
    
    Kseniia's CV Context:
    ${CV_CONTEXT}
    
    Job to target:
    Title: ${jobTitle}
    Company: ${company}
    Description: ${jobDescription}
    
    Tasks:
    1. Generate a tailored "CV Profile" paragraph (5-6 sentences). Use specific examples from her background that match the job requirements. Avoid generic filler.
    2. Generate a full 3-paragraph "Cover Letter".
       - Para 1: Specific opening referencing the exact role and what excites her about ${company}.
       - Para 2: Evidence paragraph connecting her concrete past achievements (SDA SE, HealthPilot, etc.) to the job's needs.
       - Para 3: Professional closing with availability for an interview.
    
    Output format (JSON):
    {
      "profile": "...",
      "coverLetter": "..."
    }
  `;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
      config: {
        responseMimeType: "application/json"
      }
    });
    const text = response.text;
    if (!text) throw new Error("Empty response from Gemini");
    return JSON.parse(text);
  } catch (error) {
    console.error("Error generating docs:", error);
    throw new Error("Failed to generate documents.");
  }
}
