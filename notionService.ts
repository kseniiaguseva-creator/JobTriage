/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Client } from "@notionhq/client";
import { Job } from "../types";

const notion = new Client({ auth: process.env.NOTION_API_KEY });
const DATABASE_ID = process.env.NOTION_DATABASE_ID || "9e548a2c-966b-4348-a79d-222cd7f0a66c";

export async function sendJobToNotion(job: Job) {
  try {
    await notion.pages.create({
      parent: { database_id: DATABASE_ID },
      properties: {
        "Role": { title: [{ text: { content: job.title } }] },
        "Company": { rich_text: [{ text: { content: job.company } }] },
        "Tier": { select: { name: job.tier } },
        "Fit": { select: { name: job.fit } },
        "Status": { status: { name: "To Apply" } },
        "Applied Date": { date: { start: new Date().toISOString().split('T')[0] } },
        "Follow-up Date": { 
          date: { 
            start: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0] 
          } 
        },
        "Job URL": { url: job.url },
        "Location": { rich_text: [{ text: { content: `${job.city}, ${job.country}` } }] },
        "Work Type": { select: { name: job.workType } },
        "Notes": { rich_text: [{ text: { content: job.summary } }] },
        // links for CV and Cover letter would go here if available
      }
    });
    return true;
  } catch (error) {
    console.error("Notion Error:", error);
    throw error;
  }
}
